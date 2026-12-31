// banmen mcp の道具の一覧と呼び出し（mcp-tools.ts）を、偽の fetch と操作の一覧の見本で確かめる。決まりは README の「mcp」
import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import type { CliDeps, Connection } from './main.ts';
import { callTool as callToolWith, listTools as listToolsWith } from './mcp-tools.ts';

// 既定は読み取りの道具だけ（allowWrite 無し）。書き込みの道具を前提にするテストは、この2つ（allowWrite: true）を使う。
// 既定の挙動を見るテストは listToolsWith と callToolWith を options 無しで呼ぶ
const listTools = (deps: CliDeps, connection: Connection) => listToolsWith(deps, connection, { allowWrite: true });
const callTool = (deps: CliDeps, connection: Connection, name: string, args: Record<string, unknown> | undefined) =>
  callToolWith(deps, connection, name, args, { allowWrite: true });

const URL_MAIN = 'https://guild.example';
const TOKEN = `bnp_${'M'.repeat(43)}`;

const object = (properties: Record<string, unknown>, required: string[] = []) => ({
  $schema: 'https://json-schema.team/draft/2020-12/schema',
  type: 'object',
  properties,
  required,
});

const catalog = {
  operations: [
    {
      name: 'task-edit',
      description: 'タスクを書き換える',
      mode: 'write',
      scope: 'space',
      permission: 'member',
      input_schema: object({ space_id: { type: 'string' }, task_id: { type: 'string' } }, ['space_id', 'task_id']),
      output_schema: object({ task_id: { type: 'string' } }, ['task_id']),
    },
    {
      name: 'task-get',
      description: 'タスクを返す',
      mode: 'read',
      scope: 'team',
      permission: 'team',
      input_schema: object({ task_id: { type: 'string' }, space_id: { type: 'string' } }, ['task_id', 'space_id']),
      output_schema: object({ title: { type: 'string' } }, ['title']),
    },
    {
      name: 'who-am-i',
      description: 'ログインしているアカウントを返す',
      mode: 'read',
      scope: 'outside',
      permission: 'login',
      input_schema: object({}),
      output_schema: object({ account_id: { type: 'string' } }, ['account_id']),
    },
    {
      // 最上位が oneOf の入力（discriminatedUnion）。type が無い
      name: 'pick',
      description: '分岐の入力',
      mode: 'write',
      scope: 'space',
      permission: 'member',
      input_schema: {
        oneOf: [
          object({ space_id: { type: 'string' }, kind: { const: 'a' } }, ['space_id', 'kind']),
          object({ space_id: { type: 'string' }, kind: { const: 'b' } }, ['space_id', 'kind']),
        ],
      },
      output_schema: object({}),
    },
  ],
};

type Recorded = { path: string; authorization: string | null; body: unknown };
type Reply = { status: number; body: unknown };

function fakeServer(options: { reply?: (request: Recorded) => Reply; throws?: boolean; operations?: unknown } = {}) {
  const requests: Recorded[] = [];
  const fetcher = (async (input: RequestInfo | URL, init?: RequestInit) => {
    if (options.throws) throw new TypeError(`fetch failed ${TOKEN}`);
    const request = new Request(input, init);
    const text = await request.text();
    const recorded: Recorded = {
      path: new URL(request.url).pathname,
      authorization: request.headers.get('Authorization'),
      body: text === '' ? undefined : JSON.parse(text),
    };
    requests.push(recorded);
    const reply: Reply = recorded.path.endsWith('/api/operation-list')
      ? { status: 200, body: options.operations ?? catalog }
      : (options.reply?.(recorded) ?? { status: 200, body: { ok: true } });
    return new Response(JSON.stringify(reply.body), {
      status: reply.status,
      headers: { 'Content-Type': 'application/json' },
    });
  }) as typeof fetch;
  const calls = () => requests.filter((request) => !request.path.endsWith('/api/operation-list'));
  return { fetcher, requests, calls };
}

const depsOf = (server: ReturnType<typeof fakeServer>): CliDeps => ({
  fetch: server.fetcher,
  env: {},
  stdout: () => assert.fail('標準出力に書かない'),
  stderr: () => assert.fail('標準エラーに書かない'),
  readStdin: async () => '',
  config: { read: async () => undefined, write: async () => {} },
});

const connectionOf = (extra: Partial<Connection> = {}): Connection => ({ url: URL_MAIN, token: TOKEN, ...extra });

describe('listTools', () => {
  test('一覧の操作が道具になる。名前、説明、入力の Schema、readOnlyHint', async () => {
    const server = fakeServer();
    const tools = await listTools(depsOf(server), connectionOf({ team: 'aoba' }));
    assert.deepEqual(
      tools.map((tool) => [tool.name, tool.description, tool.annotations.readOnlyHint]),
      [
        ['task-edit', 'タスクを書き換える', false],
        ['task-get', 'タスクを返す', true],
        ['who-am-i', 'ログインしているアカウントを返す', true],
        ['pick', '分岐の入力\nbranches: kind=a requires: space_id, kind / kind=b requires: space_id, kind', false],
      ],
    );
    const expected: Record<string, unknown> = { ...catalog.operations[0]!.input_schema };
    delete expected.$schema;
    assert.deepEqual(tools[0]!.inputSchema, expected);
    assert.ok(tools.every((tool) => tool.inputSchema.type === 'object'));
    assert.ok(tools.every((tool) => !('outputSchema' in tool)));
  });

  test('最上位が oneOf の入力にも type: object を付ける', async () => {
    const tools = await listTools(depsOf(fakeServer()), connectionOf());
    const pick = tools.find((tool) => tool.name === 'pick')!;
    assert.equal(pick.inputSchema.type, 'object');
    assert.ok(!('oneOf' in pick.inputSchema));
  });

  test('tools/list のたびに一覧を取る', async () => {
    const server = fakeServer();
    const deps = depsOf(server);
    await listTools(deps, connectionOf());
    await listTools(deps, connectionOf());
    assert.equal(server.requests.length, 2);
    assert.ok(server.requests.every((request) => request.authorization === `Bearer ${TOKEN}`));
  });

  test('接続先がスペースを持つと、space の操作の space_id が required から外れる', async () => {
    const tools = await listTools(depsOf(fakeServer()), connectionOf({ team: 'aoba', space: 'ws-1' }));
    const byName = Object.fromEntries(tools.map((tool) => [tool.name, tool]));
    assert.deepEqual(byName['task-edit']!.inputSchema.required, ['task_id']);
    // properties には残り、AI は上書きできる
    assert.ok('space_id' in (byName['task-edit']!.inputSchema.properties as object));
    // 補わない scope の操作は、そのまま
    assert.deepEqual(byName['task-get']!.inputSchema.required, ['task_id', 'space_id']);
    // 平らにした pick の required からも外れる
    assert.deepEqual(byName['pick']!.inputSchema.required, ['kind']);
  });

  test('スペースを持たない接続先では required のまま', async () => {
    const tools = await listTools(depsOf(fakeServer()), connectionOf({ team: 'aoba' }));
    assert.deepEqual(tools[0]!.inputSchema.required, ['space_id', 'task_id']);
  });

  test('required が空になるときは required を外す', async () => {
    const operations = {
      operations: [
        {
          name: 'ws-only',
          description: 'スペースだけ',
          mode: 'read',
          scope: 'space',
          permission: 'member',
          input_schema: object({ space_id: { type: 'string' } }, ['space_id']),
          output_schema: object({}),
        },
      ],
    };
    const tools = await listTools(depsOf(fakeServer({ operations })), connectionOf({ team: 'aoba', space: 'ws-1' }));
    assert.ok(!('required' in tools[0]!.inputSchema));
  });
});

// 本物の invitation-create と adminNomineeInput（discriminatedUnion('provider', …)）の入力の Schema の形
const providerBranch = (provider: string, fields: Record<string, unknown>, required: string[]) => ({
  type: 'object',
  properties: {
    space_id: { type: 'string' },
    role: { enum: ['leader', 'member'] },
    provider: { const: provider },
    ...fields,
  },
  required: ['space_id', 'role', 'provider', ...required],
  additionalProperties: false,
});
const invitationCreate = {
  name: 'invitation-create',
  description: '人を招待する',
  mode: 'write',
  scope: 'space',
  permission: 'leader',
  input_schema: {
    $schema: 'https://json-schema.team/draft/2020-12/schema',
    oneOf: [
      providerBranch('github', { username: { type: 'string' }, login_subject: { type: 'string' } }, [
        'username',
        'login_subject',
      ]),
      providerBranch('google', { email: { type: 'string' } }, ['email']),
    ],
  },
  output_schema: object({}),
};
const adminNominee = {
  name: 'nominee',
  description: '管理者の候補',
  mode: 'write',
  scope: 'outside',
  permission: 'operator',
  input_schema: {
    anyOf: [
      object({ provider: { const: 'github' }, username: { type: 'string' } }, ['provider', 'username']),
      object({ provider: { const: 'google' }, email: { type: 'string' } }, ['provider', 'email']),
    ],
  },
  output_schema: object({}),
};
const forbiddenTop = ['oneOf', 'anyOf', 'allOf'];

describe('最上位が oneOf と anyOf の入力は、1つの object に平らにする', () => {
  test('invitation-create: 最上位に oneOf/anyOf/allOf が無く、各分岐の項目が全部 properties にある', async () => {
    const operations = { operations: [invitationCreate, adminNominee] };
    const tools = await listTools(depsOf(fakeServer({ operations })), connectionOf({ team: 'aoba' }));
    for (const tool of tools) {
      assert.equal(tool.inputSchema.type, 'object');
      for (const key of forbiddenTop) assert.ok(!(key in tool.inputSchema), `${tool.name} の最上位に ${key}`);
      assert.ok(!('$schema' in tool.inputSchema));
    }
    const invitation = tools[0]!.inputSchema;
    const properties = invitation.properties as Record<string, unknown>;
    for (const key of ['space_id', 'role', 'provider', 'username', 'login_subject', 'email']) {
      assert.ok(key in properties, key);
    }
    // 全分岐に共通のものだけ必須
    assert.deepEqual(invitation.required, ['space_id', 'role', 'provider']);
    // 同名の項目で Schema が分かれる provider は anyOf でまとめる
    assert.deepEqual(properties.provider, { anyOf: [{ const: 'github' }, { const: 'google' }] });
    // 同じ Schema の項目はそのまま
    assert.deepEqual(properties.space_id, { type: 'string' });
    // 分岐ごとの条件を description の末尾に足す
    assert.ok(tools[0]!.description.startsWith('人を招待する'));
    assert.ok(tools[0]!.description.includes('branches:'));
    assert.ok(tools[0]!.description.includes('provider=github'));
    assert.ok(tools[0]!.description.includes('email'));

    const nominee = tools[1]!.inputSchema;
    assert.deepEqual(Object.keys(nominee.properties as object).sort(), ['email', 'provider', 'username']);
    assert.deepEqual(nominee.required, ['provider']);
  });

  test('space_id の required を外す処理が、平らにした後の形でも効く', async () => {
    const operations = { operations: [invitationCreate] };
    const tools = await listTools(depsOf(fakeServer({ operations })), connectionOf({ team: 'aoba', space: 'ws-1' }));
    assert.deepEqual(tools[0]!.inputSchema.required, ['role', 'provider']);
    assert.ok('space_id' in (tools[0]!.inputSchema.properties as object));
    assert.ok(!tools[0]!.description.includes('space_id'));
  });

  test('最上位の allOf も平らにする', async () => {
    const operations = {
      operations: [
        {
          name: 'merged',
          description: '合成',
          mode: 'read',
          scope: 'outside',
          permission: 'login',
          input_schema: {
            allOf: [object({ a: { type: 'string' } }, ['a']), object({ b: { type: 'number' } }, ['b'])],
          },
          output_schema: object({}),
        },
      ],
    };
    const [tool] = await listTools(depsOf(fakeServer({ operations })), connectionOf());
    for (const key of forbiddenTop) assert.ok(!(key in tool!.inputSchema));
    assert.deepEqual(Object.keys(tool!.inputSchema.properties as object), ['a', 'b']);
    assert.deepEqual(tool!.inputSchema.required, ['a', 'b']);
  });
});

describe('callTool', () => {
  const parseText = (result: { content: { text: string }[] }) => JSON.parse(result.content[0]!.text);

  test('チームの外の操作は /api/<name> を呼び、本文の JSON を text で返す', async () => {
    const server = fakeServer({ reply: () => ({ status: 200, body: { account_id: 'a-1' } }) });
    const result = await callTool(depsOf(server), connectionOf(), 'who-am-i', undefined);
    assert.equal(result.isError, undefined);
    assert.deepEqual(parseText(result), { account_id: 'a-1' });
    assert.equal(server.calls()[0]!.path, '/api/who-am-i');
    assert.equal(server.calls()[0]!.authorization, `Bearer ${TOKEN}`);
  });

  test('チームは接続先から補い、スペースは入力に無いときだけ補う', async () => {
    const server = fakeServer();
    const connection = connectionOf({ team: 'aoba', space: 'ws-1' });
    await callTool(depsOf(server), connection, 'task-edit', { task_id: 't-1' });
    await callTool(depsOf(server), connection, 'task-edit', { task_id: 't-2', space_id: 'ws-2' });
    assert.deepEqual(
      server.calls().map((call) => [call.path, call.body]),
      [
        ['/api/aoba/task-edit', { task_id: 't-1', space_id: 'ws-1' }],
        ['/api/aoba/task-edit', { task_id: 't-2', space_id: 'ws-2' }],
      ],
    );
  });

  test('入力の team ではチームを切り替えられない（接続先のチームで呼ぶ）', async () => {
    const server = fakeServer();
    await callTool(depsOf(server), connectionOf({ team: 'aoba' }), 'task-get', { task_id: 't-1', team: 'other' });
    assert.equal(server.calls()[0]!.path, '/api/aoba/task-get');
  });

  test('接続先がスペースを持つとき、入力の space_id が null か空文字なら省いたものとして補う', async () => {
    for (const empty of [null, '']) {
      const server = fakeServer();
      await callTool(depsOf(server), connectionOf({ team: 'aoba', space: 'W1' }), 'task-edit', {
        task_id: 't-1',
        space_id: empty,
      });
      assert.deepEqual(server.calls()[0]!.body, { task_id: 't-1', space_id: 'W1' }, JSON.stringify(empty));
    }
  });

  test('scope が space でない操作の null の space_id は、接続先がスペースを持っても補わずそのまま送る', async () => {
    const server = fakeServer();
    await callTool(depsOf(server), connectionOf({ team: 'aoba', space: 'W1' }), 'task-get', {
      task_id: 't-1',
      space_id: null,
    });
    assert.deepEqual(server.calls()[0]!.body, { task_id: 't-1', space_id: null });
  });

  test('接続先がスペースを持たないとき、null の space_id はそのまま送る', async () => {
    const server = fakeServer();
    await callTool(depsOf(server), connectionOf({ team: 'aoba' }), 'task-edit', { task_id: 't-1', space_id: null });
    assert.deepEqual(server.calls()[0]!.body, { task_id: 't-1', space_id: null });
  });

  test('渡された引数を書き換えない', async () => {
    const args = { task_id: 't-1' };
    await callTool(depsOf(fakeServer()), connectionOf({ team: 'aoba', space: 'ws-1' }), 'task-edit', args);
    assert.deepEqual(args, { task_id: 't-1' });
  });

  test('API のエラーは isError で、{"status","error"} の JSON を返す', async () => {
    const body = { error: { code: 'forbidden', message: '権限が無い' } };
    const server = fakeServer({ reply: () => ({ status: 403, body }) });
    const result = await callTool(depsOf(server), connectionOf({ team: 'aoba' }), 'task-get', { task_id: 't-1' });
    assert.equal(result.isError, true);
    assert.deepEqual(parseText(result), { status: 403, error: body.error });
  });

  test('一覧に無い操作は、呼ばずに isError', async () => {
    const server = fakeServer();
    const result = await callTool(depsOf(server), connectionOf({ team: 'aoba' }), 'admin-ping', {});
    assert.equal(result.isError, true);
    assert.equal(parseText(result).error.code, 'usage');
    assert.equal(server.calls().length, 0);
  });

  test('チームが要る操作で接続先にチームが無いと isError', async () => {
    const server = fakeServer();
    const result = await callTool(depsOf(server), connectionOf(), 'task-get', { task_id: 't-1' });
    assert.equal(result.isError, true);
    assert.equal(parseText(result).error.code, 'usage');
    assert.equal(server.calls().length, 0);
  });

  test('つながらないときも isError で、トークンは伏せる。投げない', async () => {
    const result = await callTool(depsOf(fakeServer({ throws: true })), connectionOf(), 'who-am-i', {});
    assert.equal(result.isError, true);
    assert.equal(parseText(result).error.code, 'connection_failed');
    assert.ok(!result.content[0]!.text.includes(TOKEN));
  });

  test('一覧が不正な形でも isError', async () => {
    const result = await callTool(depsOf(fakeServer({ operations: { nope: 1 } })), connectionOf(), 'who-am-i', {});
    assert.equal(result.isError, true);
    assert.equal(parseText(result).error.code, 'invalid_response');
  });
});

describe('--allow-write（allowWrite）', () => {
  const names = (tools: { name: string }[]) => tools.map((tool) => tool.name);

  test('既定では、読み取りの道具だけを一覧に出す', async () => {
    const tools = await listToolsWith(depsOf(fakeServer()), connectionOf({ team: 'aoba' }));
    assert.deepEqual(names(tools), ['task-get', 'who-am-i']);
    assert.ok(tools.every((tool) => tool.annotations.readOnlyHint));
    // 説明に既定の注意を足さない
    assert.equal(tools[0]!.description, 'タスクを返す');
  });

  test('既定では、書き込みの道具を名指しで呼んでも、一覧に無い操作と同じ使い方の誤りの isError で、API を呼ばない', async () => {
    const server = fakeServer();
    const result = await callToolWith(depsOf(server), connectionOf({ team: 'aoba' }), 'task-edit', { task_id: 't-1' });
    assert.equal(result.isError, true);
    const body = JSON.parse(result.content[0]!.text);
    assert.equal(body.error.code, 'usage');
    assert.match(body.error.message, /not in the list/);
    assert.equal(server.calls().length, 0);
  });

  test('既定でも、読み取りの道具は呼べる', async () => {
    const server = fakeServer();
    const result = await callToolWith(depsOf(server), connectionOf({ team: 'aoba' }), 'task-get', { task_id: 't-1' });
    assert.equal(result.isError, undefined);
    assert.equal(server.calls().length, 1);
  });

  test('allowWrite: false を明示しても同じ', async () => {
    const tools = await listToolsWith(depsOf(fakeServer()), connectionOf(), { allowWrite: false });
    assert.deepEqual(names(tools), ['task-get', 'who-am-i']);
  });

  test('allowWrite のときは、書き込みの道具も一覧に出て、呼べる', async () => {
    const server = fakeServer();
    const options = { allowWrite: true };
    const connection = connectionOf({ team: 'aoba', space: 'ws-1' });
    const tools = await listToolsWith(depsOf(server), connection, options);
    assert.deepEqual(names(tools), ['task-edit', 'task-get', 'who-am-i', 'pick']);
    assert.equal(tools.find((tool) => tool.name === 'task-edit')!.annotations.readOnlyHint, false);
    const result = await callToolWith(depsOf(server), connection, 'task-edit', { task_id: 't-1' }, options);
    assert.equal(result.isError, undefined);
    assert.equal(server.calls()[0]!.path, '/api/aoba/task-edit');
  });

  test('allowWrite でも公開のフィードバックは一覧に出さず、名指しでも API を呼ばない', async () => {
    const name = 'feedback-submit';
    const feedback = { ...catalog.operations[0], name, scope: 'outside', permission: 'login' };
    const server = fakeServer({ operations: { operations: [...catalog.operations, feedback] } });
    const deps = depsOf(server);
    const connection = connectionOf();

    assert.ok(!names(await listTools(deps, connection)).includes(name));
    const result = await callTool(deps, connection, name, { text: '画面についての感想です' });
    assert.equal(result.isError, true);
    assert.equal(server.calls().length, 0);
  });

  test('読み取りのトークンでは、allowWrite でもサーバーが一覧に載せない書き込みの道具は出ず、呼べない', async () => {
    // 読み取りのトークンの一覧は、サーバーが書き込みの操作を除いて返す
    const readOnly = { operations: catalog.operations.filter((operation) => operation.mode === 'read') };
    const server = fakeServer({ operations: readOnly });
    const options = { allowWrite: true };
    const tools = await listToolsWith(depsOf(server), connectionOf({ team: 'aoba' }), options);
    assert.deepEqual(names(tools), ['task-get', 'who-am-i']);
    const result = await callToolWith(depsOf(server), connectionOf({ team: 'aoba' }), 'task-edit', {}, options);
    assert.equal(result.isError, true);
    assert.equal(server.calls().length, 0);
  });
});

describe('チームを決めない接続先', () => {
  test('チームの中の道具にだけ、必須の引数 team が付く。スペースの既定は使わない', async () => {
    const tools = await listTools(depsOf(fakeServer()), connectionOf({ space: 'ws-1' }));
    const required = Object.fromEntries(tools.map((tool) => [tool.name, tool.inputSchema.required]));
    assert.deepEqual(required['task-edit'], ['team', 'space_id', 'task_id']);
    assert.deepEqual(required['pick'], ['team', 'space_id', 'kind']);
    assert.equal(required['who-am-i'], undefined);
    for (const tool of tools) {
      assert.equal('team' in (tool.inputSchema.properties as object), tool.name !== 'who-am-i', tool.name);
    }
    for (const tool of await listTools(depsOf(fakeServer()), connectionOf({ team: 'aoba' }))) {
      assert.ok(!('team' in (tool.inputSchema.properties as object)), tool.name);
    }
  });

  test('引数の team のチームで呼び、team は本文から外す。設定のスペースは補わない', async () => {
    const server = fakeServer();
    const connection = connectionOf({ space: 'ws-1' });
    await callTool(depsOf(server), connection, 'task-get', { team: 'aoba', task_id: 't-1' });
    await callTool(depsOf(server), connection, 'task-get', { team: '~me', task_id: 't-2' });
    assert.deepEqual(
      server.calls().map(({ path, body }) => [path, body]),
      [
        ['/api/aoba/task-get', { task_id: 't-1' }],
        ['/api/~me/task-get', { task_id: 't-2' }],
      ],
    );
    const missing = await callTool(depsOf(server), connection, 'task-edit', { team: 'aoba', task_id: 't-1' });
    assert.match(missing.content[0]!.text, /space is required/);
    assert.equal(server.calls().length, 2);
  });

  test('me は個人用を指し、本人を照合してから呼ぶ', async () => {
    const mine = { team: { kind: 'personal', slug: 'me' }, me_id: 'user-1' };
    const server = fakeServer({
      reply: ({ path }) => ({
        status: 200,
        body: path === '/api/my-spaces' ? { teams: [mine], failed_teams: [] } : { ok: true },
      }),
    });
    const result = await callTool(depsOf(server), connectionOf(), 'task-get', { team: 'me' });
    assert.equal(result.isError, undefined);
    assert.deepEqual(
      server.calls().map(({ path }) => path),
      ['/api/my-spaces', '/api/me/task-get'],
    );
  });

  test('team が無い、空、slug の形でないと、何も送らずに断る', async () => {
    const server = fakeServer();
    for (const team of [undefined, null, '', 1, '..', '.', 'aoba/../bora', '%2e%2e', 'a b']) {
      const result = await callTool(depsOf(server), connectionOf(), 'task-get', { team, task_id: 't-1' });
      assert.equal(result.isError, true, String(team));
      assert.equal((JSON.parse(result.content[0]!.text) as { error: { code: string } }).error.code, 'usage');
    }
    assert.equal(server.calls().length, 0);
  });

  test('チームの外の操作は、team が無くても呼べる', async () => {
    const server = fakeServer();
    await callTool(depsOf(server), connectionOf(), 'who-am-i', {});
    assert.deepEqual(
      server.calls().map(({ path }) => path),
      ['/api/who-am-i'],
    );
  });
});
