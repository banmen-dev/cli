// banmen の入口（banmen.ts）の設定ファイルの場所を、子プロセスで確かめる。XDG Base Directory の決まり:
// XDG_CONFIG_HOME は絶対パスのときだけ使い、空や相対パスは未設定と同じく $HOME/.config を使う
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, test } from 'node:test';
import { cliCommand } from './test-entry.ts';

function banmen(argv: string[], env: Record<string, string>, cwd: string): Promise<{ code: number; stderr: string }> {
  const command = cliCommand(argv);
  return new Promise((resolve) => {
    const child = execFile(
      command.file,
      command.args,
      { env: { PATH: process.env.PATH, ...env } as NodeJS.ProcessEnv, cwd },
      (error, _stdout, stderr) => {
        resolve({ code: error === null ? 0 : typeof error.code === 'number' ? error.code : -1, stderr });
      },
    );
    // 標準入力を読まないコマンドが先に終わると EPIPE になる。合否は終了コードと出力で決める
    child.stdin!.on('error', () => {});
    child.stdin!.end('');
  });
}

describe('XDG_CONFIG_HOME が絶対パスでないとき', () => {
  for (const xdg of ['relative/config', './config', '~/config']) {
    test(`${xdg} は使わず、~/.config/banmen/config.json に書く`, async () => {
      const home = mkdtempSync(join(tmpdir(), 'banmen-review-home-'));
      const cwd = mkdtempSync(join(tmpdir(), 'banmen-review-cwd-'));
      try {
        const result = await banmen(
          ['config', 'set', 'url', 'https://guild.example'],
          { HOME: home, XDG_CONFIG_HOME: xdg },
          cwd,
        );
        assert.equal(result.code, 0, result.stderr);
        assert.ok(existsSync(join(home, '.config', 'banmen', 'config.json')));
        assert.ok(!existsSync(join(cwd, xdg)), 'カレントディレクトリの下に書かない');
        assert.ok(!existsSync(join(home, xdg)), 'HOME の下の相対パスに書かない');
      } finally {
        rmSync(home, { recursive: true, force: true });
        rmSync(cwd, { recursive: true, force: true });
      }
    });
  }
});

// 名前を改める前の置き場所（~/.config/scrum-guild/）は banmen では読まない。トークンを持つ古い設定を黙って使わないため
describe('前の置き場所（~/.config/scrum-guild/config.json）だけがあるとき', () => {
  test('前の設定は読まず、banmen には書いた項目だけが入り、前のファイルは変えない', async () => {
    const home = mkdtempSync(join(tmpdir(), 'banmen-review-home-'));
    try {
      const legacy = join(home, '.config', 'scrum-guild', 'config.json');
      mkdirSync(join(home, '.config', 'scrum-guild'), { recursive: true });
      const before = { default_profile: 'main', profiles: { main: { url: 'https://guild.example', token: 'old' } } };
      writeFileSync(legacy, JSON.stringify(before));
      const result = await banmen(['config', 'set', 'team', 'aoba'], { HOME: home }, home);
      assert.equal(result.code, 0, result.stderr);
      const written = JSON.parse(readFileSync(join(home, '.config', 'banmen', 'config.json'), 'utf8')) as unknown;
      assert.deepEqual(written, { profiles: { main: { team: 'aoba' } } });
      assert.deepEqual(JSON.parse(readFileSync(legacy, 'utf8')), before);
    } finally {
      rmSync(home, { recursive: true, force: true });
    }
  });
});
