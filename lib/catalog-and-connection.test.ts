// 知らない範囲（scope）の操作を飛ばす一覧の読み方、既定の接続先とトークンの組の決まり、MCP のバージョンを確かめる
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { describe, test } from 'node:test';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { main, UNLISTED_OPERATION, type CliDeps, type Config } from './main.ts';
import { runMcp } from './mcp-server.ts';

// 本番の宛先。実装の定数を import せず文字列で固定する（宛先が変わればここで落とす）
const PRODUCTION = 'https://banmen.ucan-lab.workers.dev';
const URL_LOCAL = 'http://localhost:5173';
const TOKEN_READ = `bnp_${'R'.repeat(43)}`;
const TOKEN_WRITE = `bnp_${'W'.repeat(43)}`;

const operationOf = (name: string, scope: string) => ({
  name,
  description: name,
  mode: 'read',
  scope,
  permission: 'login',
  input_schema: { type: 'object', properties: {}, required: [] },
  output_schema: { type: 'object', properties: {}, required: [] },
});

// 配布した banmen が知らない範囲（galaxy）の操作が混ざった一覧
const catalog = { operations: [operationOf('lantern-me', 'outside'), operationOf('nebula-scan', 'galaxy')] };

type Call = { url: string; authorization: string };

function world(env: Record<string, string>, config?: Config, body: unknown = catalog) {
  const calls: Call[] = [];
  let stdout = '';
  let stderr = '';
  const deps: CliDeps = {
    fetch: (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      calls.push({ url, authorization: new Headers(init?.headers).get('authorization') ?? '' });
      if (new URL(url).pathname === '/api/operation-list') return Response.json(body);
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

async function run(argv: string[], env: Record<string, string>, config?: Config, body?: unknown) {
  const w = world(env, config, body);
  const code = await main(argv, w.deps);
  return { code, calls: w.calls, ...w.output() };
}

const usageMessageOf = (stderr: string) => {
  const parsed = JSON.parse(stderr) as { error: { code: string; message: string } };
  assert.equal(parsed.error.code, 'usage');
  return parsed.error.message;
};

const local = { BANMEN_URL: URL_LOCAL, BANMEN_TOKEN: TOKEN_READ };

describe('知らない範囲の操作が混ざった一覧', () => {
  test('banmen ops は知らない範囲の操作を除いて、残りを出す', async () => {
    const result = await run(['ops'], local);
    assert.equal(result.code, 0, result.stderr);
    const names = (JSON.parse(result.stdout) as { operations: { name: string }[] }).operations.map((op) => op.name);
    assert.deepEqual(names, ['lantern-me']);
  });

  test('知っている操作は banmen call で呼べる', async () => {
    const result = await run(['call', 'lantern-me'], local);
    assert.equal(result.code, 0, result.stderr);
    assert.equal(result.calls.at(-1)?.url, `${URL_LOCAL}/api/lantern-me`);
  });

  test('飛ばした操作は、call でも ops <操作名> でも一覧に無い操作と同じ使い方の誤りで、送らない', async () => {
    for (const argv of [
      ['call', 'nebula-scan'],
      ['ops', 'nebula-scan'],
    ]) {
      const result = await run(argv, local);
      assert.equal(result.code, 2, argv.join(' '));
      assert.equal(usageMessageOf(result.stderr), UNLISTED_OPERATION);
      assert.ok(result.calls.every((call) => !call.url.includes('nebula-scan')));
    }
  });

  test('範囲が文字列でない項目や名前の無い項目は、今までどおり一覧全体を不正にする', async () => {
    for (const broken of [
      { name: 'x', scope: 3, input_schema: {} },
      { scope: 'outside', input_schema: {} },
    ]) {
      const result = await run(['ops'], local, undefined, {
        operations: [operationOf('lantern-me', 'outside'), broken],
      });
      assert.equal(result.code, 1);
      assert.equal((JSON.parse(result.stderr) as { error: { code: string } }).error.code, 'invalid_response');
    }
  });

  test('banmen mcp の tools/list も知らない範囲の操作を出さず、呼ぶと isError', async () => {
    const w = world(local);
    const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
    const running = runMcp([], w.deps, serverSide);
    const client = new Client({ name: 'catalog-test', version: '0.0.0' });
    await client.connect(clientSide);
    assert.deepEqual(
      (await client.listTools()).tools.map((tool) => tool.name),
      ['lantern-me'],
    );
    const result = await client.callTool({ name: 'nebula-scan', arguments: {} });
    assert.equal(result.isError, true);
    assert.ok(w.calls.every((call) => !call.url.includes('nebula-scan')));
    await client.close();
    assert.equal(await running, 0);
  });
});

describe('既定の接続先', () => {
  test('トークンだけを設定すると、本番の操作の一覧を引く', async () => {
    const result = await run(['ops'], {}, { profiles: { main: { token: TOKEN_READ } } });
    assert.equal(result.code, 0, result.stderr);
    assert.deepEqual(result.calls, [
      { url: `${PRODUCTION}/api/operation-list`, authorization: `Bearer ${TOKEN_READ}` },
    ]);
  });

  test('README に書いた既定の接続先も同じ値', async () => {
    const readme = await readFile(new URL('../README.md', import.meta.url), 'utf8');
    const stated = /URL を設定しなければ本番（`([^`]+)`）/.exec(readme)?.[1];
    assert.equal(stated, PRODUCTION);
  });

  test('設定の url が空の文字列なら未設定と同じで、本番へつなぐ', async () => {
    const result = await run(['ops'], {}, { profiles: { main: { url: '', token: TOKEN_READ } } });
    assert.equal(result.code, 0, result.stderr);
    assert.equal(result.calls[0]?.url, `${PRODUCTION}/api/operation-list`);
  });
});

describe('選んだ接続先と環境変数のトークン', () => {
  const config: Config = {
    profiles: {
      main: { token: TOKEN_READ },
      read: { token: TOKEN_READ },
      local: { url: URL_LOCAL, token: TOKEN_READ },
      urlonly: { url: URL_LOCAL },
    },
  };

  for (const [label, argv, env] of [
    ['--profile で選んだ接続先がトークンを持つ', ['ops', '--profile', 'read'], { BANMEN_TOKEN: TOKEN_WRITE }],
    ['BANMEN_PROFILE で選んだ接続先がトークンを持つ', ['ops'], { BANMEN_PROFILE: 'read', BANMEN_TOKEN: TOKEN_WRITE }],
    ['既定の main がトークンを持つ', ['ops'], { BANMEN_TOKEN: TOKEN_WRITE }],
    ['選んだ接続先が url と token を持つ', ['ops', '--profile', 'local'], { BANMEN_TOKEN: TOKEN_WRITE }],
    ['選んだ接続先が url だけを持つ', ['ops', '--profile', 'urlonly'], { BANMEN_TOKEN: TOKEN_WRITE }],
  ] as const) {
    test(`${label}とき、BANMEN_TOKEN だけを足すと使い方の誤りで、どこにも送らない`, async () => {
      const result = await run([...argv], env, config);
      assert.equal(result.code, 2);
      // 文言は実装の定数を import せず、要点を固定する
      assert.match(
        usageMessageOf(result.stderr),
        /^the selected profile has a url or token, so BANMEN_TOKEN cannot be used alone/,
      );
      assert.deepEqual(result.calls, []);
      assert.ok(!result.stderr.includes(TOKEN_WRITE));
    });
  }

  test('選んだ接続先が url も token も持たなければ（team だけ、空の token）、BANMEN_TOKEN だけで本番へ送る', async () => {
    for (const profile of [{ team: 'aoba' }, { token: '' }]) {
      const result = await run(
        ['ops', '--profile', 'other'],
        { BANMEN_TOKEN: TOKEN_WRITE },
        { profiles: { other: profile } },
      );
      assert.equal(result.code, 0, result.stderr);
      assert.deepEqual(result.calls, [
        { url: `${PRODUCTION}/api/operation-list`, authorization: `Bearer ${TOKEN_WRITE}` },
      ]);
    }
  });

  test('本番へ別のトークンで向けるなら、BANMEN_URL に本番の URL を明示する', async () => {
    const result = await run(['ops'], { BANMEN_URL: PRODUCTION, BANMEN_TOKEN: TOKEN_WRITE }, config);
    assert.equal(result.code, 0, result.stderr);
    assert.deepEqual(result.calls, [
      { url: `${PRODUCTION}/api/operation-list`, authorization: `Bearer ${TOKEN_WRITE}` },
    ]);
  });

  test('BANMEN_URL と BANMEN_TOKEN の組は、--profile の接続先に勝つ', async () => {
    const result = await run(
      ['ops', '--profile', 'read'],
      { BANMEN_URL: URL_LOCAL, BANMEN_TOKEN: TOKEN_WRITE },
      config,
    );
    assert.equal(result.code, 0, result.stderr);
    assert.deepEqual(result.calls, [
      { url: `${URL_LOCAL}/api/operation-list`, authorization: `Bearer ${TOKEN_WRITE}` },
    ]);
  });

  for (const [label, env, named] of [
    ['BANMEN_PROFILE の名前', { BANMEN_PROFILE: 'lcoal', BANMEN_TOKEN: TOKEN_WRITE }, undefined],
    ['設定の default_profile', { BANMEN_TOKEN: TOKEN_WRITE }, 'gone'],
  ] as const) {
    test(`${label}が無い接続先を指すと、接続先が無い使い方の誤りで、本番へ送らない`, async () => {
      const dangling: Config = { ...(named === undefined ? {} : { default_profile: named }), profiles: {} };
      const result = await run(['ops'], env, dangling);
      assert.equal(result.code, 2);
      assert.equal(usageMessageOf(result.stderr), 'the profile does not exist');
      assert.deepEqual(result.calls, []);
    });
  }

  // 組み込みの項目の名前（toString など）を、継承した項目から接続先として拾わない
  for (const name of ['toString', 'hasOwnProperty', 'valueOf']) {
    test(`設定に無い ${name} を名指しすると、接続先が無い使い方の誤りで、送らない`, async () => {
      for (const [argv, env, extra] of [
        [['ops', '--profile', name], { BANMEN_TOKEN: TOKEN_WRITE }, {}],
        [['ops'], { BANMEN_PROFILE: name, BANMEN_TOKEN: TOKEN_WRITE }, {}],
        [['ops'], { BANMEN_TOKEN: TOKEN_WRITE }, { default_profile: name }],
      ] as const) {
        const result = await run([...argv], env, { ...extra, profiles: {} });
        assert.equal(result.code, 2, `${argv.join(' ')} ${JSON.stringify(env)}`);
        assert.equal(usageMessageOf(result.stderr), 'the profile does not exist');
        assert.deepEqual(result.calls, []);
      }
    });
  }

  test('設定の default_profile が空の文字列なら未設定と同じで、main を使う', async () => {
    const result = await run(
      ['ops'],
      {},
      { default_profile: '', profiles: { main: { url: URL_LOCAL, token: TOKEN_READ } } },
    );
    assert.equal(result.code, 0, result.stderr);
    assert.deepEqual(result.calls, [{ url: `${URL_LOCAL}/api/operation-list`, authorization: `Bearer ${TOKEN_READ}` }]);
  });
});

describe('MCP のバージョン', () => {
  test('initialize が返す名前は banmen、バージョンは package.json の version と同じ', async () => {
    const pkg = JSON.parse(await readFile(new URL('../package.json', import.meta.url), 'utf8')) as { version: string };
    const w = world(local);
    const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
    const running = runMcp([], w.deps, serverSide);
    const client = new Client({ name: 'version-test', version: '0.0.0' });
    await client.connect(clientSide);
    assert.deepEqual(client.getServerVersion(), { name: 'banmen', version: pkg.version });
    await client.close();
    assert.equal(await running, 0);
  });
});
