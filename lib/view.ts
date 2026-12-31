// 短いコマンドの表と文を組む。何も import しない（main.ts から Banmen の Workers のテストに入るため）。
// 題名と本文はほかの人も書けるので、端末を操作する文字はここで取り除く

// 端末のときだけ渡す。パイプやファイルでは undefined で、題名を切らず、色も付けない
export type Terminal = { columns: number; color: boolean };

export const terminalOf = (
  stdout: { isTTY?: boolean; columns?: number },
  env: Record<string, string | undefined>,
): Terminal | undefined =>
  stdout.isTTY
    ? // https://no-color.org: 空でない NO_COLOR があれば色を付けない
      { columns: stdout.columns || 80, color: !env.NO_COLOR && env.TERM !== 'dumb' }
    : undefined;

type Color = 'red' | 'dim';
export type Cell = string | { text: string; color?: Color };

const CODES: Record<Color, string> = { red: '31', dim: '2' };
const GAP = '  ';
const ELLIPSIS = '...';
// 狭い端末でも、右端の列はこれより短く切らない
const MIN_LAST_WIDTH = 20;

// 制御文字（改行、タブ、ESC）と、行を分ける文字と、文字の向きを変える文字
const CONTROL = /[\p{Cc}\u061c\u200e\u200f\u2028-\u202e\u2066-\u2069]+/gu;
const CONTROL_EXCEPT_NEWLINE = /[^\P{Cc}\n\t]+|[\u061c\u200e\u200f\u2028-\u202e\u2066-\u2069]+/gu;

// 端末で2桁を使う文字（漢字、かな、ハングル、全角の記号）と絵文字。罫線や丸数字のように端末の設定で幅が変わる文字は1桁と数える
const WIDE =
  /[\u1100-\u115f\u2e80-\u303e\u3041-\ua4cf\ua960-\ua97f\uac00-\ud7a3\uf900-\ufaff\ufe30-\ufe6f\uff00-\uff60\uffe0-\uffe6\u{1b000}-\u{1b2ff}\u{20000}-\u{3fffd}]|\p{Emoji_Presentation}|\ufe0f/u;
// 単独で現れた結合文字と、幅の無い文字
const ZERO_WIDTH = /^[\p{Mn}\p{Me}\u200b-\u200d\u2060\ufeff]+$/u;

const segmenter = new Intl.Segmenter('ja', { granularity: 'grapheme' });
const graphemesOf = (text: string) => [...segmenter.segment(text)].map((part) => part.segment);
// 半角カナの濁点と半濁点は前の字と1文字にまとまるが、端末では1桁を使う
const halfwidthMarks = (grapheme: string) => grapheme.slice(1).match(/[\uff9e\uff9f]/g)?.length ?? 0;
const graphemeWidth = (grapheme: string) =>
  ZERO_WIDTH.test(grapheme) ? 0 : (WIDE.test(grapheme) ? 2 : 1) + halfwidthMarks(grapheme);

export const widthOf = (text: string): number =>
  graphemesOf(text).reduce((total, grapheme) => total + graphemeWidth(grapheme), 0);

// 1行に収める文。改行とタブも空白にする
export const cleanLine = (text: string): string => text.replace(CONTROL, ' ');
// 本文。改行とタブは残す
export const cleanBlock = (text: string): string =>
  text.replace(/\r\n?/g, '\n').replace(CONTROL_EXCEPT_NEWLINE, ' ').trimEnd();

export function cut(text: string, max: number): string {
  if (widthOf(text) <= max) return text;
  let kept = '';
  let width = 0;
  for (const grapheme of graphemesOf(text)) {
    width += graphemeWidth(grapheme);
    if (width > max - ELLIPSIS.length) break;
    kept += grapheme;
  }
  return kept.trimEnd() + ELLIPSIS;
}

export function paint(cell: Cell, terminal: Terminal | undefined): string {
  if (typeof cell === 'string') return cell;
  return cell.color && terminal?.color ? `\u001b[${CODES[cell.color]}m${cell.text}\u001b[0m` : cell.text;
}

// 見出しの付いた表。長くなる列は右端に置く。右端の列だけを端末の幅に合わせて切る
export function table(head: readonly string[], rows: readonly Cell[][], terminal: Terminal | undefined): string {
  const cells = [[...head], ...rows].map((row) =>
    row.map((cell) => (typeof cell === 'string' ? { text: cleanLine(cell) } : { ...cell, text: cleanLine(cell.text) })),
  );
  const last = head.length - 1;
  const widths = head.map((_, column) =>
    column === last ? 0 : Math.max(...cells.map((row) => widthOf(row[column]!.text))),
  );
  const used = widths.reduce((total, width) => total + width, 0) + GAP.length * last;
  const lastWidth = terminal === undefined ? Infinity : Math.max(MIN_LAST_WIDTH, terminal.columns - used);
  return cells
    .map((row) =>
      row
        .map((cell, column) => {
          if (column === last) return paint({ ...cell, text: cut(cell.text, lastWidth) }, terminal);
          return paint(cell, terminal) + ' '.repeat(widths[column]! - widthOf(cell.text));
        })
        .join(GAP)
        .trimEnd(),
    )
    .join('\n');
}

// 1件の詳細の「名前: 値」。値の無い項目は渡さない
export function fields(entries: readonly (readonly [string, Cell])[], terminal: Terminal | undefined): string {
  const width = Math.max(...entries.map(([name]) => name.length)) + 1;
  return entries
    .map(([name, value]) => {
      const cell = typeof value === 'string' ? { text: value } : value;
      return `${GAP}${`${name}:`.padEnd(width)}${GAP}${paint({ ...cell, text: cleanLine(cell.text) }, terminal)}`;
    })
    .join('\n');
}
