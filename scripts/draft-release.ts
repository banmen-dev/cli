// 確かめ終えた資産を載せた下書きの Release を置く。リリースのワークフローが main で走らせる（publish は人が GitHub の画面でする）。
// 使い方: GITHUB_REPOSITORY、GITHUB_SHA、GITHUB_TOKEN、TAG、BODY、PRERELEASE（true か false）を付けて node scripts/draft-release.ts <資産のディレクトリ>
import { openAsBlob, readdirSync } from 'node:fs';
import { join } from 'node:path';

type Release = {
  id: number;
  tag_name: string;
  draft: boolean;
  prerelease: boolean;
  html_url: string;
  upload_url: string;
  author: { login: string } | null;
};
type Asset = { name: string; size: number; state: string };

export type DraftInput = {
  api: string;
  repo: string;
  token: string;
  // 資産を作ったコミット。publish すると、GitHub がこのコミットにタグを打つ
  sha: string;
  tag: string;
  body: string;
  prerelease: boolean;
  dir: string;
};

const BOT = 'github-actions[bot]';
// 資産がそろうまでの下書きの名前。間違えて publish しても、バージョンのタグを使わず、プレリリースなので releases/latest も動かない
const PREPARING = 'preparing-';

export async function draftRelease(
  input: DraftInput,
  request: typeof fetch = fetch,
): Promise<{ skipped: true } | { skipped: false; url: string }> {
  const base = `${input.api}/repos/${input.repo}`;

  async function call<T>(method: string, url: string, body?: BodyInit, type = 'application/json'): Promise<T> {
    const response = await request(url, {
      method,
      headers: {
        Accept: 'application/vnd.github+json',
        Authorization: `Bearer ${input.token}`,
        'X-GitHub-Api-Version': '2022-11-28',
        ...(body === undefined ? {} : { 'Content-Type': type }),
      },
      ...(body === undefined ? {} : { body }),
    });
    const text = await response.text();
    if (!response.ok) throw new Error(`${method} ${url} が ${response.status}: ${text}`);
    return (text === '' ? undefined : JSON.parse(text)) as T;
  }

  // このワークフローが置いた下書き。人が手で作った下書きには触らない
  async function ownDrafts(): Promise<Release[]> {
    const found: Release[] = [];
    for (let page = 1; ; page++) {
      const releases = await call<Release[]>('GET', `${base}/releases?per_page=100&page=${page}`);
      found.push(...releases.filter((release) => release.draft && release.author?.login === BOT));
      if (releases.length < 100) return found;
    }
  }

  // 走っている間に人が前の下書きを publish すると、同じバージョンはもう出せない（公開した Release は変えられない）
  async function requireUnusedTag(): Promise<void> {
    const refs = await call<{ ref: string }[]>('GET', `${base}/git/matching-refs/tags/${input.tag}`);
    if (refs.some((ref) => ref.ref === `refs/tags/${input.tag}`))
      throw new Error(`${input.tag} は公開済み。次の版で作り直すには、このワークフローの全部のジョブを走らせ直す`);
  }

  const head = await call<{ sha: string }>('GET', `${base}/commits/main`);
  if (head.sha !== input.sha) return { skipped: true };
  await requireUnusedTag();

  // 途中で落ちた前の実行の残り
  for (const release of await ownDrafts()) {
    if (release.tag_name.startsWith(PREPARING)) await call('DELETE', `${base}/releases/${release.id}`);
  }

  const created = await call<Release>(
    'POST',
    `${base}/releases`,
    JSON.stringify({
      tag_name: `${PREPARING}${input.sha}`,
      target_commitish: input.sha,
      name: '準備中（publish しない）',
      body: '資産を載せている途中。そろうと、この下書きが次の版になる',
      draft: true,
      prerelease: true,
    }),
  );
  const names = readdirSync(input.dir).sort();
  const sizes = new Map<string, number>();
  for (const name of names) {
    const file = await openAsBlob(join(input.dir, name));
    sizes.set(name, file.size);
    const url = `${created.upload_url.replace(/\{.*$/, '')}?name=${encodeURIComponent(name)}`;
    await call('POST', url, file, 'application/octet-stream');
  }
  const assets = await call<Asset[]>('GET', `${base}/releases/${created.id}/assets?per_page=100`);
  const complete = assets.filter((asset) => asset.state === 'uploaded' && asset.size === sizes.get(asset.name));
  if (names.length === 0 || assets.length !== names.length || complete.length !== names.length)
    throw new Error(`下書きの資産がそろっていない（${complete.length}/${names.length}）`);

  // 名前を次のバージョンに替える1回の書き換えで、publish できる下書きになる。前の下書きは、替えた後に消す
  await requireUnusedTag();
  const ready = await call<Release>(
    'PATCH',
    `${base}/releases/${created.id}`,
    JSON.stringify({
      tag_name: input.tag,
      target_commitish: input.sha,
      name: input.tag,
      body: input.body,
      draft: true,
      prerelease: input.prerelease,
    }),
  );
  for (const release of await ownDrafts()) {
    if (release.id !== created.id && release.prerelease === input.prerelease)
      await call('DELETE', `${base}/releases/${release.id}`);
  }
  return { skipped: false, url: ready.html_url };
}

function required(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`環境変数 ${name} が無い`);
  return value;
}

if (import.meta.main) {
  const dir = process.argv[2];
  if (process.argv.length !== 3 || !dir) throw new Error('使い方: node scripts/draft-release.ts <資産のディレクトリ>');
  const tag = required('TAG');
  const result = await draftRelease({
    api: process.env.GITHUB_API_URL ?? 'https://api.github.com',
    repo: required('GITHUB_REPOSITORY'),
    token: required('GITHUB_TOKEN'),
    sha: required('GITHUB_SHA'),
    tag,
    body: required('BODY'),
    prerelease: required('PRERELEASE') === 'true',
    dir,
  });
  process.stdout.write(
    result.skipped
      ? '::notice::main が先へ進んでいるので、下書きは新しい実行に任せる\n'
      : `::notice::${tag} の下書きができた。publish すると出る: ${result.url}\n`,
  );
}
