// 端末に出す文（誤りの message、install.sh の案内）を ASCII だけにする。コメントとテストの名前は日本語のままでよい。
// 端末へ出す文を持つファイルが増えても漏れないよう、lib/ の本体のファイルを全部見る
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';

const NON_ASCII = /[^\p{ASCII}]/u;

const root = fileURLToPath(new URL('..', import.meta.url));
const read = (path: string) => readFileSync(`${root}${path}`, 'utf8');

const SOURCES = [
  'banmen.ts',
  ...readdirSync(`${root}lib`)
    .filter((name) => name.endsWith('.ts') && !name.endsWith('.test.ts'))
    .map((name) => `lib/${name}`),
];

// 文字列と template の字面。コメントは構文木に入らないので数えない
function literalsOf(path: string): string[] {
  const source = ts.createSourceFile(path, read(path), ts.ScriptTarget.Latest, true);
  const found: string[] = [];
  const visit = (node: ts.Node) => {
    if (
      ts.isStringLiteralLike(node) ||
      ts.isTemplateHead(node) ||
      ts.isTemplateMiddle(node) ||
      ts.isTemplateTail(node)
    ) {
      found.push(node.text);
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  return found;
}

test('対象のファイルを拾えている', () => {
  assert.ok(SOURCES.includes('lib/main.ts') && SOURCES.includes('lib/mcp-server.ts'), SOURCES.join(', '));
});

for (const path of SOURCES) {
  test(`${path} の文字列に ASCII 以外が無い`, () => {
    assert.deepEqual(
      literalsOf(path).filter((text) => NON_ASCII.test(text)),
      [],
    );
  });
}

test('install.sh のコメント以外に ASCII 以外が無い', () => {
  const lines = read('install.sh')
    .split('\n')
    .filter((line) => !line.trimStart().startsWith('#'));
  assert.deepEqual(
    lines.filter((line) => NON_ASCII.test(line)),
    [],
  );
});
