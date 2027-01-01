// banmen login を入口から通す。偽の xdg-open と open が、ブラウザの代わりに許可して 127.0.0.1 へ戻る。
// BANMEN_BIN を付けると単体バイナリに対して走る
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';
import { after, before, beforeEach, test } from 'node:test';
import { cliCommand } from './test-entry.ts';

const CODE = `bml_${'E'.repeat(43)}`;
const TOKEN = `bnp_${'E'.repeat(43)}`;

let dir: string;
let server: Server;
let url: string;
let live: boolean;
const verifiers: string[] = [];

before(async () => {
  dir = mkdtempSync(join(tmpdir(), 'banmen-login-'));
  // 開かれた URL を残し、画面の代わりに許可の返事を持っていく
  const browser = `#!${process.execPath}
const { writeFileSync } = require('node:fs');
const page = process.argv[2];
writeFileSync(${JSON.stringify(join(dir, 'page'))}, page);
const request = new URLSearchParams(page.split('#')[1]);
const query = new URLSearchParams({ code: ${JSON.stringify(CODE)}, state: request.get('state') });
fetch('http://127.0.0.1:' + request.get('port') + '/callback?' + query, { redirect: 'manual' });
`;
  for (const name of ['xdg-open', 'open']) writeFileSync(join(dir, name), browser, { mode: 0o755 });
  server = createServer(async (request, response) => {
    let text = '';
    for await (const chunk of request) text += String(chunk);
    const reply = (status: number, body: unknown) => {
      response.writeHead(status, { 'Content-Type': 'application/json' });
      response.end(JSON.stringify(body));
    };
    const body = JSON.parse(text) as { code?: string; code_verifier?: string };
    const mine = request.headers.authorization === `Bearer ${TOKEN}`;
    if (request.url === '/api/cli-token-revoke') {
      if (mine) live = false;
      return reply(200, {});
    }
    if (request.url === '/api/operation-list')
      return live && mine ? reply(200, { operations: [] }) : reply(401, { error: { code: 'unauthenticated' } });
    if (body.code !== CODE) return reply(400, { error: { code: 'invalid_input' } });
    verifiers.push(body.code_verifier!);
    live = true;
    reply(200, { token: TOKEN, name: 'x', scope: 'write', expires_at: '2027-03-31T03:00:00.000Z' });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
after(() => {
  server.close();
  rmSync(dir, { recursive: true, force: true });
});
beforeEach(() => {
  live = false;
  verifiers.length = 0;
});

function banmen(args: string[], stdin?: string) {
  const command = cliCommand(args);
  return new Promise<{ code: number | null; stdout: string; stderr: string }>((resolve, reject) => {
    const child = spawn(command.file, command.args, {
      cwd: dir,
      env: { PATH: `${dir}${delimiter}${process.env.PATH}`, HOME: dir, XDG_CONFIG_HOME: dir },
      timeout: 20_000,
    });
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (chunk) => (stdout += String(chunk)));
    child.stderr.on('data', (chunk) => (stderr += String(chunk)));
    child.on('error', reject);
    child.on('close', (code) => resolve({ code, stdout, stderr }));
    // 貼った後も標準入力を開いたままにし、それでも終わることを見る
    if (stdin !== undefined) child.stdin.write(stdin);
  });
}

test('ブラウザで許可してログインし、呼び出し、ログアウトまで通る', async () => {
  assert.equal((await banmen(['config', 'set', 'url', url])).code, 0);
  const login = await banmen(['login']);
  assert.equal(login.code, 0, login.stderr);
  assert.equal(login.stdout, 'Logged in (profile main, read and write, expires 2027-03-31)\n');
  const page = readFileSync(join(dir, 'page'), 'utf8');
  assert.ok(page.startsWith(`${url}/connect/cli#`), page);
  assert.equal(
    createHash('sha256').update(verifiers[0]!).digest('base64url'),
    new URLSearchParams(page.split('#')[1]).get('code_challenge'),
  );
  assert.equal(statSync(join(dir, 'banmen', 'config.json')).mode & 0o777, 0o600);
  assert.equal((await banmen(['ops'])).code, 0);

  const logout = await banmen(['logout']);
  assert.deepEqual([logout.code, logout.stdout, live], [0, 'Logged out (profile main)\n', false]);
  assert.match((await banmen(['ops'])).stderr, /a token is required \(run \\"banmen login\\"\)/);
});

test('ブラウザを開くコマンドが終わらなくても、許可が届いたらすぐ終わる', async () => {
  await banmen(['config', 'set', 'url', url, '--profile', 'slow']);
  const opener = readFileSync(join(dir, 'xdg-open'), 'utf8');
  try {
    for (const name of ['xdg-open', 'open'])
      writeFileSync(join(dir, name), `${opener}setTimeout(() => {}, 8_000);\n`, { mode: 0o755 });
    const startedAt = Date.now();
    const login = await banmen(['login', '--profile', 'slow']);
    assert.equal(login.code, 0, login.stderr);
    assert.ok(Date.now() - startedAt < 2_800, `${Date.now() - startedAt} ms`);
  } finally {
    for (const name of ['xdg-open', 'open']) writeFileSync(join(dir, name), opener, { mode: 0o755 });
  }
});

test('--no-browser は、標準入力のコードでログインし、開いたままの標準入力を待たずに終わる', async () => {
  await banmen(['config', 'set', 'url', url, '--profile', 'pasted']);
  const login = await banmen(['login', '--no-browser', '--profile', 'pasted'], `${CODE}\n`);
  assert.equal(login.code, 0, login.stderr);
  assert.match(login.stderr, /^Open this page in any browser: .*\nPaste the code: $/);
  assert.ok(!(login.stdout + login.stderr).includes(CODE));
});
