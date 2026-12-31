// banmen update とお知らせのうち、ファイルとプロセスに触れる所
import type { InstallResult, UpdateDeps } from './update.ts';
import { execFile } from 'node:child_process';
import { realpathSync } from 'node:fs';
import { mkdir, stat, writeFile } from 'node:fs/promises';
import { basename, dirname } from 'node:path';

export const CHECK_INTERVAL_MS = 24 * 60 * 60 * 1000;

// install.sh は、置き場所のディレクトリの banmen という名前のファイルを置き換える。実行中のファイルがその名前のときだけ更新できる。
// Node で動かしたとき（実行中のファイルは node）と、手元で作った dist/banmen-linux-x64 などは外れる
export function installedBinary(
  execPath: string,
  env: Record<string, string | undefined>,
): UpdateDeps['installed'] | undefined {
  let path: string;
  try {
    // 別の場所のシンボリックリンクから呼ばれても、リンクではなく実体を置き換える
    path = realpathSync(execPath);
  } catch {
    return undefined;
  }
  if (basename(path) !== 'banmen') return undefined;
  return { path, install: (script, version) => runInstaller(path, script, version, env) };
}

function run(file: string, args: string[], env: NodeJS.ProcessEnv) {
  return new Promise<{ ok: boolean; stdout: string; stderr: string }>((resolve) => {
    const child = execFile(file, args, { env }, (error, stdout, stderr) =>
      resolve({ ok: error === null, stdout, stderr: stderr || (error?.message ?? '') }),
    );
    // 標準入力を読まずに終わる子では EPIPE になりうる。結果は終了コードで見る
    child.stdin?.on('error', () => {});
    child.stdin?.end();
  });
}

// 照合、起動の確かめ、置き換えは install.sh が受け持つ（失敗したら前の banmen を残す）
async function runInstaller(
  path: string,
  script: string,
  version: string | undefined,
  parentEnv: Record<string, string | undefined>,
): Promise<InstallResult> {
  // LC_ALL: 誤りの文は英語で出す決まりなので、mkdir や curl の文も英語にする
  const env: NodeJS.ProcessEnv = { ...parentEnv, LC_ALL: 'C', BANMEN_INSTALL_DIR: dirname(path) };
  // 入れるのに要らないトークンを、子のプロセスに渡さない
  delete env.BANMEN_TOKEN;
  // 前の名前の環境変数が残っていても、渡した値だけに従わせる
  delete env.BOP_INSTALL_DIR;
  delete env.BOP_VERSION;
  if (version === undefined) delete env.BANMEN_VERSION;
  else env.BANMEN_VERSION = version;
  const installed = await run('sh', ['-c', script], env);
  if (!installed.ok) return { ok: false, reason: reasonOf(installed.stderr) };
  const actual = await run(path, ['--version'], env);
  if (!actual.ok) return { ok: false, reason: 'the new banmen was placed but cannot run' };
  return { ok: true, version: actual.stdout.trim() };
}

// 理由は最後の行にある。BANMEN_DOWNLOAD_URL に認証情報が入りうるので、URL は伏せる
function reasonOf(stderr: string): string {
  const last = stderr.trim().split('\n').at(-1) ?? '';
  return last.replace(/\b(?:https?|file):[^\s)]+/g, '<url>') || 'install.sh failed';
}

// 前に確かめた日時を、空に近いファイルの更新日時で持つ
export async function claimCheck(path: string): Promise<boolean> {
  const age = await stat(path).then(
    (found) => Date.now() - found.mtimeMs,
    () => undefined,
  );
  // 時計が戻って更新日時が先になったものは、期限切れと同じに扱う
  if (age !== undefined && Math.abs(age) < CHECK_INTERVAL_MS) return false;
  await mkdir(dirname(path), { recursive: true, mode: 0o700 });
  await writeFile(path, 'checked\n', { mode: 0o600 });
  return true;
}
