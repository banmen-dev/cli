// exports に出すファイルは Banmen のテストが Workers の実行環境から引くので、node の組み込みを import しない
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const cliDir = fileURLToPath(new URL('..', import.meta.url));

function sourcesIn(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return entry.name === 'node_modules' ? [] : sourcesIn(path);
    return entry.name.endsWith('.ts') && !entry.name.endsWith('.test.ts') ? [path] : [];
  });
}

// import と export from と import() の指定子
function specifiersOf(source: string): string[] {
  const pattern = /(?:\bfrom\s*|\bimport\s*\(?\s*)['"]([^'"]+)['"]/g;
  return [...source.matchAll(pattern)].map((match) => match[1]!);
}

const EXPORTED = ['lib/login.ts', 'lib/main.ts', 'lib/mcp-server.ts', 'lib/mcp-tools.ts'];

test('package.json の exports は、Banmen のテストが引く4つのファイルだけを出す', () => {
  const pkg = JSON.parse(readFileSync(join(cliDir, 'package.json'), 'utf8')) as { exports: Record<string, string> };
  assert.deepEqual(pkg.exports, Object.fromEntries(EXPORTED.map((path) => [`./${path}`, `./${path}`])));
});

// main.ts が取り込み、一緒に Workers の実行環境に入るもの
const INCLUDED = ['lib/help.ts', 'lib/short-write.ts', 'lib/short.ts', 'lib/version.ts', 'lib/view.ts'];

test('exports の4つと、それが取り込むファイルは node の組み込みを直に import しない', () => {
  for (const path of [...EXPORTED, ...INCLUDED]) {
    for (const specifier of specifiersOf(readFileSync(join(cliDir, path), 'utf8'))) {
      assert.ok(!specifier.startsWith('node:'), `${path} が ${specifier} を import している`);
    }
  }
  assert.deepEqual(specifiersOf(readFileSync(join(cliDir, 'lib', 'main.ts'), 'utf8')), [
    './help.ts',
    './short.ts',
    './version.ts',
    './view.ts',
  ]);
  assert.deepEqual(specifiersOf(readFileSync(join(cliDir, 'lib', 'short.ts'), 'utf8')), [
    './help.ts',
    './main.ts',
    './short-write.ts',
    './view.ts',
  ]);
  assert.deepEqual(specifiersOf(readFileSync(join(cliDir, 'lib', 'short-write.ts'), 'utf8')), [
    './main.ts',
    './short.ts',
    './view.ts',
  ]);
  assert.deepEqual(specifiersOf(readFileSync(join(cliDir, 'lib', 'help.ts'), 'utf8')), []);
  assert.deepEqual(specifiersOf(readFileSync(join(cliDir, 'lib', 'view.ts'), 'utf8')), []);
  assert.deepEqual(specifiersOf(readFileSync(join(cliDir, 'lib', 'version.ts'), 'utf8')), ['../package.json']);
});

test('lib/mcp-tools.ts は node の組み込みと MCP の SDK を import しない', () => {
  const specifiers = specifiersOf(readFileSync(join(cliDir, 'lib', 'mcp-tools.ts'), 'utf8'));
  assert.ok(specifiers.length > 0);
  for (const specifier of specifiers) {
    assert.ok(!specifier.startsWith('node:'), specifier);
    assert.ok(!specifier.startsWith('@modelcontextprotocol/'), specifier);
  }
});

test('MCP の SDK を import するのは lib/mcp-server.ts だけ', () => {
  const importers = sourcesIn(cliDir)
    .filter((path) =>
      specifiersOf(readFileSync(path, 'utf8')).some((specifier) => specifier.startsWith('@modelcontextprotocol/')),
    )
    .map((path) => relative(cliDir, path));
  assert.deepEqual(importers, [join('lib', 'mcp-server.ts')]);
});
