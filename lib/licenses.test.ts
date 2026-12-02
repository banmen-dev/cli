// bop licenses（同梱物のライセンスの表記を標準出力に出す）。単体は偽の deps で、子プロセスは bop の入口で確かめる。
// BOP_BIN を付けると、子プロセスは単体バイナリを起動し、Release に置く THIRD_PARTY_LICENSES.md と同じ中身を出すことを確かめる
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { describe, test } from 'node:test';
import { main, type CliDeps } from './main.ts';
import { bopCommand } from './test-entry.ts';

const NOTICE = '# bop licenses の見本\n\nJavaScriptCore（LGPL-2）\n';
const NO_NOTICE_MESSAGE =
  'this build has no embedded license notice; build the standalone binary with node scripts/build.ts';

async function run(argv: string[], notice: CliDeps['notice']) {
  const out: string[] = [];
  const err: string[] = [];
  const deps: CliDeps = {
    // 設定、トークン、通信には触れない。触れたら失敗にする
    fetch: () => Promise.reject(new Error('fetch must not be called')),
    env: {},
    stdout: (text) => out.push(text),
    stderr: (text) => err.push(text),
    readStdin: () => Promise.reject(new Error('stdin must not be read')),
    config: {
      read: () => Promise.reject(new Error('config must not be read')),
      write: () => Promise.reject(new Error('config must not be written')),
    },
    ...(notice ? { notice } : {}),
  };
  const code = await main(argv, deps);
  return { code, stdout: out.join(''), stderr: err.join('') };
}

describe('bop licenses（main）', () => {
  test('表記をそのまま標準出力に出し、終了コード 0。設定も通信も使わない', async () => {
    const result = await run(['licenses'], async () => NOTICE);
    assert.deepEqual(result, { code: 0, stdout: NOTICE, stderr: '' });
  });

  test('表記を持たない実行（Node でソースから動かしたとき）と空の表記は、使い方の誤り（2）で、何も出さない', async () => {
    for (const notice of [undefined, async () => undefined, async () => ''] as const) {
      const result = await run(['licenses'], notice);
      assert.equal(result.code, 2);
      assert.equal(result.stdout, '');
      assert.deepEqual(JSON.parse(result.stderr), {
        error: { code: 'usage', message: NO_NOTICE_MESSAGE },
      });
    }
  });

  test('余分な引数は使い方の誤り（2）で、表記を出さない', async () => {
    const result = await run(['licenses', '--all'], async () => NOTICE);
    assert.equal(result.code, 2);
    assert.equal(result.stdout, '');
    assert.equal(JSON.parse(result.stderr).error.message, 'unexpected extra arguments for licenses');
  });

  test('コマンドの一覧に licenses を出す', async () => {
    const result = await run(['nothing'], async () => NOTICE);
    assert.equal(result.code, 2);
    assert.match(JSON.parse(result.stderr).error.message, /\bmcp, licenses, --version\b/);
  });
});

function bop(argv: string[], cwd?: string) {
  const command = bopCommand(argv);
  return new Promise<{ code: number; stdout: string; stderr: string }>((resolveRun) => {
    const child = execFile(
      command.file,
      command.args,
      // 設定の置き場所は空の HOME にして、手元の設定を読ませない
      { env: { PATH: process.env.PATH, HOME: '/nonexistent' } as NodeJS.ProcessEnv, cwd },
      (error, stdout, stderr) =>
        resolveRun({ code: error === null ? 0 : typeof error.code === 'number' ? error.code : -1, stdout, stderr }),
    );
    child.stdin!.end('');
  });
}

const binary = process.env.BOP_BIN ? resolve(process.env.BOP_BIN) : undefined;

describe('bop licenses（入口）', () => {
  if (binary) {
    test('単体バイナリは、Release の THIRD_PARTY_LICENSES.md と同じ中身を出す', async () => {
      const released = join(dirname(binary), 'THIRD_PARTY_LICENSES.md');
      assert.ok(existsSync(released), `${released} が無い（pnpm build の dist/ を指す）`);
      const result = await bop(['licenses']);
      assert.equal(result.code, 0, result.stderr);
      assert.equal(result.stdout, readFileSync(released, 'utf8'));
      assert.equal(result.stderr, '');
      // LGPL の節と、作り直しの案内が入っている
      assert.ok(result.stdout.includes('Bun statically links JavaScriptCore (and WebKit) which is LGPL-2 licensed'));
      assert.ok(result.stdout.includes('## JavaScriptCore と WebKit を差し替えて作り直す'));
    });

    test('実行した場所に偽の notice.generated.md を置いても、バイナリに埋め込んだ表記を出す', async () => {
      const cwd = mkdtempSync(join(tmpdir(), 'bop-licenses-'));
      try {
        writeFileSync(join(cwd, 'notice.generated.md'), 'forged notice\n');
        const result = await bop(['licenses'], cwd);
        assert.equal(result.code, 0, result.stderr);
        assert.equal(result.stdout, readFileSync(join(dirname(binary), 'THIRD_PARTY_LICENSES.md'), 'utf8'));
      } finally {
        rmSync(cwd, { recursive: true, force: true });
      }
    });
  } else {
    test('Node でソースから動かすと、使い方の誤り（2）で、埋め込みが無いと伝える', async () => {
      const result = await bop(['licenses']);
      assert.equal(result.code, 2);
      assert.equal(result.stdout, '');
      assert.match(result.stderr, /no embedded license notice/);
    });
  }
});
