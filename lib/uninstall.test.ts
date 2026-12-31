// bop uninstall が消すものと残すもの。一時ディレクトリの実物のファイルで確かめる。
// BOP_BIN を付けると、単体バイナリの写しを bop という名前で置き、その bop に自分を消させる
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import {
  chmodSync,
  copyFileSync,
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { afterEach, beforeEach, describe, test } from 'node:test';
import { fileCatalogStore } from './catalog-file.ts';
import { bopCommand } from './test-entry.ts';
import { runUninstall } from './uninstall.ts';
import { claimCheck } from './update-files.ts';

const TOKEN = `bnp_${'W'.repeat(43)}`;
const CONFIG = JSON.stringify({ profiles: { main: { token: TOKEN } } });
// 権限で止まることは、root では確かめられない
const skip = process.getuid?.() === 0 ? 'root は権限で止まらない' : false;

let root: string;
let path: string;
let config: string;
let catalog: string;
let check: string;

beforeEach(async () => {
  // macOS の一時ディレクトリはシンボリックリンクの下にある
  root = realpathSync(mkdtempSync(join(tmpdir(), 'bop-uninstall-')));
  path = join(root, 'bin', 'bop');
  config = join(root, '.config', 'banmen', 'config.json');
  catalog = join(root, '.cache', 'banmen', 'operations');
  check = join(root, '.cache', 'banmen', 'update-check');
  for (const file of [path, config]) mkdirSync(dirname(file), { recursive: true });
  writeFileSync(path, 'binary', { mode: 0o755 });
  writeFileSync(join(root, 'bin', 'neighbor'), 'other');
  writeFileSync(join(root, '.zshrc'), 'export PATH="$HOME/bin:$PATH"\n');
  writeFileSync(config, CONFIG, { mode: 0o600 });
  // 控えは、bop が実際に書く形で置く
  await fileCatalogStore(catalog).write('ab', '{}');
  await claimCheck(check);
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

async function uninstall(args: string[] = [], installed: string | undefined = path) {
  let stdout = '';
  let stderr = '';
  const code = await runUninstall(args, {
    stdout: (text) => {
      stdout += text;
    },
    stderr: (text) => {
      stderr += text;
    },
    installed,
    config,
    caches: [catalog, check],
  });
  assert.ok(!(stdout + stderr).includes(TOKEN));
  return { code, stdout, stderr };
}
const errorOf = (stderr: string) => JSON.parse(stderr).error as { code: string; message: string };

function assertUntouched(): void {
  assert.equal(readFileSync(path, 'utf8'), 'binary');
  assert.equal(readFileSync(config, 'utf8'), CONFIG);
  assert.deepEqual(readdirSync(dirname(check)).toSorted(), ['operations', 'update-check']);
}

describe('bop uninstall', () => {
  test('本体と控えを消し、設定は残して場所と消し方を出す。隣のファイルとシェルの設定には触れない', async () => {
    const result = await uninstall();
    assert.deepEqual([result.code, result.stderr], [0, '']);
    assert.equal(
      result.stdout,
      [
        `Deleted ${path}`,
        `Deleted ${catalog}`,
        `Deleted ${check}`,
        `Kept ${config} (it can hold your API token). To delete it:`,
        `  rm '${config}'`,
        '',
      ].join('\n'),
    );
    assert.deepEqual(readdirSync(join(root, 'bin')), ['neighbor']);
    assert.deepEqual(readdirSync(join(root, '.cache')), []);
    assert.equal(readFileSync(config, 'utf8'), CONFIG);
    assert.equal(readFileSync(join(root, '.zshrc'), 'utf8'), 'export PATH="$HOME/bin:$PATH"\n');
  });

  test('--purge は設定も消し、トークンがまだ有効なことを出す', async () => {
    const result = await uninstall(['--purge']);
    assert.equal(result.code, 0, result.stderr);
    assert.match(result.stdout, /^Deleted .*config\.json\nThe API token still works until you revoke it in Banmen\.$/m);
    assert.deepEqual(readdirSync(join(root, '.config')), []);
  });

  test('--json は、消したものと残したもののパスを出す', async () => {
    const result = await uninstall(['--json']);
    assert.deepEqual(JSON.parse(result.stdout), { removed: [path, catalog, check], kept: [config] });
  });

  test('控えも設定も無ければ、本体だけを消したと出す', async () => {
    rmSync(join(root, '.cache'), { recursive: true });
    rmSync(join(root, '.config'), { recursive: true });
    for (const args of [[], ['--purge']]) {
      writeFileSync(path, 'binary');
      assert.deepEqual(await uninstall(args), { code: 0, stdout: `Deleted ${path}\n`, stderr: '' });
    }
  });

  test('banmen のディレクトリに bop の書いていないファイルがあれば、それとディレクトリを残す', async () => {
    const others = [join(dirname(config), 'notes'), join(dirname(check), 'notes')];
    for (const other of others) writeFileSync(other, 'mine');
    assert.equal((await uninstall(['--purge'])).code, 0);
    for (const other of others) assert.deepEqual(readdirSync(dirname(other)), ['notes']);
  });

  test('設定がシンボリックリンクなら、--purge はトークンのある実体も消す', async () => {
    const real = join(root, 'dotfiles.json');
    writeFileSync(real, CONFIG);
    rmSync(config);
    symlinkSync(real, config);
    assert.equal((await uninstall(['--purge'])).code, 0);
    assert.ok(!existsSync(real));
    assert.throws(() => lstatSync(config));
  });

  test('控えの置き場所がシンボリックリンクなら、リンクだけを消し、先の中身は残す', async () => {
    const real = join(root, 'elsewhere');
    mkdirSync(real);
    writeFileSync(join(real, 'keep'), '');
    rmSync(catalog, { recursive: true });
    symlinkSync(real, catalog);
    assert.equal((await uninstall()).code, 0);
    assert.deepEqual(readdirSync(real), ['keep']);
  });

  test('パスに引用符があっても、出した rm の行をそのまま打てる', async () => {
    const dir = join(root, "it's mine");
    mkdirSync(dir);
    copyFileSync(config, join(dir, 'config.json'));
    config = join(dir, 'config.json');
    const line = (await uninstall()).stdout.trimEnd().split('\n').at(-1)!;
    await new Promise<void>((done, fail) => execFile('sh', ['-c', line], (error) => (error ? fail(error) : done())));
    assert.ok(!existsSync(config));
  });

  test('install.sh で置いた bop でなければ、何も消さずに使い方の誤り', async () => {
    let stderr = '';
    const code = await runUninstall(['--purge'], {
      stdout: () => assert.fail('出力した'),
      stderr: (text) => {
        stderr += text;
      },
      installed: undefined,
      config,
      caches: [catalog, check],
    });
    assert.deepEqual([code, errorOf(stderr).code], [2, 'usage']);
    assertUntouched();
  });

  test('知らない引数があれば、何も消さずに使い方の誤り', async () => {
    for (const args of [
      ['--dry-run'],
      ['--purge=false'],
      ['--purge', '--purge'],
      ['--purge', 'now'],
      ['--', '--json'],
    ]) {
      const result = await uninstall(args);
      assert.deepEqual([result.code, result.stdout, errorOf(result.stderr).code], [2, '', 'usage'], args.join(' '));
      assertUntouched();
    }
  });

  test('本体を消せない場所なら、控えと設定にも触れずに uninstall_failed で 1', { skip }, async () => {
    chmodSync(dirname(path), 0o555);
    try {
      const result = await uninstall(['--purge']);
      assert.deepEqual([result.code, result.stdout], [1, '']);
      assert.deepEqual(errorOf(result.stderr), {
        code: 'uninstall_failed',
        message: `cannot delete ${path} (EACCES); nothing was deleted`,
      });
      assertUntouched();
    } finally {
      chmodSync(dirname(path), 0o755);
    }
  });

  test('--purge で設定を消せなければ、残った場所を出して uninstall_failed で 1', async () => {
    // rm はディレクトリを消さないので、root でも失敗する
    rmSync(config);
    mkdirSync(config);
    const result = await uninstall(['--purge']);
    assert.equal(result.code, 1);
    assert.ok(result.stdout.includes(`Kept ${config} `), result.stdout);
    assert.equal(errorOf(result.stderr).code, 'uninstall_failed');
    assert.ok(!existsSync(path));
  });
});

const binary = process.env.BOP_BIN ? resolve(process.env.BOP_BIN) : undefined;

describe('bop uninstall（入口）', () => {
  const run = (file: string, args: string[], env: Record<string, string> = {}) =>
    new Promise<{ code: number; stdout: string; stderr: string }>((done) => {
      const options = { env: { PATH: process.env.PATH, HOME: root, ...env } as NodeJS.ProcessEnv };
      execFile(file, args, options, (error, stdout, stderr) =>
        done({ code: error === null ? 0 : typeof error.code === 'number' ? error.code : -1, stdout, stderr }),
      );
    });

  if (binary) {
    beforeEach(() => {
      copyFileSync(binary, path);
      chmodSync(path, 0o755);
    });

    test('単体バイナリが、リンクから呼ばれても自分の実体を消し、既定の置き場所の控えと設定を扱う', async () => {
      symlinkSync(path, join(root, 'link'));
      const result = await run(join(root, 'link'), ['uninstall', '--json']);
      assert.equal(result.code, 0, result.stderr);
      assert.deepEqual(JSON.parse(result.stdout), { removed: [path, catalog, check], kept: [config] });
      assert.ok(!existsSync(path));
      assert.equal(readFileSync(config, 'utf8'), CONFIG);
    });

    test('XDG の置き場所を見る', async () => {
      const result = await run(path, ['uninstall', '--purge', '--json'], {
        XDG_CONFIG_HOME: join(root, 'none'),
        XDG_CACHE_HOME: join(root, 'none'),
      });
      assert.deepEqual(JSON.parse(result.stdout), { removed: [path], kept: [] });
      assert.ok(existsSync(config) && existsSync(check));
    });
  }

  test('--help はどこに付けても使い方だけを出し、何も消さない', async () => {
    const command = binary ? (args: string[]) => ({ file: path, args }) : (args: string[]) => bopCommand(args);
    for (const args of [['--help'], ['--purge', '-h']]) {
      const { file, args: all } = command(['uninstall', ...args]);
      const result = await run(file, all);
      assert.deepEqual([result.code, result.stderr], [0, '']);
      assert.match(result.stdout, /^Usage: bop uninstall/m);
      assert.ok(existsSync(path) && existsSync(config) && existsSync(check));
    }
  });

  test('install.sh で置いた bop でなければ（ソース、dist/ のバイナリ）、何も消さずに 2', async () => {
    const command = bopCommand(['uninstall', '--purge']);
    // BOP_BIN が dist/bop だと自分を消せてしまうので、Release の資産の名前の写しで走らせる
    if (binary) {
      command.file = join(root, 'bop-linux-x64');
      copyFileSync(binary, command.file);
    }
    const result = await run(command.file, command.args);
    assert.deepEqual([result.code, result.stdout, errorOf(result.stderr).code], [2, '', 'usage']);
    assert.ok(existsSync(command.file) && existsSync(config) && existsSync(check));
  });
});
