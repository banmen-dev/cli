// 表と文の組み方。日本語の幅、端末の幅で切る所、色、端末を操作する文字の扱い
import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { cleanBlock, cleanLine, cut, fields, table, terminalOf, widthOf, type Terminal } from './view.ts';

const plain = (columns: number): Terminal => ({ columns, color: false });

describe('widthOf', () => {
  for (const [text, width] of [
    ['', 0],
    ['MAIN-13', 7],
    ['作業中', 6],
    ['ﾊﾙｶ', 3],
    ['ハルカ', 6],
    ['ﾊﾞﾊﾟ', 4],
    ['ﾞ', 1],
    ['Ａ１', 4],
    ['が', 2],
    // 濁点を結合文字で書いた「が」も1文字
    ['か\u3099', 2],
    ['é', 1],
    ['e\u0301', 1],
    ['🍊', 2],
    ['👩‍💻', 2],
    ['❤️', 2],
    ['𠮷', 2],
    ['한국', 4],
  ] as const) {
    test(`${JSON.stringify(text)} は ${width}`, () => assert.equal(widthOf(text), width));
  }
});

describe('cut', () => {
  test('収まる文はそのまま、長い文は幅を超えないところで切って ... を付ける', () => {
    assert.equal(cut('請求書を直す', 12), '請求書を直す');
    assert.equal(cut('請求書を直す', 11), '請求書を...');
    assert.equal(cut('請求書を直す', 10), '請求書...');
    assert.equal(cut('abcdef', 5), 'ab...');
  });
  test('絵文字を途中で割らない', () => {
    assert.equal(cut('👩‍💻👩‍💻👩‍💻', 5), '👩‍💻...');
  });
});

describe('table', () => {
  const rows = [
    ['A-1', '作業中', '送付先の表記を直して、宛名の並びもそろえる'],
    ['A-12', 'x', '短い'],
  ];

  test('日本語を2桁と数えて列をそろえる。端末でなければ切らない', () => {
    assert.equal(
      table(['KEY', 'STATUS', 'TITLE'], rows, undefined),
      ['KEY   STATUS  TITLE', 'A-1   作業中  送付先の表記を直して、宛名の並びもそろえる', 'A-12  x       短い'].join(
        '\n',
      ),
    );
  });

  test('端末では、どの行も幅に収まる', () => {
    for (const columns of [40, 41, 60, 80]) {
      for (const line of table(['KEY', 'STATUS', 'TITLE'], rows, plain(columns)).split('\n')) {
        assert.ok(widthOf(line) <= columns, `${columns}: ${line}`);
      }
    }
  });

  test('とても狭い端末でも、右端の列を20桁までは残す', () => {
    const line = table(['KEY', 'STATUS', 'TITLE'], rows, plain(10)).split('\n')[1]!;
    assert.equal(line, 'A-1   作業中  送付先の表記を直...');
  });

  test('色は幅に数えず、色を付ける端末のときだけ出す', () => {
    const colored = [[{ text: '12-28 late', color: 'red' as const }, '題']];
    assert.equal(table(['DUE', 'TITLE'], colored, plain(80)), 'DUE         TITLE\n12-28 late  題');
    assert.equal(table(['DUE', 'TITLE'], colored, undefined), 'DUE         TITLE\n12-28 late  題');
    assert.equal(
      table(['DUE', 'TITLE'], colored, { columns: 80, color: true }),
      'DUE         TITLE\n\u001b[31m12-28 late\u001b[0m  題',
    );
  });

  test('題名の改行と端末を操作する文字を取り除き、行を増やさない', () => {
    const output = table(['KEY', 'TITLE'], [['A-1', '赤\u001b[31m字\n次の行\r\t\u0007\u009b2J\u202e逆']], undefined);
    assert.equal(output.split('\n').length, 2);
    // eslint-disable-next-line no-control-regex
    assert.doesNotMatch(output, /[\u0000-\u0009\u000b-\u001f\u007f-\u009f\u202e]/);
  });
});

test('fields は名前の幅をそろえる', () => {
  assert.equal(
    fields(
      [
        ['Type', 'task'],
        ['Assignee', 'ハルカ\n'],
      ],
      undefined,
    ),
    '  Type:      task\n  Assignee:  ハルカ ',
  );
});

test('cleanBlock は改行とタブを残し、ほかの制御文字を取り除く。cleanLine はどれも空白にする', () => {
  assert.equal(cleanBlock('- 一\r\n\t- 二\u001b[2J\u202e\n\n'), '- 一\n\t- 二 [2J');
  assert.equal(cleanLine('一\n二\t三'), '一 二 三');
  for (const clean of [cleanLine, cleanBlock]) assert.equal(clean('一\u061c二\u2028三\u2029四'), '一 二 三 四');
});

test('terminalOf は端末のときだけ幅と色を返し、NO_COLOR と TERM=dumb で色を止める', () => {
  assert.equal(terminalOf({ columns: 100 }, {}), undefined);
  assert.deepEqual(terminalOf({ isTTY: true, columns: 100 }, {}), { columns: 100, color: true });
  assert.deepEqual(terminalOf({ isTTY: true }, { NO_COLOR: '' }), { columns: 80, color: true });
  for (const env of [{ NO_COLOR: '1' }, { TERM: 'dumb' }])
    assert.deepEqual(terminalOf({ isTTY: true }, env), { columns: 80, color: false });
});
