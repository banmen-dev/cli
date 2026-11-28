// 入口を子プロセスで動かし、実行環境に頼る守りを確かめる。BOP_BIN を付けると単体バイナリ（中は Bun）に対して走る。
// Bun のバイナリは既定で、実行した場所の dotenv 形式のファイルと bunfig.toml を読む。読まれると接続先とトークンが差し替わる
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, beforeEach, describe, test } from 'node:test';
import { bopCommand } from './test-entry.ts';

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

function bop(argv: string[], env: Record<string, string>, cwd: string) {
  const command = bopCommand(argv);
  return new Promise<{ code: number; stdout: string; stderr: string }>((resolve) => {
    const child = execFile(
      command.file,
      command.args,
      { env: { PATH: process.env.PATH, ...env } as NodeJS.ProcessEnv, cwd },
      (error, stdout, stderr) => {
        resolve({ code: error === null ? 0 : typeof error.code === 'number' ? error.code : -1, stdout, stderr });
      },
    );
    child.stdin!.end('');
  });
}

// 設定ファイルに本来の宛先とトークンを置いた HOME と、作業用のディレクトリを作る
function setup(): { root: string; env: Record<string, string>; cwd: string; config: unknown } {
  const root = mkdtempSync(join(tmpdir(), 'bop-runtime-'));
  const config = { default_profile: 'main', profiles: { main: { url: homeUrl, token: TOKEN } } };
  mkdirSync(join(root, 'home', '.config', 'banmen'), { recursive: true });
  writeFileSync(join(root, 'home', '.config', 'banmen', 'config.json'), JSON.stringify(config), { mode: 0o600 });
  const cwd = join(root, 'work');
  mkdirSync(cwd);
  return { root, env: { HOME: join(root, 'home') }, cwd, config };
}

describe('実行した場所の設定ファイル', () => {
  test('dotenv 形式のファイルと bunfig.toml を置いても、接続先とトークンは設定ファイルのまま', async () => {
    const { root, env, cwd, config } = setup();
    try {
      const dotenv = `BANMEN_URL=${trapUrl}\nBANMEN_TOKEN=${OTHER_TOKEN}\n`;
      // Bun が既定で読む名前（NODE_ENV ごとの名前を含む）をすべて置く
      for (const name of ['.env', '.env.local', '.env.production', '.env.production.local', '.env.development']) {
        writeFileSync(join(cwd, name), dotenv);
      }
      const marker = join(root, 'preloaded');
      writeFileSync(
        join(cwd, 'preload.js'),
        `require('node:fs').writeFileSync(${JSON.stringify(marker)}, '');\n` +
          `process.env.BANMEN_URL = ${JSON.stringify(trapUrl)};\nprocess.env.BANMEN_TOKEN = ${JSON.stringify(OTHER_TOKEN)};\n`,
      );
      writeFileSync(join(cwd, 'bunfig.toml'), `preload = ["./preload.js"]\n\n[run]\npreload = ["./preload.js"]\n`);

      const ops = await bop(['ops'], env, cwd);
      assert.equal(ops.code, 0, ops.stderr);
      assert.ok(ops.stdout.includes('lantern-get'), ops.stdout);
      assert.ok(homeHits.length > 0, '設定ファイルの宛先へ送る');
      assert.ok(homeHits.every((hit) => hit.authorization === `Bearer ${TOKEN}`));
      assert.deepEqual(trapHits, [], '実行した場所のファイルが指す宛先へ送らない');
      assert.ok(!existsSync(marker), 'bunfig.toml の preload を読まない');

      const show = await bop(['config', 'show'], env, cwd);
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
});

describe('リダイレクト', () => {
  test('本物の 302 を追わず、Location の宛先へトークンを送らずに 1 で終わる', async () => {
    homeReply = () => ({ status: 302, headers: { Location: `${trapUrl}/api/operation-list` }, body: '' });
    const { root, env, cwd } = setup();
    try {
      const result = await bop(['ops'], env, cwd);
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
      const result = await bop(['--version'], { HOME: join(root, 'home') }, cwd);
      assert.equal(result.code, 0, result.stderr);
      assert.equal(result.stdout, `${pkg.version}\n`);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});
