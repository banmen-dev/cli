// banmen --version と、バージョンの置き場所が package.json と食い違わないこと
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { copyFile, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { promisify } from 'node:util';
import { main, type CliDeps } from './main.ts';
import { VERSION } from './version.ts';

// version.ts がバージョンを直書きせず package.json から読むことを、別のバージョンの package.json の隣に写して確かめる
test('lib/version.ts は隣の package.json の version を読む（直書きしない）', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'banmen-version-'));
  try {
    await mkdir(join(dir, 'lib'));
    await copyFile(new URL('./version.ts', import.meta.url), join(dir, 'lib', 'version.ts'));
    await writeFile(join(dir, 'package.json'), JSON.stringify({ type: 'module', version: '9.9.9' }));
    const script = `import { VERSION } from ${JSON.stringify(join(dir, 'lib', 'version.ts'))}; process.stdout.write(VERSION);`;
    const { stdout } = await promisify(execFile)(process.execPath, ['--input-type=module', '-e', script]);
    assert.equal(stdout, '9.9.9');
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

function world() {
  let stdout = '';
  let stderr = '';
  let fetched = false;
  const deps: CliDeps = {
    fetch: (async () => {
      fetched = true;
      return Response.json({});
    }) as typeof fetch,
    env: {},
    stdout: (text) => {
      stdout += text;
    },
    stderr: (text) => {
      stderr += text;
    },
    readStdin: async () => '',
    config: { read: async () => undefined, write: async () => {} },
  };
  return { deps, output: () => ({ stdout, stderr, fetched }) };
}

test('lib/version.ts のバージョンは package.json の version と同じ', async () => {
  const pkg = JSON.parse(await readFile(new URL('../package.json', import.meta.url), 'utf8')) as { version: string };
  assert.equal(VERSION, pkg.version);
});

for (const flag of ['--version', '-v']) {
  test(`banmen ${flag} は設定もトークンも無いままバージョンを1行出して 0 で、どこにも送らない`, async () => {
    const w = world();
    assert.equal(await main([flag], w.deps), 0);
    assert.deepEqual(w.output(), { stdout: `${VERSION}\n`, stderr: '', fetched: false });
  });

  test(`banmen ${flag} に余分な引数があれば使い方の誤り`, async () => {
    const w = world();
    assert.equal(await main([flag, 'ops'], w.deps), 2);
    assert.equal(JSON.parse(w.output().stderr).error.code, 'usage');
    assert.equal(w.output().stdout, '');
  });
}
