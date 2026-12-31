// banmen update が実物の install.sh を走らせて置き換える所と、確かめた日時のキャッシュ。資産は file: の URL から落とす。
// BANMEN_BIN を付けると、単体バイナリの写しを banmen という名前で置き、その banmen に自分を置き換えさせる
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import {
  chmodSync,
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  readlinkSync,
  realpathSync,
  rmSync,
  statSync,
  symlinkSync,
  utimesSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterEach, beforeEach, describe, test } from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { checksumsOf, TARGETS } from '../scripts/release-files.ts';
import { cliCommand } from './test-entry.ts';
import { CHECK_INTERVAL_MS, claimCheck, installedBinary } from './update-files.ts';
import { VERSION } from './version.ts';

const INSTALL = fileURLToPath(new URL('../install.sh', import.meta.url));
const TOKEN = `bnp_${'V'.repeat(43)}`;

let root: string;
let assets: string;
let bin: string;
let path: string;

// どの OS と CPU でも同じ中身の偽のバイナリを、install.sh と checksums.txt と一緒に置く
function writeAssets(script: string): void {
  const files = TARGETS.map(({ asset }) => ({ name: asset, bytes: Buffer.from(script) }));
  for (const { name, bytes } of files) writeFileSync(join(assets, name), bytes);
  writeFileSync(join(assets, 'checksums.txt'), checksumsOf(files));
}

beforeEach(() => {
  // macOS の一時ディレクトリはシンボリックリンクの下にある
  root = realpathSync(mkdtempSync(join(tmpdir(), 'banmen-update-')));
  assets = join(root, 'assets');
  bin = join(root, 'bin');
  path = join(bin, 'banmen');
  mkdirSync(assets);
  mkdirSync(bin);
  copyFileSync(INSTALL, join(assets, 'install.sh'));
  writeAssets('#!/bin/sh\necho 99.1.2\n');
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

describe('installedBinary', () => {
  const env = () => ({ PATH: process.env.PATH, HOME: root, BANMEN_DOWNLOAD_URL: pathToFileURL(assets).href });
  const install = (extra: Record<string, string> = {}, version?: string) =>
    installedBinary(path, { ...env(), ...extra })!.install(readFileSync(INSTALL, 'utf8'), version);

  beforeEach(() => writeFileSync(path, 'previous'));

  test('banmen という名前の実体だけを更新できる。シンボリックリンクは実体を指す', () => {
    assert.equal(installedBinary(path, {})!.path, path);
    symlinkSync(path, join(root, 'banmen-cli'));
    assert.equal(installedBinary(join(root, 'banmen-cli'), {})!.path, path);

    writeFileSync(join(bin, 'banmen-linux-x64'), '');
    symlinkSync(join(bin, 'banmen-linux-x64'), join(root, 'banmen'));
    for (const other of [
      join(bin, 'banmen-linux-x64'),
      join(root, 'banmen'),
      process.execPath,
      join(root, 'none', 'banmen'),
    ])
      assert.equal(installedBinary(other, {}), undefined, other);
  });

  test('同じ場所の banmen を置き換え、新しい banmen のバージョンを返す。BANMEN_INSTALL_DIR が別の場所を指していても従わない', async () => {
    const result = await install({ BANMEN_INSTALL_DIR: join(root, 'elsewhere') });
    assert.deepEqual(result, { ok: true, version: '99.1.2' });
    assert.equal(statSync(path).mode & 0o777, 0o755);
    assert.deepEqual(readdirSync(bin), ['banmen']);
    assert.ok(!existsSync(join(root, 'elsewhere')));
  });

  test('install.sh に渡すバージョンは選んだバージョンで、環境変数の BANMEN_VERSION ではない。トークンは渡さない', async () => {
    const seen = join(root, 'seen');
    const script = `printf '%s|%s' "\${BANMEN_VERSION-unset}" "\${BOP_VERSION-unset}\${BOP_INSTALL_DIR-unset}\${BANMEN_TOKEN-unset}" > '${seen}'; exit 1`;
    const stale = { BANMEN_VERSION: '0.1.0', BOP_VERSION: '0.1.0', BOP_INSTALL_DIR: '/nonexistent' };
    const target = installedBinary(path, { ...env(), ...stale, BANMEN_TOKEN: TOKEN })!;
    await target.install(script, '0.6.0');
    assert.equal(readFileSync(seen, 'utf8'), '0.6.0|unsetunsetunset');
    await target.install(script, undefined);
    assert.equal(readFileSync(seen, 'utf8'), 'unset|unsetunsetunset');
  });

  test('照合が合わない、起動できない、落とせないときは、前の banmen を残して理由を返す', async () => {
    const reasons: string[] = [];
    const failed = async () => {
      const result = await install();
      assert.ok(!result.ok);
      reasons.push(result.reason);
      assert.equal(readFileSync(path, 'utf8'), 'previous');
      assert.deepEqual(readdirSync(bin), ['banmen']);
    };
    for (const { asset } of TARGETS) writeFileSync(join(assets, asset), 'tampered');
    await failed();
    writeAssets('#!/bin/sh\nexit 3\n');
    await failed();
    rmSync(join(assets, 'checksums.txt'));
    await failed();
    assert.match(reasons[0]!, /SHA-256 .* does not match/);
    assert.match(reasons[1]!, /cannot run in this environment/);
    // BANMEN_DOWNLOAD_URL に入りうる認証情報を出さないよう、URL は伏せる
    assert.equal(reasons[2], 'banmen install: cannot download checksums.txt (<url>)');
  });

  test('置き場所に書けなければ、前の banmen を残して理由を返す', { skip: process.getuid?.() === 0 }, async () => {
    chmodSync(bin, 0o555);
    try {
      const result = await install();
      assert.ok(!result.ok && result.reason.includes('Permission denied'), JSON.stringify(result));
      assert.equal(readFileSync(path, 'utf8'), 'previous');
    } finally {
      chmodSync(bin, 0o755);
    }
  });
});

describe('claimCheck', () => {
  test('初めてと、間が空いたあとだけ true。時計が戻って先の日時になったキャッシュは使わない', async () => {
    const file = join(root, 'cache', 'banmen', 'update-check');
    const setAge = (ms: number) => utimesSync(file, new Date(Date.now() - ms), new Date(Date.now() - ms));
    assert.equal(await claimCheck(file), true);
    assert.equal(await claimCheck(file), false);
    setAge(CHECK_INTERVAL_MS - 60_000);
    assert.equal(await claimCheck(file), false);
    for (const age of [CHECK_INTERVAL_MS, -2 * CHECK_INTERVAL_MS]) {
      setAge(age);
      assert.equal(await claimCheck(file), true);
      assert.equal(await claimCheck(file), false);
    }
    assert.equal(statSync(file).mode & 0o777, 0o600);
  });

  test('書けなければ投げる（呼び手は確かめるのをやめる）', async () => {
    writeFileSync(join(root, 'file'), '');
    await assert.rejects(claimCheck(join(root, 'file', 'update-check')));
  });
});

function run(file: string, args: string[], env: Record<string, string> = {}) {
  return new Promise<{ code: number; stdout: string; stderr: string }>((resolveRun) => {
    const options = { env: { PATH: process.env.PATH, HOME: join(root, 'home'), ...env } as NodeJS.ProcessEnv };
    const child = execFile(file, args, options, (error, stdout, stderr) =>
      resolveRun({ code: error === null ? 0 : typeof error.code === 'number' ? error.code : -1, stdout, stderr }),
    );
    // 標準入力を読まずに終わる子では EPIPE になりうる。結果は終了コードと出力で見る
    child.stdin!.on('error', () => {});
    child.stdin!.end();
  });
}

const binary = process.env.BANMEN_BIN ? resolve(process.env.BANMEN_BIN) : undefined;

describe('banmen update（入口）', () => {
  if (binary) {
    beforeEach(() => {
      copyFileSync(binary, path);
      chmodSync(path, 0o755);
    });

    test('単体バイナリが、動いている自分を新しい banmen に置き換える', async () => {
      symlinkSync(path, join(root, 'link'));
      const result = await run(join(root, 'link'), ['update', '--json'], {
        BANMEN_DOWNLOAD_URL: pathToFileURL(assets).href,
      });
      assert.equal(result.code, 0, result.stderr);
      assert.deepEqual(JSON.parse(result.stdout), {
        version: '99.1.2',
        previous_version: VERSION,
        updated: true,
        path,
      });
      assert.equal((await run(path, ['--version'])).stdout, '99.1.2\n');
      assert.deepEqual(readdirSync(bin), ['banmen']);
    });

    test('bop のリンクから呼ばれても、banmen を置き換え、bop はリンクのまま残る', async () => {
      symlinkSync('banmen', join(bin, 'bop'));
      const result = await run(join(bin, 'bop'), ['update', '--json'], {
        BOP_DOWNLOAD_URL: pathToFileURL(assets).href,
      });
      assert.equal(result.code, 0, result.stderr);
      assert.equal(JSON.parse(result.stdout).path, path);
      assert.equal(readlinkSync(join(bin, 'bop')), 'banmen');
      assert.equal((await run(join(bin, 'bop'), ['--version'])).stdout, '99.1.2\n');
    });

    test('失敗したら 1 で終わり、前の banmen がそのまま動く', async () => {
      for (const { asset } of TARGETS) writeFileSync(join(assets, asset), 'tampered');
      const result = await run(path, ['update'], { BANMEN_DOWNLOAD_URL: pathToFileURL(assets).href });
      assert.equal(result.code, 1, result.stderr);
      assert.equal(result.stdout, '');
      assert.equal(JSON.parse(result.stderr).error.code, 'update_failed');
      assert.equal((await run(path, ['--version'])).stdout, `${VERSION}\n`);
      assert.deepEqual(readdirSync(bin), ['banmen']);
    });
  }

  test('install.sh で置いた banmen でなければ（ソース、dist/ のバイナリ）、使い方の誤り（2）', async () => {
    const command = cliCommand(['update']);
    const result = await run(command.file, command.args, { BANMEN_DOWNLOAD_URL: pathToFileURL(assets).href });
    assert.equal(result.code, 2, result.stderr);
    assert.equal(JSON.parse(result.stderr).error.code, 'usage');
    assert.equal(result.stdout, '');
  });
});
