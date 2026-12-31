// 書く短いコマンド（new、move、done、reopen、comment、log）を、偽のサーバーで確かめる
import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { main } from './main.ts';

const SPACE = '019a0000-0000-7000-8000-000000000401';
type Json = Record<string, unknown>;
type Reply = Json | { status: number; body: Json };

const KINDS = ['epic', 'story', 'subtask'];
const WRITES = [
  'story-create',
  'subtask-create',
  'comment-create',
  'work-log-add',
  ...KINDS.flatMap((kind) => [`${kind}-status-set`, `${kind}-complete`, `${kind}-reopen`]),
];
const catalogOf = (writes: string[]) => [
  ...[
    ['my-spaces', 'outside'],
    ['issue-search', 'team'],
    ['column-list', 'space'],
  ].map(([name, scope]) => ({ name, scope, mode: 'read' })),
  ...writes.map((name) => ({ name, scope: 'space', mode: 'write' })),
];

const issues = [
  { kind: 'epic', id: 'e1', title: 'エピック', issue_key: 'MAIN-1' },
  { kind: 'story', id: 's2', title: '親', issue_key: 'MAIN-2' },
  { kind: 'subtask', id: 't3', title: '子\u001b[2J', issue_key: 'MAIN-3' },
  { kind: 'story', id: 's4', title: '済み', issue_key: 'MAIN-4', completed_at: '2026-12-01T00:00:00Z' },
].map((issue) => ({ completed_at: null, space: { id: SPACE, name: '制作班' }, ...issue }));

const DEFAULTS: Record<string, Reply> = {
  'issue-search': { issues, next: null },
  'my-spaces': {
    teams: [{ team: { slug: 'aoba' }, me_id: 'u1', spaces: [{ id: SPACE, space_slug: 'main' }] }],
    omitted_teams: 0,
    failed_teams: [],
  },
  'column-list': {
    columns: [
      { id: 'c1', name: '未着手', is_done: false },
      { id: 'c2', name: 'In Review', is_done: false },
      { id: 'c9', name: '', is_done: true },
    ],
  },
  'story-create': { story: { title: '題', issue_key: 'MAIN-9' } },
  'subtask-create': { subtask: { title: '題', issue_key: 'MAIN-10' } },
  'work-log-add': { logs: [], total_minutes: 165, count: 2 },
};

async function banmen(argv: string[], replies: Record<string, Reply | Error> = {}, writes = WRITES) {
  // 書き込みだけを並べる
  const sent: [string, unknown][] = [];
  let stdout = '';
  let stderr = '';
  const code = await main(argv, {
    fetch: (async (input: string, init: RequestInit) => {
      const name = new URL(input).pathname.split('/').at(-1)!;
      if (name === 'operation-list') {
        const operations = catalogOf(writes).map((item) => ({
          ...item,
          description: '説明',
          input_schema: { type: 'object' },
          output_schema: { type: 'object' },
        }));
        return Response.json({ operations });
      }
      if (WRITES.includes(name)) sent.push([name, JSON.parse(String(init.body))]);
      const reply = replies[name] ?? DEFAULTS[name] ?? { ok: name };
      if (reply instanceof Error) throw reply;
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
      read: async () => ({ profiles: { main: { token: 'bnp_x', team: 'aoba' } } }),
      write: async () => assert.fail('設定を書かない'),
    },
  });
  return { code, stdout, stderr, sent };
}

describe('banmen new', () => {
  test('既定ではタスクを、入っている1つのスペースに作る', async () => {
    const result = await banmen(['new', '送付先を', '直す']);
    assert.deepEqual([result.code, result.stdout, result.stderr], [0, 'Created MAIN-9  題\n', '']);
    assert.deepEqual(result.sent, [['story-create', { space_id: SPACE, title: '送付先を 直す', issue_type: 'task' }]]);
  });

  test('種類、期日、自分の担当を渡す。親がエピックならその中に作る', async () => {
    const { sent } = await banmen([
      'new',
      '題',
      '--type',
      'bug',
      '--due',
      '2027-01-10',
      '--mine',
      '--parent',
      'main-1',
    ]);
    assert.deepEqual(sent, [
      [
        'story-create',
        {
          space_id: SPACE,
          title: '題',
          due_on: '2027-01-10',
          assignee_user_id: 'u1',
          issue_type: 'bug',
          epic_id: 'e1',
        },
      ],
    ]);
  });

  test('親がストーリーならサブタスクを作る', async () => {
    const result = await banmen(['new', '題', '--parent', 'MAIN-2']);
    assert.equal(result.stdout, 'Created MAIN-10  題\n');
    assert.deepEqual(result.sent, [['subtask-create', { space_id: SPACE, title: '題', story_id: 's2' }]]);
  });

  test('合わない組み合わせは、何も書かずに 2', async () => {
    for (const args of [
      [],
      ['題', '--type', 'meeting'],
      ['題', '--due', '1/10'],
      ['題', '--parent', 'MAIN-3'],
      ['題', '--parent', 'MAIN-2', '--type', 'bug'],
      ['題', '--parent', 'MAIN-1', '--space', 'main'],
    ]) {
      const result = await banmen(['new', ...args]);
      assert.deepEqual([args, result.code, result.stdout, result.sent], [args, 2, '', []]);
    }
  });

  test('書いた後の応答の形が違っても、失敗と言わない', async () => {
    const result = await banmen(['new', '題'], { 'story-create': {} });
    assert.deepEqual([result.code, result.stdout], [0, 'Created 題\n']);
  });
});

describe('banmen move', () => {
  test('ステータスを名前で指す。空白のある名前と、大文字と小文字の違いも受ける。done は完了', async () => {
    for (const [args, column] of [
      [['未着手'], 'c1'],
      [['in', 'review'], 'c2'],
      [['done'], 'c9'],
    ] as const) {
      const result = await banmen(['move', 'MAIN-3', ...args]);
      assert.equal(result.code, 0, result.stderr);
      assert.deepEqual(result.sent, [['subtask-status-set', { space_id: SPACE, subtask_id: 't3', column_id: column }]]);
    }
    assert.equal((await banmen(['move', 'MAIN-2', '未着手'])).stdout, 'Moved MAIN-2  親\nStatus: 未着手\n');
    assert.equal((await banmen(['move', 'MAIN-1', '未着手'])).sent[0]?.[0], 'epic-status-set');
  });

  test('done という名前のほかのステータスがあっても、done は完了に当てる。大小だけ違う名前は選ばせる', async () => {
    const columns = {
      columns: [
        { id: 'a', name: 'Done', is_done: false },
        { id: 'b', name: 'review', is_done: false },
        { id: 'c', name: 'Review', is_done: false },
        { id: 'z', name: '', is_done: true },
      ],
    };
    for (const [status, column] of [
      ['done', 'z'],
      ['Done', 'z'],
      ['Review', 'c'],
    ] as const) {
      const { sent } = await banmen(['move', 'MAIN-3', status], { 'column-list': columns });
      assert.equal((sent[0]?.[1] as Json).column_id, column);
    }
    const unclear = await banmen(['move', 'MAIN-3', 'REVIEW'], { 'column-list': columns });
    assert.deepEqual([unclear.code, unclear.sent], [2, []]);
  });

  test('無いステータスは、何も変えずに使える名前を並べて 2', async () => {
    const result = await banmen(['move', 'MAIN-3', '確認中']);
    assert.deepEqual([result.code, result.stdout, result.sent], [2, '', []]);
    assert.equal(
      result.stderr,
      'Error: no status "確認中" in this space (choose from 未着手, In Review, done) (usage)\n',
    );
  });
});

describe('banmen done と banmen reopen', () => {
  test('種類に合う操作で完了にし、戻し方を伝える。題名の端末を操作する文字は出さない', async () => {
    const result = await banmen(['done', 'MAIN-3']);
    assert.equal(result.stdout, 'Done MAIN-3  子 [2J\nUndo: banmen reopen MAIN-3\n');
    assert.deepEqual(result.sent, [['subtask-complete', { space_id: SPACE, subtask_id: 't3' }]]);
    assert.deepEqual((await banmen(['done', 'MAIN-1'])).sent, [['epic-complete', { space_id: SPACE, epic_id: 'e1' }]]);
    const reopened = await banmen(['reopen', 'MAIN-4']);
    assert.equal(reopened.stdout, 'Reopened MAIN-4  済み\n');
    assert.deepEqual(reopened.sent, [['story-reopen', { space_id: SPACE, story_id: 's4' }]]);
  });

  test('もう完了したもの、完了していないものは、書かずに 2', async () => {
    const done = await banmen(['done', 'MAIN-4']);
    assert.deepEqual([done.code, done.sent, done.stderr], [2, [], 'Error: MAIN-4 is already done (usage)\n']);
    const open = await banmen(['reopen', 'MAIN-2']);
    assert.deepEqual([open.code, open.sent, open.stderr], [2, [], 'Error: MAIN-2 is not done (usage)\n']);
  });

  test('今の状態と合わないときは、理由も出して 1', async () => {
    const body = { error: { code: 'conflict', message: 'conflict', details: { reason: 'open_subtasks' } } };
    const result = await banmen(['done', 'MAIN-2'], { 'story-complete': { status: 409, body } });
    assert.deepEqual([result.code, result.stdout], [1, '']);
    assert.equal(result.stderr, 'Error: conflict (conflict, status 409)\n  reason: open_subtasks\n');
  });
});

describe('banmen comment と banmen log', () => {
  test('サブタスクにコメントを書く。ほかの種類は書かずに 2', async () => {
    const result = await banmen(['comment', 'MAIN-3', '見た', '次へ']);
    assert.equal(result.stdout, 'Commented on MAIN-3  子 [2J\n');
    assert.deepEqual(result.sent, [['comment-create', { space_id: SPACE, subtask_id: 't3', body_md: '見た 次へ' }]]);
    const indented = await banmen(['comment', 'MAIN-3', '--', '    code\n', '--json']);
    assert.equal((indented.sent[0]?.[1] as Json).body_md, '    code\n --json');
    for (const args of [['MAIN-2', '文'], ['MAIN-3'], ['MAIN-3', ' ']]) {
      const refused = await banmen(['comment', ...args]);
      assert.deepEqual([args, refused.code, refused.sent], [args, 2, []]);
    }
  });

  test('時間を分に直して記録し、合計を出す', async () => {
    const result = await banmen(['log', 'MAIN-2', '1h30m', '--note', '調べた', '--on', '2026-12-30']);
    assert.equal(result.stdout, 'Logged 1h30m on 2026-12-30 for MAIN-2  親\nTotal: 2h45m\n');
    assert.deepEqual(result.sent, [
      ['work-log-add', { space_id: SPACE, story_id: 's2', worked_on: '2026-12-30', minutes: 90, note: '調べた' }],
    ]);
    for (const [time, minutes] of [
      ['2h', 120],
      ['45m', 45],
    ] as const)
      assert.equal(((await banmen(['log', 'MAIN-3', time])).sent[0]?.[1] as Json).minutes, minutes);
  });

  test('日付を省くと、この端末の今日にする', async () => {
    const now = new Date();
    const { sent } = await banmen(['log', 'MAIN-3', '1h']);
    const [year, month, day] = String((sent[0]?.[1] as Json).worked_on)
      .split('-')
      .map(Number);
    assert.ok(Math.abs(new Date(year!, month! - 1, day).getTime() - now.getTime()) < 2 * 86_400_000);
  });

  test('読めない時間と日付、エピックは、書かずに 2', async () => {
    for (const args of [
      ['MAIN-3', '90'],
      ['MAIN-3', 'h'],
      ['MAIN-3', '1.5h'],
      ['MAIN-3', '30m1h'],
      ['MAIN-3', '1h', '--on', 'today'],
      ['MAIN-1', '1h'],
      ['MAIN-3'],
    ]) {
      const result = await banmen(['log', ...args]);
      assert.deepEqual([args, result.code, result.sent], [args, 2, []]);
    }
  });
});

describe('書くコマンドに共通の決まり', () => {
  test('書けているかもしれない誤りのときだけ、確かめるよう伝える。--json では JSON だけを出す', async () => {
    const note = 'The change may have been saved.';
    const failed = (status: number) => ({ status, body: { error: { code: 'x', message: 'x' } } });
    for (const [reply, code, expected] of [
      [failed(503), 1, true],
      [new TypeError('fetch failed'), 3, true],
      [failed(409), 1, false],
    ] as const) {
      const result = await banmen(['new', '題'], { 'story-create': reply });
      assert.deepEqual([result.code, result.stderr.includes(note), result.sent.length], [code, expected, 1]);
      const json = await banmen(['new', '題', '--json'], { 'story-create': reply });
      assert.doesNotThrow(() => JSON.parse(json.stderr));
    }
    // 読む途中の失敗は、何も書いていない
    const reading = await banmen(['done', 'MAIN-3'], { 'issue-search': failed(503) });
    assert.deepEqual([reading.code, reading.stderr.includes(note)], [1, false]);
  });

  test('--mine で自分の ID を引けないチームでは、書かずに 2', async () => {
    const result = await banmen(['new', '題', '--mine', '--space', SPACE], {
      'my-spaces': { teams: [], omitted_teams: 1, failed_teams: [] },
    });
    assert.deepEqual([result.code, result.sent], [2, []]);
    assert.match(result.stderr, /without --mine/);
  });

  const cases: [string[], string][] = [
    [['new', '題'], 'story-create'],
    [['move', 'MAIN-3', '未着手'], 'subtask-status-set'],
    [['done', 'MAIN-3'], 'subtask-complete'],
    [['reopen', 'MAIN-4'], 'story-reopen'],
    [['comment', 'MAIN-3', '文'], 'comment-create'],
    [['log', 'MAIN-3', '1h'], 'work-log-add'],
  ];
  for (const [args, name] of cases) {
    test(`${args[0]!}: --json は ${name} の応答をそのまま出す`, async () => {
      const reply = { 残す: [1, null] };
      const result = await banmen([...args, '--json'], { [name]: reply });
      assert.deepEqual([result.code, result.stdout, result.stderr], [0, JSON.stringify(reply, null, 2) + '\n', '']);
    });

    test(`${args[0]!}: 読み取りのトークンでは何も書かず、書き込みのトークンが要ると伝える`, async () => {
      const result = await banmen(args, {}, []);
      assert.deepEqual([result.code, result.stdout, result.sent], [2, '', []]);
      assert.match(result.stderr, /needs a token that can write/);
    });

    test(`${args[0]!}: つながらなくても送り直さず 3`, async () => {
      const result = await banmen(args, { [name]: new TypeError('fetch failed') });
      assert.deepEqual([result.code, result.stdout, result.sent.length], [3, '', 1]);
    });
  }
});
