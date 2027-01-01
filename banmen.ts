#!/usr/bin/env node
import { homedir } from 'node:os';
import { basename, isAbsolute } from 'node:path';
import { fileCatalogStore } from './lib/catalog-file.ts';
import { fileConfigStore } from './lib/config-file.ts';
import { runLogin, runLogout } from './lib/login.ts';
import { loginTerminal } from './lib/login-terminal.ts';
import { CliError, helpPageOf, main, reportOf, type CliDeps } from './lib/main.ts';
import { claimCheck, installedBinary } from './lib/update-files.ts';
import { runUninstall } from './lib/uninstall.ts';
import { oldNameNotice, runUpdate, withUpdateNotice, type UpdateDeps } from './lib/update.ts';
import { terminalOf } from './lib/view.ts';

// 単体バイナリの中の Bun は、BUN_CONFIG_VERBOSE_FETCH があると要求のヘッダー（Authorization のトークン）を標準エラーに出す。
// Bun が起動の時点で読むので、ここで変数を消しても止まらない。付いていたら何も読まず送らずに止める（Node で動かすときも同じにする）
const verboseFetch = process.env.BUN_CONFIG_VERBOSE_FETCH;
if (verboseFetch && verboseFetch !== '0' && verboseFetch !== 'false') {
  const report = reportOf(
    new CliError(
      'usage',
      'running with BUN_CONFIG_VERBOSE_FETCH set prints the token to standard error; unset it and run again',
    ),
  );
  process.stderr.write(report.text + '\n');
  process.exit(report.exitCode);
}

// XDG の仕様: XDG_CONFIG_HOME と XDG_CACHE_HOME は絶対パスのときだけ使う。空や相対パスは未設定と同じ
const xdgHome = (value: string | undefined, fallback: string) =>
  value && isAbsolute(value) ? value : `${homedir()}/${fallback}`;
const configHome = xdgHome(process.env.XDG_CONFIG_HOME, '.config');
const cacheHome = xdgHome(process.env.XDG_CACHE_HOME, '.cache');
// 置き場所は、コマンド名が bop だったとき（0.8.0 まで）から変えない。入れ替えても設定とトークンがそのまま使える
const configPath = `${configHome}/banmen/config.json`;
// キャッシュ。どれも、下の banmen uninstall の caches に並べて消す
const catalogDir = `${cacheHome}/banmen/operations`;
const updateCheckPath = `${cacheHome}/banmen/update-check`;
const argv = process.argv.slice(2);

// scripts/build.ts がコンパイルの前に置く notice.generated.md を、text の import でバイナリに埋め込む。
// Node はこの import を読めず、ファイルも git に無いので、ソースから動かしたときは undefined になる。
// banmen licenses のときだけ読む（ほかのコマンドの起動を遅くしない）
async function embeddedNotice(): Promise<string | undefined> {
  try {
    return (await import('./notice.generated.md', { with: { type: 'text' } })).default;
  } catch {
    return undefined;
  }
}

const deps: CliDeps = {
  fetch,
  env: process.env,
  stdout: (text) => process.stdout.write(text),
  stderr: (text) => process.stderr.write(text),
  readStdin: async () => {
    const chunks: Uint8Array[] = [];
    for await (const chunk of process.stdin)
      chunks.push(typeof chunk === 'string' ? new TextEncoder().encode(chunk) : chunk);
    return new TextDecoder().decode(Buffer.concat(chunks));
  },
  config: fileConfigStore(configPath),
  notice: embeddedNotice,
  catalogStore: fileCatalogStore(catalogDir),
  terminal: terminalOf(process.stdout, process.env),
};
const updateDeps: UpdateDeps = {
  fetch,
  env: process.env,
  stdout: deps.stdout,
  stderr: deps.stderr,
  installed: installedBinary(process.execPath, process.env),
  interactive: Boolean(process.stdout.isTTY && process.stderr.isTTY),
  claimCheck: () => claimCheck(updateCheckPath),
};
const wantsPage = helpPageOf(argv) !== undefined;
const runsMcp = argv[0] === 'mcp' && !wantsPage;
// banmen ops | head のように、読み手が先に閉じた標準出力へ書くと EPIPE になる。スタックトレースを出さず静かに終わる
// （送った操作の結果は、出力の前に決まっている）。banmen mcp は mcp-server.ts が自分で閉じる
if (!runsMcp)
  process.stdout.on('error', (error: NodeJS.ErrnoException) => {
    if (error.code !== 'EPIPE') throw error;
    process.exit(process.exitCode ?? 0);
  });
if (runsMcp) {
  // SDK は banmen mcp のときだけ読む（ほかのコマンドの起動を遅くしない）
  const { runMcp } = await import('./lib/mcp-server.ts');
  process.exitCode = await runMcp(argv.slice(1), deps);
} else if (argv[0] === 'login' && !wantsPage) {
  process.exitCode = await runLogin(argv.slice(1), { ...deps, ...loginTerminal(process.env) });
  // 貼り付けを待った標準入力が開いたままだと、終わらない
  process.stdin.destroy();
} else if (argv[0] === 'logout' && !wantsPage) {
  process.exitCode = await runLogout(argv.slice(1), deps);
} else if (argv[0] === 'update' && !wantsPage) {
  process.exitCode = await runUpdate(argv.slice(1), updateDeps);
} else if (argv[0] === 'uninstall' && !wantsPage) {
  process.exitCode = await runUninstall(argv.slice(1), {
    stdout: deps.stdout,
    stderr: deps.stderr,
    installed: updateDeps.installed?.path,
    config: configPath,
    caches: [catalogDir, updateCheckPath],
  });
} else {
  process.exitCode = await withUpdateNotice(argv[0], updateDeps, () => main(argv, deps));
}
const notice = oldNameNotice(basename(process.argv0), argv[0], updateDeps);
if (notice !== undefined) deps.stderr(notice);
