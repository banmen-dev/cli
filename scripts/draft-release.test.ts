import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, describe, test } from 'node:test';
import { draftRelease, type DraftInput } from './draft-release.ts';

type Row = {
  id: number;
  tag_name: string;
  name: string;
  body: string;
  target_commitish: string;
  draft: boolean;
  prerelease: boolean;
  author: { login: string };
  assets: { name: string; size: number; state: string }[];
};

const API = 'https://api.example';
const BOT = 'github-actions[bot]';
const SHA = 'a'.repeat(40);

let dir = '';
before(() => {
  dir = mkdtempSync(join(tmpdir(), 'banmen-draft-'));
  writeFileSync(join(dir, 'banmen-linux-x64'), 'binary');
  writeFileSync(join(dir, 'install.sh'), 'script');
});
after(() => rmSync(dir, { recursive: true, force: true }));

function row(id: number, tag: string, over: Partial<Row> = {}): Row {
  return {
    id,
    tag_name: tag,
    name: tag,
    body: '',
    target_commitish: 'b'.repeat(40),
    draft: true,
    prerelease: false,
    author: { login: BOT },
    assets: [],
    ...over,
  };
}

// GitHub の Release の API の偽物。onUpload で、載せている途中の出来事を起こす
function github(releases: Row[], over: { head?: string; tags?: string[]; onUpload?: (name: string) => boolean } = {}) {
  const tags = over.tags ?? [];
  const log: string[] = [];
  const request = (async (input: string, init: RequestInit) => {
    const url = new URL(input);
    const method = init.method!;
    assert.equal((init.headers as Record<string, string>).Authorization, 'Bearer token');
    const path = url.pathname.replace('/repos/banmen-dev/cli', '');
    const id = Number(/^\/releases\/(\d+)/.exec(path)?.[1]);
    const found = releases.find((release) => release.id === id);
    if (method === 'GET' && path === '/commits/main') return Response.json({ sha: over.head ?? SHA });
    if (method === 'GET' && path.startsWith('/git/matching-refs/tags/')) {
      const prefix = `refs/tags/${path.slice('/git/matching-refs/tags/'.length)}`;
      return Response.json(
        tags.map((tag) => ({ ref: `refs/tags/${tag}` })).filter(({ ref }) => ref.startsWith(prefix)),
      );
    }
    if (method === 'GET' && path === '/releases') {
      const page = Number(url.searchParams.get('page'));
      return Response.json(releases.slice((page - 1) * 100, page * 100));
    }
    if (method === 'POST' && path === '/releases') {
      const created = row(1000, '', { ...(JSON.parse(init.body as string) as Partial<Row>), assets: [] });
      releases.unshift(created);
      log.push(`create ${created.tag_name}`);
      return Response.json({ ...created, upload_url: `${API}/repos/banmen-dev/cli/releases/1000/assets{?name,label}` });
    }
    if (method === 'POST' && found) {
      const name = url.searchParams.get('name')!;
      log.push(`upload ${name}`);
      if (over.onUpload?.(name) === false) return new Response('boom', { status: 500 });
      found.assets.push({ name, size: (init.body as Blob).size, state: 'uploaded' });
      return Response.json({}, { status: 201 });
    }
    if (method === 'GET' && found) return Response.json(found.assets);
    if (method === 'PATCH' && found) {
      Object.assign(found, JSON.parse(init.body as string));
      log.push(`ready ${found.tag_name}`);
      return Response.json({ ...found, html_url: 'https://example/draft' });
    }
    if (method === 'DELETE' && found) {
      releases.splice(releases.indexOf(found), 1);
      log.push(`delete ${found.tag_name}`);
      return new Response(null, { status: 204 });
    }
    throw new Error(`知らない要求: ${method} ${input}`);
  }) as typeof fetch;
  return { request, releases, tags, log };
}

const input = (over: Partial<DraftInput> = {}): DraftInput => ({
  api: API,
  repo: 'banmen-dev/cli',
  token: 'token',
  sha: SHA,
  tag: 'v0.7.0',
  body: '## 変更',
  prerelease: false,
  dir,
  ...over,
});

describe('draftRelease', () => {
  test('資産を載せ終えてからバージョンの名前に替え、その後で前の下書きを消す。公開はしない', async () => {
    const world = github([row(1, 'v0.6.1'), row(2, 'v0.6.0', { draft: false })]);
    assert.deepEqual(await draftRelease(input(), world.request), { skipped: false, url: 'https://example/draft' });
    assert.deepEqual(world.log, [
      `create preparing-${SHA}`,
      'upload banmen-linux-x64',
      'upload install.sh',
      'ready v0.7.0',
      'delete v0.6.1',
    ]);
    const [ready, published] = world.releases;
    assert.equal(world.releases.length, 2);
    assert.equal(published!.id, 2);
    assert.deepEqual(
      [ready!.tag_name, ready!.name, ready!.body, ready!.target_commitish, ready!.draft, ready!.prerelease],
      ['v0.7.0', 'v0.7.0', '## 変更', SHA, true, false],
    );
    assert.deepEqual(
      ready!.assets.map((asset) => asset.name),
      ['banmen-linux-x64', 'install.sh'],
    );
  });

  test('載せている途中の下書きは、バージョンのタグを持たないプレリリースで、前の下書きはそのまま残る', async () => {
    const seen: unknown[] = [];
    const world = github([row(1, 'v0.6.1')], {
      onUpload: () => {
        seen.push(world.releases.map((release) => [release.tag_name, release.prerelease]));
        return true;
      },
    });
    await draftRelease(input(), world.request);
    assert.deepEqual(seen[0], [
      [`preparing-${SHA}`, true],
      ['v0.6.1', false],
    ]);
  });

  test('載せるのに失敗したらバージョンの名前に替えず、次の実行が残りを消して作り直す', async () => {
    const releases = [row(1, 'v0.6.1')];
    const broken = github(releases, { onUpload: (name) => name !== 'install.sh' });
    await assert.rejects(draftRelease(input(), broken.request), /500/);
    assert.deepEqual(
      releases.map((release) => release.tag_name),
      [`preparing-${SHA}`, 'v0.6.1'],
    );
    const again = github(releases);
    await draftRelease(input(), again.request);
    assert.equal(again.log[0], `delete preparing-${SHA}`);
    assert.deepEqual(
      releases.map((release) => release.tag_name),
      ['v0.7.0'],
    );
  });

  test('資産の大きさが合わなければ、バージョンの名前に替えない', async () => {
    const world = github([]);
    const short = (async (url: string, init: RequestInit) => {
      const response = await world.request(url, init);
      if (init.method === 'POST' && url.includes('/assets')) world.releases[0]!.assets.at(-1)!.size -= 1;
      return response;
    }) as typeof fetch;
    await assert.rejects(draftRelease(input(), short), /そろっていない（0\/2）/);
    assert.equal(world.releases[0]!.tag_name, `preparing-${SHA}`);
  });

  test('main が先へ進んでいれば、何も書き換えない', async () => {
    const world = github([row(1, 'v0.6.1')], { head: 'c'.repeat(40) });
    assert.deepEqual(await draftRelease(input(), world.request), { skipped: true });
    assert.deepEqual(world.log, []);
  });

  test('同じバージョンが公開済みなら止まる。前方だけが同じタグ（v0.7.0-rc.1）は別のバージョンとして扱う', async () => {
    const used = github([row(1, 'v0.7.0')], { tags: ['v0.7.0'] });
    await assert.rejects(draftRelease(input(), used.request), /v0\.7\.0 は公開済み/);
    assert.deepEqual(used.log, []);
    const free = github([], { tags: ['v0.7.0-rc.1'] });
    assert.equal((await draftRelease(input(), free.request)).skipped, false);
  });

  test('載せている間に前の下書きが publish されたら、同じバージョンの下書きを作らない', async () => {
    const world = github([row(1, 'v0.7.0')], {
      onUpload: () => {
        if (!world.tags.includes('v0.7.0')) world.tags.push('v0.7.0');
        world.releases.find((release) => release.id === 1)!.draft = false;
        return true;
      },
    });
    await assert.rejects(draftRelease(input(), world.request), /公開済み/);
    assert.ok(!world.log.includes('ready v0.7.0'));
    assert.ok(world.releases.some((release) => release.id === 1));
  });

  test('消すのは、このワークフローが置いた同じ種類の下書きだけ', async () => {
    const world = github([
      row(1, 'v0.6.1'),
      row(2, 'v0.7.0-rc.1', { prerelease: true }),
      row(3, 'v9.9.9', { author: { login: 'someone' } }),
      ...Array.from({ length: 100 }, (_, i) => row(100 + i, `v0.5.${i}`, { draft: false })),
      row(4, 'v0.6.2'),
    ]);
    await draftRelease(input(), world.request);
    assert.deepEqual(
      world.releases.filter((release) => release.draft).map((release) => release.tag_name),
      ['v0.7.0', 'v0.7.0-rc.1', 'v9.9.9'],
    );
    await draftRelease(input({ tag: 'v0.7.0-rc.2', prerelease: true }), github(world.releases).request);
    const drafts = world.releases.filter((release) => release.draft).map((release) => release.tag_name);
    assert.deepEqual(drafts.sort(), ['v0.7.0', 'v0.7.0-rc.2', 'v9.9.9']);
  });
});
