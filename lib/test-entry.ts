// 子プロセスで banmen を起動するテストの起動口。BANMEN_BIN に単体バイナリのパスがあればそれを、無ければ Node で banmen.ts を起動する。
// 同じテストを、ソースと Release に置くバイナリ（中の実行環境は Bun）の両方に対して走らせるため
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ENTRY = fileURLToPath(new URL('../banmen.ts', import.meta.url));

// テストは子プロセスの cwd を一時ディレクトリに変えるので、相対パスはここで絶対パスにする
const binary = process.env.BANMEN_BIN ? resolve(process.env.BANMEN_BIN) : undefined;

export function cliCommand(args: string[]): { file: string; args: string[] } {
  return binary ? { file: binary, args } : { file: process.execPath, args: [ENTRY, ...args] };
}
