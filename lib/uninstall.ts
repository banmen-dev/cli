// banmen uninstall（install.sh で置いた banmen と、banmen が書いたキャッシュを消す）。設定ファイルは API トークンを持つので、--purge を付けない限り残し、
// 場所を知らせる。設定の中身は読まず、何も送らない。シェルの設定ファイルと、banmen が作っていないファイルには触れない
import { CliError, reportOf, usage } from './main.ts';
import { lstat, realpath, rm, rmdir, unlink } from 'node:fs/promises';
import { dirname, join } from 'node:path';

export type UninstallDeps = {
  stdout(text: string): void;
  stderr(text: string): void;
  // install.sh で置いた単体バイナリの実体（installedBinary の path）。それ以外（Node でソースから動かしたときなど）は undefined
  installed: string | undefined;
  config: string;
  // キャッシュ。banmen が書いたものだけを並べる。どれも同じディレクトリの直下に置く
  caches: readonly string[];
};

const FLAGS = ['--purge', '--json'];

const codeOf = (error: unknown) => (error as NodeJS.ErrnoException).code ?? 'unknown error';

// 親をたどれないとき（権限が無いなど）は、あるものとして扱う
const exists = (path: string) =>
  lstat(path).then(
    () => true,
    (error) => !['ENOENT', 'ENOTDIR'].includes(codeOf(error)),
  );

// banmen のディレクトリは、空になったときだけ消す。ほかのファイルがあれば残る
const removeIfEmpty = (dir: string) => rmdir(dir).catch(() => {});

// 設定がシンボリックリンクなら、リンクだけでなく実体も消す（banmen config は実体に書くので、リンクだけではトークンが残る）
async function removeConfig(path: string): Promise<void> {
  await rm(await realpath(path).catch(() => path), { force: true });
  await rm(path, { force: true });
  await removeIfEmpty(dirname(path));
}

// install.sh が、前の名前の bop の代わりに置いたリンク。同じディレクトリにあり、いま消す本体を指すものだけ
async function oldNameLink(installed: string): Promise<string | undefined> {
  const path = join(dirname(installed), 'bop');
  try {
    return (await lstat(path)).isSymbolicLink() && (await realpath(path)) === installed ? path : undefined;
  } catch {
    return undefined;
  }
}

async function uninstall(purge: boolean, deps: UninstallDeps): Promise<{ removed: string[]; kept: string[] }> {
  if (deps.installed === undefined)
    throw usage('only the banmen placed by install.sh can uninstall itself; remove this one the way you installed it');
  // 本体を消すとリンクの先を確かめられないので、先に見ておく
  const link = await oldNameLink(deps.installed);
  // 本体を先に消す。消せない場所なら、キャッシュと設定に触れずに止まる
  try {
    await unlink(deps.installed);
  } catch (error) {
    throw new CliError('uninstall_failed', `cannot delete ${deps.installed} (${codeOf(error)}); nothing was deleted`);
  }
  // ここから先は banmen がもう無く、打ち直せない。消せなかったものは kept に入れて知らせる
  const removed = [deps.installed];
  const kept: string[] = [];
  const remove = async (path: string, run: () => Promise<void>) => {
    if (!(await exists(path))) return;
    await run().then(
      () => removed.push(path),
      () => kept.push(path),
    );
  };
  if (link !== undefined) await remove(link, () => unlink(link));
  for (const path of deps.caches) await remove(path, () => rm(path, { recursive: true, force: true }));
  for (const dir of new Set(deps.caches.map((path) => dirname(path)))) await removeIfEmpty(dir);
  if (purge) await remove(deps.config, () => removeConfig(deps.config));
  else if (await exists(deps.config)) kept.push(deps.config);
  return { removed, kept };
}

const quoted = (path: string) => `'${path.replaceAll("'", `'\\''`)}'`;

function textOf({ removed, kept }: { removed: string[]; kept: string[] }, config: string): string {
  const lines = removed.map((path) => `Deleted ${path}`);
  if (removed.includes(config)) lines.push('The API token still works until you revoke it in Banmen.');
  for (const path of kept)
    if (path !== config) lines.push(`Could not delete ${path}`);
    else lines.push(`Kept ${path} (it can hold your API token). To delete it:`, `  rm ${quoted(path)}`);
  return lines.join('\n') + '\n';
}

// 人が打つコマンドなので、banmen update と同じく読む文で出す。JSON は --json のときだけ。誤りはほかのコマンドと同じ JSON
export async function runUninstall(args: readonly string[], deps: UninstallDeps): Promise<number> {
  try {
    // 知らない引数があれば、何も消さずに止める
    if (args.some((arg) => !FLAGS.includes(arg)) || new Set(args).size !== args.length)
      throw usage('uninstall takes only --purge and --json');
    const purge = args.includes('--purge');
    const result = await uninstall(purge, deps);
    deps.stdout(args.includes('--json') ? JSON.stringify(result, null, 2) + '\n' : textOf(result, deps.config));
    // 消すと頼まれたトークンが残ったのを、成功に見せない
    if (purge && result.kept.includes(deps.config))
      throw new CliError('uninstall_failed', 'banmen was deleted, but the config file could not be deleted');
    return 0;
  } catch (error) {
    const report = reportOf(error);
    deps.stderr(report.text + '\n');
    return report.exitCode;
  }
}
