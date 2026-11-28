// Release に置くファイルを組み立てる純粋な関数。ファイルの読み書きとプロセスの起動は scripts/build.ts が受け持つ
import { createHash } from 'node:crypto';

// Release の資産名と、bun build --compile の対象。x64 は AVX2 の無い CPU でも動く baseline にする
export const TARGETS = [
  { asset: 'bop-darwin-arm64', target: 'bun-darwin-arm64' },
  { asset: 'bop-darwin-x64', target: 'bun-darwin-x64-baseline' },
  { asset: 'bop-linux-x64', target: 'bun-linux-x64-baseline' },
  { asset: 'bop-linux-arm64', target: 'bun-linux-arm64' },
] as const;

// 実行した場所の dotenv 形式のファイルと bunfig.toml を読まない。読まれると BANMEN_URL と BANMEN_TOKEN が差し替わる。
// tsconfig.json と package.json の読み込みは Bun の既定で無効だが、既定が変わっても読まないよう明示する
export const COMPILE_FLAGS = [
  '--compile',
  '--no-compile-autoload-dotenv',
  '--no-compile-autoload-bunfig',
  '--no-compile-autoload-tsconfig',
  '--no-compile-autoload-package-json',
] as const;

// bun build の metafile の inputs から、バンドルに入ったパッケージの根のディレクトリを出す。
// pnpm の node_modules/.pnpm/<名前>@<版>/node_modules/<名前>/ の形も、最後の node_modules から名前を読む
export function packageRootsOf(inputs: readonly string[]): string[] {
  const roots = new Set<string>();
  for (const input of inputs) {
    const match = /^(.*node_modules\/(?:@[^/]+\/)?[^/]+)\//.exec(input.replaceAll('\\', '/'));
    if (match) roots.add(match[1]!);
  }
  return [...roots].sort();
}

export type BundledPackage = { name: string; version: string; license: string; text: string };

// 写したライセンス文の見出しを2段下げ、各節（##）の中に収める
function embedded(text: string): string {
  return text.trim().replace(/^(#{1,4}) /gm, '$1## ');
}

export function thirdPartyNotice(input: {
  bopLicense: string;
  bunVersion: string;
  bunLicense: string;
  packages: readonly BundledPackage[];
}): string {
  // localeCompare は実行環境の言語で順が変わるので、符号の順で並べる
  const packages = [...input.packages].sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
  const sections = [
    '# bop に同梱したソフトウェアのライセンス',
    'bop の単体バイナリは、Bun の実行環境と、次の npm のパッケージを1つのファイルに含む。',
    '## bop',
    embedded(input.bopLicense),
    `## Bun ${input.bunVersion}`,
    `出典: https://github.com/oven-sh/bun/blob/bun-v${input.bunVersion}/LICENSE.md`,
    embedded(input.bunLicense),
    ...packages.flatMap((item) => [`## ${item.name}@${item.version}（${item.license}）`, embedded(item.text)]),
  ];
  return sections.join('\n\n') + '\n';
}

// sha256sum の出力と同じ形（<16進>  <名前>）で、名前の順に並べる。sha256sum -c と shasum -a 256 -c で照合できる
export function checksumsOf(files: readonly { name: string; bytes: Uint8Array }[]): string {
  return (
    [...files]
      .sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0))
      .map((file) => `${createHash('sha256').update(file.bytes).digest('hex')}  ${file.name}`)
      .join('\n') + '\n'
  );
}

// タグ v<版> が package.json の version と同じときだけ出す。Release の版と bop --version を食い違わせないため
export function releaseVersionOf(tag: string, version: string): string {
  if (tag !== `v${version}`) throw new Error(`タグ ${tag} が package.json の version（${version}）と合わない`);
  return version;
}
