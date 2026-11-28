// main.ts と mcp-tools.ts は Banmen の Workers のテストからも呼ぶので、node の組み込みを import しない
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

test('lib/main.ts は node の組み込みを import せず、取り込む lib/version.ts も同じ', () => {
  const specifiers = specifiersOf(readFileSync(join(cliDir, 'lib', 'main.ts'), 'utf8'));
  assert.deepEqual(specifiers, ['./version.ts']);
  assert.deepEqual(specifiersOf(readFileSync(join(cliDir, 'lib', 'version.ts'), 'utf8')), []);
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
