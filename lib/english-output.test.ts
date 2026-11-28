// 端末に出す文（誤りの message、install.sh の案内）に日本語を入れない。コメントとテストの名前は日本語のままでよい
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';

const JAPANESE = /[\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Han}\u{3000}-\u{303f}\u{ff00}-\u{ffef}]/u;

const read = (path: string) => readFileSync(fileURLToPath(new URL(`../${path}`, import.meta.url)), 'utf8');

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

for (const path of ['bop.ts', 'lib/main.ts', 'lib/mcp-tools.ts']) {
  test(`${path} の文字列に日本語が無い`, () => {
    assert.deepEqual(
      literalsOf(path).filter((text) => JAPANESE.test(text)),
      [],
    );
  });
}

test('install.sh のコメント以外に日本語が無い', () => {
  const lines = read('install.sh')
    .split('\n')
    .filter((line) => !line.trimStart().startsWith('#'));
  assert.deepEqual(
    lines.filter((line) => JAPANESE.test(line)),
    [],
  );
});
