// 操作の一覧のキャッシュのファイル
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readdirSync, rmSync, statSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, test } from 'node:test';
import { CATALOG_MAX_AGE_MS, fileCatalogStore } from './catalog-file.ts';

let root: string;
let dir: string;
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'banmen-catalog-'));
  dir = join(root, 'banmen', 'operations');
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

const setAge = (path: string, ms: number) => {
  const at = new Date(Date.now() - ms);
  utimesSync(path, at, at);
};

test('無ければ undefined。書いたものを読め、消せる。無いものを消しても誤りにしない', async () => {
  const store = fileCatalogStore(dir);
  assert.equal(await store.read('a'), undefined);
  await store.remove('a');
  await store.write('a', 'one');
  await store.write('a', 'two');
  assert.equal(await store.read('a'), 'two');
  await store.remove('a');
  assert.equal(await store.read('a'), undefined);
});

test('本人だけが読める権限で書き、書きかけのファイルを残さない', async () => {
  await fileCatalogStore(dir).write('a', 'x');
  assert.deepEqual(readdirSync(dir), ['a.json']);
  assert.equal(statSync(dir).mode & 0o777, 0o700);
  assert.equal(statSync(join(dir, 'a.json')).mode & 0o777, 0o600);
});

test('期限を過ぎたキャッシュと、更新日時が先のキャッシュは使わない', async () => {
  const store = fileCatalogStore(dir);
  await store.write('a', 'x');
  setAge(join(dir, 'a.json'), CATALOG_MAX_AGE_MS - 60_000);
  assert.equal(await store.read('a'), 'x');
  setAge(join(dir, 'a.json'), CATALOG_MAX_AGE_MS);
  assert.equal(await store.read('a'), undefined);
  setAge(join(dir, 'a.json'), -120_000);
  assert.equal(await store.read('a'), undefined);
});

test('書くときに、期限を過ぎたほかのキャッシュと書きかけを消す', async () => {
  const store = fileCatalogStore(dir);
  await store.write('fresh', 'x');
  for (const name of ['old.json', 'old.123.tmp']) {
    writeFileSync(join(dir, name), 'x');
    setAge(join(dir, name), CATALOG_MAX_AGE_MS);
  }
  await store.write('new', 'x');
  assert.deepEqual(readdirSync(dir).sort(), ['fresh.json', 'new.json']);
});

test('同時に書いても、どれか1つの全文が残る', async () => {
  const store = fileCatalogStore(dir);
  const texts = Array.from({ length: 10 }, (_, i) => String(i).repeat(10_000));
  await Promise.all(texts.map((text) => store.write('a', text)));
  assert.ok(texts.includes((await store.read('a'))!));
  assert.deepEqual(readdirSync(dir), ['a.json']);
  assert.ok(existsSync(dir));
});
