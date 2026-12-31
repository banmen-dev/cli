// banmen update（新しいバージョンに入れ替える）と、新しいバージョンのお知らせ。node の組み込みに触れる所（install.sh の起動、確かめた日時のキャッシュ）は
// update-files.ts に置き、ここは deps で受ける。どちらも Banmen のサーバーには問い合わせず、トークンと設定を読まない
import { CliError, reportOf, usage } from './main.ts';
import { SHORT_COMMANDS } from './short.ts';
import { VERSION } from './version.ts';

export type InstallResult = { ok: true; version: string } | { ok: false; reason: string };

export type UpdateDeps = {
  fetch: typeof fetch;
  env: Record<string, string | undefined>;
  stdout(text: string): void;
  stderr(text: string): void;
  // install.sh で置いた単体バイナリのときだけ持つ。それ以外（Node でソースから動かしたときなど）は undefined
  installed?: {
    path: string;
    // install.sh の中身を渡して走らせ、path を置き換える。version を渡さなければ install.sh の既定に任せる
    install(script: string, version: string | undefined): Promise<InstallResult>;
  };
  // 標準出力と標準エラーがどちらも端末か。お知らせは人が見ているときだけ出す
  interactive: boolean;
  // 前に確かめてから間が空いていれば、いま確かめたことにして true を返す。書けなければ投げる
  claimCheck(): Promise<boolean>;
};

const RELEASES = 'https://github.com/banmen-dev/cli/releases';
const LOOKUP_TIMEOUT_MS = 30_000;
// お知らせのために、打ったコマンドの終わりを待たせる上限
const NOTICE_TIMEOUT_MS = 3_000;
// releases/latest の転送先（…/releases/tag/v0.5.0）。プレリリースは GitHub が latest に出さない
const LATEST_TAG = /\/releases\/tag\/v(\d+\.\d+\.\d+)$/;

// GitHub に送るのはこのヘッダーだけ。使っているバージョンは送らない
const HEADERS = { 'User-Agent': 'banmen' };

// 環境変数の名前は、コマンド名が bop だったとき（0.8.0 まで）の BOP_ も読む。両方あれば BANMEN_ が勝つ（install.sh と同じ）
const settingOf = (deps: UpdateDeps, name: 'DOWNLOAD_URL' | 'NO_UPDATE_CHECK') =>
  deps.env[`BANMEN_${name}`] || deps.env[`BOP_${name}`] || undefined;

// 空、0、false は付いていないのと同じ
const isSet = (value: string | undefined) => value !== undefined && !['', '0', 'false'].includes(value);

async function get(deps: UpdateDeps, url: string, init: RequestInit): Promise<Response> {
  try {
    return await deps.fetch(url, { headers: HEADERS, ...init });
  } catch {
    throw new CliError('connection_failed', 'cannot reach the banmen releases');
  }
}

// API ではなく転送先で見る（API は IP ごとに1時間60回までで、同じ回線の人と分け合う）
async function latestVersion(deps: UpdateDeps, timeout: number): Promise<string> {
  const response = await get(deps, `${RELEASES}/latest`, {
    method: 'HEAD',
    redirect: 'manual',
    signal: AbortSignal.timeout(timeout),
  });
  const version = LATEST_TAG.exec(response.headers.get('Location') ?? '')?.[1];
  if (version === undefined)
    throw new CliError('update_failed', `cannot find the latest version (status ${response.status})`);
  return version;
}

// latest は X.Y.Z の形。current はプレリリース（X.Y.Z-rc.1）のこともあり、同じ X.Y.Z の正式なバージョンより古い
export function isNewer(latest: string, current: string): boolean {
  const numbers = (version: string) => version.split('-')[0]!.split('.').map(Number);
  const [a, b] = [numbers(latest), numbers(current)];
  for (let i = 0; i < 3; i++) if (a[i] !== b[i]) return a[i]! > b[i]!;
  return current.includes('-');
}

async function update(deps: UpdateDeps): Promise<{ version: string; previous_version: string; updated: boolean }> {
  if (!deps.installed)
    throw usage('only the banmen placed by install.sh can update itself; update this one the way you installed it');
  // install.sh と同じく、BANMEN_DOWNLOAD_URL があれば公式の Release の代わりに使う。そこのバージョンは分からないので、比べずに入れる
  const mirror = settingOf(deps, 'DOWNLOAD_URL');
  let latest: string | undefined;
  if (mirror === undefined) {
    latest = await latestVersion(deps, LOOKUP_TIMEOUT_MS);
    if (!isNewer(latest, VERSION)) return { version: VERSION, previous_version: VERSION, updated: false };
    if (deps.interactive) deps.stderr(`Updating banmen ${VERSION} -> ${latest} ...\n`);
  }
  // 入れるバージョンの install.sh を使う。資産の名前や置き方が変わっても、古い banmen から上げられるようにするため
  const base = mirror ?? `${RELEASES}/download/v${latest}`;
  // 落としたものを走らせるので、install.sh の curl と同じく、暗号化されない http では受け取らない（転送先も）
  if (!/^(?:https|file):/.test(base)) throw usage('BANMEN_DOWNLOAD_URL must be an https or file URL');
  const response = await get(deps, `${base}/install.sh`, { signal: AbortSignal.timeout(LOOKUP_TIMEOUT_MS) });
  if (response.url.startsWith('http:')) throw new CliError('update_failed', 'install.sh was redirected to http');
  if (!response.ok) throw new CliError('update_failed', `cannot download install.sh (status ${response.status})`);
  let script: string;
  try {
    script = await response.text();
  } catch {
    throw new CliError('connection_failed', 'cannot reach the banmen releases');
  }
  const result = await deps.installed.install(script, latest);
  if (!result.ok) throw new CliError('update_failed', result.reason);
  if (mirror !== undefined) deps.stderr('banmen was updated from BANMEN_DOWNLOAD_URL, not from the official Release\n');
  return { version: result.version, previous_version: VERSION, updated: true };
}

// 人が打つコマンドなので、読む文で出す。JSON は --json のときだけ。誤りはほかのコマンドと同じ JSON
export async function runUpdate(args: string[], deps: UpdateDeps): Promise<number> {
  try {
    const json = args.length === 1 && args[0] === '--json';
    if (args.length > 0 && !json) throw usage('update takes only --json');
    const result = { ...(await update(deps)), path: deps.installed!.path };
    if (json) deps.stdout(JSON.stringify(result, null, 2) + '\n');
    else if (result.updated)
      deps.stdout(`Updated banmen ${result.previous_version} -> ${result.version} (${result.path})\n`);
    else deps.stdout(`banmen ${result.version} is already the latest version\n`);
    return 0;
  } catch (error) {
    const report = reportOf(error);
    deps.stderr(report.text + '\n');
    return report.exitCode;
  }
}

// Banmen に問い合わせるコマンドだけに付ける。何も送らないと決めている --version、licenses、config と、
// 標準出力がプロトコル専用の mcp には付けない
const NOTICE_COMMANDS: readonly (string | undefined)[] = [
  'ops',
  'call',
  ...SHORT_COMMANDS.filter((name) => name !== 'help'),
];

async function noticeOf(command: string | undefined, deps: UpdateDeps): Promise<string | undefined> {
  if (!NOTICE_COMMANDS.includes(command) || !deps.interactive || !deps.installed) return undefined;
  if (isSet(deps.env.CI) || isSet(settingOf(deps, 'NO_UPDATE_CHECK'))) return undefined;
  try {
    // 確かめる前にキャッシュを書く。つながらないときや、キャッシュを書けないときに、毎回待たせないため
    if (!(await deps.claimCheck())) return undefined;
    const latest = await latestVersion(deps, NOTICE_TIMEOUT_MS);
    if (!isNewer(latest, VERSION)) return undefined;
    return `\nA new version of banmen is available: ${VERSION} -> ${latest}. Run "banmen update" to install it.\n`;
  } catch {
    return undefined;
  }
}

// install.sh は、前の名前の bop を banmen へのリンクに替えて残す。人が端末で bop と打ったときだけ、今の名前を知らせる。
// mcp は標準出力がプロトコル専用で人が見ておらず、uninstall は bop も消した後なので出さない
export function oldNameNotice(
  calledAs: string,
  command: string | undefined,
  deps: Pick<UpdateDeps, 'interactive' | 'env'>,
): string | undefined {
  if (calledAs !== 'bop' || !deps.interactive || isSet(deps.env.CI)) return undefined;
  if (command === 'mcp' || command === 'uninstall') return undefined;
  return '\nbop is now called banmen. Type "banmen" instead of "bop" (bop still works for now).\n';
}

// コマンドと並べて新しいバージョンを確かめ、コマンドの出力の後に標準エラーへ出す。コマンドの出力と終了コードは変えない
export async function withUpdateNotice(
  command: string | undefined,
  deps: UpdateDeps,
  run: () => Promise<number>,
): Promise<number> {
  const notice = noticeOf(command, deps);
  const code = await run();
  const text = await notice;
  if (text !== undefined) deps.stderr(text);
  return code;
}
