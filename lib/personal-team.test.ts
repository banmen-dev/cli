import assert from 'node:assert/strict';
import { test } from 'node:test';
import { main, type CliDeps } from './main.ts';
import { callTool } from './mcp-tools.ts';

const personal = { team: { kind: 'personal', slug: 'me' }, me_id: 'user-1' };
const shared = { team: { kind: 'team', slug: 'aoba' }, me_id: 'other' };
const legacy = { team: { kind: 'team', slug: '~me' }, me_id: 'legacy' };
const spaces = { teams: [shared, personal], failed_teams: [], omitted_teams: 0 };

function setup(lookup = () => Response.json(spaces)) {
  const calls: { path: string; user: string | null; body: unknown }[] = [];
  const connection = { url: 'https://guild.example', token: 'fixture-token', team: '/me', space: 'space-1' };
  let stderr = '';
  const deps: CliDeps = {
    env: {},
    config: { read: async () => ({ profiles: { main: connection } }), write: async () => assert.fail() },
    readStdin: async () => '',
    stdout: () => {},
    stderr: (text) => {
      stderr += text;
    },
    fetch: (async (input: RequestInfo | URL, init?: RequestInit) => {
      const req = new Request(input, init);
      const path = new URL(req.url).pathname;
      const user = req.headers.get('X-Personal-User');
      calls.push({ path, user, body: await req.json() });
      if (path === '/api/operation-list')
        return Response.json({
          operations: [
            { name: 'read', mode: 'read', scope: 'team', input_schema: {} },
            { name: 'edit', mode: 'write', scope: 'space', input_schema: {} },
            { name: 'me', mode: 'read', scope: 'outside', input_schema: {} },
          ],
        });
      if (path === '/api/my-spaces') return lookup();
      return Response.json({ ok: true });
    }) as typeof fetch,
  };
  return { deps, connection, calls, error: () => stderr };
}

test('call の既定の /me は読み書きとも個人用の本人 ID を付け、スペースを補う', async () => {
  const { deps, calls } = setup();
  assert.equal(await main(['call', 'read'], deps), 0);
  assert.equal(await main(['call', 'edit', '{"title":"test"}'], deps), 0);
  assert.deepEqual(calls, [
    { path: '/api/operation-list', user: null, body: {} },
    { path: '/api/my-spaces', user: null, body: {} },
    { path: '/api/me/read', user: 'user-1', body: {} },
    { path: '/api/operation-list', user: null, body: {} },
    { path: '/api/my-spaces', user: null, body: {} },
    { path: '/api/me/edit', user: 'user-1', body: { title: 'test', space_id: 'space-1' } },
  ]);
});

test('MCP は呼び出しごとに本人を照合し、書き込みを許可しなければ照合前に断る', async () => {
  let id = 'user-1';
  const { deps, connection, calls } = setup(() => Response.json({ ...spaces, teams: [{ ...personal, me_id: id }] }));
  assert.equal((await callTool(deps, connection, 'edit', {})).isError, true);
  assert.equal(calls.length, 1);
  assert.equal((await callTool(deps, connection, 'read', {})).isError, undefined);
  assert.equal(calls.at(-1)?.user, 'user-1');
  id = 'user-2';
  assert.equal((await callTool(deps, connection, 'edit', {}, { allowWrite: true })).isError, undefined);
  assert.deepEqual(calls.at(-1), { path: '/api/me/edit', user: 'user-2', body: { space_id: 'space-1' } });
});

test('アカウント操作の me と共有チームには照合もヘッダーも足さない', async () => {
  const { deps, calls } = setup();
  await main(['call', 'me'], deps);
  for (const team of ['aoba', '~me']) await main(['call', 'read', '--team', team], deps);
  assert.deepEqual(
    calls.filter((c) => c.path !== '/api/operation-list').map((c) => [c.path, c.user]),
    [
      ['/api/me', null],
      ['/api/aoba/read', null],
      ['/api/~me/read', null],
    ],
  );
});

test('旧共有チームが一覧から消えても me では個人用に送らず、/me を明示すれば操作できる', async () => {
  for (const body of [
    spaces,
    { ...spaces, teams: [personal, legacy] },
    { ...spaces, failed_teams: [legacy.team] },
    { ...spaces, omitted_teams: 1 },
  ]) {
    const { deps, calls, error, connection } = setup(() => Response.json(body));
    connection.team = 'me';
    assert.equal(await main(['call', 'edit'], deps), 2);
    assert.match(error(), /~me/);
    assert.equal((await callTool(deps, connection, 'read', {})).isError, true);
    assert.equal(
      calls.some((c) => c.path.startsWith('/api/me/')),
      false,
    );
    assert.equal(await main(['call', 'edit', '--team', '/me'], deps), 0);
    assert.equal(calls.at(-1)?.user, 'user-1');
    assert.equal(calls.at(-1)?.path, '/api/me/edit');
  }
});

test('個人用が見つからない、重複、旧サーバー、ヘッダーに使えない ID の場合は操作を送らない', async () => {
  for (const teams of [
    [],
    [personal, personal],
    [{ ...shared, team: { kind: 'team', slug: 'me' } }],
    [{ ...personal, team: { kind: 'personal', slug: 'old' } }],
    ...['', 'x\r\nInjected: yes', ' ', 'a'.repeat(65), 42, undefined].map((me_id) => [{ ...personal, me_id }]),
  ]) {
    const { deps, calls } = setup(() => Response.json({ ...spaces, teams }));
    assert.notEqual(await main(['call', 'edit', '--team', '/me'], deps), 0);
    assert.deepEqual(
      calls.map((c) => c.path),
      ['/api/operation-list', '/api/my-spaces'],
    );
  }
});

test('my-spaces の API エラーを返し、実際の操作は送らない', async () => {
  const { deps, calls, error } = setup(() => Response.json({ error: { code: 'forbidden' } }, { status: 403 }));
  assert.equal(await main(['call', 'edit'], deps), 1);
  assert.deepEqual(JSON.parse(error()), { status: 403, error: { code: 'forbidden' } });
  assert.equal(calls.length, 2);
});
