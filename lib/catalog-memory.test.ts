// 操作の一覧のキャッシュ。キャッシュがあれば一覧を取らずに呼び、古くなったら取り直すこと
import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { main, type CatalogStore, type CliDeps, type Connection } from './main.ts';
import { callTool, listTools } from './mcp-tools.ts';

const URL_MAIN = 'https://guild.example';
const TOKEN = `bnp_${'M'.repeat(43)}`;
const LIST = '/api/operation-list';

const operation = (name: string, properties: object = {}, extra: object = {}) => ({
  name,
  description: `${name} の説明`,
  mode: 'read',
  scope: 'outside',
  permission: 'login',
  input_schema: { type: 'object', properties },
  output_schema: { type: 'object' },
  ...extra,
});

function memoryStore() {
  const files = new Map<string, string>();
  const store: CatalogStore = {
    read: async (key) => files.get(key),
    write: async (key, text) => void files.set(key, text),
    remove: async (key) => void files.delete(key),
  };
  return { files, store };
}

function world(store: CatalogStore | undefined) {
  const server = {
    version: 'v1.0.0' as string | undefined,
    operations: [operation('lantern-get', { count: { type: 'integer' } })],
    status: 200,
  };
  const calls: { path: string; body: unknown }[] = [];
  const out = { stdout: '', stderr: '' };
  const env: Record<string, string | undefined> = { BANMEN_URL: URL_MAIN, BANMEN_TOKEN: TOKEN };
  const deps: CliDeps = {
    fetch: (async (url: string, init: RequestInit) => {
      const path = new URL(url).pathname;
      calls.push({ path, body: JSON.parse(init.body as string) });
      const headers = server.version === undefined ? undefined : { 'X-Banmen-Version': server.version };
      if (path === LIST) return Response.json({ operations: server.operations }, { headers });
      return Response.json(server.status === 200 ? { ok: true } : { error: { code: 'x' } }, {
        status: server.status,
        headers,
      });
    }) as typeof fetch,
    env,
    stdout: (text) => void (out.stdout += text),
    stderr: (text) => void (out.stderr += text),
    readStdin: async () => '',
    config: { read: async () => undefined, write: async () => {} },
    ...(store === undefined ? {} : { catalogStore: store }),
  };
  // 1回打って、その間に呼んだパスを返す
  const run = async (...argv: string[]) => {
    calls.length = 0;
    out.stdout = out.stderr = '';
    const code = await main(argv, deps);
    return { code, paths: calls.map((call) => call.path), last: calls.at(-1)?.body, ...out };
  };
  return { server, calls, deps, env, run };
}

const GET = '/api/lantern-get';

describe('banmen call', () => {
  test('2回目は一覧を取らず、キャッシュの Schema で引数の型を決める', async () => {
    const { run } = world(memoryStore().store);
    assert.deepEqual((await run('call', 'lantern-get')).paths, [LIST, GET]);
    const second = await run('call', 'lantern-get', '--count', '3');
    assert.equal(second.code, 0);
    assert.deepEqual(second.paths, [GET]);
    assert.deepEqual(second.last, { count: 3 });
  });

  test('置き場所を渡さなければ、呼ぶたびに取る', async () => {
    const { run } = world(undefined);
    await run('call', 'lantern-get');
    assert.deepEqual((await run('call', 'lantern-get')).paths, [LIST, GET]);
  });

  test('応答のバージョンが変わったらキャッシュを捨て、次に取り直す。送った操作は送り直さない', async () => {
    const { files, store } = memoryStore();
    const { run, server } = world(store);
    await run('call', 'lantern-get');
    server.version = 'v1.1.0';
    assert.deepEqual((await run('call', 'lantern-get')).paths, [GET]);
    assert.equal(files.size, 0);
    assert.deepEqual((await run('call', 'lantern-get')).paths, [LIST, GET]);
    assert.deepEqual((await run('call', 'lantern-get')).paths, [GET]);
  });

  test('操作が誤りで終わっても、バージョンが変わっていればキャッシュを捨てる', async () => {
    const { files, store } = memoryStore();
    const { run, server } = world(store);
    await run('call', 'lantern-get');
    server.version = 'v1.1.0';
    server.status = 400;
    const failed = await run('call', 'lantern-get');
    assert.equal(failed.code, 1);
    assert.deepEqual(failed.paths, [GET]);
    assert.equal(files.size, 0);
  });

  test('バージョンの無い応答（途中のプロキシの誤りなど）ではキャッシュを捨てない', async () => {
    const { files, store } = memoryStore();
    const { run, server } = world(store);
    await run('call', 'lantern-get');
    server.version = undefined;
    server.status = 502;
    assert.equal((await run('call', 'lantern-get')).code, 1);
    assert.equal(files.size, 1);
  });

  test('キャッシュに無い操作と項目は、取り直してから判断する', async () => {
    const { run, server } = world(memoryStore().store);
    await run('call', 'lantern-get');
    server.operations = [operation('lantern-get', { color: { type: 'string' } }), operation('lantern-new')];
    const item = await run('call', 'lantern-get', '--color', 'red');
    assert.deepEqual(item.paths, [LIST, GET]);
    assert.deepEqual(item.last, { color: 'red' });
    server.operations.push(operation('lantern-newer'));
    assert.deepEqual((await run('call', 'lantern-newer')).paths, [LIST, '/api/lantern-newer']);
    const none = await run('call', 'no-such');
    assert.equal(none.code, 2);
    assert.deepEqual(none.paths, [LIST]);
  });

  test('キャッシュの Schema で一部の項目を変換した後に取り直しても、入力は新しい Schema だけで作る', async () => {
    const { run, server } = world(memoryStore().store);
    await run('call', 'lantern-get');
    server.operations = [operation('lantern-get', { count: { type: 'string' }, color: { type: 'string' } })];
    const result = await run('call', 'lantern-get', '--count', '3', '--color', 'red');
    assert.deepEqual(result.last, { count: '3', color: 'red' });
  });

  for (const version of ['dev', 'v1.0.0-rc.1', undefined]) {
    test(`Release のバージョンでないサーバー（${version ?? 'バージョンなし'}）の一覧はキャッシュしない`, async () => {
      const { files, store } = memoryStore();
      const { run, server } = world(store);
      server.version = version;
      await run('call', 'lantern-get');
      assert.equal(files.size, 0);
    });
  }

  test('トークンか接続先が違えば、別のキャッシュになる。トークンは鍵にも中身にも出ない', async () => {
    const { files, store } = memoryStore();
    const { run, env } = world(store);
    await run('call', 'lantern-get');
    env.BANMEN_TOKEN = `bnp_${'N'.repeat(43)}`;
    assert.deepEqual((await run('call', 'lantern-get')).paths, [LIST, GET]);
    env.BANMEN_URL = 'https://other.example';
    assert.deepEqual((await run('call', 'lantern-get')).paths, [LIST, GET]);
    assert.equal(files.size, 3);
    for (const [key, text] of files) {
      assert.match(key, /^[0-9a-f]{64}$/);
      assert.doesNotMatch(key + text, /bnp_/);
      assert.deepEqual(Object.keys(JSON.parse(text).operations[0]), ['name', 'mode', 'scope', 'input_schema']);
    }
  });

  for (const broken of ['{', 'null', '{"version":"v1.0.0"}', '{"operations":[]}']) {
    test(`壊れたキャッシュ（${broken}）は無いものとして取り直す`, async () => {
      const { files, store } = memoryStore();
      const { run } = world(store);
      await run('call', 'lantern-get');
      files.set([...files.keys()][0]!, broken);
      const result = await run('call', 'lantern-get');
      assert.equal(result.code, 0);
      assert.deepEqual(result.paths, [LIST, GET]);
    });
  }

  test('キャッシュの読み書きと削除に失敗しても、結果は変わらない', async () => {
    const fail = async () => Promise.reject(new Error('EACCES'));
    const { run } = world({ read: fail, write: fail, remove: fail });
    const result = await run('call', 'lantern-get');
    assert.equal(result.code, 0);
    assert.equal(result.stderr, '');
    const { files, store } = memoryStore();
    const second = world({ ...store, remove: fail });
    await second.run('call', 'lantern-get');
    second.server.version = 'v2.0.0';
    assert.equal((await second.run('call', 'lantern-get')).code, 0);
    assert.equal(files.size, 1);
  });

  test('banmen の知らない範囲の操作は、キャッシュから読んでも使えない', async () => {
    const { run, server } = world(memoryStore().store);
    server.operations.push(operation('lantern-far', {}, { scope: 'galaxy' }));
    await run('call', 'lantern-get');
    assert.equal((await run('call', 'lantern-far')).code, 2);
  });
});

test('banmen ops はキャッシュがあってもサーバーから取り、キャッシュを書き直す', async () => {
  const { run, server } = world(memoryStore().store);
  await run('call', 'lantern-get');
  server.operations.push(operation('lantern-new'));
  const ops = await run('ops', 'lantern-new');
  assert.deepEqual(ops.paths, [LIST]);
  assert.match(ops.stdout, /lantern-new の説明/);
  assert.deepEqual((await run('call', 'lantern-new')).paths, ['/api/lantern-new']);
});

describe('banmen mcp', () => {
  const connection: Connection = { url: URL_MAIN, token: TOKEN };

  test('道具の呼び出しは tools/list のキャッシュを使い、tools/list はいつも取る', async () => {
    const { deps, calls } = world(memoryStore().store);
    await listTools(deps, connection);
    await callTool(deps, connection, 'lantern-get', {});
    await callTool(deps, connection, 'lantern-get', {});
    await listTools(deps, connection);
    assert.deepEqual(
      calls.map((call) => call.path),
      [LIST, GET, GET, LIST],
    );
  });

  test('キャッシュから選ぶときも、--allow-write 無しでは書き込みの操作を断る', async () => {
    const { deps, calls, server } = world(memoryStore().store);
    server.operations.push(operation('lantern-light', {}, { mode: 'write' }));
    await listTools(deps, connection);
    const result = await callTool(deps, connection, 'lantern-light', {});
    assert.equal(result.isError, true);
    assert.ok(calls.every((call) => call.path === LIST));
  });
});
