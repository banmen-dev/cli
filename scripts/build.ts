// Release に置く7つのファイル（4つの対象のバイナリ、install.sh、同梱物のライセンスの表記、checksums.txt）を dist/ に作る。
// 使い方: node scripts/build.ts [--only <資産名> | --host]
// --only は手元で1つだけ作って試すとき（checksums.txt はそのファイルだけになる）。
// --host は PATH の bun をそのまま含む dist/banmen と表記だけを作る。差し替えた Bun で作り直すとき（THIRD_PARTY_LICENSES.md の手順）
import { execFileSync } from 'node:child_process';
import { copyFileSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  checksumsOf,
  COMPILE_FLAGS,
  packageRootsOf,
  TARGETS,
  thirdPartyNotice,
  type BundledPackage,
} from './release-files.ts';

const root = fileURLToPath(new URL('..', import.meta.url));
const dist = join(root, 'dist');
const NOTICE = 'THIRD_PARTY_LICENSES.md';
// banmen licenses が出す表記。コンパイルの間だけ置き、banmen.ts が text の import で読んでバイナリに埋め込む
const EMBEDDED_NOTICE = join(root, 'notice.generated.md');
const LICENSE_NAMES = ['LICENSE', 'LICENSE.md', 'LICENSE.txt', 'LICENCE', 'license', 'license.md'];

function bun(args: string[]): string {
  return execFileSync('bun', args, { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'inherit'] });
}

// ライセンス文は .bun-version のバージョンのものを同梱する。Bun を上げたら licenses/ のライセンス文も取り直す
function bunVersion(): string {
  const pinned = readFileSync(join(root, '.bun-version'), 'utf8').trim();
  const actual = bun(['--version']).trim();
  if (actual !== pinned) throw new Error(`bun の版 ${actual} が .bun-version（${pinned}）と違う`);
  return pinned;
}

function bundledPackages(): BundledPackage[] {
  const work = mkdtempSync(join(tmpdir(), 'banmen-meta-'));
  try {
    const metafile = join(work, 'meta.json');
    bun(['build', 'banmen.ts', '--target=bun', `--outdir=${work}`, `--metafile=${metafile}`]);
    const inputs = Object.keys((JSON.parse(readFileSync(metafile, 'utf8')) as { inputs: object }).inputs);
    return packageRootsOf(inputs).map((dir) => {
      const pkg = JSON.parse(readFileSync(join(root, dir, 'package.json'), 'utf8')) as {
        name: string;
        version: string;
        license?: unknown;
      };
      const files = readdirSync(join(root, dir));
      const licenseFile = LICENSE_NAMES.find((name) => files.includes(name));
      // ライセンス文の無いパッケージと、license が SPDX の文字列でない古い形のパッケージを黙って配らない
      if (!licenseFile || typeof pkg.license !== 'string') throw new Error(`${pkg.name} のライセンスを読めない`);
      return {
        name: pkg.name,
        version: pkg.version,
        license: pkg.license,
        text: readFileSync(join(root, dir, licenseFile), 'utf8'),
      };
    });
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
}

type Mode = { kind: 'all' } | { kind: 'only'; asset: string } | { kind: 'host' };

function parseMode(argv: string[]): Mode {
  if (argv.length === 0) return { kind: 'all' };
  if (argv.length === 1 && argv[0] === '--host') return { kind: 'host' };
  const asset = argv[1];
  if (argv[0] !== '--only' || argv.length !== 2 || !TARGETS.some((target) => target.asset === asset)) {
    throw new Error(
      `使い方: node scripts/build.ts [--only <${TARGETS.map((target) => target.asset).join(' | ')}> | --host]`,
    );
  }
  return { kind: 'only', asset: asset! };
}

// 表記を作って dist/ に置き、同じ中身をバイナリに埋め込んで、mode に合うバイナリを作る
function buildBinaries(mode: Mode, version: string): void {
  // シグナルで終わると finally が走らず、notice.generated.md が残りうる。同期の処理の間はハンドラも動かないので、
  // 残った空のファイルは banmen licenses が断り（lib/main.ts）、build.ts の次の実行が上書きする
  try {
    // 表記に載せるパッケージは banmen.ts のバンドルから読むので、埋め込む先を先に空で置き、表記ができたら中身を書く
    writeFileSync(EMBEDDED_NOTICE, '');
    const notice = thirdPartyNotice({
      cliLicense: readFileSync(join(root, 'LICENSE'), 'utf8'),
      cliVersion: (JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')) as { version: string }).version,
      bunVersion: version,
      bunLicense: readFileSync(join(root, 'licenses', `bun-v${version}.md`), 'utf8'),
      packages: bundledPackages(),
    });
    writeFileSync(EMBEDDED_NOTICE, notice);
    writeFileSync(join(dist, NOTICE), notice);

    if (mode.kind === 'host') {
      // --target を付けないと、実行した bun の実行ファイルがそのままバイナリに入る
      bun(['build', 'banmen.ts', ...COMPILE_FLAGS, `--outfile=${join(dist, 'banmen')}`]);
      return;
    }
    for (const { asset, target } of TARGETS) {
      if (mode.kind === 'only' && asset !== mode.asset) continue;
      bun(['build', 'banmen.ts', ...COMPILE_FLAGS, `--target=${target}`, `--outfile=${join(dist, asset)}`]);
    }
  } finally {
    rmSync(EMBEDDED_NOTICE, { force: true });
  }
}

const mode = parseMode(process.argv.slice(2));
const version = bunVersion();
rmSync(dist, { recursive: true, force: true });
mkdirSync(dist);
buildBinaries(mode, version);

if (mode.kind === 'host') {
  process.stdout.write(['banmen', NOTICE].join('\n') + '\n');
} else {
  copyFileSync(join(root, 'install.sh'), join(dist, 'install.sh'));
  const names = readdirSync(dist).sort();
  writeFileSync(
    join(dist, 'checksums.txt'),
    checksumsOf(names.map((name) => ({ name, bytes: readFileSync(join(dist, name)) }))),
  );
  process.stdout.write([...names, 'checksums.txt'].join('\n') + '\n');
}
