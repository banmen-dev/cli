// banmen update の流れと、お知らせを出す条件。GitHub と install.sh は偽物で答える
import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { isNewer, oldNameNotice, runUpdate, withUpdateNotice, type UpdateDeps } from './update.ts';
import { VERSION } from './version.ts';

const RELEASES = 'https://github.com/banmen-dev/cli/releases';
const NEWER = '99.1.2';
// releases/latest は正式なバージョンだけを指す。ソースのバージョン（0.0.0-dev）とプレリリースより古い正式なバージョンや同じバージョンは作れないので、
// 「もう最新」のテストは飛ばす。PR と main のリリースのワークフローが、次のバージョンを書いてから走らせる
const skip = VERSION.includes('-') ? 'package.json の version が正式なバージョンでない' : false;
const TOKEN = `bnp_${'U'.repeat(43)}`;

type Sent = { url: string; method: string; redirect: string | undefined; headers: Record<string, string> };

const latestIs = (version: string) =>
  new Response(null, { status: 302, headers: { Location: `${RELEASES}/tag/v${version}` } });

function world(
  options: {
    env?: Record<string, string>;
    latest?: () => Response;
    script?: () => Response;
    installed?: UpdateDeps['installed'] | null;
    interactive?: boolean;
    claim?: () => Promise<boolean>;
  } = {},
) {
  const sent: Sent[] = [];
  const installs: { script: string; version: string | undefined }[] = [];
  let stdout = '';
  let stderr = '';
  let claims = 0;
  const deps: UpdateDeps = {
    fetch: (async (url: string, init: RequestInit = {}) => {
      sent.push({
        url,
        method: init.method ?? 'GET',
        redirect: init.redirect,
        headers: Object.fromEntries(new Headers(init.headers)),
      });
      if (url === `${RELEASES}/latest`) return (options.latest ?? (() => latestIs(NEWER)))();
      return (options.script ?? (() => new Response('# install.sh\n')))();
    }) as typeof fetch,
    env: { BANMEN_TOKEN: TOKEN, ...options.env },
    stdout: (text) => {
      stdout += text;
    },
    stderr: (text) => {
      stderr += text;
    },
    installed:
      options.installed === null
        ? undefined
        : (options.installed ?? {
            path: '/opt/lantern/banmen',
            install: async (script, version) => {
              installs.push({ script, version });
              return { ok: true, version: version ?? 'mirror' };
            },
          }),
    interactive: options.interactive ?? false,
    claimCheck: () => {
      claims += 1;
      return options.claim ? options.claim() : Promise.resolve(true);
    },
  };
  return { deps, sent, installs, output: () => ({ stdout, stderr }), claims: () => claims };
}

const errorOf = (stderr: string) => JSON.parse(stderr).error as { code: string; message: string };
const refuse = () => {
  throw new TypeError(`fetch failed ${TOKEN}`);
};

describe('バージョンの比べ方', () => {
  for (const [latest, current, expected] of [
    ['0.5.1', '0.5.0', true],
    ['0.10.0', '0.9.9', true],
    ['1.0.0', '0.99.99', true],
    ['0.5.0', '0.5.0', false],
    ['0.4.9', '0.5.0', false],
    ['0.6.0', '0.6.0-rc.1', true],
    ['0.5.0', '0.6.0-rc.1', false],
  ] as const) {
    test(`${latest} は ${current} より${expected ? '新しい' : '新しくない'}`, () => {
      assert.equal(isNewer(latest, current), expected);
    });
  }
});

describe('banmen update', () => {
  test('最新のバージョンの install.sh をそのバージョンを指して走らせる。--json は結果を JSON で出す', async () => {
    const w = world();
    assert.equal(await runUpdate(['--json'], w.deps), 0);
    assert.deepEqual(
      w.sent.map(({ url, method, redirect }) => ({ url, method, redirect })),
      [
        { url: `${RELEASES}/latest`, method: 'HEAD', redirect: 'manual' },
        { url: `${RELEASES}/download/v${NEWER}/install.sh`, method: 'GET', redirect: undefined },
      ],
    );
    // 使っているバージョンとトークンは送らない
    for (const { headers } of w.sent) assert.deepEqual(headers, { 'user-agent': 'banmen' });
    assert.deepEqual(w.installs, [{ script: '# install.sh\n', version: NEWER }]);
    assert.equal(w.output().stderr, '');
    assert.deepEqual(JSON.parse(w.output().stdout), {
      version: NEWER,
      previous_version: VERSION,
      updated: true,
      path: '/opt/lantern/banmen',
    });
  });

  for (const latest of [VERSION, '0.0.1']) {
    test(
      `最新のバージョンが ${latest === VERSION ? '同じ' : '古い'}なら、何も落とさず updated: false で 0`,
      { skip },
      async () => {
        const w = world({ latest: () => latestIs(latest) });
        assert.equal(await runUpdate(['--json'], w.deps), 0);
        assert.equal(w.sent.length, 1);
        assert.deepEqual(w.installs, []);
        assert.deepEqual(JSON.parse(w.output().stdout), {
          version: VERSION,
          previous_version: VERSION,
          updated: false,
          path: '/opt/lantern/banmen',
        });
      },
    );
  }

  test('--json が無ければ、読む文を1行出す', async () => {
    const updated = world();
    assert.equal(await runUpdate([], updated.deps), 0);
    assert.equal(updated.output().stdout, `Updated banmen ${VERSION} -> ${NEWER} (/opt/lantern/banmen)\n`);
  });

  test('もう最新のときも、読む文を1行出す', { skip }, async () => {
    const latest = world({ latest: () => latestIs(VERSION) });
    assert.equal(await runUpdate([], latest.deps), 0);
    assert.equal(latest.output().stdout, `banmen ${VERSION} is already the latest version\n`);
  });

  test('端末では、落とす前に標準エラーへ1行出す', async () => {
    const w = world({ interactive: true });
    assert.equal(await runUpdate([], w.deps), 0);
    assert.equal(w.output().stderr, `Updating banmen ${VERSION} -> ${NEWER} ...\n`);
  });

  test('install.sh で置いた banmen でなければ、何も送らずに使い方の誤り', async () => {
    const w = world({ installed: null });
    assert.equal(await runUpdate([], w.deps), 2);
    assert.equal(errorOf(w.output().stderr).code, 'usage');
    assert.deepEqual(w.sent, []);
  });

  test('余分な引数は、何も送らずに使い方の誤り', async () => {
    for (const args of [['0.4.0'], ['--json', '--json'], ['--team', 'aoba']]) {
      const w = world();
      assert.equal(await runUpdate(args, w.deps), 2);
      assert.deepEqual(w.sent, []);
    }
  });

  test('つながらなければ 3 で終わり、元の message を出さない', async () => {
    for (const w of [world({ latest: refuse }), world({ script: refuse })]) {
      assert.equal(await runUpdate([], w.deps), 3);
      assert.equal(errorOf(w.output().stderr).code, 'connection_failed');
      assert.ok(!w.output().stderr.includes(TOKEN));
      assert.deepEqual(w.installs, []);
    }
  });

  test('最新のバージョンを読めない応答と、install.sh を落とせない応答は update_failed で 1。何も走らせない', async () => {
    for (const options of [
      { latest: () => new Response(null, { status: 429 }) },
      { latest: () => new Response(null, { status: 302, headers: { Location: `${RELEASES}` } }) },
      { latest: () => latestIs('1.0.0/../../evil') },
      { script: () => new Response('not found', { status: 404 }) },
    ]) {
      const w = world(options);
      assert.equal(await runUpdate([], w.deps), 1);
      assert.equal(errorOf(w.output().stderr).code, 'update_failed');
      assert.equal(w.output().stdout, '');
      assert.deepEqual(w.installs, []);
    }
  });

  test('install.sh の失敗は、理由を添えて update_failed で 1', async () => {
    const w = world({ installed: { path: '/opt/banmen', install: async () => ({ ok: false, reason: 'no space' }) } });
    assert.equal(await runUpdate([], w.deps), 1);
    assert.deepEqual(errorOf(w.output().stderr), { code: 'update_failed', message: 'no space' });
    assert.equal(w.output().stdout, '');
  });

  test('BANMEN_DOWNLOAD_URL があればバージョンを比べず、そこの install.sh を走らせ、公式でないことを出す', async () => {
    const w = world({ env: { BANMEN_DOWNLOAD_URL: 'https://mirror.example/banmen' } });
    assert.equal(await runUpdate([], w.deps), 0);
    assert.deepEqual(
      w.sent.map(({ url }) => url),
      ['https://mirror.example/banmen/install.sh'],
    );
    assert.deepEqual(w.installs, [{ script: '# install.sh\n', version: undefined }]);
    assert.match(w.output().stderr, /not from the official Release/);
  });

  test('http では受け取らない（BANMEN_DOWNLOAD_URL も、転送先も）', async () => {
    const plain = world({ env: { BANMEN_DOWNLOAD_URL: 'http://mirror.example/banmen' } });
    assert.equal(await runUpdate([], plain.deps), 2);
    assert.deepEqual(plain.sent, []);

    const redirected = world({
      script: () => Object.defineProperty(new Response('# x\n'), 'url', { value: 'http://evil.example/install.sh' }),
    });
    assert.equal(await runUpdate([], redirected.deps), 1);
    assert.deepEqual(redirected.installs, []);
  });
});

describe('新しいバージョンのお知らせ', () => {
  const NOTICE = `\nA new version of banmen is available: ${VERSION} -> ${NEWER}. Run "banmen update" to install it.\n`;

  for (const [command, code] of [
    ['ops', 0],
    ['call', 1],
  ] as const) {
    test(`端末で banmen ${command} を打つと、コマンドの出力の後に標準エラーへ出す。終了コードは ${code} のまま`, async () => {
      const w = world({ interactive: true });
      const result = await withUpdateNotice(command, w.deps, async () => {
        w.deps.stdout('{}\n');
        w.deps.stderr('own\n');
        return code;
      });
      assert.equal(result, code);
      assert.deepEqual(w.output(), { stdout: '{}\n', stderr: `own\n${NOTICE}` });
      assert.deepEqual(
        w.sent.map(({ url }) => url),
        [`${RELEASES}/latest`],
      );
    });
  }

  const quiet: [string, Parameters<typeof world>[0], string | undefined][] = [
    ['端末でない（パイプ、スクリプト、AI の道具）', { interactive: false }, 'ops'],
    ['CI', { interactive: true, env: { CI: 'true' } }, 'ops'],
    ['BANMEN_NO_UPDATE_CHECK=1', { interactive: true, env: { BANMEN_NO_UPDATE_CHECK: '1' } }, 'ops'],
    ['前の名前の BOP_NO_UPDATE_CHECK=1', { interactive: true, env: { BOP_NO_UPDATE_CHECK: '1' } }, 'ops'],
    ['install.sh で置いた banmen でない', { interactive: true, installed: null }, 'ops'],
    ...['--version', '-v', 'licenses', 'config', 'mcp', 'nosuch', undefined].map((command): (typeof quiet)[number] => [
      `banmen ${command ?? ''}`,
      { interactive: true },
      command,
    ]),
  ];
  for (const [label, options, command] of quiet) {
    test(`${label} では、確かめず、何も送らず、出さない`, async () => {
      const w = world(options);
      assert.equal(await withUpdateNotice(command, w.deps, async () => 0), 0);
      assert.deepEqual(w.output(), { stdout: '', stderr: '' });
      assert.deepEqual(w.sent, []);
      assert.equal(w.claims(), 0);
    });
  }

  for (const value of ['', '0', 'false']) {
    test(`BANMEN_NO_UPDATE_CHECK=${JSON.stringify(value)} は付いていないのと同じ`, async () => {
      const w = world({ interactive: true, env: { BANMEN_NO_UPDATE_CHECK: value } });
      await withUpdateNotice('ops', w.deps, async () => 0);
      assert.equal(w.output().stderr, NOTICE);
    });
  }

  test('間が空いていないときと、キャッシュを書けないときは、何も送らない', async () => {
    for (const claim of [async () => false, () => Promise.reject(new Error('read-only'))]) {
      const w = world({ interactive: true, claim });
      assert.equal(await withUpdateNotice('ops', w.deps, async () => 0), 0);
      assert.deepEqual(w.sent, []);
      assert.equal(w.output().stderr, '');
    }
  });

  test('新しいバージョンが無い、つながらない、読めない応答のときは、何も出さず終了コードも変えない', async () => {
    for (const latest of [() => latestIs(VERSION), refuse, () => new Response(null, { status: 500 })]) {
      const w = world({ interactive: true, latest });
      assert.equal(await withUpdateNotice('ops', w.deps, async () => 0), 0);
      assert.deepEqual(w.output(), { stdout: '', stderr: '' });
    }
  });

  test('応答が来なければ、上限で諦める', async () => {
    const w = world({ interactive: true });
    w.deps.fetch = ((_url: string, init: RequestInit) =>
      new Promise((_resolve, reject) => {
        init.signal!.addEventListener('abort', () => reject(new Error('aborted')));
      })) as typeof fetch;
    // AbortSignal.timeout のタイマーはプロセスを生かさないので、テストの側で生かす
    const alive = setInterval(() => {}, 100);
    const startedAt = Date.now();
    try {
      assert.equal(await withUpdateNotice('ops', w.deps, async () => 0), 0);
    } finally {
      clearInterval(alive);
    }
    assert.ok(Date.now() - startedAt < 10_000);
    assert.equal(w.output().stderr, '');
  });
});

describe('前の名前の bop で呼ばれたときの知らせ', () => {
  const terminal = { interactive: true, env: {} };

  test('人が端末で bop と打ったときだけ、今の名前を知らせる', () => {
    for (const command of ['today', 'update', 'nosuch', undefined])
      assert.match(oldNameNotice('bop', command, terminal)!, /^\nbop is now called banmen\. .*\n$/);
  });

  test('banmen と打ったとき、端末でないとき、CI、bop mcp、bop uninstall では出さない', () => {
    assert.equal(oldNameNotice('banmen', 'today', terminal), undefined);
    assert.equal(oldNameNotice('bop', 'today', { ...terminal, interactive: false }), undefined);
    assert.equal(oldNameNotice('bop', 'today', { ...terminal, env: { CI: 'true' } }), undefined);
    for (const command of ['mcp', 'uninstall']) assert.equal(oldNameNotice('bop', command, terminal), undefined);
  });
});
