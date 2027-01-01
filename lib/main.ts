// banmen コマンドの本体。終了コードを返す。node の組み込みは import しない（Banmen の Workers のテストから本物の app の fetch を渡して呼ぶため）。
// 操作の定義は持たず、一覧は API から取る
import { PAGES, closest, pageText, wantsHelp } from './help.ts';
import { SHORT_COMMANDS, helpText, shortCommand } from './short.ts';
import { VERSION } from './version.ts';
import type { Terminal } from './view.ts';

// login は、token が banmen login で得たものであることの印。貼り付けたトークンには付けない。url は出したサーバー、
// token_id はトークンのハッシュの先頭（印を知らない前のバージョンが token だけを書き換えたら、合わなくなる）。
// 知らない項目は読み飛ばすので、前のバージョンの banmen もこの設定を読める
export type Profile = {
  url?: string;
  token?: string;
  login?: { url: string; scope: 'read' | 'write'; expires_at: string; token_id: string };
  team?: string;
  space?: string;
};

export type Config = { default_profile?: string; profiles: Record<string, Profile> };

export type ConfigStore = {
  read(): Promise<Config | undefined>;
  write(config: Config): Promise<void>;
};

// 操作の一覧のキャッシュの置き場所。key はファイル名に使える16進の文字列。text にトークンは入らない。
// read は、無いか古いものに undefined を返す
export type CatalogStore = {
  read(key: string): Promise<string | undefined>;
  write(key: string, text: string): Promise<void>;
  remove(key: string): Promise<void>;
};

export type CliDeps = {
  fetch: typeof fetch;
  env: Record<string, string | undefined>;
  stdout(text: string): void;
  stderr(text: string): void;
  readStdin(): Promise<string>;
  config: ConfigStore;
  // banmen licenses が出す同梱物のライセンスの表記。単体バイナリだけが持ち、無いときは undefined を返す。
  // Banmen のサーバーのテストが組む deps には無くてよい
  notice?: () => Promise<string | undefined>;
  // 無ければ一覧を覚えず、呼ぶたびに取る（Banmen のサーバーのテストが組む deps には無くてよい）
  catalogStore?: CatalogStore;
  // 標準出力が端末のときの幅と、色を付けるか。無ければ、短いコマンドの表を切らず、色も付けない
  terminal?: Terminal;
};

// 終了コード: API のエラー、応答の誤り、更新と削除の失敗は 1、使い方の誤りは 2、fetch が投げたときは 3
export async function main(argv: string[], deps: CliDeps): Promise<number> {
  try {
    const command = argv[0] === '--help' || argv[0] === '-h' ? 'help' : argv[0];
    // 何も打たなければ使い方を出す。空の変数を渡したスクリプトが成功に見えないよう、使い方の誤りのまま終わる
    if (command === undefined) {
      deps.stderr(helpText() + '\n');
      return 2;
    }
    const page = helpPageOf(argv);
    if (page !== undefined) {
      deps.stdout(page + '\n');
      return 0;
    }
    if (VERSION_COMMANDS.includes(command)) {
      if (argv.length !== 1) throw usage(`unexpected extra arguments after ${command}`);
      deps.stdout(VERSION + '\n');
      return 0;
    }
    if (SHORT_COMMANDS.includes(command)) return await shortCommand(command, argv.slice(1), deps);
    if (command === 'licenses') return await licensesCommand(argv.slice(1), deps);
    if (command === 'config') return await configCommand(argv.slice(1), deps);
    if (command === 'ops') return await opsCommand(argv.slice(1), deps);
    if (command === 'call') return await callCommand(argv.slice(1), deps);
    throw usage(unknownCommand(command));
  } catch (error) {
    const report = reportOf(error);
    const hint = loginHint(error, deps);
    deps.stderr((hint === undefined ? report.text : JSON.stringify({ ...JSON.parse(report.text), hint })) + '\n');
    return report.exitCode;
  }
}

// Banmen のサーバーがトークンを断ったとき（401 の unauthenticated）の案内。環境変数のトークンはログインし直しても替わらないので、案内しない
export function loginHint(error: unknown, deps: Pick<CliDeps, 'env'>): string | undefined {
  if (!(error instanceof ApiCliError) || deps.env.BANMEN_TOKEN) return undefined;
  const { status, error: detail } = JSON.parse(error.output) as { status?: unknown; error?: unknown };
  return status === 401 && isRecord(detail) && detail.code === 'unauthenticated'
    ? 'the token no longer works; run "banmen login"'
    : undefined;
}

const VERSION_COMMANDS = ['version', '--version', '-v', '-V'];

// ops、call、config、login、logout、update、uninstall、mcp、version、licenses の --help の文。使い方を求めていなければ undefined。
// トークンと設定を読まず、何も送らない。banmen.ts は、login、logout、update、uninstall、mcp を直に走らせる前にこれを見る
export function helpPageOf(argv: readonly string[]): string | undefined {
  const [command = '', ...args] = argv;
  if (!Object.hasOwn(PAGES, command) || !wantsHelp(args, ['json', 'allow-write', 'purge', 'no-browser']))
    return undefined;
  return pageText(PAGES[command]!);
}

// 打たれた語は出さない（トークンを渡されることがある）
function unknownCommand(command: string): string {
  if (command.startsWith('-'))
    return 'unknown option before the command (put options after it, as in: banmen list --mine)';
  const near = closest(command, [...SHORT_COMMANDS, ...Object.keys(PAGES)]);
  return `unknown command (${near === undefined ? '' : `did you mean "${near}"? `}run "banmen help" to see the commands)`;
}

// 失敗の出力（標準エラーの JSON、MCP の isError の text）と終了コード。banmen mcp も同じ形を使う
export function reportOf(error: unknown): { text: string; exitCode: number } {
  if (error instanceof ApiCliError) return { text: error.output, exitCode: 1 };
  if (error instanceof CliError) {
    return {
      text: JSON.stringify({ error: { code: error.code, message: error.message } }),
      exitCode: error.code === 'usage' ? 2 : error.code === 'connection_failed' ? 3 : 1,
    };
  }
  // 想定外の失敗。元の message には設定やヘッダーの値が入りうるので出さない
  return { text: JSON.stringify({ error: { code: 'internal_error', message: 'unexpected failure' } }), exitCode: 1 };
}

// このバージョンの banmen が知っている範囲。型と一覧の読み方（catalogFor）が同じ定義を使う
const SCOPE_NAMES = ['outside', 'team', 'space'] as const;

export type CatalogOperation = {
  name: string;
  description: string;
  mode: 'read' | 'write';
  scope: (typeof SCOPE_NAMES)[number];
  input_schema: JsonSchema;
  output_schema: JsonSchema;
};
// 操作を呼ぶのに要る項目。キャッシュにはこれだけを置く（説明と出力の Schema は大きく、呼ぶのには要らない）
export type CallableOperation = Pick<CatalogOperation, 'name' | 'mode' | 'scope' | 'input_schema'>;
export type JsonSchema = {
  type?: string | string[];
  properties?: Record<string, JsonSchema>;
  required?: string[];
  anyOf?: JsonSchema[];
  oneOf?: JsonSchema[];
  const?: unknown;
  enum?: unknown[];
};

export type CliErrorCode =
  | 'usage'
  | 'connection_failed'
  | 'invalid_response'
  | 'not_found'
  | 'update_failed'
  | 'uninstall_failed'
  | 'login_failed';
export class CliError extends Error {
  readonly code: CliErrorCode;
  constructor(code: CliErrorCode, message: string) {
    super(message);
    this.code = code;
  }
}
export class ApiCliError extends Error {
  readonly output: string;
  constructor(output: string) {
    super(output);
    this.output = output;
  }
}
export const usage = (message: string) => new CliError('usage', message);
export const messageOf = (error: unknown) => (error instanceof Error ? error.message : String(error));

export const REQUEST_TIMEOUT_MS = 30_000;
export const UNLISTED_OPERATION = 'operation not in the list (it does not exist, or this token cannot call it)';
const URL_MESSAGE = 'invalid url (http or https, no credentials; http only for localhost)';
// 接続先の名前にできない。オブジェクトの組み込みの項目を引かないため
const FORBIDDEN_PROFILE_NAMES = ['__proto__', 'constructor', 'prototype'];
const LOOPBACK_HOSTS = ['localhost', '127.0.0.1', '[::1]'];
export const HEADER_SAFE_TOKEN = /^[\x21-\x7e]+$/;
// 0x10、0b11、Infinity、先頭の + や末尾の . を数にしない
const NUMBER_PATTERN = /^-?\d+(\.\d+)?([eE][-+]?\d+)?$/;

// URL を環境変数でも設定でも明示しないときの接続先
export const DEFAULT_URL = 'https://banmen.ucan-lab.workers.dev';

// 空の環境変数は未設定として扱う
const envOf = (deps: CliDeps, key: string): string | undefined => deps.env[key] || undefined;
const settingEnvOf = (deps: CliDeps, setting: 'TEAM' | 'SPACE' | 'PROFILE'): string | undefined =>
  envOf(deps, `BANMEN_${setting}`);

// 設定ファイルが読めない（壊れた JSON など）のはサーバーへ送る前の誤り。元の message には設定の中身（トークン）が入りうるので使わない
export async function readConfig(deps: CliDeps): Promise<Config | undefined> {
  let config: unknown;
  try {
    config = await deps.config.read();
  } catch {
    throw usage('cannot read the config file');
  }
  if (config === undefined) return undefined;
  if (!isConfig(config)) throw usage('the config file has an invalid shape');
  return config;
}

// 設定を書けないのもサーバーへ送る前の誤り。元の message には設定のパスや中身が入りうるので使わない
export async function writeConfig(deps: CliDeps, config: Config): Promise<void> {
  try {
    await deps.config.write(config);
  } catch {
    throw usage('cannot write the config file');
  }
}

export const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

// { default_profile?, profiles: { <名前>: { url?, token?, team?, space? } } } の形か。項目は文字列に限り、名前に組み込みの項目の名前は使えない
function isConfig(value: unknown): value is Config {
  if (!isRecord(value) || !isRecord(value.profiles)) return false;
  if (value.default_profile !== undefined && typeof value.default_profile !== 'string') return false;
  if (Object.keys(value.profiles).some((name) => FORBIDDEN_PROFILE_NAMES.includes(name))) return false;
  return Object.values(value.profiles).every(
    (profile) =>
      isRecord(profile) &&
      ['url', 'token', 'team', 'space'].every((key) => profile[key] === undefined || typeof profile[key] === 'string'),
  );
}

function checkedProfileName(name: string): string {
  if (FORBIDDEN_PROFILE_NAMES.includes(name)) throw usage('this name cannot be used for a profile');
  return name;
}

export const hasProfile = (config: Config, name: string) => Object.hasOwn(config.profiles, name);

// message に URL を入れない（認証情報が入りうる）
export function checkedUrl(raw: string): string {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw usage(URL_MESSAGE);
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') throw usage(URL_MESSAGE);
  if (url.username !== '' || url.password !== '') throw usage(URL_MESSAGE);
  if (url.protocol === 'http:' && !LOOPBACK_HOSTS.includes(url.hostname)) throw usage(URL_MESSAGE);
  // 後ろに /api/<操作名> を足すので、問い合わせと断片があると宛先が壊れる。末尾の ? だけは url.search が空になるので、元の文字列で見る
  if (raw.includes('?') || raw.includes('#')) throw usage(URL_MESSAGE);
  return raw.replace(/\/+$/, '');
}

const CONFIG_KEYS = ['url', 'team', 'space', 'token'] as const;
function configKeyOf(word: string | undefined, action: string): (typeof CONFIG_KEYS)[number] {
  const key = CONFIG_KEYS.find((item) => item === word);
  if (key === undefined) throw usage(`invalid key for config ${action} (choose from ${CONFIG_KEYS.join(', ')})`);
  return key;
}

// 読み書きする接続先。どこにも名前が無ければ main で、main は無くてもよい
export function configTargetOf(options: Options, config: Config, deps: CliDeps): { name: string; named: boolean } {
  const named = options.profile ?? settingEnvOf(deps, 'PROFILE') ?? (config.default_profile || undefined);
  return { name: checkedProfileName(named ?? 'main'), named: named !== undefined };
}

async function configCommand(args: string[], deps: CliDeps): Promise<number> {
  const { options, positional, given } = optionsOf(args, JSON_FLAG);
  if (options.extra.length > 0 || options.team !== undefined || options.space !== undefined) {
    throw usage('unexpected extra arguments for config');
  }
  const [action] = positional;
  const isShow = action === 'show' || action === 'list';
  if (given.length > 0 && !isShow) throw usage('only config show takes --json');
  const config = (await readConfig(deps)) ?? { profiles: {} };
  if (action === 'set') {
    const key = configKeyOf(positional[1], action);
    if (key === 'token') {
      if (positional.length !== 2) throw usage('give the token on standard input');
    } else {
      if (positional.length !== 3 || positional[2] === undefined) throw usage('config set needs a value');
    }
    const { name: profileName } = configTargetOf(options, config, deps);
    let value = positional[2]!;
    if (key === 'url') value = checkedUrl(value);
    if (key === 'token') {
      value = (await deps.readStdin()).replace(/(?:\r\n|\n|\r)+$/, '');
      if (value === '') throw usage('the token on standard input is empty');
    }
    const next = structuredClone(config);
    if (!hasProfile(next, profileName)) next.profiles[profileName] = {};
    next.profiles[profileName]![key] = value;
    if (key === 'token') delete next.profiles[profileName]!.login;
    await writeConfig(deps, next);
    return 0;
  }
  if (action === 'get' || action === 'unset') {
    const key = configKeyOf(positional[1], action);
    if (positional.length !== 2) throw usage(`config ${action} takes one key`);
    if (action === 'get' && key === 'token') throw usage('the token is never shown (config show tells if it is set)');
    const { name, named } = configTargetOf(options, config, deps);
    // 名指しした接続先が無いのは打ち間違いか消し忘れ（connectionOf と同じ）
    if (named && !hasProfile(config, name)) throw usage('the profile does not exist');
    const value = hasProfile(config, name) ? config.profiles[name]![key] : undefined;
    if (action === 'get') {
      // 空の値は未設定と同じ
      if (!value) throw new CliError('not_found', `${key} is not set in the config file`);
      deps.stdout(value + '\n');
      return 0;
    }
    // もう無いものを消すのは成功にする（何度打っても同じ結果になる）
    if (value !== undefined) {
      const next = structuredClone(config);
      delete next.profiles[name]![key];
      if (key === 'token') delete next.profiles[name]!.login;
      await writeConfig(deps, next);
    }
    return 0;
  }
  if (action === 'use') {
    const name = positional[1];
    if (positional.length !== 2 || name === undefined || !hasProfile(config, checkedProfileName(name))) {
      throw usage('give an existing profile');
    }
    config.default_profile = name;
    await writeConfig(deps, config);
    return 0;
  }
  if (isShow && positional.length === 1) {
    const shown = structuredClone(config);
    for (const profile of Object.values(shown.profiles)) if (profile.token !== undefined) profile.token = '********';
    deps.stdout(JSON.stringify(shown, null, 2) + '\n');
    return 0;
  }
  throw usage('invalid config usage (run "banmen config --help")');
}

export type Options = { profile?: string; team?: string; space?: string; extra: string[] };

// --<名前>=<値> は --<名前> <値> と同じ。= の後ろは、名前と違って誤りの文に出さない（トークンを渡されることがある）
export function splitOption(arg: string): [name: string, value: string | undefined] {
  const at = arg.indexOf('=');
  return at === -1 ? [arg.slice(2), undefined] : [arg.slice(2, at), arg.slice(at + 1)];
}

// flags は値を取らないオプション。-- の後は、ハイフンで始まる語もそのまま受ける
export function optionsOf(
  args: readonly string[],
  flags: readonly string[] = [],
): { positional: string[]; options: Options; given: string[] } {
  const positional: string[] = [];
  const options: Options = { extra: [] };
  const given: string[] = [];
  for (let i = 0; i < args.length; i++) {
    const arg = args[i]!;
    if (arg === '--') {
      positional.push(...args.slice(i + 1));
      break;
    }
    if (!arg.startsWith('--')) {
      positional.push(arg);
      continue;
    }
    const [key, assigned] = splitOption(arg);
    if (flags.includes(key)) {
      if (assigned !== undefined) throw usage(`--${key} takes no value`);
      given.push(key);
      continue;
    }
    const value = assigned ?? args[++i];
    // = でつないだ値だけは、ハイフン2つで始まってもよい
    if (value === undefined || (assigned === undefined && value.startsWith('--')))
      throw usage(`--${key} needs a value`);
    if (key === 'profile' || key === 'team' || key === 'space') {
      if (options[key] !== undefined) throw usage(`--${key} is given more than once`);
      options[key] = value;
    } else options.extra.push(key, value);
  }
  return { positional, options, given };
}

// ops、call、config show はいつも JSON を出す。短いコマンドと同じ --json を付けても通す
const JSON_FLAG = ['json'];

export async function jsonOf(response: Response): Promise<unknown> {
  try {
    return await response.json();
  } catch {
    throw new CliError('invalid_response', 'the response is not JSON');
  }
}

const SCOPES: readonly string[] = SCOPE_NAMES;
function isCatalog(body: unknown): body is { operations: Record<string, unknown>[] } {
  return (
    isRecord(body) &&
    Array.isArray(body.operations) &&
    body.operations.every(
      (item) =>
        isRecord(item) &&
        typeof item.name === 'string' &&
        typeof item.scope === 'string' &&
        isRecord(item.input_schema),
    )
  );
}

// キャッシュは、応答の X-Banmen-Version が Release のバージョン（vX.Y.Z）のときだけ作る。操作の一覧はサーバーのバージョンが変わらない限り同じ。
// 手元のサーバーのバージョンは dev のままで、操作を足しても変わらないので覚えない
const VERSION_HEADER = 'X-Banmen-Version';
const RELEASE_VERSION = /^v\d+\.\d+\.\d+$/;

// 一覧は接続先とトークン（範囲で絞られる）で変わる。トークンそのものは残さず、ハッシュだけを鍵にする
async function catalogKey(connection: Connection): Promise<string> {
  const bytes = new TextEncoder().encode(`${connection.url}\n${connection.token}`);
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, '0')).join('');
}

const knownOperations = <T extends { scope: string }>(operations: readonly T[]) =>
  operations.filter((item) => SCOPES.includes(item.scope));

type RememberedCatalog = { version: string; operations: CallableOperation[] };

// キャッシュが無い、読めない、形が違うときは undefined（取り直せば済むので、誤りにしない）
async function rememberedCatalog(deps: CliDeps, connection: Connection): Promise<RememberedCatalog | undefined> {
  if (!deps.catalogStore) return undefined;
  try {
    const text = await deps.catalogStore.read(await catalogKey(connection));
    if (text === undefined) return undefined;
    const body: unknown = JSON.parse(text);
    if (!isCatalog(body)) return undefined;
    const { version, operations } = body as { version?: unknown; operations: unknown[] };
    if (typeof version !== 'string') return undefined;
    return { version, operations: knownOperations(operations as CallableOperation[]) };
  } catch {
    return undefined;
  }
}

// キャッシュの読み書きの失敗は、呼び出しの結果を変えない（書けない場所でも banmen は動く）
async function rememberCatalog(
  deps: CliDeps,
  connection: Connection,
  version: string | null,
  operations: readonly Record<string, unknown>[],
): Promise<void> {
  if (!deps.catalogStore || version === null || !RELEASE_VERSION.test(version)) return;
  const slim = operations.map(({ name, mode, scope, input_schema }) => ({ name, mode, scope, input_schema }));
  try {
    await deps.catalogStore.write(await catalogKey(connection), JSON.stringify({ version, operations: slim }));
  } catch {
    // 次も取り直すだけ
  }
}

async function forgetCatalog(deps: CliDeps, connection: Connection): Promise<void> {
  try {
    await deps.catalogStore?.remove(await catalogKey(connection));
  } catch {
    // 消せなくても、期限で使われなくなる
  }
}

// 一覧から操作を選んで入力を作る（prepare）。キャッシュがあれば先にキャッシュで試し、使い方の誤りになったら一覧を取り直してもう一度試す
// （サーバーに足されたばかりの操作や項目を、古いキャッシュで断らないため）。prepare は2回呼ばれうるので、外の値を書き換えない。
// catalogVersion はキャッシュを使ったときの、そのキャッシュのバージョン。callOperation に渡す
export async function prepareCall<T>(
  deps: CliDeps,
  connection: Connection,
  prepare: (operations: readonly CallableOperation[]) => T,
): Promise<{ prepared: T; catalogVersion?: string }> {
  const remembered = await rememberedCatalog(deps, connection);
  if (remembered) {
    try {
      return { prepared: prepare(remembered.operations), catalogVersion: remembered.version };
    } catch (error) {
      if (!(error instanceof CliError) || error.code !== 'usage') throw error;
    }
  }
  return { prepared: prepare(await catalogFor(deps, connection)) };
}

// いつもサーバーから取り、キャッシュを書き直す。
// 配布した banmen は、サーバーが後から足した範囲（scope）を知らない。知らない範囲の操作だけを一覧から外し、残りは使えるようにする。
// 外した操作は一覧に無い操作と同じ扱いになる（呼び先のパスを決められないので、outside などに読み替えて送らない）
export async function catalogFor(deps: CliDeps, connection: Connection): Promise<CatalogOperation[]> {
  const response = await request(deps, connection, '/api/operation-list', {});
  if (!response.ok) throw await apiError(response);
  const body = await jsonOf(response);
  if (!isCatalog(body)) throw new CliError('invalid_response', 'the operation list response has an invalid shape');
  await rememberCatalog(deps, connection, response.headers.get(VERSION_HEADER), body.operations);
  return knownOperations(body.operations as unknown as CatalogOperation[]);
}

// 設定もトークンも読まず、何も送らない（--version と同じ）
async function licensesCommand(args: string[], deps: CliDeps): Promise<number> {
  if (args.length > 0) throw usage('unexpected extra arguments for licenses');
  const notice = await deps.notice?.();
  // 空の表記も未埋め込みとして断る（ビルドが中断して空のファイルが残った場合に、何も出さず 0 で終わらないため）
  if (!notice)
    throw usage('this build has no embedded license notice; build the standalone binary with node scripts/build.ts');
  deps.stdout(notice);
  return 0;
}

async function opsCommand(args: string[], deps: CliDeps): Promise<number> {
  const { positional, options } = optionsOf(args, JSON_FLAG);
  if (positional.length > 1) throw usage('ops takes at most one operation name');
  if (options.extra.length > 0) throw usage('unexpected extra arguments for ops');
  const connection = await connectionOf(options, deps);
  const catalog = await catalogFor(deps, connection);
  const operation = positional[0] === undefined ? undefined : catalog.find((item) => item.name === positional[0]);
  if (positional[0] !== undefined && operation === undefined) throw usage(UNLISTED_OPERATION);
  deps.stdout(JSON.stringify(operation ?? { operations: catalog }, null, 2) + '\n');
  return 0;
}

export const AMBIGUOUS_TEAM = 'use --team /me for personal or --team ~me for the former shared team';
const PAIR_MESSAGE = 'set both BANMEN_URL and BANMEN_TOKEN';
const ENV_TOKEN_ONLY_MESSAGE =
  'the selected profile has a url or token, so BANMEN_TOKEN cannot be used alone (run `unset BANMEN_TOKEN` to use the profile, or set BANMEN_URL and BANMEN_TOKEN together)';

// URL とトークンは同じ出どころから取る。
// - BANMEN_URL があれば BANMEN_TOKEN も要る（設定のトークンを、明示した別のサーバーへ送らない）
// - 選んだ接続先が url か token を持つなら、BANMEN_TOKEN だけを足せない（設定の url へ別のトークンを送らない。
//   読み取りのトークンの接続先を選んだつもりで、書き込みのトークンで呼ばない）
// - どこにも URL が無いときだけ既定の URL へ送る。既定の宛先は本番だけなので、意図しない宛先には届かない
function urlAndTokenOf(deps: CliDeps, profile: Profile | undefined): { url: string; token: string | undefined } {
  const envUrl = envOf(deps, 'BANMEN_URL');
  const envToken = envOf(deps, 'BANMEN_TOKEN');
  // 設定の空の値も、環境変数と同じく未設定とみなす
  const profileUrl = profile?.url || undefined;
  const profileToken = profile?.token || undefined;
  if (envUrl !== undefined) {
    if (envToken === undefined) throw usage(PAIR_MESSAGE);
    return { url: envUrl, token: envToken };
  }
  if (envToken !== undefined) {
    if (profileUrl !== undefined || profileToken !== undefined) throw usage(ENV_TOKEN_ONLY_MESSAGE);
    return { url: DEFAULT_URL, token: envToken };
  }
  return { url: profileUrl ?? DEFAULT_URL, token: profileToken };
}

export type Connection = { url: string; token: string; team?: string; space?: string };
export async function connectionOf(options: Options, deps: CliDeps): Promise<Connection> {
  const config = (await readConfig(deps)) ?? { profiles: {} };
  // 設定の空の default_profile は未設定と同じ（空の BANMEN_PROFILE とそろえる）
  const named = options.profile ?? settingEnvOf(deps, 'PROFILE') ?? (config.default_profile || undefined);
  const name = checkedProfileName(named ?? 'main');
  const profile = hasProfile(config, name) ? config.profiles[name] : undefined;
  // 名指しした接続先が無いのは打ち間違いか消し忘れ。黙って既定の URL へ送らない。名指しの無い既定の main だけは無くてよい
  if (named !== undefined && profile === undefined) throw usage('the profile does not exist');
  const { url, token } = urlAndTokenOf(deps, profile);
  if (!token) throw usage('a token is required (run "banmen login")');
  // 空白や改行を含む値は Authorization ヘッダーに置けず、fetch の誤りの message に値が入る。送る前に止める（値は出さない）
  if (!HEADER_SAFE_TOKEN.test(token))
    throw usage('the token has characters that cannot be used (whitespace, newlines, non-ASCII)');
  return {
    url: checkedUrl(url),
    token,
    team: options.team ?? settingEnvOf(deps, 'TEAM') ?? profile?.team,
    space: options.space ?? settingEnvOf(deps, 'SPACE') ?? profile?.space,
  };
}

function hasNonFiniteNumber(value: unknown): boolean {
  if (typeof value === 'number') return !Number.isFinite(value);
  if (Array.isArray(value)) return value.some(hasNonFiniteNumber);
  if (isRecord(value)) return Object.values(value).some(hasNonFiniteNumber);
  return false;
}

function parseInput(text: string | undefined): Record<string, unknown> {
  if (text === undefined) return {};
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw usage('the JSON is invalid');
  }
  if (!isRecord(parsed)) throw usage('the JSON is invalid');
  // 1e400 は JSON.parse が Infinity にし、JSON.stringify が null に変えて送ってしまう
  if (hasNonFiniteNumber(parsed)) throw usage('the JSON has a number that is not finite');
  return parsed;
}

async function callCommand(args: string[], deps: CliDeps): Promise<number> {
  const { positional, options } = optionsOf(args, JSON_FLAG);
  const name = positional.shift();
  if (!name || positional.length > 1) throw usage('call needs an operation name and at most one JSON argument');
  const keys = options.extra.filter((_, index) => index % 2 === 0);
  if (new Set(keys).size !== keys.length) throw usage('the same argument is given more than once');
  // つながる前に確かめられる誤りは、サーバーに問い合わせる前に 2 にする
  const input = parseInput(positional[0]);
  const connection = await connectionOf(options, deps);
  const { prepared, catalogVersion } = await prepareCall(deps, connection, (catalog) => {
    const operation = catalog.find((item) => item.name === name);
    if (!operation) throw usage(UNLISTED_OPERATION);
    const filled = { ...input };
    for (let i = 0; i < options.extra.length; i += 2) {
      const key = options.extra[i]!;
      const value = options.extra[i + 1]!;
      filled[key] = valueOf(value, propertySchema(operation.input_schema, key));
    }
    return { operation, input: filled };
  });
  const body = await callOperation(deps, connection, prepared.operation, prepared.input, catalogVersion);
  deps.stdout(JSON.stringify(body, null, 2) + '\n');
  return 0;
}

// 旧共有チームの設定で個人用を操作しないよう、同じ接続先・トークンで対象を確かめる。
// MCP も含め、別の呼び出しの本人 ID を再利用しない。
async function personalUserId(deps: CliDeps, connection: Connection): Promise<string> {
  const response = await request(deps, connection, '/api/my-spaces', {});
  if (!response.ok) throw await apiError(response);
  const body = await jsonOf(response);
  const invalid = () => new CliError('invalid_response', 'cannot identify the personal team from my-spaces');
  if (
    !isRecord(body) ||
    !Array.isArray(body.teams) ||
    !Array.isArray(body.failed_teams) ||
    !body.failed_teams.every((team) => isRecord(team) && typeof team.slug === 'string' && team.slug !== 'me')
  )
    throw invalid();

  let id: string | undefined;
  for (const row of body.teams) {
    if (!isRecord(row) || !isRecord(row.team) || typeof row.team.slug !== 'string') throw invalid();
    if (row.team.slug !== 'me') continue;
    if (
      row.team.kind !== 'personal' ||
      id !== undefined ||
      typeof row.me_id !== 'string' ||
      !/^[A-Za-z0-9_-]{1,64}$/.test(row.me_id)
    )
      throw invalid();
    id = row.me_id;
  }
  if (id === undefined) throw usage('no personal team is available for this account');
  return id;
}

// 一覧にある操作を呼ぶ。チームの slug とスペースの ID を補い、API のエラーは ApiCliError で投げる。banmen call と banmen mcp が共通に使う。input は書き換える。
// catalogVersion（操作を選んだキャッシュのバージョン）と応答のバージョンが違えば、キャッシュを消す。次の呼び出しは一覧を取り直す。
// 送った操作は自動では送り直さない（書き込みを2回しないため）
export async function callOperation(
  deps: CliDeps,
  connection: Connection,
  operation: CallableOperation,
  input: Record<string, unknown>,
  catalogVersion?: string,
): Promise<unknown> {
  if (operation.scope !== 'outside' && !connection.team) throw usage('team is required');
  if (operation.scope === 'space' && input.space_id === undefined) {
    if (!connection.space) throw usage('space is required');
    input.space_id = connection.space;
  }
  const team = operation.scope === 'outside' ? undefined : connection.team;
  // 退会や停止で以前の共有チームが一覧から消えても、旧設定の me を個人用へ向けない。
  if (team === 'me') throw usage(AMBIGUOUS_TEAM);
  const personal = team === '/me';
  const userId = personal ? await personalUserId(deps, connection) : undefined;
  const path =
    team === undefined
      ? `/api/${operation.name}`
      : `/api/${personal ? 'me' : encodeURIComponent(team)}/${operation.name}`;
  const response = await request(deps, connection, path, input, userId);
  const version = response.headers.get(VERSION_HEADER);
  // バージョンの無い応答は Banmen の外（途中のプロキシなど）が返したもので、キャッシュが古いとは言えない
  if (catalogVersion !== undefined && version !== null && version !== catalogVersion)
    await forgetCatalog(deps, connection);
  if (!response.ok) throw await apiError(response);
  return await jsonOf(response);
}

// banmen mcp の引数（--profile、--team、--space、--allow-write）から接続先を決める。接続先は banmen call と同じ順で補う。
// --allow-write は値を取らないフラグで、banmen mcp だけが受ける（banmen call と banmen ops は optionsOf に渡るので、付けると使い方の誤りのまま）
export async function connectionFromArgs(
  args: string[],
  deps: CliDeps,
): Promise<{ connection: Connection; allowWrite: boolean }> {
  const { positional, options, given } = optionsOf(args, ['allow-write']);
  if (given.length > 1) throw usage('--allow-write is given more than once');
  if (positional.length > 0 || options.extra.length > 0) throw usage('unexpected extra arguments for mcp');
  return { connection: await connectionOf(options, deps), allowWrite: given.length === 1 };
}

// 最上位が oneOf/anyOf（discriminatedUnion）の入力は、分岐のどれかに項目があれば受け付け、分岐ごとの Schema を anyOf にまとめる
function propertySchema(input: JsonSchema, key: string): JsonSchema | undefined {
  const found = [input, ...(input.oneOf ?? []), ...(input.anyOf ?? [])]
    .map((schema) =>
      schema.properties !== undefined && Object.hasOwn(schema.properties, key) ? schema.properties[key] : undefined,
    )
    .filter((schema): schema is JsonSchema => schema !== undefined);
  if (found.length === 0) return undefined;
  return found.length === 1 ? found[0] : { anyOf: found };
}

// type、const、enum、anyOf、oneOf を辿り、取りうる値の型を集める。数の const だけの分岐は number になる
function typesOf(schema: JsonSchema): Set<string> {
  const types = new Set<string>();
  for (const type of Array.isArray(schema.type) ? schema.type : schema.type ? [schema.type] : []) types.add(type);
  const literals = 'const' in schema ? [schema.const] : (schema.enum ?? []);
  for (const literal of literals)
    types.add(literal === null ? 'null' : Array.isArray(literal) ? 'array' : typeof literal);
  for (const branch of [...(schema.anyOf ?? []), ...(schema.oneOf ?? [])])
    for (const type of typesOf(branch)) types.add(type);
  return types;
}

function valueOf(raw: string, schema: JsonSchema | undefined): unknown {
  if (!schema) throw usage('the operation has no such input');
  const types = [...typesOf(schema)];
  if (types.includes('object') || types.includes('array')) throw usage('object and array cannot be given as arguments');
  if (raw === 'null' && types.includes('null')) return null;
  // string 以外の型に変えられる値はその型にし、変えられず string を許すなら文字列のまま送る。どれにも合わなければ使い方の誤り
  if (types.includes('boolean')) {
    if (raw === 'true') return true;
    if (raw === 'false') return false;
  }
  if (NUMBER_PATTERN.test(raw)) {
    const value = Number(raw);
    if (types.includes('number') && Number.isFinite(value)) return value;
    if (types.includes('integer') && Number.isSafeInteger(value)) return value;
  }
  if (types.includes('string')) return raw;
  const wanted = ['boolean', 'integer', 'number'].find((type) => types.includes(type));
  if (wanted) throw usage(`invalid ${wanted} value`);
  throw usage('the argument cannot be converted to the input type');
}

// リダイレクトは追わない（Authorization を別のサーバーへ送らない）。Workers の実行環境は 'error' を投げるので 'manual' にし、3xx は !ok として扱う
export async function request(
  deps: CliDeps,
  connection: Connection,
  path: string,
  body: unknown,
  personalUser?: string,
): Promise<Response> {
  try {
    return await deps.fetch(`${connection.url}${path}`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${connection.token}`,
        'Content-Type': 'application/json',
        ...(personalUser === undefined ? {} : { 'X-Personal-User': personalUser }),
      },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      redirect: 'manual',
    });
  } catch (error) {
    // fetch の誤りの message にヘッダーの値が入ることがあるので、トークンは伏せる
    throw new CliError('connection_failed', messageOf(error).split(connection.token).join('********'));
  }
}

// Cloudflare が応答に付ける番号（例 a6e9842a6f441b53-EWR）。サーバーのログと突き合わせる手がかりにする。
// 形の合わない値は出さない（ヘッダーに写ったトークンなどを出力に混ぜないため）
const CF_RAY = /^[0-9a-f]{16}(-[A-Z]{3})?$/;

// cf_ray が無いのは、応答が Cloudflare を通っていないとき（途中のプロキシが返した、手元のサーバー）か、番号の形が違うとき
export async function apiError(response: Response): Promise<ApiCliError> {
  let error: unknown;
  try {
    error = ((await response.json()) as { error?: unknown }).error;
  } catch {
    error = undefined;
  }
  const ray = response.headers.get('cf-ray');
  return new ApiCliError(
    JSON.stringify({ status: response.status, error, cf_ray: ray !== null && CF_RAY.test(ray) ? ray : undefined }),
  );
}
