// banmen login と banmen logout。偽のサーバー（PKCE を本物と同じに確かめる）と、本物の 127.0.0.1 の待ち受けで確かめる。
// 入口からの通しは login-entry.test.ts
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { once } from 'node:events';
import { request as httpRequest } from 'node:http';
import { connect } from 'node:net';
import { describe, test } from 'node:test';
import { setTimeout } from 'node:timers/promises';
import { loginTerminal } from './login-terminal.ts';
import { runLogin, runLogout, type LoginDeps } from './login.ts';
import { DEFAULT_URL, main, type Config } from './main.ts';

const CODE = `bml_${'C'.repeat(43)}`;
const TOKEN = `bnp_${'N'.repeat(43)}`;
const OLD_TOKEN = `bnp_${'O'.repeat(43)}`;
const PASTED_TOKEN = `bnp_${'P'.repeat(43)}`;
const EXPIRES = '2027-03-31T03:00:00.000Z';
const markOf = (token: string, url = DEFAULT_URL) =>
  ({
    url,
    scope: 'read',
    expires_at: EXPIRES,
    token_id: createHash('sha256').update(token).digest('base64url').slice(0, 16),
  }) as const;

type Call = { url: string; authorization: string | null; body: Record<string, unknown> };
type Reply = { status: number; body: unknown } | 'offline';
type Options = {
  config?: Config;
  env?: Record<string, string>;
  exchange?: Reply;
  probe?: Reply;
  revoke?: Reply;
  // 許可の画面の代わり。開いた URL の依頼から、ブラウザが戻る先を返す
  browser?: (request: URLSearchParams) => string | undefined;
  lines?: string[];
  remote?: boolean;
  waitMs?: number;
  canListen?: boolean;
  // 許可を待っている間の設定の書き換え
  meanwhile?: (config: Config | undefined) => Config;
  failWrite?: boolean;
};

const invalid = (details?: unknown): Reply => ({ status: 400, body: { error: { code: 'invalid_input', details } } });
const approve = (request: URLSearchParams) =>
  `http://127.0.0.1:${request.get('port')}/callback?${new URLSearchParams({ code: CODE, state: request.get('state')! })}`;

// fetch は Host を変えられないので、node:http で送る
const visit = (url: string, init: { method?: string; headers?: Record<string, string> } = {}) =>
  new Promise<{ status: number; location: string | undefined }>((resolve, reject) => {
    httpRequest(url, init, (response) => {
      response.resume();
      resolve({ status: response.statusCode!, location: response.headers.location });
    })
      .on('error', reject)
      .end();
  });

async function run(command: 'login' | 'logout', args: string[], options: Options = {}) {
  let config = structuredClone(options.config);
  const calls: Call[] = [];
  const pages: string[] = [];
  const visits: ReturnType<typeof visit>[] = [];
  let stdout = '';
  let stderr = '';
  let challenge: string | undefined;
  const lines = [...(options.lines ?? [])];
  const arrived = (page: string) => {
    challenge = new URLSearchParams(page.split('#')[1]).get('code_challenge')!;
    if (options.meanwhile) config = options.meanwhile(config);
  };
  const deps: LoginDeps = {
    ...loginTerminal({}),
    env: options.env ?? {},
    stdout: (text) => void (stdout += text),
    stderr: (text) => {
      stderr += text;
      const page = /^Open this page in any browser: (\S+)$/m.exec(text)?.[1];
      if (page !== undefined) arrived(page);
    },
    readStdin: async () => assert.fail('標準入力を読んだ'),
    readLine: async () => lines.shift(),
    config: {
      read: async () => structuredClone(config),
      write: async (next) => {
        if (options.failWrite) throw new Error('EACCES');
        config = structuredClone(next);
      },
    },
    device: 'desk',
    remote: options.remote ?? false,
    waitMs: options.waitMs ?? 5_000,
    openBrowser: async (page) => {
      pages.push(page);
      arrived(page);
      const back = (options.browser ?? approve)(new URLSearchParams(page.split('#')[1]));
      if (back !== undefined) visits.push(visit(back));
      return true;
    },
    fetch: (async (input: string, init: RequestInit) => {
      const body = JSON.parse(init.body as string) as Record<string, unknown>;
      calls.push({ url: input, authorization: new Headers(init.headers).get('Authorization'), body });
      assert.equal(init.redirect, 'manual');
      let reply: Reply;
      if (input.endsWith('/api/cli-token-revoke')) reply = options.revoke ?? { status: 200, body: {} };
      else if (body.code === undefined) reply = options.probe ?? invalid();
      else {
        const matches =
          body.code === CODE &&
          createHash('sha256').update(String(body.code_verifier)).digest('base64url') === challenge;
        reply =
          options.exchange ??
          (matches
            ? { status: 200, body: { token: TOKEN, name: 'banmen（desk）', scope: 'read', expires_at: EXPIRES } }
            : invalid({ reason: 'invalid_code' }));
      }
      if (reply === 'offline') throw new TypeError(`fetch failed ${JSON.stringify(init)}`);
      return Response.json(reply.body, { status: reply.status });
    }) as typeof fetch,
  };
  if (options.canListen === false) deps.listen = async () => undefined;
  const code = await (command === 'login' ? runLogin : runLogout)(args, deps);
  for (const secret of [CODE, TOKEN, OLD_TOKEN, PASTED_TOKEN, ...calls.map((call) => call.body.code_verifier)])
    if (typeof secret === 'string') assert.ok(!(stdout + stderr).includes(secret), 'トークンかコードが出力にある');
  return { code, stdout, stderr, config, calls, pages, visits: await Promise.all(visits) };
}

const revoked = (calls: Call[]) =>
  calls.filter((call) => call.url.endsWith('/api/cli-token-revoke')).map((call) => call.authorization);

describe('banmen login', () => {
  test('ブラウザの許可を受け取り、設定に入れて、ブラウザを終わりの画面へ移す', async () => {
    const result = await run('login', []);
    assert.equal(result.code, 0, result.stderr);
    assert.equal(result.stdout, 'Logged in (profile main, read-only, expires 2027-03-31)\n');
    assert.deepEqual(result.config, { profiles: { main: { token: TOKEN, login: markOf(TOKEN) } } });
    assert.deepEqual(result.visits, [{ status: 302, location: `${DEFAULT_URL}/connect/cli#done` }]);
    const [page, hash] = result.pages[0]!.split('#');
    assert.equal(page, `${DEFAULT_URL}/connect/cli`);
    const request = new URLSearchParams(hash);
    assert.deepEqual([...request.keys()].toSorted(), ['code_challenge', 'device', 'port', 'state']);
    assert.match(request.get('code_challenge')!, /^[A-Za-z0-9_-]{43}$/);
    assert.match(request.get('state')!, /^[A-Za-z0-9_-]{43}$/);
    assert.equal(request.get('device'), 'desk');
    assert.ok(result.stderr.includes(result.pages[0]!));
    // トークンの無い口なので、Authorization は付けない
    assert.deepEqual(new Set(result.calls.map((call) => call.authorization)), new Set([null]));
  });

  test('依頼の乱数は、呼ぶたびに変わる', async () => {
    const requests = await Promise.all([run('login', []), run('login', [])]);
    const [a, b] = requests.map(({ pages }) => new URLSearchParams(pages[0]!.split('#')[1]));
    for (const key of ['state', 'code_challenge']) assert.notEqual(a!.get(key), b!.get(key));
  });

  test('ログインした設定で、そのまま操作を呼べる', async () => {
    const { config } = await run('login', []);
    let authorization: string | null = null;
    const code = await main(['ops'], {
      env: {},
      stdout: () => {},
      stderr: () => {},
      readStdin: async () => '',
      config: { read: async () => config, write: async () => {} },
      fetch: (async (_url: string, init: RequestInit) => {
        authorization = new Headers(init.headers).get('Authorization');
        return Response.json({ operations: [] });
      }) as typeof fetch,
    });
    assert.deepEqual([code, authorization], [0, `Bearer ${TOKEN}`]);
  });

  test('無い名前の --profile でも接続先を作り、ほかの設定は変えない', async () => {
    const config: Config = { default_profile: 'main', profiles: { main: { token: PASTED_TOKEN, team: 'aoba' } } };
    const result = await run('login', ['--profile', 'work', '--json'], { config });
    assert.deepEqual(JSON.parse(result.stdout), {
      profile: 'work',
      url: DEFAULT_URL,
      scope: 'read',
      expires_at: EXPIRES,
    });
    assert.deepEqual(result.config, {
      default_profile: 'main',
      profiles: { ...config.profiles, work: { token: TOKEN, login: markOf(TOKEN) } },
    });
  });

  test('接続先の url へログインし、team と space は残す', async () => {
    const profile = { url: 'http://localhost:5173/', team: 'aoba', space: 's1' };
    const result = await run('login', [], { config: { profiles: { main: profile } } });
    assert.ok(result.pages[0]!.startsWith('http://localhost:5173/connect/cli#'));
    assert.ok(result.calls.every((call) => call.url === 'http://localhost:5173/api/cli-token'));
    assert.deepEqual(result.config!.profiles.main, {
      ...profile,
      token: TOKEN,
      login: markOf(TOKEN, 'http://localhost:5173'),
    });
  });

  for (const [name, args, options] of [
    ['--no-browser', ['--no-browser'], {}],
    ['SSH の先', [], { remote: true }],
    ['待ち受けられない端末', [], { canListen: false }],
  ] as [string, string[], Options][])
    test(`${name}では、画面のコードを貼ってログインできる。貼り間違いは聞き直す`, async () => {
      const result = await run('login', args, { ...options, lines: ['', TOKEN.slice(0, 9), `  ${CODE}\r`] });
      assert.equal(result.code, 0, result.stderr);
      assert.deepEqual(result.pages, []);
      assert.doesNotMatch(result.stderr, /[#&]port=/);
      assert.equal(result.config!.profiles.main!.token, TOKEN);
    });

  test('コードを貼らずに終えるか、3回間違えると 1', async () => {
    for (const lines of [[], ['x', 'y', 'z', CODE]]) {
      const result = await run('login', ['--no-browser'], { lines });
      assert.equal(result.code, 1);
      assert.match(result.stderr, /Error: no code was given; run "banmen login" again \(login_failed\)\n$/);
      assert.equal(result.config, undefined);
    }
  });

  test('画面で断ると 1 で、設定を変えない', async () => {
    const result = await run('login', [], {
      browser: (request) =>
        `http://127.0.0.1:${request.get('port')}/callback?error=access_denied&state=${request.get('state')}`,
    });
    assert.equal(result.code, 1);
    assert.match(result.stderr, /Error: the login was not approved \(login_failed\)/);
    assert.equal(result.config, undefined);
    assert.equal(result.calls.length, 1);
  });

  test('許可が無いまま時間が過ぎると 1 で、貼る形を案内する', async () => {
    const result = await run('login', [], { browser: () => undefined, waitMs: 20 });
    assert.equal(result.code, 1);
    assert.match(result.stderr, /no approval arrived in time.*--no-browser.*login_failed/);
  });

  test('自分の依頼への返事だけを受け、違う返事を断った後も待ち続ける', async () => {
    const refused: number[] = [];
    const result = await run('login', [], {
      browser: (request) => {
        const back = new URL(approve(request));
        const change = (edit: (url: URL) => void) => {
          const url = new URL(back);
          edit(url);
          return url.href;
        };
        void (async () => {
          for (const [url, init] of [
            [change((u) => u.searchParams.set('state', 'other'))],
            [change((u) => u.searchParams.delete('state'))],
            [change((u) => u.searchParams.set('code', 'x'))],
            [change((u) => (u.pathname = '/favicon.ico'))],
            [back.href, { method: 'POST' }],
            [back.href, { headers: { Host: 'evil.example' } }],
          ] as [string, object?][])
            refused.push((await visit(url, init)).status);
          await visit(back.href);
        })();
        return undefined;
      },
    });
    assert.deepEqual(refused, [400, 400, 400, 404, 400, 400]);
    assert.equal(result.code, 0, result.stderr);
  });

  test('環境変数の接続先が勝つときは、何も開かず、送らずに 2', async () => {
    for (const [env, message] of [
      [{ BANMEN_TOKEN: OLD_TOKEN }, 'unset BANMEN_TOKEN'],
      [{ BANMEN_URL: 'https://x.example' }, 'unset BANMEN_URL'],
      [{ BANMEN_URL: 'https://x.example', BANMEN_TOKEN: OLD_TOKEN }, 'unset BANMEN_URL BANMEN_TOKEN'],
    ] as const) {
      const result = await run('login', [], { env });
      assert.deepEqual([result.code, result.calls, result.pages], [2, [], []]);
      assert.ok(result.stderr.includes(`\`${message}\``), result.stderr);
    }
  });

  test('知らない引数は、何も送らずに 2', async () => {
    for (const args of [
      ['x'],
      ['--token', TOKEN],
      ['--team', 'aoba'],
      ['--no-browser=1'],
      ['--profile', '__proto__'],
    ]) {
      const result = await run('login', args);
      assert.deepEqual([result.code, result.calls, result.pages], [2, [], []], args[0]);
    }
  });

  for (const [name, options, code, message] of [
    [
      '対応していないサーバー',
      { probe: { status: 404, body: {} } },
      1,
      /does not support "banmen login".*login_failed/,
    ],
    ['つながらない', { probe: 'offline' }, 3, /cannot reach the Banmen server \(connection_failed\)/],
    ['サーバーの不調', { probe: { status: 503, body: {} } }, 1, /status 503/],
  ] as [string, Options, number, RegExp][])
    test(`${name}なら、ブラウザを開く前に ${code} で止まる`, async () => {
      const result = await run('login', [], options);
      assert.deepEqual([result.code, result.pages], [code, []]);
      assert.match(result.stderr, message);
    });

  for (const [name, exchange, code, message] of [
    [
      '使えないコード',
      invalid({ reason: 'invalid_code' }),
      1,
      /wrong, expired, or already used; run "banmen login" again/,
    ],
    [
      'トークンの上限',
      { status: 409, body: { error: { code: 'conflict', details: { reason: 'limit' } } } },
      1,
      /too many/,
    ],
    ['応答の形の違い', { status: 200, body: { token: 'a b' } }, 1, /invalid_response/],
    ['交換の途中の切断', 'offline', 3, /connection_failed/],
  ] as [string, Reply, number, RegExp][])
    test(`${name}は ${code} で、前の設定を残す`, async () => {
      const config: Config = { profiles: { main: { token: OLD_TOKEN, login: markOf(OLD_TOKEN) } } };
      const result = await run('login', [], { config, exchange });
      assert.equal(result.code, code);
      assert.match(result.stderr, message);
      assert.deepEqual(result.config, config);
      assert.deepEqual(revoked(result.calls), []);
    });

  test('--json の誤りは JSON で出す', async () => {
    const { stderr } = await run('login', ['--json'], { probe: 'offline' });
    assert.equal((JSON.parse(stderr) as { error: { code: string } }).error.code, 'connection_failed');
  });

  test('ログインし直すと、新しい方を保存してから、前にログインで得たトークンを取り消す', async () => {
    const config: Config = { profiles: { main: { token: OLD_TOKEN, login: markOf(OLD_TOKEN) } } };
    const result = await run('login', [], { config });
    assert.deepEqual(revoked(result.calls), [`Bearer ${OLD_TOKEN}`]);
    assert.equal(result.config!.profiles.main!.token, TOKEN);
    assert.doesNotMatch(result.stderr, /still works/);
  });

  test('貼り付けたトークンは取り消さず、有効なままだと知らせる。前のトークンの取り消しに失敗したときも同じ', async () => {
    const pasted = await run('login', [], { config: { profiles: { main: { token: PASTED_TOKEN } } } });
    assert.deepEqual(revoked(pasted.calls), []);
    const failing = await run('login', [], {
      config: { profiles: { main: { token: OLD_TOKEN, login: markOf(OLD_TOKEN) } } },
      revoke: 'offline',
    });
    for (const result of [pasted, failing]) {
      assert.equal(result.code, 0);
      assert.match(result.stderr, /previous token of this profile still works/);
      assert.equal(result.config!.profiles.main!.token, TOKEN);
    }
  });

  test('接続先の url を変えた後も、前のトークンは出したサーバーだけへ送って取り消す', async () => {
    const config: Config = {
      profiles: {
        main: { url: 'https://new.example', token: OLD_TOKEN, login: markOf(OLD_TOKEN, 'https://old.example') },
      },
    };
    const sent = (calls: Call[]) => calls.filter((call) => call.authorization !== null).map((call) => call.url);
    const login = await run('login', [], { config });
    assert.deepEqual(sent(login.calls), ['https://old.example/api/cli-token-revoke']);
    assert.equal(login.config!.profiles.main!.login!.url, 'https://new.example');
    const logout = await run('logout', [], { config });
    assert.deepEqual(sent(logout.calls), ['https://old.example/api/cli-token-revoke']);
  });

  test('日本語のホストの接続先でも、ブラウザを終わりの画面へ移せる', async () => {
    const result = await run('login', [], { config: { profiles: { main: { url: 'https://盤面.example' } } } });
    assert.equal(result.code, 0, result.stderr);
    assert.match(result.visits[0]!.location!, /^https:\/\/xn--[a-z0-9-]+\.example\/connect\/cli#done$/);
  });

  test('得たトークンを保存も取り消しもできなければ、画面で取り消すよう伝える', async () => {
    const result = await run('login', [], { failWrite: true, revoke: 'offline' });
    assert.equal(result.code, 2);
    assert.match(result.stderr, /Revoke the newest token in Banmen/);
  });

  test('待っている間に書き換わった設定を消さない', async () => {
    const result = await run('login', [], {
      meanwhile: () => ({ default_profile: 'work', profiles: { work: { team: 'kaede' }, main: { space: 's2' } } }),
    });
    assert.deepEqual(result.config, {
      default_profile: 'work',
      profiles: { work: { team: 'kaede' }, main: { space: 's2', token: TOKEN, login: markOf(TOKEN) } },
    });
  });

  test('待っている間に url が替わるか、設定に書けなければ、得たトークンを取り消して 2', async () => {
    for (const options of [
      { meanwhile: () => ({ profiles: { main: { url: 'https://other.example' } } }) },
      { failWrite: true },
    ] satisfies Options[]) {
      const result = await run('login', [], options);
      assert.equal(result.code, 2);
      assert.deepEqual(
        result.calls
          .filter((call) => call.url.endsWith('revoke'))
          .map(({ url, authorization }) => [url, authorization]),
        [[`${DEFAULT_URL}/api/cli-token-revoke`, `Bearer ${TOKEN}`]],
      );
      assert.equal(result.config?.profiles.main?.token, undefined);
    }
  });
});

describe('banmen logout', () => {
  const config: Config = {
    profiles: {
      main: {
        url: 'https://banmen.example',
        token: OLD_TOKEN,
        login: markOf(OLD_TOKEN, 'https://banmen.example'),
        team: 'aoba',
      },
    },
  };
  const loggedOut = { profiles: { main: { url: 'https://banmen.example', team: 'aoba' } } };

  test('サーバーで取り消してから、設定から消す', async () => {
    const result = await run('logout', [], { config });
    assert.deepEqual([result.code, result.stdout], [0, 'Logged out (profile main)\n']);
    assert.deepEqual(revoked(result.calls), [`Bearer ${OLD_TOKEN}`]);
    assert.equal(result.calls[0]!.url, 'https://banmen.example/api/cli-token-revoke');
    assert.deepEqual(result.config, loggedOut);
  });

  test('もう無効なトークンなら、設定だけを消す', async () => {
    const result = await run('logout', [], { config, revoke: { status: 401, body: { error: {} } } });
    assert.equal(result.code, 0);
    assert.deepEqual(result.config, loggedOut);
  });

  test('つながらないときとサーバーの不調では、設定を残して止まる', async () => {
    for (const [revoke, code] of [
      ['offline', 3],
      [{ status: 500, body: {} }, 1],
    ] as [Reply, number][]) {
      const result = await run('logout', [], { config, revoke });
      assert.equal(result.code, code);
      assert.deepEqual(result.config, config);
    }
  });

  test('貼り付けたトークンは設定から消すだけで、有効なままだと知らせる', async () => {
    const result = await run('logout', [], { config: { profiles: { main: { token: PASTED_TOKEN } } } });
    assert.deepEqual([result.code, result.calls, result.config], [0, [], { profiles: { main: {} } }]);
    assert.match(result.stdout, /still works until you revoke it in Banmen/);
  });

  test('印が残っていても、トークンが書き換わっていれば貼り付けたものとして扱う', async () => {
    const stale: Config = { profiles: { main: { token: PASTED_TOKEN, login: markOf(OLD_TOKEN) } } };
    const result = await run('logout', ['--json'], { config: stale });
    assert.deepEqual(JSON.parse(result.stdout), { profile: 'main', logged_out: true, revoked: false });
    assert.deepEqual([result.calls, result.config], [[], { profiles: { main: {} } }]);
  });

  test('環境変数のトークンがあれば、そのトークンを使い続けると知らせる', async () => {
    const result = await run('logout', [], { config, env: { BANMEN_TOKEN: PASTED_TOKEN } });
    assert.equal(result.code, 0);
    assert.match(result.stderr, /BANMEN_TOKEN is still set/);
  });

  test('トークンが無ければ何もせず 0、無い名前の接続先は 2', async () => {
    const none = await run('logout', ['--json']);
    assert.deepEqual(JSON.parse(none.stdout), { profile: 'main', logged_out: false, revoked: false });
    assert.equal(none.config, undefined);
    assert.equal((await run('logout', ['--profile', 'wrok'], { config })).code, 2);
  });
});

describe('ログインの印と、ログインの案内', () => {
  const profiles = { main: { token: OLD_TOKEN, login: markOf(OLD_TOKEN) } };
  async function banmen(
    args: string[],
    options: { env?: Record<string, string>; stdin?: string; status?: number } = {},
  ) {
    let config: Config = { profiles: structuredClone(profiles) };
    let stderr = '';
    await main(args, {
      env: options.env ?? {},
      stdout: () => {},
      stderr: (text) => void (stderr += text),
      readStdin: async () => options.stdin ?? '',
      config: { read: async () => config, write: async (next) => void (config = next) },
      fetch: (async () => Response.json({ error: { code: 'unauthenticated' } }, { status: 401 })) as typeof fetch,
    });
    return { config, stderr };
  }

  test('トークンを貼り替えるか消すと、印も消える（貼ったトークンを logout が取り消さない）', async () => {
    const set = await banmen(['config', 'set', 'token'], { stdin: `${PASTED_TOKEN}\n` });
    assert.deepEqual(set.config.profiles.main, { token: PASTED_TOKEN });
    assert.deepEqual((await banmen(['config', 'unset', 'token'])).config.profiles.main, {});
    assert.deepEqual(
      (await banmen(['config', 'set', 'team', 'aoba'])).config.profiles.main!.login,
      profiles.main.login,
    );
  });

  test('401 では banmen login を案内する。環境変数のトークンには案内しない', async () => {
    assert.match((await banmen(['today', '--team', 'aoba'])).stderr, /\nRun "banmen login" to log in again\.\n$/);
    assert.match(String((JSON.parse((await banmen(['call', 'me'])).stderr) as { hint: string }).hint), /banmen login/);
    const env = { BANMEN_URL: 'https://banmen.example', BANMEN_TOKEN: PASTED_TOKEN };
    for (const args of [
      ['today', '--team', 'aoba'],
      ['call', 'me'],
    ])
      assert.doesNotMatch((await banmen(args, { env })).stderr, /banmen login/);
  });
});

describe('127.0.0.1 の待ち受けと、ブラウザを開く所', () => {
  test('閉じた後に届き終わった要求でも、落ちずに断る', async () => {
    const server = (await loginTerminal({}).listen(() => ({ status: 404 })))!;
    const socket = connect(server.port, '127.0.0.1');
    await once(socket, 'connect');
    socket.write('GET /callback HTTP/1.1\r\n');
    await setTimeout(50);
    server.close();
    socket.write(`Host: 127.0.0.1:${server.port}\r\n\r\n`);
    const [data] = (await once(socket, 'data')) as [Buffer];
    assert.match(data.toString(), /^HTTP\/1\.1 404 /);
  });
});
