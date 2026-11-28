// bop --version と、版の置き場所が package.json と食い違わないこと
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import { main, type CliDeps } from './main.ts';
import { VERSION } from './version.ts';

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

test('lib/version.ts の版は package.json の version と同じ', async () => {
  const pkg = JSON.parse(await readFile(new URL('../package.json', import.meta.url), 'utf8')) as { version: string };
  assert.equal(VERSION, pkg.version);
});

test('bop --version は設定もトークンも無いまま版を1行出して 0 で、どこにも送らない', async () => {
  const w = world();
  assert.equal(await main(['--version'], w.deps), 0);
  assert.deepEqual(w.output(), { stdout: `${VERSION}\n`, stderr: '', fetched: false });
});

test('bop --version に余分な引数があれば使い方の誤り', async () => {
  const w = world();
  assert.equal(await main(['--version', 'ops'], w.deps), 2);
  assert.equal(JSON.parse(w.output().stderr).error.code, 'usage');
  assert.equal(w.output().stdout, '');
});
