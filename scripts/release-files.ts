// Release に置くファイルを組み立てる純粋な関数。ファイルの読み書きとプロセスの起動は scripts/build.ts が受け持つ
import { createHash } from 'node:crypto';

// Release の資産名と、bun build --compile の対象。x64 は AVX2 の無い CPU でも動く baseline にする
export const TARGETS = [
  { asset: 'banmen-darwin-arm64', target: 'bun-darwin-arm64' },
  { asset: 'banmen-darwin-x64', target: 'bun-darwin-x64-baseline' },
  { asset: 'banmen-linux-x64', target: 'bun-linux-x64-baseline' },
  { asset: 'banmen-linux-arm64', target: 'bun-linux-arm64' },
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
// pnpm の node_modules/.pnpm/<名前>@<バージョン>/node_modules/<名前>/ の形も、最後の node_modules から名前を読む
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

// Bun が静的に結合する LGPL-2 の JavaScriptCore（と WebKit）を、利用者が差し替えて banmen を作り直せるようにする案内。
// WebKit はバージョンを書かず Bun のソースの指定を指す（Bun を上げても古くならない）
function relinkGuide(cliVersion: string, bunVersion: string): string {
  return [
    '## JavaScriptCore と WebKit を差し替えて作り直す',
    'Bun は LGPL-2 の JavaScriptCore（と WebKit）を静的に結合している。banmen の単体バイナリは、差し替えた Bun で、banmen のソースから作り直せる。',
    [
      `- banmen のソース: https://github.com/banmen-dev/cli/tree/v${cliVersion}`,
      `- Bun のソース: https://github.com/oven-sh/bun/tree/bun-v${bunVersion}`,
      '- WebKit（JavaScriptCore）のソース: https://github.com/oven-sh/WebKit。使うコミットは、Bun のソースの `cmake/tools/SetupWebKit.cmake` の `WEBKIT_VERSION`。WebKit を変えたときは、この指定も差し替える',
      '- Bun のビルドの手順: Bun のソースの `CONTRIBUTING.md` の「Release build」と「Building WebKit locally」。WebKit を手元のソースに差し替えたリリースビルドは `bun run build:release:local`',
    ].join('\n'),
    [
      `1. 上のソースで、debug ではなくリリースビルドの Bun を作り（debug ビルドの \`bun --version\` は \`_debug\` が付き、手順 2 の版の検査を通らない）、\`bun --version\` が \`.bun-version\`（${bunVersion}）と同じ版を返す \`bun\` を PATH の先頭に置く`,
      `2. banmen のソースの根で \`pnpm install --frozen-lockfile\` と \`node scripts/set-version.ts ${cliVersion}\` を走らせてから、\`node scripts/build.ts --host\` を走らせる。\`dist/banmen\` に、PATH の \`bun\` を含む単体バイナリができる`,
    ].join('\n'),
    `\`scripts/build.ts\` は \`bun build banmen.ts ${COMPILE_FLAGS.join(' ')} --outfile=dist/banmen\` を走らせる（\`--target\` を付けないので、実行した \`bun\` がそのままバイナリに入る）。この \`bun build\` だけを直に打たない。表記の埋め込みはこのスクリプトが先に済ませるので、直に打つと \`banmen licenses\` が使えないバイナリができる。`,
  ].join('\n\n');
}

export function thirdPartyNotice(input: {
  cliLicense: string;
  cliVersion: string;
  bunVersion: string;
  bunLicense: string;
  packages: readonly BundledPackage[];
}): string {
  // localeCompare は実行環境の言語で順が変わるので、符号の順で並べる
  const packages = [...input.packages].sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
  const sections = [
    '# banmen に同梱したソフトウェアのライセンス',
    'banmen の単体バイナリは、Bun の実行環境と、このファイルに載せた npm のパッケージを1つのファイルに含む。このファイルは `banmen licenses` でも読める。',
    relinkGuide(input.cliVersion, input.bunVersion),
    '## banmen',
    embedded(input.cliLicense),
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

// package.json の中身の version を、次の Release のバージョンに替える。形は release-drafter が出す X.Y.Z か X.Y.Z-rc.N だけを受ける
export function withVersion(packageJson: string, version: string): string {
  if (!/^\d+\.\d+\.\d+(-[0-9A-Za-z]+(\.[0-9A-Za-z]+)*)?$/.test(version)) throw new Error(`版の形が違う: ${version}`);
  return JSON.stringify({ ...(JSON.parse(packageJson) as object), version }, null, 2) + '\n';
}
