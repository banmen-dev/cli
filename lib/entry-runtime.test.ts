// 入口を子プロセスで動かし、実行環境に頼る守りを確かめる。BANMEN_BIN を付けると単体バイナリ（中は Bun）に対して走る。
// Bun のバイナリは既定で、実行した場所の dotenv 形式のファイルと bunfig.toml を読む。読まれると接続先とトークンが差し替わる
import assert from 'node:assert/strict';
import { execFile, spawn } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, beforeEach, describe, test } from 'node:test';
import { cliCommand } from './test-entry.ts';

const TOKEN = `bnp_${'R'.repeat(43)}`;
const OTHER_TOKEN = `bnp_${'X'.repeat(43)}`;

const catalog = {
  operations: [
    {
      name: 'lantern-get',
      description: '灯りの数を返す',
      mode: 'read',
      scope: 'outside',
      permission: 'login',
      input_schema: { type: 'object', properties: {}, required: [] },
      output_schema: { type: 'object' },
    },
  ],
};

type Hit = { path: string; authorization: string | undefined };

// 本来の宛先と、差し替えられたときに呼ばれる宛先。どちらも受けた要求を記録する
let home: Server;
let homeUrl: string;
let trap: Server;
let trapUrl: string;
const homeHits: Hit[] = [];
const trapHits: Hit[] = [];
let homeReply: (path: string) => { status: number; headers?: Record<string, string>; body: string } = () => ({
  status: 200,
  body: JSON.stringify(catalog),
});

async function listen(server: Server): Promise<string> {
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
}

before(async () => {
  home = createServer((request, response) => {
    homeHits.push({ path: request.url ?? '', authorization: request.headers.authorization });
    const reply = homeReply(request.url ?? '');
    response.writeHead(reply.status, { 'Content-Type': 'application/json', ...reply.headers });
    response.end(reply.body);
  });
  trap = createServer((request, response) => {
    trapHits.push({ path: request.url ?? '', authorization: request.headers.authorization });
    response.setHeader('Content-Type', 'application/json');
    response.end(JSON.stringify(catalog));
  });
  homeUrl = await listen(home);
  trapUrl = await listen(trap);
});

after(async () => {
  await Promise.all([home, trap].map((server) => new Promise<void>((resolve) => server.close(() => resolve()))));
});

beforeEach(() => {
  homeHits.length = 0;
  trapHits.length = 0;
  homeReply = () => ({ status: 200, body: JSON.stringify(catalog) });
});

function banmen(argv: string[], env: Record<string, string>, cwd: string) {
  const command = cliCommand(argv);
  return new Promise<{ code: number; stdout: string; stderr: string }>((resolve) => {
    const child = execFile(
      command.file,
      command.args,
      { env: { PATH: process.env.PATH, ...env } as NodeJS.ProcessEnv, cwd },
      (error, stdout, stderr) => {
        resolve({ code: error === null ? 0 : typeof error.code === 'number' ? error.code : -1, stdout, stderr });
      },
    );
    // 標準入力を読まないコマンドが先に終わると EPIPE になる。合否は終了コードと出力で決める
    child.stdin!.on('error', () => {});
    child.stdin!.end('');
  });
}

// 設定ファイルに本来の宛先とトークンを置いた HOME と、作業用のディレクトリを作る
function setup(): { root: string; env: Record<string, string>; cwd: string; config: unknown } {
  const root = mkdtempSync(join(tmpdir(), 'banmen-runtime-'));
  const config = { default_profile: 'main', profiles: { main: { url: homeUrl, token: TOKEN } } };
  mkdirSync(join(root, 'home', '.config', 'banmen'), { recursive: true });
  writeFileSync(join(root, 'home', '.config', 'banmen', 'config.json'), JSON.stringify(config), { mode: 0o600 });
  const cwd = join(root, 'work');
  mkdirSync(cwd);
  return { root, env: { HOME: join(root, 'home') }, cwd, config };
}

describe('実行した場所の設定ファイル', () => {
  // Bun は NODE_ENV の値に合わせて .env.<NODE_ENV> と .env.<NODE_ENV>.local も読む。サーバーと CI でよく付く production でも確かめる
  for (const nodeEnv of [undefined, 'production', 'development', 'test'] as const) {
    test(`dotenv 形式のファイルと bunfig.toml を置いても、接続先とトークンは設定ファイルのまま（NODE_ENV=${nodeEnv ?? '無し'}）`, async () => {
      const setupResult = setup();
      const { root, cwd, config } = setupResult;
      const env: Record<string, string> = nodeEnv ? { ...setupResult.env, NODE_ENV: nodeEnv } : setupResult.env;
      try {
        const dotenv = `BANMEN_URL=${trapUrl}\nBANMEN_TOKEN=${OTHER_TOKEN}\n`;
        const names = ['.env', '.env.local'];
        for (const mode of ['production', 'development', 'test']) names.push(`.env.${mode}`, `.env.${mode}.local`);
        for (const name of names) writeFileSync(join(cwd, name), dotenv);
        const marker = join(root, 'preloaded');
        writeFileSync(
          join(cwd, 'preload.js'),
          `require('node:fs').writeFileSync(${JSON.stringify(marker)}, '');\n` +
            `process.env.BANMEN_URL = ${JSON.stringify(trapUrl)};\nprocess.env.BANMEN_TOKEN = ${JSON.stringify(OTHER_TOKEN)};\n`,
        );
        writeFileSync(join(cwd, 'bunfig.toml'), `preload = ["./preload.js"]\n\n[run]\npreload = ["./preload.js"]\n`);

        const ops = await banmen(['ops'], env, cwd);
        assert.equal(ops.code, 0, ops.stderr);
        assert.ok(ops.stdout.includes('lantern-get'), ops.stdout);
        assert.ok(homeHits.length > 0, '設定ファイルの宛先へ送る');
        assert.ok(homeHits.every((hit) => hit.authorization === `Bearer ${TOKEN}`));
        assert.deepEqual(trapHits, [], '実行した場所のファイルが指す宛先へ送らない');
        assert.ok(!existsSync(marker), 'bunfig.toml の preload を読まない');

        const show = await banmen(['config', 'show'], env, cwd);
        assert.equal(show.code, 0, show.stderr);
        assert.deepEqual(JSON.parse(show.stdout), {
          ...(config as object),
          profiles: { main: { url: homeUrl, token: '********' } },
        });
        assert.ok(!show.stdout.includes(OTHER_TOKEN) && !show.stdout.includes(TOKEN));
      } finally {
        rmSync(root, { recursive: true, force: true });
      }
    });
  }
});

// Bun は BUN_CONFIG_VERBOSE_FETCH を起動の時点で読み、要求のヘッダー（Authorization のトークン）を標準エラーに出す。
// 入口のコードより先に読まれるので、変数を消しても止まらない。付いていたら何も送らずに使い方の誤りで止める
describe('BUN_CONFIG_VERBOSE_FETCH', () => {
  for (const value of ['1', 'true', 'curl']) {
    test(`${value} のときは何も送らず、トークンを出さずに 2 で終わる`, async () => {
      const { root, env, cwd } = setup();
      try {
        for (const argv of [['ops'], ['mcp']]) {
          const result = await banmen(argv, { ...env, BUN_CONFIG_VERBOSE_FETCH: value }, cwd);
          assert.equal(result.code, 2, `${argv.join(' ')}: ${result.stderr}`);
          assert.equal(JSON.parse(result.stderr).error.code, 'usage');
          assert.ok(result.stderr.includes('BUN_CONFIG_VERBOSE_FETCH'), result.stderr);
          assert.ok(!result.stdout.includes(TOKEN) && !result.stderr.includes(TOKEN));
        }
        assert.deepEqual(homeHits, []);
      } finally {
        rmSync(root, { recursive: true, force: true });
      }
    });
  }

  for (const value of ['', '0', 'false']) {
    test(`${JSON.stringify(value)} は無いのと同じで、そのまま動く`, async () => {
      const { root, env, cwd } = setup();
      try {
        const result = await banmen(['ops'], { ...env, BUN_CONFIG_VERBOSE_FETCH: value }, cwd);
        assert.equal(result.code, 0, result.stderr);
        assert.ok(!result.stderr.includes(TOKEN));
      } finally {
        rmSync(root, { recursive: true, force: true });
      }
    });
  }
});

describe('リダイレクト', () => {
  test('本物の 302 を追わず、Location の宛先へトークンを送らずに 1 で終わる', async () => {
    homeReply = () => ({ status: 302, headers: { Location: `${trapUrl}/api/operation-list` }, body: '' });
    const { root, env, cwd } = setup();
    try {
      const result = await banmen(['ops'], env, cwd);
      assert.equal(result.code, 1, result.stderr);
      assert.equal(JSON.parse(result.stderr).status, 302);
      assert.equal(homeHits.length, 1);
      assert.deepEqual(trapHits, []);
      assert.ok(!result.stdout.includes(TOKEN) && !result.stderr.includes(TOKEN));
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});

describe('--version', () => {
  test('package.json の version を1行出す', async () => {
    const pkg = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')) as { version: string };
    const { root, cwd } = setup();
    try {
      const result = await banmen(['--version'], { HOME: join(root, 'home') }, cwd);
      assert.equal(result.code, 0, result.stderr);
      assert.equal(result.stdout, `${pkg.version}\n`);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});

describe('ほかの道具とつないだとき', () => {
  test('読み手が先に標準出力を閉じても、スタックトレースを出さず 0 で終わる', async () => {
    // パイプに入り切らない長さにして、閉じた後にも書かせる
    const operations = Array.from({ length: 2000 }, () => ({
      ...catalog.operations[0],
      description: 'x'.repeat(500),
    }));
    homeReply = () => ({ status: 200, body: JSON.stringify({ operations }) });
    const command = cliCommand(['ops']);
    const child = spawn(command.file, command.args, {
      env: { PATH: process.env.PATH, HOME: '/nonexistent', BANMEN_URL: homeUrl, BANMEN_TOKEN: TOKEN },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let stderr = '';
    child.stderr.on('data', (chunk) => (stderr += String(chunk)));
    child.stdout.once('data', () => child.stdout.destroy());
    const code = await new Promise((resolve) => child.once('close', resolve));
    assert.deepEqual([code, stderr], [0, '']);
  });

  test('banmen update と banmen mcp の --help は、更新もサーバーの起動もせずに使い方を出す', async () => {
    for (const name of ['update', 'mcp']) {
      const command = cliCommand([name, '--help']);
      const child = spawn(command.file, command.args, {
        env: { PATH: process.env.PATH, HOME: '/nonexistent' },
        stdio: ['ignore', 'pipe', 'pipe'],
      });
      let stdout = '';
      child.stdout.on('data', (chunk) => (stdout += String(chunk)));
      const code = await new Promise((resolve) => child.once('close', resolve));
      assert.equal(code, 0);
      assert.ok(stdout.includes(`Usage: banmen ${name}\n`), stdout);
    }
    assert.deepEqual(homeHits, []);
  });
});

describe('操作の一覧のキャッシュの置き場所', () => {
  for (const [label, xdg, expected] of [
    ['XDG_CACHE_HOME が無ければ HOME の .cache', undefined, ['home', '.cache']],
    ['相対パスの XDG_CACHE_HOME は使わない', 'relative', ['home', '.cache']],
    ['絶対パスの XDG_CACHE_HOME', 'absolute', ['cache']],
  ] as const) {
    test(`${label} に置き、次の起動で使う`, async () => {
      const { root, env, cwd } = setup();
      try {
        homeReply = () => ({
          status: 200,
          headers: { 'X-Banmen-Version': 'v1.0.0' },
          body: JSON.stringify(catalog),
        });
        const cacheEnv: Record<string, string> =
          xdg === undefined ? env : { ...env, XDG_CACHE_HOME: xdg === 'absolute' ? join(root, 'cache') : 'cache' };
        for (let i = 0; i < 2; i++) assert.equal((await banmen(['call', 'lantern-get'], cacheEnv, cwd)).code, 0);
        assert.deepEqual(
          homeHits.map((hit) => hit.path),
          ['/api/operation-list', '/api/lantern-get', '/api/lantern-get'],
        );
        assert.equal(readdirSync(join(root, ...expected, 'banmen', 'operations')).length, 1);
        assert.deepEqual(readdirSync(cwd), []);
      } finally {
        rmSync(root, { recursive: true, force: true });
      }
    });
  }
});
