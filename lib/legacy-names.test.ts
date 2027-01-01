// 名前を改める前の旧名（pnpm sg、SG_* の環境変数）は banmen では効かないことを確かめる。
// banmen は新しいコマンドで、旧名で使っている人がいない。旧名の注意も出さない
import assert from 'node:assert/strict';
import { constants } from 'node:fs';
import { access, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { describe, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { DEFAULT_URL, main, type CliDeps, type Config } from './main.ts';
import { runMcp } from './mcp-server.ts';

const URL_NEW = 'https://aoba.guild.example';
const URL_OLD = 'https://kaede.guild.example';
const TOKEN_NEW = `bnp_${'N'.repeat(43)}`;
const TOKEN_OLD = `bnp_${'O'.repeat(43)}`;
const LEGACY_PAIR = { SG_URL: URL_OLD, SG_TOKEN: TOKEN_OLD };

const operationOf = (name: string, scope: string, properties: Record<string, unknown> = {}) => ({
  name,
  description: name,
  mode: 'read',
  scope,
  permission: 'login',
  input_schema: { type: 'object', properties, required: [] },
  output_schema: { type: 'object', properties: {}, required: [] },
});

const catalog = {
  operations: [
    operationOf('lantern-ws', 'space', { space_id: { type: 'string' } }),
    operationOf('lantern-org', 'team'),
    operationOf('lantern-me', 'outside'),
  ],
};

type Call = { url: string; authorization: string; body: unknown };

function world(env: Record<string, string>, config?: Config) {
  const calls: Call[] = [];
  let stdout = '';
  let stderr = '';
  const deps: CliDeps = {
    fetch: (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      calls.push({
        url,
        authorization: new Headers(init?.headers).get('authorization') ?? '',
        body: JSON.parse(String(init?.body ?? 'null')),
      });
      if (new URL(url).pathname === '/api/operation-list') return Response.json(catalog);
      return Response.json({ ok: true });
    }) as typeof fetch,
    env,
    stdout: (text) => {
      stdout += text;
    },
    stderr: (text) => {
      stderr += text;
    },
    readStdin: async () => '',
    config: { read: async () => config, write: async () => {} },
  };
  return { deps, calls, output: () => ({ stdout, stderr }) };
}

async function run(argv: string[], env: Record<string, string>, config?: Config) {
  const w = world(env, config);
  const code = await main(argv, w.deps);
  return { code, calls: w.calls, ...w.output() };
}

const lines = (text: string) => text.split('\n').filter((line) => line !== '');
const usageMessageOf = (stderr: string) => {
  assert.equal(lines(stderr).length, 1, '標準エラーは誤りの JSON の1行だけ（旧名の注意を出さない）');
  const parsed = JSON.parse(stderr) as { error: { code: string; message: string } };
  assert.equal(parsed.error.code, 'usage');
  return parsed.error.message;
};

describe('SG_URL と SG_TOKEN', () => {
  test('SG_URL と SG_TOKEN だけでは使わず、トークンが無い使い方の誤りで、どこにも送らない', async () => {
    const result = await run(['ops'], LEGACY_PAIR);
    assert.equal(result.code, 2);
    assert.equal(result.stdout, '');
    assert.equal(usageMessageOf(result.stderr), 'a token is required (run "banmen login")');
    assert.deepEqual(result.calls, []);
    assert.ok(!result.stderr.includes(TOKEN_OLD));
  });

  test('BANMEN_TOKEN だけと SG_* の組なら、SG_URL ではなく既定の URL へ BANMEN_TOKEN を送る', async () => {
    const result = await run(['ops'], { ...LEGACY_PAIR, BANMEN_TOKEN: TOKEN_NEW });
    assert.equal(result.code, 0, result.stderr);
    assert.equal(result.stderr, '');
    assert.deepEqual(
      result.calls.map((call) => [call.url, call.authorization]),
      [[`${DEFAULT_URL}/api/operation-list`, `Bearer ${TOKEN_NEW}`]],
    );
  });

  test('BANMEN_URL だけと SG_TOKEN の組は、SG_TOKEN で補わず使い方の誤り', async () => {
    const result = await run(['ops'], { BANMEN_URL: URL_NEW, SG_TOKEN: TOKEN_OLD });
    assert.equal(result.code, 2);
    assert.equal(usageMessageOf(result.stderr), 'set both BANMEN_URL and BANMEN_TOKEN');
    assert.deepEqual(result.calls, []);
  });
});

describe('SG_ORG、SG_WORKSPACE、SG_PROFILE', () => {
  const pair = { BANMEN_URL: URL_NEW, BANMEN_TOKEN: TOKEN_NEW };

  test('SG_ORG はチームにならない', async () => {
    const result = await run(['call', 'lantern-org'], { ...pair, SG_ORG: 'kaede' });
    assert.equal(result.code, 2);
    assert.equal(usageMessageOf(result.stderr), 'team is required');
    assert.ok(result.calls.every((call) => !call.url.includes('/kaede/')));
  });

  test('SG_WORKSPACE はスペースにならない', async () => {
    const result = await run(['call', 'lantern-ws'], { ...pair, BANMEN_TEAM: 'aoba', SG_WORKSPACE: 'ws-old' });
    assert.equal(result.code, 2);
    assert.equal(usageMessageOf(result.stderr), 'space is required');
  });

  test('SG_PROFILE は接続先を選ばない', async () => {
    const config: Config = {
      profiles: { main: { url: URL_NEW, token: TOKEN_NEW }, sub: { url: URL_OLD, token: TOKEN_OLD } },
    };
    const result = await run(['call', 'lantern-me'], { SG_PROFILE: 'sub' }, config);
    assert.equal(result.code, 0, result.stderr);
    assert.equal(result.stderr, '');
    assert.ok(
      result.calls.every((call) => call.url.startsWith(URL_NEW) && call.authorization === `Bearer ${TOKEN_NEW}`),
    );
  });
});

describe('旧名の注意', () => {
  test('pnpm sg として起動されても（npm_lifecycle_event が sg）、注意を出さない', async () => {
    const result = await run(['ops'], { BANMEN_URL: URL_NEW, BANMEN_TOKEN: TOKEN_NEW, npm_lifecycle_event: 'sg' });
    assert.equal(result.code, 0);
    assert.equal(result.stderr, '');
  });

  test('banmen mcp も SG_URL と SG_TOKEN を使わず、標準出力は空で、誤りの1行だけを出して 2', async () => {
    const w = world(LEGACY_PAIR);
    const [, serverSide] = InMemoryTransport.createLinkedPair();
    const code = await runMcp([], w.deps, serverSide);
    const { stdout, stderr } = w.output();
    assert.equal(code, 2);
    assert.equal(stdout, '');
    assert.equal(usageMessageOf(stderr), 'a token is required (run "banmen login")');
    assert.deepEqual(w.calls, []);
  });
});

describe('入口の名前', () => {
  const root = fileURLToPath(new URL('../', import.meta.url));

  test('コマンドは banmen だけで、前の名前の入口（bop、sg）は無い', async () => {
    const pkg = JSON.parse(await readFile(join(root, 'package.json'), 'utf8')) as {
      bin: Record<string, string>;
      scripts: Record<string, string>;
    };
    assert.deepEqual(pkg.bin, { banmen: './banmen.ts' });
    assert.equal(pkg.scripts.banmen, 'node banmen.ts');
    assert.equal(pkg.scripts.sg, undefined);
    assert.equal(pkg.scripts.bop, undefined);
    // bin が直に指すので、実行の権限が無いと banmen として起動できない
    await access(join(root, 'banmen.ts'), constants.X_OK);
    await assert.rejects(access(join(root, 'bop.ts')));
    await assert.rejects(access(join(root, 'sg.ts')));
  });
});
