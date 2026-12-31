// 短いコマンド（today、list、search、show、help）を、偽のサーバーで確かめる。表の組み方は view.test.ts
import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { main, type CliDeps, type Config } from './main.ts';

const TOKEN = `bnp_${'T'.repeat(43)}`;
const SPACE = '019a0000-0000-7000-8000-000000000401';
const OTHER_SPACE = '019a0000-0000-7000-8000-000000000402';

type Json = Record<string, unknown>;
type Reply = Json | { status: number; body: Json };

const operation = (name: string, scope: string) => ({
  name,
  description: `${name} の説明`,
  mode: 'read',
  scope,
  input_schema: { type: 'object', properties: {} },
  output_schema: { type: 'object' },
});
const CATALOG = [
  operation('my-spaces', 'outside'),
  operation('today', 'team'),
  operation('issue-search', 'team'),
  operation('backlog-tree', 'space'),
  operation('column-list', 'space'),
  operation('epic-get', 'space'),
  operation('story-get', 'space'),
  operation('subtask-detail', 'space'),
];

const mySpaces = (spaces: Json[]) => ({
  teams: [{ team: { slug: 'aoba', name: 'あおば', kind: 'team' }, me_id: 'u1', spaces }],
  omitted_teams: 0,
  failed_teams: [],
});
const ONE_SPACE = mySpaces([{ id: SPACE, space_slug: 'main', name: '制作班', role: 'member' }]);
const columns = {
  columns: [
    { id: 'c1', name: '作業中', is_done: false },
    { id: 'c9', name: '', is_done: true },
  ],
};

type Options = {
  replies?: Record<string, Reply | ((input: Json) => Reply)>;
  profile?: Config['profiles'][string];
  catalog?: unknown[];
  terminal?: CliDeps['terminal'];
  throws?: boolean;
};

async function banmen(argv: string[], options: Options = {}) {
  const calls: { path: string; body: unknown }[] = [];
  let lists = 0;
  let stdout = '';
  let stderr = '';
  const code = await main(argv, {
    fetch: (async (input: string, init: RequestInit) => {
      if (options.throws) throw new TypeError('fetch failed');
      const path = new URL(input).pathname;
      const name = path.split('/').at(-1)!;
      if (name === 'operation-list') {
        lists++;
        return Response.json({ operations: options.catalog ?? CATALOG });
      }
      calls.push({ path, body: JSON.parse(String(init.body)) });
      const found = options.replies?.[name] ?? {};
      const reply =
        typeof found === 'function' ? (found as (input: Json) => Reply)(JSON.parse(String(init.body))) : found;
      return 'status' in reply && 'body' in reply
        ? Response.json(reply.body, { status: reply.status as number })
        : Response.json(reply);
    }) as typeof fetch,
    env: {},
    stdout: (text) => {
      stdout += text;
    },
    stderr: (text) => {
      stderr += text;
    },
    readStdin: async () => '',
    config: {
      read: async () => ({ profiles: { main: { token: TOKEN, team: 'aoba', ...options.profile } } }),
      write: async () => assert.fail('設定を書かない'),
    },
    terminal: options.terminal,
  });
  assert.ok(!(stdout + stderr).includes(TOKEN));
  return { code, stdout, stderr, calls, lists: () => lists };
}

const hit = (overrides: Json = {}) => ({
  kind: 'subtask',
  id: 't13',
  title: '宛名をそろえる',
  issue_key: 'MAIN-13',
  space: { id: SPACE, name: '制作班' },
  completed_at: null,
  updated_at: '2026-10-13T03:00:00.000Z',
  ...overrides,
});

describe('banmen today', () => {
  const row = (overrides: Json) => ({
    id: 't',
    issue_type: 'subtask',
    title: '題',
    points: null,
    due_on: null,
    completed_at: null,
    space_name: '制作班',
    today: '2026-12-31',
    ...overrides,
  });

  test('未完了を期日の近い順に、今日の完了を後ろに出す。過ぎた期日は late、半年より先は年も出す', async () => {
    const tasks = [
      row({ title: '期日なし', issue_key: 'MAIN-1' }),
      row({ title: '終わった', issue_key: 'MAIN-2', due_on: '2026-12-01', completed_at: '2026-12-31T01:00:00.000Z' }),
      row({ title: '来年', issue_key: 'MAIN-3', due_on: '2027-01-02', issue_type: 'bug', points: 3 }),
      row({ title: '過ぎた', issue_key: 'MAIN-4', due_on: '2026-12-30' }),
      row({ title: '先', due_on: '2027-12-01' }),
    ];
    const result = await banmen(['today'], { replies: { today: { tasks } } });
    assert.equal(result.stderr, '');
    assert.equal(result.code, 0);
    assert.equal(
      result.stdout,
      [
        'KEY     TYPE     DUE         PT  TITLE',
        'MAIN-4  subtask  12-30 late  -   過ぎた',
        'MAIN-3  bug      01-02       3   来年',
        '-       subtask  2027-12-01  -   先',
        'MAIN-1  subtask  -           -   期日なし',
        'MAIN-2  subtask  done        -   終わった',
        '',
      ].join('\n'),
    );
    assert.deepEqual(result.calls, [{ path: '/api/aoba/today', body: {} }]);
  });

  test('2つ以上のスペースの課題があるときだけ、スペースの列を出す', async () => {
    const tasks = [row({ issue_key: 'A-1' }), row({ issue_key: 'B-1', space_name: '運用班' })];
    const { stdout } = await banmen(['today'], { replies: { today: { tasks } } });
    assert.match(stdout, /^KEY {2}TYPE {5}DUE {2}PT {2}SPACE {3}TITLE\n/);
    assert.match(stdout, /運用班/);
  });

  test('0件は 0 で終わり、そのことを伝える', async () => {
    const result = await banmen(['today'], { replies: { today: { tasks: [] } } });
    assert.deepEqual([result.code, result.stdout], [0, 'Nothing to do today.\n']);
  });

  test('一覧の形が違う応答を0件と見せない', async () => {
    const result = await banmen(['today'], { replies: { today: { items: [] } } });
    assert.deepEqual([result.code, result.stdout], [1, '']);
    assert.match(result.stderr, /^Error: .* \(invalid_response\)\n$/);
  });
});

describe('banmen list', () => {
  const issue = (overrides: Json) => ({
    title: '題',
    due_on: null,
    completed_at: null,
    column_id: 'c1',
    assignee: null,
    ...overrides,
  });
  const tree = {
    today: '2026-12-31',
    epics: [
      issue({
        issue_key: 'MAIN-1',
        title: 'エピック',
        stories: [
          issue({
            issue_key: 'MAIN-2',
            title: 'ストーリー',
            issue_type: 'story',
            subtasks: [issue({ issue_key: 'MAIN-3', title: '子', assignee: { id: 'u1', name: 'ハルカ' } })],
          }),
        ],
      }),
      issue({ issue_key: 'MAIN-4', title: '終わったエピック', completed_at: '2026-12-01T00:00:00Z', stories: [] }),
    ],
    stories: [
      issue({
        issue_key: 'MAIN-5',
        title: '終わった親',
        issue_type: 'task',
        column_id: 'c9',
        completed_at: '2026-12-01T00:00:00Z',
        subtasks: [issue({ issue_key: 'MAIN-6', title: '残った子', due_on: '2026-12-01' })],
      }),
    ],
    subtasks: [],
  };
  const replies = { 'my-spaces': ONE_SPACE, 'backlog-tree': tree, 'column-list': columns };

  test('木を字下げで出す。完了した課題は、未完了の子があるときだけ出す', async () => {
    const result = await banmen(['list'], { replies });
    assert.equal(result.stderr, '');
    assert.equal(
      result.stdout,
      [
        'KEY     TYPE     STATUS  DUE         ASSIGNEE  TITLE',
        'MAIN-1  epic     作業中  -           -         エピック',
        'MAIN-2  story    作業中  -           -           ストーリー',
        'MAIN-3  subtask  作業中  -           ハルカ        子',
        'MAIN-5  task     Done    -           -         終わった親',
        'MAIN-6  subtask  作業中  12-01 late  -           残った子',
        '',
      ].join('\n'),
    );
  });

  test('入っているスペースが1つなら選び、種類を操作の入力にして渡す。一覧は1回だけ取る', async () => {
    const result = await banmen(['list', '--type', 'bug'], {
      replies: { ...replies, 'backlog-tree': { today: '2026-12-31', epics: [], stories: [], subtasks: [] } },
    });
    assert.deepEqual([result.code, result.stdout], [0, 'No issues.\n']);
    assert.deepEqual(result.calls.find((call) => call.path.endsWith('backlog-tree'))?.body, {
      space_id: SPACE,
      issue_type: 'bug',
    });
    assert.equal(result.lists(), 1);
  });

  test('--mine は自分の課題とその親だけにする。種類を問わず、検索の続きも最後まで読む', async () => {
    const story = (id: string, subtasks: Json[] = []) =>
      issue({ id, issue_key: id.toUpperCase(), title: id, issue_type: 'bug', subtasks });
    const subtask = (id: string) => issue({ id, issue_key: id.toUpperCase(), title: id });
    const body = {
      today: '2026-12-31',
      epics: [
        issue({ id: 'e-1', issue_key: 'E-1', title: 'e-1', stories: [story('s-1'), story('s-2')] }),
        issue({ id: 'e-2', issue_key: 'E-2', title: 'e-2', stories: [story('s-3')] }),
      ],
      stories: [story('s-4', [subtask('t-1'), subtask('t-2')]), story('s-5')],
      subtasks: [subtask('t-3')],
      extra: 1,
    };
    const next = { updated_at: 'x', id: 's-1' };
    const pages = (input: Json): Reply =>
      input.before === undefined ? { issues: [{ id: 's-1' }], next } : { issues: [{ id: 't-2' }], next: null };
    const options = { replies: { ...replies, 'backlog-tree': body, 'issue-search': pages } };
    const result = await banmen(['list', '--mine'], options);
    assert.deepEqual(result.stdout.match(/^[A-Z]-\d/gm), ['E-1', 'S-1', 'S-4', 'T-2'], result.stdout + result.stderr);
    const searches = result.calls.filter((call) => call.path.endsWith('issue-search')).map((call) => call.body);
    const input = { space_ids: [SPACE], assignee_ids: ['me'], status: 'open' };
    assert.deepEqual(searches, [input, { ...input, before: next }]);
    const json = JSON.parse((await banmen(['list', '--mine', '--json'], options)).stdout) as typeof body;
    assert.deepEqual([json.extra, json.epics.length, json.stories.length, json.subtasks], [1, 1, 1, []]);
  });

  test('--space は短い名前でも UUID でも受ける。UUID なら my-spaces を読まない', async () => {
    const two = mySpaces([
      { id: SPACE, space_slug: 'main', name: '制作班' },
      { id: OTHER_SPACE, space_slug: 'ops', name: '運用班' },
    ]);
    const spaceOf = async (space: string, profile: Options['profile'] = {}) => {
      const result = await banmen(['list', '--json', ...(space ? ['--space', space] : [])], {
        replies: { ...replies, 'my-spaces': two },
        profile,
      });
      return { ...result, space: (result.calls.at(-1)?.body as Json)?.space_id };
    };
    assert.equal((await spaceOf('OPS')).space, OTHER_SPACE);
    assert.equal((await spaceOf('', { space: 'ops' })).space, OTHER_SPACE);
    const direct = await spaceOf(OTHER_SPACE);
    assert.equal(direct.space, OTHER_SPACE);
    assert.equal(direct.calls.length, 1);
    for (const [space, message] of [
      ['', /choose a space with --space \(main, ops\)/],
      ['nope', /choose from main, ops/],
    ] as const) {
      const result = await spaceOf(space);
      assert.equal(result.code, 2);
      assert.match(JSON.parse(result.stderr).error.message, message);
      assert.ok(result.calls.every((call) => call.path === '/api/my-spaces'));
    }
  });

  test('UUID のスペースでも、操作の一覧は1回だけ取る', async () => {
    for (const args of [['--space', SPACE], []]) {
      const result = await banmen(['list', ...args], { replies, profile: { space: SPACE } });
      assert.deepEqual([result.code, result.lists(), result.calls.length], [0, 1, 2]);
    }
  });

  test('空のスペースの設定は、無いのと同じ', async () => {
    assert.equal((await banmen(['list'], { replies, profile: { space: '' } })).code, 0);
  });

  test('チームのスペースを読めなかったときと、上限で読まれなかったときは、入っていないと言わない', async () => {
    const none = { teams: [], omitted_teams: 0, failed_teams: [] };
    for (const [spaces, code, message] of [
      [{ ...none, failed_teams: [{ slug: 'aoba', name: 'あおば', kind: 'team' }] }, 1, /could not read/],
      [{ ...none, omitted_teams: 2 }, 2, /UUID/],
      [none, 2, /do not belong/],
    ] as const) {
      const result = await banmen(['list'], { replies: { ...replies, 'my-spaces': spaces } });
      assert.equal(result.code, code);
      assert.match(result.stderr, message);
    }
  });

  test('スペースの名前にある端末を操作する文字も取り除く', async () => {
    const two = mySpaces([
      { id: SPACE, space_slug: 'a\u001b[2J' },
      { id: OTHER_SPACE, space_slug: 'b' },
    ]);
    const result = await banmen(['list'], { replies: { ...replies, 'my-spaces': two } });
    assert.ok(!result.stderr.includes('\u001b'));
  });

  test('--team me は、個人用か旧共有チームかを選ばせて何も送らない', async () => {
    const result = await banmen(['list', '--team', 'me'], { replies });
    assert.deepEqual([result.code, result.calls], [2, []]);
    assert.match(result.stderr, /--team \/me .* --team ~me/);
  });

  test('個人用は --team /me で、自分のスペースを選ぶ', async () => {
    const personal = {
      teams: [
        { team: { slug: 'me', name: '個人', kind: 'personal' }, me_id: 'u7', spaces: [{ id: SPACE, space_slug: 'p' }] },
      ],
      omitted_teams: 0,
      failed_teams: [],
    };
    const result = await banmen(['list', '--team', '/me'], { replies: { ...replies, 'my-spaces': personal } });
    assert.equal(result.code, 0, result.stderr);
    assert.ok(result.calls.some((call) => call.path === '/api/me/backlog-tree'));
  });

  test('知らない種類とオプションは、何も送らずに使い方の誤りにする', async () => {
    for (const args of [['--type', 'epic'], ['--color'], ['--type'], ['--mine', '--mine'], ['extra']]) {
      const result = await banmen(['list', ...args], { replies });
      assert.deepEqual([args, result.code, result.stdout, result.calls], [args, 2, '', []]);
      assert.match(result.stderr, /^Error: .* \(usage\)\n$/);
    }
  });
});

describe('banmen search', () => {
  test('語をつないで探し、結果を出す', async () => {
    const issues = [
      hit(),
      hit({ kind: 'story', issue_type: 'bug', issue_key: 'MAIN-2', completed_at: '2026-11-01T00:00:00Z' }),
      hit({ kind: 'epic', issue_key: undefined }),
    ];
    const result = await banmen(['search', '宛名', 'そろえ'], { replies: { 'issue-search': { issues, next: null } } });
    assert.deepEqual(result.calls, [{ path: '/api/aoba/issue-search', body: { query: '宛名 そろえ' } }]);
    assert.equal(result.stderr, '');
    assert.equal(
      result.stdout,
      [
        'KEY      TYPE     STATE  UPDATED     TITLE',
        'MAIN-13  subtask  open   2026-10-13  宛名をそろえる',
        'MAIN-2   bug      done   2026-10-13  宛名をそろえる',
        '-        epic     open   2026-10-13  宛名をそろえる',
        '',
      ].join('\n'),
    );
  });

  test('--space を渡したときだけ、そのスペースに絞る', async () => {
    const replies = { 'my-spaces': ONE_SPACE, 'issue-search': { issues: [], next: null } };
    const narrowed = await banmen(['search', 'x', '--space', 'main'], { replies });
    assert.deepEqual(narrowed.calls.at(-1)?.body, { query: 'x', space_ids: [SPACE] });
    const all = await banmen(['search', 'x'], { replies, profile: { space: SPACE } });
    assert.deepEqual(all.calls.at(-1)?.body, { query: 'x' });
  });

  test('続きがあることは標準エラーで知らせる', async () => {
    const result = await banmen(['search', '宛名'], {
      replies: { 'issue-search': { issues: [hit()], next: { updated_at: 'x', id: 'y' } } },
    });
    assert.equal(result.code, 0);
    assert.match(result.stderr, /Add words/);
    assert.doesNotMatch(result.stdout, /Add words/);
  });

  test('語が無ければ送らない。-- の後はハイフンで始まる語も受ける', async () => {
    assert.equal((await banmen(['search', ' '])).code, 2);
    const result = await banmen(['search', '--', '--json'], {
      replies: { 'issue-search': { issues: [], next: null } },
    });
    assert.deepEqual([result.code, result.stdout], [0, 'No issues.\n']);
    assert.deepEqual(result.calls[0]?.body, { query: '--json' });
  });
});

describe('banmen show', () => {
  const detail = {
    subtask: {
      title: '宛名をそろえる',
      body_md: '一行目\r\n\u001b[2J二行目',
      points: 2,
      due_on: '2026-12-30',
      link_url: 'https://example.com/7',
      assignee: { id: 'u1', name: 'ハルカ', left: false },
      completed_at: null,
    },
    column: { id: 'c1', name: '作業中', is_done: false },
    story: { id: 's1', title: '請求書を直す', issue_key: 'MAIN-7' },
    today: '2026-12-31',
  };
  const replies = {
    'issue-search': { issues: [hit({ issue_key: 'MAIN-130', id: 'other' }), hit()], next: null },
    'subtask-detail': detail,
    'column-list': columns,
  };

  test('小文字の課題 ID でも引き、同じ番号の課題だけを選んで詳細を出す', async () => {
    const result = await banmen(['show', 'main-13'], { replies, profile: { space: OTHER_SPACE } });
    assert.equal(result.stderr, '');
    assert.equal(
      result.stdout,
      `MAIN-13  宛名をそろえる

  Type:      subtask
  Status:    作業中
  Assignee:  ハルカ
  Due:       2026-12-30 late
  Points:    2
  Parent:    MAIN-7  請求書を直す
  Link:      https://example.com/7

一行目
 [2J二行目
`,
    );
    assert.deepEqual(result.calls[0]?.body, { query: 'MAIN-13' });
    // 設定の既定のスペースではなく、課題のあるスペースで引く
    assert.deepEqual(result.calls.find((call) => call.path.endsWith('subtask-detail'))?.body, {
      space_id: SPACE,
      subtask_id: 't13',
    });
  });

  test('ストーリーは受け入れ条件と子の数を、エピックは中の数を出す', async () => {
    const story = await banmen(['show', 'MAIN-13'], {
      replies: {
        ...replies,
        'issue-search': { issues: [hit({ kind: 'story', issue_type: 'story' })], next: null },
        'story-get': {
          story: { title: '題', issue_type: 'story', acceptance_criteria_md: '- 直る', due_on: null, points: null },
          column_id: 'c9',
          completed_at: '2026-12-01T00:00:00Z',
          children: { subtasks: 3 },
          open_subtask_count: 0,
        },
      },
    });
    assert.match(story.stdout, /Status: {4}Done\n/);
    assert.match(story.stdout, /Subtasks: {2}3 \(0 open\)\n/);
    assert.match(story.stdout, /\n\nAcceptance criteria:\n- 直る\n$/);
    const epic = await banmen(['show', 'MAIN-13'], {
      replies: {
        ...replies,
        'issue-search': { issues: [hit({ kind: 'epic' })], next: null },
        'epic-get': {
          epic: { title: '題', due_on: null },
          column_id: 'c1',
          completed_at: null,
          assignee: { name: 'ミナト' },
          children: { stories: 2, subtasks: 5 },
        },
      },
    });
    assert.match(epic.stdout, /Assignee: {2}ミナト\n/);
    assert.match(epic.stdout, /Issues: {4}2\n {2}Subtasks: {2}5\n$/);
    assert.doesNotMatch(epic.stdout, /Points/);
  });

  test('ミーティングは担当と期日の代わりに、日時と参加者を出す', async () => {
    const result = await banmen(['show', 'MAIN-13'], {
      replies: {
        ...replies,
        'issue-search': { issues: [hit({ kind: 'story', issue_type: 'meeting' })], next: null },
        'story-get': {
          story: {
            title: '定例',
            issue_type: 'meeting',
            meeting: {
              scheduled_on: '2027-01-05',
              start_minute: 570,
              end_minute: 1440,
              participants: [{ name: 'ハルカ' }, { name: 'ミナト' }],
            },
          },
          column_id: 'c1',
          completed_at: null,
        },
      },
    });
    assert.match(result.stdout, /When: +2027-01-05 09:30-24:00\n +Participants: +ハルカ, ミナト\n/);
    assert.doesNotMatch(result.stdout, /Assignee|Due|Points/);
  });

  test('無い課題 ID は not_found で 1、形の違う課題 ID は送らずに 2', async () => {
    const missing = await banmen(['show', 'MAIN-9'], { replies });
    assert.deepEqual([missing.code, missing.stdout], [1, '']);
    assert.match(missing.stderr, /^Error: MAIN-9 was not found .* \(not_found\)\n$/);
    for (const key of ['13', 'MAIN', 'MAIN-0', 'MAIN-13x', '-1']) {
      const result = await banmen(['show', key], { replies });
      assert.deepEqual([key, result.code, result.calls.length], [key, 2, 0]);
    }
  });
});

describe('--json', () => {
  const replies = {
    today: { tasks: [], extra: { 残す: [1, null] } },
    'my-spaces': ONE_SPACE,
    'backlog-tree': { today: '2026-12-31', epics: [], extra: 1 },
    'issue-search': { issues: [hit()], next: null },
    'subtask-detail': { subtask: { title: '題' }, extra: 2 },
  };

  for (const [args, name] of [
    [['today'], 'today'],
    [['list'], 'backlog-tree'],
    [['search', '宛名'], 'issue-search'],
    [['show', 'MAIN-13'], 'subtask-detail'],
  ] as const) {
    test(`${args.join(' ')} は ${name} の応答を、banmen call と同じ形でそのまま出す`, async () => {
      const result = await banmen([...args, '--json'], { replies, terminal: { columns: 40, color: true } });
      assert.equal(result.stdout, JSON.stringify(replies[name], null, 2) + '\n');
      assert.deepEqual([result.code, result.stderr], [0, '']);
      // 表のためだけに使う操作は呼ばない
      assert.ok(result.calls.every((call) => !call.path.endsWith('column-list')));
    });
  }

  test('call と ops に付けても、同じ JSON を出す', async () => {
    for (const args of [['call', 'today'], ['ops'], ['ops', 'today']]) {
      const plain = await banmen(args, { replies });
      assert.equal(plain.code, 0);
      assert.equal((await banmen([...args, '--json'], { replies })).stdout, plain.stdout);
      assert.equal((await banmen([args[0]!, '--json', ...args.slice(1)], { replies })).stdout, plain.stdout);
    }
    // 値を取るオプションの値としては受けない
    assert.equal((await banmen(['call', 'today', '--team', '--json'], { replies })).code, 2);
  });
});

describe('誤り', () => {
  const refused = {
    status: 400,
    body: { error: { code: 'invalid_input', message: 'invalid input', details: [{ path: 'query', message: 'long' }] } },
  };

  test('API の誤りは文で出し、--json では banmen call と同じ JSON を出す。どちらも 1', async () => {
    const replies = { 'issue-search': refused };
    const human = await banmen(['search', 'x'], { replies });
    assert.deepEqual([human.code, human.stdout], [1, '']);
    assert.equal(human.stderr, 'Error: invalid input (invalid_input, status 400)\n  query: long\n');
    const json = await banmen(['search', 'x', '--json'], { replies });
    const call = await banmen(['call', 'issue-search'], { replies });
    assert.deepEqual([json.code, json.stderr], [1, call.stderr]);
  });

  test('Banmen の外が返した誤りも文で出す', async () => {
    const result = await banmen(['today'], { replies: { today: { status: 502, body: {} } } });
    assert.equal(result.stderr, 'Error: the server returned an error (status 502)\n');
  });

  test('誤りの文からも、端末を操作する文字を取り除く', async () => {
    const reply = { status: 400, body: { error: { code: 'x\u009b', message: '\u001b]0;題\u0007\n' } } };
    const { stderr } = await banmen(['today'], { replies: { today: reply } });
    // eslint-disable-next-line no-control-regex
    assert.doesNotMatch(stderr.trimEnd(), /[\u0000-\u001f\u007f-\u009f]/);
  });

  test('知らないオプションの = の後ろは、誤りの文に出さない', async () => {
    const secret = await banmen(['today', `--token=${TOKEN}`]);
    assert.equal(
      secret.stderr,
      'Error: unknown option --token (usage: banmen today; put -- before words that start with a hyphen) (usage)\n',
    );
  });

  test('全部のスペースを見るコマンドは --space を断り、設定の既定のスペースは無視する', async () => {
    for (const args of [['today'], ['show', 'MAIN-1']]) {
      const result = await banmen([...args, '--space', 'main']);
      assert.deepEqual([result.code, result.calls], [2, []]);
    }
    const kept = await banmen(['today'], { replies: { today: { tasks: [] } }, profile: { space: SPACE } });
    assert.equal(kept.code, 0);
  });

  test('つながらないときは 3', async () => {
    const human = await banmen(['today'], { throws: true });
    assert.deepEqual([human.code, human.stderr], [3, 'Error: fetch failed (connection_failed)\n']);
    const json = await banmen(['today', '--json'], { throws: true });
    assert.deepEqual([json.code, JSON.parse(json.stderr).error.code], [3, 'connection_failed']);
  });

  test('引数を読み切れなくても、--json があれば JSON で出す', async () => {
    const result = await banmen(['today', '--nope', '--json']);
    assert.equal(JSON.parse(result.stderr).error.code, 'usage');
  });

  test('チームが決まっていなければ、決め方を案内して送らない', async () => {
    const result = await banmen(['today'], { profile: { team: undefined } });
    assert.deepEqual([result.code, result.calls], [2, []]);
    assert.match(result.stderr, /banmen config set team/);
  });

  test('使う操作が一覧に無ければ、操作を送らずに更新を案内する', async () => {
    const catalog = CATALOG.filter((item) => item.name !== 'column-list');
    const result = await banmen(['list'], { catalog, replies: { 'my-spaces': ONE_SPACE } });
    assert.deepEqual([result.code, result.calls], [2, []]);
    assert.match(result.stderr, /column-list.*banmen update/);
  });
});

describe('banmen help', () => {
  test('help、--help、-h は同じ一覧を出し、設定を読まず、何も送らない', async () => {
    const outputs = [];
    for (const args of [['help'], ['--help'], ['-h'], ['help', '--help'], ['help', '-h']]) {
      const result = await banmen(args, { throws: true, profile: { token: undefined } });
      assert.deepEqual([result.code, result.stderr, result.calls], [0, '', []]);
      outputs.push(result.stdout);
    }
    assert.equal(new Set(outputs).size, 1);
    for (const name of ['today', 'list', 'search', 'show', 'call', '--json'])
      assert.ok(outputs[0]!.includes(name), name);
    assert.ok(outputs[0]!.split('\n').every((line) => line.length <= 80));
  });

  test('--all は全部の操作の名前と説明を表で、--json を足すと banmen ops と同じ JSON で出す', async () => {
    const all = await banmen(['help', '--all']);
    assert.match(all.stdout, /^OPERATION +MODE +DESCRIPTION\n/);
    assert.equal(all.stdout.trimEnd().split('\n').length, CATALOG.length + 1);
    assert.equal((await banmen(['help', '--all', '--json'])).stdout, (await banmen(['ops'])).stdout);
    assert.equal((await banmen(['help', '--json'])).code, 2);
  });

  test('コマンドの --help は使い方だけを出し、何も送らない', async () => {
    const result = await banmen(['list', '--mine', '--help'], { throws: true });
    assert.deepEqual([result.code, result.stderr], [0, '']);
    assert.equal((await banmen(['list', '-h'], { throws: true })).stdout, result.stdout);
    assert.match(result.stdout, /Usage: banmen list \[--mine\]/);
    for (const option of ['--mine', '--type', '--json', '--team', '--space', '--profile', '--no-color', '-h, --help'])
      assert.ok(result.stdout.includes(`\n  ${option}`), option);
    assert.ok(!(await banmen(['today', '--help'])).stdout.includes('--space'));
  });
});

test('色は端末のときだけ、期限切れと完了に付ける', async () => {
  const tasks = [
    { issue_key: 'A-1', title: '題', due_on: '2026-12-30', completed_at: null, today: '2026-12-31', space_name: 'x' },
  ];
  const colored = await banmen(['today'], { replies: { today: { tasks } }, terminal: { columns: 80, color: true } });
  assert.ok(colored.stdout.includes('\u001b[31m12-30 late\u001b[0m'));
  const piped = await banmen(['today'], { replies: { today: { tasks } } });
  assert.ok(!piped.stdout.includes('\u001b'));
  const plain = await banmen(['today', '--no-color'], {
    replies: { today: { tasks } },
    terminal: { columns: 80, color: true },
  });
  assert.equal(plain.code, 0);
  assert.ok(plain.stdout.includes('12-30 late') && !plain.stdout.includes('\u001b'));
});
