// 定番のコマンドとオプション（--help、help <コマンド>、version、--名前=値、--、config get/unset、打ち間違いの案内）を、偽のサーバーで確かめる
import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { PAGES, closest, wantsHelp } from './help.ts';
import { main, type Config } from './main.ts';
import { SHORT_COMMANDS } from './short.ts';
import { VERSION } from './version.ts';

const TOKEN = `bnp_${'H'.repeat(43)}`;
const operations = [
  {
    name: 'note-add',
    description: 'メモを足す',
    mode: 'write',
    scope: 'team',
    input_schema: { type: 'object', properties: { text: { type: 'string' }, count: { type: 'integer' } } },
    output_schema: { type: 'object' },
  },
];

async function banmen(
  argv: string[],
  options: { config?: Config; env?: Record<string, string>; offline?: boolean } = {},
) {
  const calls: { path: string; body: unknown }[] = [];
  let config = structuredClone(options.config ?? { profiles: { main: { token: TOKEN, team: 'aoba' } } });
  let writes = 0;
  let stdout = '';
  let stderr = '';
  const code = await main(argv, {
    fetch: (async (input: string, init: RequestInit) => {
      const path = new URL(input).pathname;
      if (options.offline) assert.fail(`${path} に送った`);
      if (path === '/api/operation-list') return Response.json({ operations });
      calls.push({ path, body: JSON.parse(String(init.body)) });
      return Response.json({ ok: true });
    }) as typeof fetch,
    env: options.env ?? {},
    stdout: (text) => {
      stdout += text;
    },
    stderr: (text) => {
      stderr += text;
    },
    readStdin: async () => '',
    config: {
      read: async () => (options.offline ? assert.fail('設定を読んだ') : config),
      write: async (next) => {
        writes++;
        config = next;
      },
    },
  });
  assert.ok(!(stdout + stderr).includes(TOKEN));
  return { code, stdout, stderr, calls, config, writes };
}
const messageOf = (result: { stderr: string }): string => JSON.parse(result.stderr).error.message;

describe('使い方', () => {
  const names = [...Object.keys(PAGES), ...SHORT_COMMANDS.filter((name) => name !== 'help')];

  test('全部のコマンドで、--help、-h、help <コマンド> が同じ文を出し、設定を読まず、何も送らない', async () => {
    for (const name of names) {
      const page = await banmen(['help', name], { offline: true });
      assert.deepEqual([page.code, page.stderr], [0, ''], name);
      assert.match(page.stdout, new RegExp(`Usage: banmen ${name}\\b`));
      assert.match(page.stdout, /^ {2}-h, --help +Show this help$/m);
      for (const flag of ['--help', '-h'])
        assert.equal((await banmen([name, flag], { offline: true })).stdout, page.stdout, `${name} ${flag}`);
    }
  });

  test('一覧の全部のコマンドに使い方があり、使い方のある全部のコマンドが一覧に並ぶ', async () => {
    const { stdout } = await banmen(['help'], { offline: true });
    const listed = [...stdout.matchAll(/^ {2}banmen ([a-z]+)/gm)]
      .map((match) => match[1]!)
      .filter((name) => name !== 'help');
    assert.deepEqual(listed.toSorted(), names.toSorted());
  });

  test('ほかの引数の後の --help も使い方になり、値の位置の -h と、-- の後は使い方にしない', async () => {
    assert.match((await banmen(['call', 'note-add', '--text', 'x', '--help'], { offline: true })).stdout, /^Call any/);
    assert.deepEqual((await banmen(['call', 'note-add', '--text', '-h'])).calls[0]!.body, { text: '-h' });
    assert.equal(wantsHelp(['--text=x', '-h'], []), true);
    assert.equal(wantsHelp(['--json', '-h'], ['json']), true);
    assert.equal(wantsHelp(['--', '--help'], []), false);
  });

  test('何も打たなければ一覧を標準エラーに出し、使い方の誤りのまま 2 で終わる', async () => {
    const result = await banmen([], { offline: true });
    assert.deepEqual([result.code, result.stdout], [2, '']);
    assert.equal(result.stderr, (await banmen(['help'], { offline: true })).stdout);
  });

  test('無いコマンドの使い方と、余分な引数は 2', async () => {
    const typo = await banmen(['help', 'lsit'], { offline: true });
    assert.deepEqual([typo.code, typo.stderr], [2, 'Error: no such command (did you mean "list"?) (usage)\n']);
    for (const args of [
      ['help', 'list', 'show'],
      ['help', 'list', '--all'],
    ])
      assert.equal((await banmen(args, { offline: true })).code, 2);
  });
});

test('version、--version、-v、-V はバージョンだけを出す', async () => {
  for (const name of ['version', '--version', '-v', '-V']) {
    const result = await banmen([name], { offline: true });
    assert.deepEqual([result.code, result.stdout, result.stderr], [0, `${VERSION}\n`, '']);
    assert.equal((await banmen([name, 'x'], { offline: true })).code, 2);
  }
});

describe('打ち間違い', () => {
  test('近いコマンドがあれば案内し、走らせない', async () => {
    for (const [typed, meant] of [
      ['tody', 'today'],
      ['lsit', 'list'],
      ['confg', 'config'],
      ['updaet', 'update'],
    ]) {
      const result = await banmen([typed!], { offline: true });
      assert.equal(result.code, 2);
      assert.ok(messageOf(result).includes(`did you mean "${meant}"?`), typed);
    }
  });

  test('遠い語には案内を付けない', () => {
    for (const word of ['x', 'launch', 'nope', TOKEN]) assert.equal(closest(word, SHORT_COMMANDS), undefined, word);
  });

  test('打った語は誤りの文に出さない（トークンを渡されることがある）', async () => {
    for (const args of [[TOKEN], ['help', TOKEN], [`--token=${TOKEN}`], ['call', 'x', `--token=${TOKEN}`, '--json=x']])
      assert.equal((await banmen(args)).code, 2);
  });

  test('コマンドの前のオプションは、後に書くよう案内する', async () => {
    assert.match(messageOf(await banmen(['--team', 'aoba', 'list'], { offline: true })), /put options after it/);
  });

  test('短いコマンドのオプションも案内する', async () => {
    assert.match((await banmen(['list', '--mien'])).stderr, /unknown option --mien \(did you mean --mine\?/);
  });
});

describe('--名前=値 と --', () => {
  test('banmen call は、空白で分けたときと同じ入力を送る。値の中の = は残す', async () => {
    const result = await banmen(['call', 'note-add', '--text=a=b', '--count=3', '--team=kaede']);
    assert.deepEqual(result.calls, [{ path: '/api/kaede/note-add', body: { text: 'a=b', count: 3 } }]);
  });

  test('= でつなげば、ハイフンで始まる値と空の値も渡せる', async () => {
    assert.deepEqual((await banmen(['call', 'note-add', '--text=--x'])).calls[0]!.body, { text: '--x' });
    assert.deepEqual((await banmen(['call', 'note-add', '--text='])).calls[0]!.body, { text: '' });
    assert.equal((await banmen(['call', 'note-add', '--text', '--x'])).code, 2);
  });

  test('短いコマンドも受ける。値を取らないオプションに値を付けると 2', async () => {
    // 値が合わないという誤りは、値を読めたことを示す
    assert.match((await banmen(['list', '--type=nope'])).stderr, /--type must be one of/);
    for (const args of [
      ['list', '--mine=true'],
      ['ops', '--json=true'],
    ])
      assert.match((await banmen(args)).stderr, /takes no value/);
  });

  test('-- の後は、banmen call でもオプションとして読まない', async () => {
    assert.deepEqual((await banmen(['call', 'note-add', '--text', 'x', '--', '{"count":2}'])).calls[0]!.body, {
      text: 'x',
      count: 2,
    });
    assert.equal((await banmen(['ops', '--', '--profile'])).code, 2);
  });
});

describe('banmen config get と unset', () => {
  const config: Config = {
    default_profile: 'main',
    profiles: { main: { token: TOKEN, team: 'aoba' }, work: { team: 'kaede', space: 's1' } },
  };

  test('get は値だけを出す。--profile で接続先を選び、環境変数の値は見ない', async () => {
    const env = { BANMEN_TEAM: 'env-team' };
    assert.equal((await banmen(['config', 'get', 'team'], { config, env })).stdout, 'aoba\n');
    assert.equal((await banmen(['config', 'get', 'team', '--profile', 'work'], { config })).stdout, 'kaede\n');
  });

  test('get は、無い項目なら not_found で 1、トークンは出さずに 2', async () => {
    const missing = await banmen(['config', 'get', 'space'], { config });
    assert.deepEqual([missing.code, JSON.parse(missing.stderr).error.code], [1, 'not_found']);
    assert.equal((await banmen(['config', 'get', 'token'], { config })).code, 2);
  });

  test('unset は選んだ接続先のその項目だけを消し、もう無ければ書かずに 0', async () => {
    const done = await banmen(['config', 'unset', 'team', '--profile=work'], { config });
    assert.deepEqual([done.code, done.stdout, done.writes], [0, '', 1]);
    assert.deepEqual(done.config, { ...config, profiles: { ...config.profiles, work: { space: 's1' } } });
    const again = await banmen(['config', 'unset', 'url'], { config });
    assert.deepEqual([again.code, again.writes], [0, 0]);
  });

  test('無い項目の名前、無い接続先、余分な引数は、何も変えずに 2', async () => {
    for (const args of [
      ['unset'],
      ['unset', 'colour'],
      ['unset', 'team', 'space'],
      ['unset', 'team', '--profile', 'ghost'],
      ['get', 'team', '--profile', 'ghost'],
      ['get', 'team', '--json'],
    ]) {
      const result = await banmen(['config', ...args], { config });
      assert.deepEqual([result.code, result.writes], [2, 0], args.join(' '));
    }
  });

  test('config list と config show --json は config show と同じ', async () => {
    const { stdout } = await banmen(['config', 'show'], { config });
    assert.equal((await banmen(['config', 'list'], { config })).stdout, stdout);
    assert.equal((await banmen(['config', 'show', '--json'], { config })).stdout, stdout);
  });
});
