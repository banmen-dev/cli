// banmen login（ブラウザで許可して、API トークンを設定に入れる）と banmen logout（そのトークンを取り消し、設定から消す）。
// サーバーとのやり取りは、許可の画面（/connect/cli）を開き、返ってきた1回だけ使えるコードを、手元の乱数（PKCE）と一緒に /api/cli-token へ送る形。
// Banmen のサーバーのテストが Workers の実行環境から引くので、node の組み込みは import しない。
// 端末に触れる所（ブラウザ、待ち受け、貼り付け）は login-terminal.ts に置き、ここは deps で受ける
import {
  CliError,
  DEFAULT_URL,
  HEADER_SAFE_TOKEN,
  REQUEST_TIMEOUT_MS,
  apiError,
  checkedUrl,
  configTargetOf,
  hasProfile,
  isRecord,
  jsonOf,
  optionsOf,
  readConfig,
  reportOf,
  usage,
  writeConfig,
  type CliDeps,
  type Config,
  type Profile,
} from './main.ts';
import { errorText } from './short.ts';

export type CallbackReply = { status: number; location?: string };

export type LoginDeps = CliDeps & {
  // 開けたら true
  openBrowser(url: string): Promise<boolean>;
  // 127.0.0.1 だけで待ち、GET のパスとクエリを answer に渡して、返す応答を決めてもらう。待てなければ undefined
  listen(answer: (pathAndQuery: string) => CallbackReply): Promise<{ port: number; close(): void } | undefined>;
  // 標準入力の次の1行。終わっていれば undefined
  readLine(): Promise<string | undefined>;
  // 許可の画面で、トークンの名前の初めの値になる
  device: string | undefined;
  // SSH の先など、手元のブラウザからこの端末の 127.0.0.1 に届かない
  remote: boolean;
  // 許可を待つ上限。テストだけが縮める
  waitMs?: number;
};

const WAIT_MS = 10 * 60_000;
const PASTE_ATTEMPTS = 3;
const CODE = /^bml_[A-Za-z0-9_-]{43}$/;

const failed = (message: string) => new CliError('login_failed', message);
const AGAIN = 'run "banmen login" again';

const base64url = (bytes: Uint8Array) =>
  btoa(String.fromCharCode(...bytes))
    .replaceAll('+', '-')
    .replaceAll('/', '_')
    .replaceAll('=', '');
const randomText = () => base64url(crypto.getRandomValues(new Uint8Array(32)));
// PKCE の S256 の code_challenge と、設定の印に置くトークンのハッシュに使う
async function hashOf(text: string): Promise<string> {
  return base64url(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text))));
}
const tokenIdOf = async (token: string) => (await hashOf(token)).slice(0, 16);

// 転送は追わない（コードとトークンを別のサーバーへ送らない）。fetch の誤りの message には送った値が入りうるので出さない
async function post(deps: CliDeps, url: string, body: unknown, token?: string): Promise<Response> {
  try {
    return await deps.fetch(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...(token === undefined ? {} : { Authorization: `Bearer ${token}` }),
      },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      redirect: 'manual',
    });
  } catch {
    throw new CliError('connection_failed', 'cannot reach the Banmen server');
  }
}

const errorOf = async (response: Response): Promise<Record<string, unknown>> => {
  const body: unknown = await response
    .clone()
    .json()
    .catch(() => undefined);
  return isRecord(body) && isRecord(body.error) ? body.error : {};
};

// 中身の無い依頼を送り、ログインの口があるかと、つながるかを、ブラウザを開く前に確かめる。口があれば、入力の誤りとして断られる
async function checkSupport(deps: CliDeps, url: string): Promise<void> {
  const response = await post(deps, `${url}/api/cli-token`, {});
  if (response.status === 400 && (await errorOf(response)).code === 'invalid_input') return;
  if (response.ok || response.status === 404 || response.status === 405)
    throw failed('this server does not support "banmen login"; use "banmen config set token" instead');
  throw await apiError(response);
}

type Issued = { token: string; scope: 'read' | 'write'; expires_at: string };

const isIssued = (body: unknown): body is Issued =>
  isRecord(body) &&
  typeof body.token === 'string' &&
  HEADER_SAFE_TOKEN.test(body.token) &&
  (body.scope === 'read' || body.scope === 'write') &&
  typeof body.expires_at === 'string' &&
  !Number.isNaN(Date.parse(body.expires_at));

async function exchange(deps: CliDeps, url: string, code: string, verifier: string): Promise<Issued> {
  const response = await post(deps, `${url}/api/cli-token`, { code, code_verifier: verifier });
  if (!response.ok) {
    const { details } = await errorOf(response);
    const reason = isRecord(details) ? details.reason : undefined;
    if (reason === 'invalid_code') throw failed(`the code is wrong, expired, or already used; ${AGAIN}`);
    if (reason === 'limit')
      throw failed(`you have too many API tokens; revoke one you do not use in Banmen, then ${AGAIN}`);
    throw await apiError(response);
  }
  const body = await jsonOf(response);
  if (!isIssued(body)) throw new CliError('invalid_response', 'the login response has an invalid shape');
  return body;
}

// 送ったトークン自身だけを取り消す。もう使えないトークン（401 も）は、取り消せたのと同じに扱う
async function revoke(deps: CliDeps, url: string, token: string): Promise<void> {
  const response = await post(deps, `${url}/api/cli-token-revoke`, {}, token);
  if (!response.ok && response.status !== 401) throw await apiError(response);
}

const pageOf = (url: string, request: Record<string, string>) => `${url}/connect/cli#${new URLSearchParams(request)}`;

// ブラウザが 127.0.0.1 へ持ってくる返事を待つ。返事を受けたら、コードをアドレスバーに残さないよう、ブラウザを終わりの画面へ移す
async function waitForBrowser(
  deps: LoginDeps,
  url: string,
  request: Record<string, string>,
): Promise<string | undefined> {
  const reply = Promise.withResolvers<string>();
  const server = await deps.listen((pathAndQuery) => {
    const [path, query = ''] = pathAndQuery.split('?', 2);
    if (path !== '/callback') return { status: 404 };
    const values = new URLSearchParams(query);
    // 自分の依頼への返事だけを受ける。ほかのページから開かれても、待つのをやめない
    if (values.get('state') !== request.state) return { status: 400 };
    const code = values.get('code');
    if (code !== null && CODE.test(code)) reply.resolve(code);
    else if (values.get('error') === 'access_denied') reply.reject(failed('the login was not approved'));
    else return { status: 400 };
    // ヘッダーに置けるよう、日本語などを含むホストとパスを符号化する
    return { status: 302, location: new URL(`${url}/connect/cli#done`).href };
  });
  if (server === undefined) return undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let waiting = true;
  try {
    const page = pageOf(url, { ...request, port: String(server.port) });
    deps.stderr(`Opening your browser to log in to Banmen.\nIf it does not open, visit: ${page}\n`);
    // 開くのを待つ間に返事が届くことがある
    void deps.openBrowser(page).then((opened) => {
      if (!opened && waiting)
        deps.stderr('Could not open a browser. On another machine, use: banmen login --no-browser\n');
    });
    deps.stderr('Waiting for approval...\n');
    timer = setTimeout(
      () => reply.reject(failed(`no approval arrived in time; ${AGAIN}, or use "banmen login --no-browser"`)),
      deps.waitMs ?? WAIT_MS,
    );
    return await reply.promise;
  } finally {
    waiting = false;
    clearTimeout(timer);
    server.close();
  }
}

async function pastedCode(deps: LoginDeps, url: string, request: Record<string, string>): Promise<string> {
  deps.stderr(`Open this page in any browser: ${pageOf(url, request)}\n`);
  for (let i = 0; i < PASTE_ATTEMPTS; i++) {
    deps.stderr('Paste the code: ');
    const line = await deps.readLine();
    if (line === undefined) break;
    const code = line.trim();
    if (CODE.test(code)) return code;
    deps.stderr('That is not a login code. It starts with bml_.\n');
  }
  throw failed(`no code was given; ${AGAIN}`);
}

// ログインで得たトークンなら、出したサーバーで取り消して true を返す。接続先の url は後から変えられるので、印の url へ送る。
// 貼り付けたトークンと、印がトークンと合わないものには、何もしない
async function revokeOwn(deps: CliDeps, { token, login }: Profile): Promise<boolean> {
  if (!token || !isRecord(login) || typeof login.url !== 'string' || login.token_id !== (await tokenIdOf(token)))
    return false;
  await revoke(deps, checkedUrl(login.url), token);
  return true;
}

const urlOf = (profile: Profile | undefined) => checkedUrl(profile?.url || DEFAULT_URL);
const profileOf = (config: Config, name: string) => (hasProfile(config, name) ? config.profiles[name] : undefined);

// 新しいトークンを保存し、置き換えたトークンを返す。待っている間に別の banmen が設定を書き換えていることがあるので、読み直してから書く
async function save(deps: CliDeps, name: string, url: string, issued: Issued): Promise<Profile | undefined> {
  const config = structuredClone((await readConfig(deps)) ?? { profiles: {} });
  const before = profileOf(config, name);
  if (urlOf(before) !== url) throw usage(`the url of the profile changed during the login; ${AGAIN}`);
  const { scope, expires_at } = issued;
  const login = { url, scope, expires_at, token_id: await tokenIdOf(issued.token) };
  config.profiles[name] = { ...before, token: issued.token, login };
  await writeConfig(deps, config);
  return before;
}

const dayOf = (iso: string) => {
  const date = new Date(iso);
  return [date.getFullYear(), date.getMonth() + 1, date.getDate()]
    .map((part) => String(part).padStart(2, '0'))
    .join('-');
};

async function login(args: readonly string[], deps: LoginDeps): Promise<string> {
  const { options, positional, given } = optionsOf(args, ['json', 'no-browser']);
  if (positional.length > 0 || options.extra.length > 0 || options.team !== undefined || options.space !== undefined)
    throw usage('login takes only --no-browser, --profile, and --json');
  // 環境変数は設定より優先するので、保存しても使われない
  const env = ['BANMEN_URL', 'BANMEN_TOKEN'].filter((key) => deps.env[key]);
  if (env.length > 0)
    throw usage(`${env.join(' and ')} would be used instead of the login; run \`unset ${env.join(' ')}\` first`);
  const config = (await readConfig(deps)) ?? { profiles: {} };
  const { name } = configTargetOf(options, config, deps);
  const url = urlOf(profileOf(config, name));
  await checkSupport(deps, url);

  const verifier = randomText();
  const request = {
    code_challenge: await hashOf(verifier),
    state: randomText(),
    ...(deps.device ? { device: deps.device } : {}),
  };
  let code: string | undefined;
  if (!given.includes('no-browser')) {
    if (deps.remote) deps.stderr('This is an SSH session, so a browser cannot send the login back to it.\n');
    else code = await waitForBrowser(deps, url, request);
  }
  code ??= await pastedCode(deps, url, request);
  const issued = await exchange(deps, url, code, verifier);

  let before: Profile | undefined;
  try {
    before = await save(deps, name, url, issued);
  } catch (error) {
    // 使われないトークンをサーバーに残さない
    await revoke(deps, url, issued.token).catch(() =>
      deps.stderr('The new token could not be saved or revoked. Revoke the newest token in Banmen.\n'),
    );
    throw error;
  }
  if (before?.token && before.token !== issued.token) {
    const revoked = await revokeOwn(deps, before).catch(() => false);
    if (!revoked) deps.stderr('The previous token of this profile still works until you revoke it in Banmen.\n');
  }
  const { scope, expires_at } = issued;
  if (given.includes('json')) return JSON.stringify({ profile: name, url, scope, expires_at }, null, 2);
  return `Logged in (profile ${name}, ${scope === 'read' ? 'read-only' : 'read and write'}, expires ${dayOf(expires_at)})`;
}

async function logout(args: readonly string[], deps: CliDeps): Promise<string> {
  const { options, positional, given } = optionsOf(args, ['json']);
  if (positional.length > 0 || options.extra.length > 0 || options.team !== undefined || options.space !== undefined)
    throw usage('logout takes only --profile and --json');
  const config = (await readConfig(deps)) ?? { profiles: {} };
  const { name, named } = configTargetOf(options, config, deps);
  const profile = profileOf(config, name);
  if (named && profile === undefined) throw usage('the profile does not exist');
  const token = profile?.token;
  // つながらないときは、ここで止まり、設定を残す（消すと、取り消せないままのトークンが残る）
  const revoked = profile !== undefined && (await revokeOwn(deps, profile));
  if (token) {
    const next = structuredClone((await readConfig(deps)) ?? config);
    const target = profileOf(next, name);
    // 取り消している間に、別のトークンに替わっていれば残す
    if (target?.token === token) {
      delete target.token;
      delete target.login;
      await writeConfig(deps, next);
    }
  }
  if (deps.env.BANMEN_TOKEN) deps.stderr('BANMEN_TOKEN is still set, so banmen keeps using that token.\n');
  if (given.includes('json')) return JSON.stringify({ profile: name, logged_out: Boolean(token), revoked }, null, 2);
  if (!token) return `Not logged in (profile ${name})`;
  return revoked
    ? `Logged out (profile ${name})`
    : `Deleted the token from the config file (profile ${name}).\nIt was not from "banmen login", so it still works until you revoke it in Banmen.`;
}

// 人が打つコマンドなので、結果も誤りも読む文で出す。JSON は --json のときだけ
async function run<T extends CliDeps>(
  command: (args: readonly string[], deps: T) => Promise<string>,
  args: readonly string[],
  deps: T,
): Promise<number> {
  try {
    deps.stdout((await command(args, deps)) + '\n');
    return 0;
  } catch (error) {
    const report = reportOf(error);
    deps.stderr((args.includes('--json') ? report.text : errorText(error)) + '\n');
    return report.exitCode;
  }
}

export const runLogin = (args: readonly string[], deps: LoginDeps): Promise<number> => run(login, args, deps);
export const runLogout = (args: readonly string[], deps: CliDeps): Promise<number> => run(logout, args, deps);
