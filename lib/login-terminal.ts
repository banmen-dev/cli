// banmen login が端末に触れる所。ブラウザを開く、127.0.0.1 で返事を待つ、貼り付けたコードを読む
import { spawn, type ChildProcess } from 'node:child_process';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { hostname } from 'node:os';
import type { LoginDeps } from './login.ts';

type Env = Record<string, string | undefined>;

// 開くコマンドが終わらない（ブラウザがそのまま動く）環境では、この時間で開けたとみなす
const OPEN_TIMEOUT_MS = 3_000;
// ブラウザは、使わないつなぎを先に張っておくことがある。応答を送り切る間だけ待って閉じる
const CLOSE_DELAY_MS = 500;

// シェルを通さず、URL を1つの引数で渡す。WSL では Windows の既定のブラウザを開く
function openersOf(env: Env): [file: string, ...args: string[]][] {
  if (process.platform === 'darwin') return [['open']];
  if (env.WSL_DISTRO_NAME) return [['wslview'], ['rundll32.exe', 'url.dll,FileProtocolHandler'], ['xdg-open']];
  return [['xdg-open']];
}

const opens = (file: string, args: string[]) =>
  new Promise<boolean>((resolve) => {
    // 起動できないファイルで、Bun の spawn は error を出さずに投げる
    let child: ChildProcess;
    try {
      child = spawn(file, args, { stdio: 'ignore', detached: true });
    } catch {
      resolve(false);
      return;
    }
    // ログインが先に終わったら、この時間を待たずに banmen を終える
    const timer = setTimeout(() => resolve(true), OPEN_TIMEOUT_MS).unref();
    const finish = (opened: boolean) => {
      clearTimeout(timer);
      resolve(opened);
    };
    child.on('error', () => finish(false));
    child.on('exit', (code) => finish(code === 0));
    child.unref();
  });

async function openBrowser(url: string, env: Env): Promise<boolean> {
  for (const [file, ...args] of openersOf(env)) if (await opens(file, [...args, url])) return true;
  return false;
}

const listen: LoginDeps['listen'] = (answer) =>
  new Promise((resolve) => {
    // 閉じた後に届き終わった要求にも答えるので、ポートは待ち始めたときに控える
    let port: number | undefined;
    const server = createServer((request, response) => {
      // 別の名前で 127.0.0.1 を引かせたページからの要求は受けない
      const { status, location } =
        request.method === 'GET' && request.headers.host === `127.0.0.1:${port}`
          ? answer(request.url ?? '')
          : { status: 400, location: undefined };
      response.writeHead(status, {
        'Cache-Control': 'no-store',
        'Referrer-Policy': 'no-referrer',
        Connection: 'close',
        ...(location === undefined ? {} : { Location: location }),
      });
      response.end();
    });
    server.on('error', () => resolve(undefined));
    server.listen(0, '127.0.0.1', () => {
      port = (server.address() as AddressInfo).port;
      resolve({
        port,
        close: () => {
          server.close();
          setTimeout(() => server.closeAllConnections(), CLOSE_DELAY_MS).unref();
        },
      });
    });
  });

async function* linesOf(input: AsyncIterable<Uint8Array | string>): AsyncGenerator<string, undefined> {
  const decoder = new TextDecoder();
  let rest = '';
  for await (const chunk of input) {
    rest += typeof chunk === 'string' ? chunk : decoder.decode(chunk, { stream: true });
    const lines = rest.split('\n');
    rest = lines.pop()!;
    yield* lines;
  }
  if (rest !== '') yield rest;
}

export function loginTerminal(env: Env): Pick<LoginDeps, 'openBrowser' | 'listen' | 'readLine' | 'device' | 'remote'> {
  let lines: AsyncGenerator<string, undefined> | undefined;
  return {
    openBrowser: (url) => openBrowser(url, env),
    listen,
    readLine: async () => (await (lines ??= linesOf(process.stdin)).next()).value,
    device: hostname().replace(/\.local$/, '') || undefined,
    remote: Boolean(env.SSH_CONNECTION || env.SSH_TTY),
  };
}
