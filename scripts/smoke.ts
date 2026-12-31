// 渡したコマンドを banmen として、--version、licenses、ops、mcp の tools/list を手元の小さなサーバーに対して確かめる。
// リリースのワークフローが、Node の無いコンテナの中のバイナリを確かめるのに使う。BANMEN_URL と BANMEN_TOKEN は環境変数で子に渡す。
// 使い方: node scripts/smoke.ts -- <コマンド> [引数...]（例 -- docker run --rm -i --network host -e BANMEN_URL -e BANMEN_TOKEN <イメージ> /banmen）
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';

const separator = process.argv.indexOf('--');
const [file, ...prefix] = separator === -1 ? [] : process.argv.slice(separator + 1);
if (!file) throw new Error('使い方: node scripts/smoke.ts -- <コマンド> [引数...]');

const pkg = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')) as { version: string };
const TOKEN = `bnp_${'S'.repeat(43)}`;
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

const server = createServer((request, response) => {
  response.setHeader('Content-Type', 'application/json');
  if (request.url !== '/api/operation-list' || request.headers.authorization !== `Bearer ${TOKEN}`) {
    response.statusCode = 404;
    return response.end(JSON.stringify({ error: { code: 'not_found' } }));
  }
  response.end(JSON.stringify(catalog));
});
await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
const env = {
  ...process.env,
  BANMEN_URL: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
  BANMEN_TOKEN: TOKEN,
};

function run(args: string[], input = ''): Promise<{ code: number | null; stdout: string; stderr: string }> {
  return new Promise((resolve, reject) => {
    const child = spawn(file!, [...prefix, ...args], { env });
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (chunk) => (stdout += chunk));
    child.stderr.on('data', (chunk) => (stderr += chunk));
    const timer = setTimeout(() => {
      child.kill();
      reject(new Error(`${args.join(' ')} が終わらない`));
    }, 60_000);
    child.on('error', reject);
    // 入力を読まずに終わる子（--version、ops）では、書き込みが EPIPE になりうる。結果は終了コードと出力で見る
    child.stdin.on('error', () => {});
    child.on('close', (code) => {
      clearTimeout(timer);
      resolve({ code, stdout, stderr });
    });
    child.stdin.end(input);
  });
}

try {
  const version = await run(['--version']);
  assert.equal(version.code, 0, version.stderr);
  assert.equal(version.stdout, `${pkg.version}\n`);

  const licenses = await run(['licenses']);
  assert.equal(licenses.code, 0, licenses.stderr);
  // 途中で切れた表記や、差し替えの案内が欠けた表記を通さない
  for (const part of ['LGPL-2 licensed', '## JavaScriptCore と WebKit を差し替えて作り直す'])
    assert.ok(licenses.stdout.includes(part), part);
  assert.ok(licenses.stdout.endsWith('\n'));

  const ops = await run(['ops']);
  assert.equal(ops.code, 0, ops.stderr);
  assert.ok(ops.stdout.includes('lantern-get'), ops.stdout);

  const messages = [
    {
      jsonrpc: '2.0',
      id: 1,
      method: 'initialize',
      params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'smoke', version: '0' } },
    },
    { jsonrpc: '2.0', method: 'notifications/initialized' },
    { jsonrpc: '2.0', id: 2, method: 'tools/list' },
  ];
  const mcp = await run(['mcp'], messages.map((message) => JSON.stringify(message) + '\n').join(''));
  assert.equal(mcp.code, 0, mcp.stderr);
  const list = mcp.stdout
    .trim()
    .split('\n')
    .map((line) => JSON.parse(line) as { id?: number; result?: { tools: { name: string }[] } })
    .find((message) => message.id === 2);
  assert.deepEqual(
    list?.result?.tools.map((tool) => tool.name),
    ['lantern-get'],
  );
  for (const result of [version, licenses, ops, mcp])
    assert.ok(!result.stdout.includes(TOKEN) && !result.stderr.includes(TOKEN));
  process.stdout.write(`smoke: ${pkg.version} の --version、licenses、ops、mcp の tools/list を確かめた\n`);
} finally {
  server.close();
}
