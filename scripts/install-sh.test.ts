// install.sh の OS と CPU の判定、照合、置き方を確かめる。uname と sysctl は PATH の先頭に置いた偽物で答え、資産は file: の URL から落とす
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  readlinkSync,
  realpathSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, test } from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { checksumsOf, TARGETS } from './release-files.ts';

const INSTALL = fileURLToPath(new URL('../install.sh', import.meta.url));

let root: string;
let assets: string;
let shims: string;
let installDir: string;

// 資産ごとに、自分の名前をバージョンとして答える偽のバイナリを置く
function writeAssets(dir: string): void {
  mkdirSync(dir, { recursive: true });
  for (const { asset } of TARGETS) writeFileSync(join(dir, asset), `#!/bin/sh\necho ${asset}\n`);
  const files = TARGETS.map(({ asset }) => ({ name: asset, bytes: readFileSync(join(dir, asset)) }));
  writeFileSync(join(dir, 'checksums.txt'), checksumsOf(files));
}

function writeShim(name: string, script: string): void {
  writeFileSync(join(shims, name), `#!/bin/sh\n${script}\n`);
  chmodSync(join(shims, name), 0o755);
}

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'banmen-install-'));
  assets = join(root, 'assets');
  shims = join(root, 'shims');
  installDir = join(root, 'bin');
  mkdirSync(shims);
  writeAssets(assets);
  writeShim('uname', 'case "$1" in -s) echo "$FAKE_OS" ;; -m) echo "$FAKE_CPU" ;; esac');
  writeShim('sysctl', '[ -n "${FAKE_TRANSLATED:-}" ] || exit 1\necho "$FAKE_TRANSLATED"');
});

afterEach(() => {
  rmSync(root, { recursive: true, force: true });
});

function install(
  env: Record<string, string>,
  options: { umask?: string; cwd?: string } = {},
): Promise<{ code: number; stdout: string; stderr: string }> {
  const args = options.umask ? ['-c', `umask ${options.umask} && exec sh "$0"`, INSTALL] : [INSTALL];
  return new Promise((resolve) => {
    execFile(
      'sh',
      args,
      {
        cwd: options.cwd,
        env: {
          PATH: `${shims}:${process.env.PATH}`,
          HOME: root,
          BANMEN_DOWNLOAD_URL: pathToFileURL(assets).href,
          BANMEN_INSTALL_DIR: installDir,
          ...env,
        },
      },
      (error, stdout, stderr) => {
        resolve({ code: error === null ? 0 : typeof error.code === 'number' ? error.code : -1, stdout, stderr });
      },
    );
  });
}

describe('OS と CPU から資産を選ぶ', () => {
  const cases = [
    { os: 'Darwin', cpu: 'arm64', asset: 'banmen-darwin-arm64' },
    { os: 'Darwin', cpu: 'x86_64', asset: 'banmen-darwin-x64' },
    { os: 'Darwin', cpu: 'x86_64', translated: '1', asset: 'banmen-darwin-arm64' },
    { os: 'Darwin', cpu: 'x86_64', translated: '0', asset: 'banmen-darwin-x64' },
    { os: 'Linux', cpu: 'x86_64', asset: 'banmen-linux-x64' },
    { os: 'Linux', cpu: 'amd64', asset: 'banmen-linux-x64' },
    { os: 'Linux', cpu: 'aarch64', asset: 'banmen-linux-arm64' },
    { os: 'Linux', cpu: 'arm64', asset: 'banmen-linux-arm64' },
  ];
  for (const item of cases) {
    const label = `${item.os} ${item.cpu}${item.translated ? `（Rosetta の判定 ${item.translated}）` : ''} は ${item.asset}`;
    test(label, async () => {
      const env: Record<string, string> = { FAKE_OS: item.os, FAKE_CPU: item.cpu };
      if (item.translated) env.FAKE_TRANSLATED = item.translated;
      const result = await install(env);
      assert.equal(result.code, 0, result.stderr);
      const placed = join(installDir, 'banmen');
      assert.equal(readFileSync(placed, 'utf8'), readFileSync(join(assets, item.asset), 'utf8'));
      assert.equal(statSync(placed).mode & 0o777, 0o755);
      assert.ok(result.stdout.includes(`installed banmen ${item.asset} at ${placed}`), result.stdout);
      assert.deepEqual(readdirSync(installDir), ['banmen'], '一時のファイルを残さない');
    });
  }
});

// 本物の GitHub へは出ず、PATH の先頭の偽の curl が受けた URL を記録して、資産を手元から返す
describe('落とす先の URL', () => {
  function fakeCurl(): string {
    const log = join(root, 'curl.log');
    writeShim(
      'curl',
      [
        'out=; url=',
        'while [ $# -gt 0 ]; do case "$1" in -o) out=$2; shift 2 ;; *) url=$1; shift ;; esac; done',
        `printf '%s\\n' "$url" >> ${JSON.stringify(log)}`,
        `cp ${JSON.stringify(assets)}/"\${url##*/}" "$out"`,
      ].join('\n'),
    );
    return log;
  }

  for (const item of [
    {
      label: '既定は最新の Release',
      env: {} as Record<string, string>,
      base: 'https://github.com/banmen-dev/cli/releases/latest/download',
    },
    {
      label: 'BANMEN_VERSION はそのバージョンの Release',
      env: { BANMEN_VERSION: '0.2.0' },
      base: 'https://github.com/banmen-dev/cli/releases/download/v0.2.0',
    },
    {
      label: 'BANMEN_VERSION の rc のバージョンもそのまま',
      env: { BANMEN_VERSION: '0.2.0-rc.1' },
      base: 'https://github.com/banmen-dev/cli/releases/download/v0.2.0-rc.1',
    },
  ]) {
    test(`${item.label}（${item.base}）から checksums.txt とバイナリを落とす`, async () => {
      const log = fakeCurl();
      const result = await install({ FAKE_OS: 'Linux', FAKE_CPU: 'x86_64', BANMEN_DOWNLOAD_URL: '', ...item.env });
      assert.equal(result.code, 0, result.stderr);
      assert.deepEqual(readFileSync(log, 'utf8').trim().split('\n'), [
        `${item.base}/checksums.txt`,
        `${item.base}/banmen-linux-x64`,
      ]);
      assert.ok(!result.stderr.includes('公式'), '公式の Release から落とすときは断りを出さない');
    });
  }
});

describe('対応しない OS と CPU', () => {
  for (const [os, cpu] of [
    ['FreeBSD', 'amd64'],
    ['MINGW64_NT-10.0', 'x86_64'],
    ['Linux', 'riscv64'],
    ['Linux', 'armv7l'],
    ['Darwin', 'i386'],
  ] as const) {
    test(`${os} ${cpu} は何も落とさず置かずに、対応していない旨を出して 0 以外で終わる`, async () => {
      // 落とし先を無い場所にしても、落とせない誤りより先に止まる
      const result = await install({
        FAKE_OS: os,
        FAKE_CPU: cpu,
        BANMEN_DOWNLOAD_URL: 'file:///nonexistent-banmen-assets',
      });
      assert.notEqual(result.code, 0);
      assert.ok(result.stderr.includes('unsupported OS or CPU'), result.stderr);
      assert.ok(result.stderr.includes('WSL'), result.stderr);
      assert.ok(!existsSync(installDir));
    });
  }
});

describe('照合', () => {
  test('バイナリが checksums.txt と合わなければ、置かずに 0 以外で終わる', async () => {
    writeFileSync(join(assets, 'banmen-linux-x64'), '#!/bin/sh\necho tampered\n');
    const result = await install({ FAKE_OS: 'Linux', FAKE_CPU: 'x86_64' });
    assert.notEqual(result.code, 0);
    assert.ok(result.stderr.includes('SHA-256 of banmen-linux-x64 does not match checksums.txt'), result.stderr);
    assert.ok(!existsSync(installDir));
  });

  test('checksums.txt の値を書き換えた写しでも止まり、前に入れた banmen を残す', async () => {
    mkdirSync(installDir);
    writeFileSync(join(installDir, 'banmen'), 'previous');
    const sums = readFileSync(join(assets, 'checksums.txt'), 'utf8').replace(
      /^[0-9a-f]{64}(?= {2}banmen-linux-x64$)/m,
      '0'.repeat(64),
    );
    writeFileSync(join(assets, 'checksums.txt'), sums);
    const result = await install({ FAKE_OS: 'Linux', FAKE_CPU: 'x86_64' });
    assert.notEqual(result.code, 0);
    assert.ok(result.stderr.includes('SHA-256 of banmen-linux-x64 does not match checksums.txt'), result.stderr);
    assert.equal(readFileSync(join(installDir, 'banmen'), 'utf8'), 'previous');
    assert.deepEqual(readdirSync(installDir), ['banmen']);
  });

  test('checksums.txt に資産の行が無ければ止まる', async () => {
    const sums = readFileSync(join(assets, 'checksums.txt'), 'utf8')
      .split('\n')
      .filter((line) => !line.endsWith('  banmen-linux-arm64'))
      .join('\n');
    writeFileSync(join(assets, 'checksums.txt'), sums);
    const result = await install({ FAKE_OS: 'Linux', FAKE_CPU: 'aarch64' });
    assert.notEqual(result.code, 0);
    assert.ok(result.stderr.includes('checksums.txt has no entry for banmen-linux-arm64'), result.stderr);
    assert.ok(!existsSync(installDir));
  });

  test('名前の一部が同じ行（banmen-linux-x64.old）を、その資産の値として読まない', async () => {
    const original = readFileSync(join(assets, 'checksums.txt'), 'utf8');
    const sums = original
      .split('\n')
      .filter((line) => !line.endsWith('  banmen-linux-x64'))
      .join('\n');
    const real = original.match(/^([0-9a-f]{64}) {2}banmen-linux-x64$/m)![1];
    writeFileSync(join(assets, 'checksums.txt'), `${sums}${real}  banmen-linux-x64.old\n`);
    const result = await install({ FAKE_OS: 'Linux', FAKE_CPU: 'x86_64' });
    assert.notEqual(result.code, 0);
    assert.ok(result.stderr.includes('checksums.txt has no entry for banmen-linux-x64'), result.stderr);
  });

  test('資産を落とせなければ止まり、何も置かない', async () => {
    rmSync(join(assets, 'banmen-darwin-arm64'));
    const result = await install({ FAKE_OS: 'Darwin', FAKE_CPU: 'arm64' });
    assert.notEqual(result.code, 0);
    assert.ok(result.stderr.includes('cannot download banmen-darwin-arm64'), result.stderr);
    assert.ok(!existsSync(installDir));
  });
});

describe('置き方と案内', () => {
  test('前に入れた banmen を置き換える', async () => {
    mkdirSync(installDir);
    writeFileSync(join(installDir, 'banmen'), 'previous');
    const result = await install({ FAKE_OS: 'Linux', FAKE_CPU: 'x86_64' });
    assert.equal(result.code, 0, result.stderr);
    assert.equal(
      readFileSync(join(installDir, 'banmen'), 'utf8'),
      readFileSync(join(assets, 'banmen-linux-x64'), 'utf8'),
    );
  });

  test('置き場所が PATH に無ければ足し方を出し、あれば出さない', async () => {
    const outside = await install({ FAKE_OS: 'Linux', FAKE_CPU: 'x86_64' });
    assert.equal(outside.code, 0, outside.stderr);
    assert.ok(outside.stdout.includes(`export PATH="${installDir}:$PATH"`), outside.stdout);

    const inside = await install({
      FAKE_OS: 'Linux',
      FAKE_CPU: 'x86_64',
      PATH: `${shims}:${installDir}:${process.env.PATH}`,
    });
    assert.equal(inside.code, 0, inside.stderr);
    assert.ok(!inside.stdout.includes('export PATH'), inside.stdout);
  });

  test('BANMEN_INSTALL_DIR が無ければ ~/.local/bin に置く', async () => {
    const result = await install({ FAKE_OS: 'Linux', FAKE_CPU: 'x86_64', BANMEN_INSTALL_DIR: '' });
    assert.equal(result.code, 0, result.stderr);
    assert.ok(existsSync(join(root, '.local', 'bin', 'banmen')));
  });

  test('起動できないバイナリは置かず、前に入れた banmen を残す', async () => {
    mkdirSync(installDir);
    writeFileSync(join(installDir, 'banmen'), 'previous');
    // checksums.txt と合うが起動すると失敗する資産（musl や noexec の環境で起きる）
    writeFileSync(join(assets, 'banmen-linux-x64'), '#!/bin/sh\nexit 3\n');
    const files = TARGETS.map(({ asset }) => ({ name: asset, bytes: readFileSync(join(assets, asset)) }));
    writeFileSync(join(assets, 'checksums.txt'), checksumsOf(files));
    const result = await install({ FAKE_OS: 'Linux', FAKE_CPU: 'x86_64' });
    assert.notEqual(result.code, 0);
    assert.ok(result.stderr.includes('cannot run in this environment'), result.stderr);
    assert.equal(readFileSync(join(installDir, 'banmen'), 'utf8'), 'previous');
    assert.deepEqual(readdirSync(installDir), ['banmen']);
  });

  test('置き場所の banmen がディレクトリなら、何も置かずに止まる', async () => {
    mkdirSync(join(installDir, 'banmen'), { recursive: true });
    const result = await install({ FAKE_OS: 'Linux', FAKE_CPU: 'x86_64' });
    assert.notEqual(result.code, 0);
    assert.ok(result.stderr.includes('is a directory'), result.stderr);
    assert.deepEqual(readdirSync(installDir), ['banmen']);
    assert.deepEqual(readdirSync(join(installDir, 'banmen')), []);
  });

  test('umask が 077 でも、置いた banmen は 755', async () => {
    const result = await install({ FAKE_OS: 'Linux', FAKE_CPU: 'x86_64' }, { umask: '077' });
    assert.equal(result.code, 0, result.stderr);
    assert.equal(statSync(join(installDir, 'banmen')).mode & 0o777, 0o755);
  });

  test('相対パスと末尾のスラッシュの置き場所は、絶対パスに直して置き、案内する', async () => {
    const cwd = join(root, 'cwd');
    mkdirSync(cwd);
    const result = await install({ FAKE_OS: 'Linux', FAKE_CPU: 'x86_64', BANMEN_INSTALL_DIR: 'rel/bin/' }, { cwd });
    assert.equal(result.code, 0, result.stderr);
    assert.ok(existsSync(join(cwd, 'rel', 'bin', 'banmen')));
    // sh の $PWD はシンボリックリンクを解いた場所（macOS の /var は /private/var）
    assert.ok(result.stdout.includes(`export PATH="${join(realpathSync(cwd), 'rel', 'bin')}:$PATH"`), result.stdout);

    const inPath = await install({
      FAKE_OS: 'Linux',
      FAKE_CPU: 'x86_64',
      BANMEN_INSTALL_DIR: `${installDir}/`,
      PATH: `${shims}:${installDir}:${process.env.PATH}`,
    });
    assert.equal(inPath.code, 0, inPath.stderr);
    assert.ok(!inPath.stdout.includes('export PATH'), inPath.stdout);
  });

  test('HOME も BANMEN_INSTALL_DIR も無ければ、何が要るかを出して止まる', async () => {
    const result = await install({ FAKE_OS: 'Linux', FAKE_CPU: 'x86_64', HOME: '', BANMEN_INSTALL_DIR: '' });
    assert.notEqual(result.code, 0);
    assert.ok(result.stderr.includes('HOME or BANMEN_INSTALL_DIR is required'), result.stderr);
  });

  test('BANMEN_DOWNLOAD_URL を使うときは、公式の Release でない場所から落とす旨を標準エラーに出す', async () => {
    const result = await install({ FAKE_OS: 'Linux', FAKE_CPU: 'x86_64' });
    assert.equal(result.code, 0, result.stderr);
    assert.ok(result.stderr.includes(pathToFileURL(assets).href), result.stderr);
  });

  test('checksums.txt を落とせなければ、取得元を添えて止まる', async () => {
    rmSync(join(assets, 'checksums.txt'));
    const result = await install({ FAKE_OS: 'Darwin', FAKE_CPU: 'arm64' });
    assert.notEqual(result.code, 0);
    assert.ok(result.stderr.includes(`cannot download checksums.txt (${pathToFileURL(assets).href})`), result.stderr);
    assert.ok(!result.stderr.includes('unbound'), result.stderr);
  });

  test('BANMEN_VERSION に URL を組み替える文字があれば、何も落とさずに止まる', async () => {
    const result = await install({
      FAKE_OS: 'Linux',
      FAKE_CPU: 'x86_64',
      BANMEN_DOWNLOAD_URL: '',
      BANMEN_VERSION: '0.2.0/../../evil',
    });
    assert.notEqual(result.code, 0);
    assert.ok(result.stderr.includes('BANMEN_VERSION has an invalid format'), result.stderr);
    assert.ok(!existsSync(installDir));
  });
});

// 0.8.0 までのコマンド名は bop。配布済みの bop update は、BOP_INSTALL_DIR と BOP_VERSION を付けてこの install.sh を走らせ、
// 終わった後に同じ場所の bop の --version を読む
describe('前の名前（bop）からの入れ替え', () => {
  const linux = { FAKE_OS: 'Linux', FAKE_CPU: 'x86_64' };
  const old = '#!/bin/sh\n# BANMEN_TOKEN\necho 0.8.0\n';
  const names = { BANMEN_DOWNLOAD_URL: '', BANMEN_INSTALL_DIR: '' };

  test('BOP_ の環境変数だけで呼ばれても同じ場所に入れ、bop を banmen へのリンクに替える', async () => {
    mkdirSync(installDir);
    writeFileSync(join(installDir, 'bop'), old, { mode: 0o755 });
    const env = { ...linux, ...names, BOP_DOWNLOAD_URL: pathToFileURL(assets).href, BOP_INSTALL_DIR: installDir };
    for (const label of ['初めて', '入れ直し']) {
      const result = await install(env);
      assert.equal(result.code, 0, result.stderr);
      assert.equal(result.stdout.includes('bop is now called banmen'), label === '初めて');
      assert.deepEqual(readdirSync(installDir).sort(), ['banmen', 'bop']);
      assert.equal(readlinkSync(join(installDir, 'bop')), 'banmen');
      assert.equal(
        readFileSync(join(installDir, 'bop'), 'utf8'),
        readFileSync(join(assets, 'banmen-linux-x64'), 'utf8'),
      );
    }
  });

  test('BANMEN_ と BOP_ の両方があれば、BANMEN_ に従う', async () => {
    const result = await install({
      ...linux,
      BOP_DOWNLOAD_URL: 'file:///nonexistent',
      BOP_INSTALL_DIR: join(root, 'old'),
    });
    assert.equal(result.code, 0, result.stderr);
    assert.deepEqual(readdirSync(installDir), ['banmen']);
    assert.ok(!existsSync(join(root, 'old')));
  });

  test('同じ名前の別の道具の bop とディレクトリの bop には触れない', async () => {
    mkdirSync(installDir);
    writeFileSync(join(installDir, 'bop'), 'another tool');
    const file = await install(linux);
    assert.equal(file.code, 0, file.stderr);
    assert.ok(!file.stdout.includes('bop'), file.stdout);
    assert.equal(readFileSync(join(installDir, 'bop'), 'utf8'), 'another tool');

    rmSync(join(installDir, 'bop'));
    mkdirSync(join(installDir, 'bop'));
    assert.equal((await install(linux)).code, 0);
    assert.deepEqual(readdirSync(join(installDir, 'bop')), []);
  });

  test('照合で止まれば、前の bop がそのまま残る', async () => {
    mkdirSync(installDir);
    writeFileSync(join(installDir, 'bop'), old);
    writeFileSync(join(assets, 'banmen-linux-x64'), 'tampered');
    assert.notEqual((await install(linux)).code, 0);
    assert.deepEqual(readdirSync(installDir), ['bop']);
    assert.equal(readFileSync(join(installDir, 'bop'), 'utf8'), old);
  });

  test('名前を変える前のバージョンを選んだら、そのバージョンの install.sh を案内して止まる', async () => {
    const sums = readFileSync(join(assets, 'checksums.txt'), 'utf8').replaceAll('  banmen-', '  bop-');
    writeFileSync(join(assets, 'checksums.txt'), sums);
    const result = await install({ ...linux, BANMEN_VERSION: '0.8.0' });
    assert.notEqual(result.code, 0);
    assert.ok(result.stderr.includes('/install.sh | BOP_VERSION=0.8.0 sh'), result.stderr);
    assert.ok(!existsSync(installDir));
  });
});
