// 短いコマンド（banmen today など）。人が読む表と文で出し、--json で操作の応答をそのまま出す。
// 呼ぶ操作の名前はここに持つ。サーバーに増えた操作は、これまでどおり banmen call で使える。
// node の組み込みは import しない（main.ts から Banmen の Workers のテストに入るため）
import { PAGES, PROFILE_OPTION, TEAM_OPTION, closest, pageText, wantsHelp, type HelpEntry } from './help.ts';
import {
  AMBIGUOUS_TEAM,
  ApiCliError,
  CliError,
  callOperation,
  catalogFor,
  connectionOf,
  prepareCall,
  loginHint,
  reportOf,
  splitOption,
  usage,
  type CallableOperation,
  type CliDeps,
  type Connection,
  type Options,
} from './main.ts';
import { WRITE_COMMANDS } from './short-write.ts';
import { cleanBlock, cleanLine, fields, table, type Cell } from './view.ts';

type Json = Record<string, unknown>;
type Parsed = { positional: string[]; values: Map<string, string>; flags: Set<string> };

export type ShortCommand = {
  usage: string;
  summary: string;
  // 使う操作。1つでも一覧に無ければ、何も送らずに止める
  operations: readonly string[];
  writes?: true;
  // --help に出す、このコマンドだけのオプションの説明
  options?: readonly HelpEntry[];
  // --json、--no-color、--team、--space、--profile のほかに受けるオプション
  values?: readonly string[];
  flags?: readonly string[];
  // 入っている全部のスペースを見るので、--space を黙って無視せずに断る（設定と環境変数の既定は使わないだけ）
  everySpace?: true;
  run(context: Context): Promise<void>;
};

export type Context = Parsed & {
  deps: CliDeps;
  json: boolean;
  connection: Connection;
  call(operation: string, input?: Json): Promise<Json>;
  print(text: string): void;
  // --json のときに操作の応答を出す。banmen call と同じ形
  printJson(body: Json): void;
};

const GLOBAL_VALUES = ['team', 'space', 'profile'];
const GLOBAL_FLAGS = ['json', 'no-color'];
const ISSUE_KEY = /^[A-Za-z]+(?:-[A-Za-z]+)*-[1-9]\d*$/;
const UUID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const ISSUE_TYPES = ['story', 'bug', 'task', 'meeting'];
const HALF_YEAR_MS = 183 * 86_400_000;

const isJson = (value: unknown): value is Json => typeof value === 'object' && value !== null && !Array.isArray(value);
export const textOf = (value: unknown): string | undefined =>
  typeof value === 'string' && value !== '' ? value : undefined;
export const objectOf = (value: unknown): Json | undefined => (isJson(value) ? value : undefined);
// 表に要る一覧が無い応答は、形の誤りとして止める（空の表を「0件」と見せない）
export function listOf(body: Json, key: string): Json[] {
  const list = body[key];
  if (!Array.isArray(list) || !list.every(isJson))
    throw new CliError('invalid_response', `the response has no valid "${key}"`);
  return list;
}

function parse(args: readonly string[], command: ShortCommand): Parsed {
  const valueNames = [...GLOBAL_VALUES, ...(command.values ?? [])];
  const flagNames = [...GLOBAL_FLAGS, ...(command.flags ?? [])];
  const parsed: Parsed = { positional: [], values: new Map(), flags: new Set() };
  for (let i = 0; i < args.length; i++) {
    const arg = args[i]!;
    // -- の後は、ハイフンで始まる語もそのまま受ける
    if (arg === '--') {
      parsed.positional.push(...args.slice(i + 1));
      break;
    }
    if (!arg.startsWith('--')) {
      parsed.positional.push(arg);
      continue;
    }
    const [name, assigned] = splitOption(arg);
    if (parsed.values.has(name) || parsed.flags.has(name)) throw usage(`--${name} is given more than once`);
    if (flagNames.includes(name)) {
      if (assigned !== undefined) throw usage(`--${name} takes no value`);
      parsed.flags.add(name);
    } else if (valueNames.includes(name)) {
      const value = assigned ?? args[++i];
      // = でつないだ値だけは、ハイフン2つで始まってもよい
      if (value === undefined || (assigned === undefined && value.startsWith('--')))
        throw usage(`--${name} needs a value`);
      parsed.values.set(name, value);
    } else {
      const near = closest(name, [...valueNames, ...flagNames, 'help']);
      const hint = near === undefined ? '' : `did you mean --${near}? `;
      throw usage(
        `unknown option --${cleanLine(name)} (${hint}usage: ${command.usage}; put -- before words that start with a hyphen)`,
      );
    }
  }
  if (command.everySpace && parsed.values.has('space'))
    throw usage('this command looks in all your spaces and does not take --space');
  return parsed;
}

export const dateOf = (date: Date) =>
  [date.getFullYear(), date.getMonth() + 1, date.getDate()].map((part) => String(part).padStart(2, '0')).join('-');

// 期日。過ぎていれば色が無くても分かるよう late と書く。表では、今日から半年以内なら年を省く
function dueCell(due: unknown, today: string, completed: boolean, full = false): Cell {
  if (typeof due !== 'string') return '-';
  const near = Math.abs(Date.parse(due) - Date.parse(today)) < HALF_YEAR_MS;
  const text = near && !full ? due.slice(5) : due;
  return !completed && due < today ? { text: `${text} late`, color: 'red' } : text;
}

const nameOf = (person: unknown): string => textOf(objectOf(person)?.name) ?? '-';

// 完了のステータスは名前を持たない（column-list の name が空）
function statusNames(columns: readonly Json[]): Map<unknown, Cell> {
  return new Map(
    columns.map((column) => [
      column.id,
      column.is_done === true ? { text: 'Done', color: 'dim' as const } : (textOf(column.name) ?? '-'),
    ]),
  );
}

// 全部の行で同じ値の列は出さず、題名に幅を回す
function withoutColumn(head: string[], rows: Cell[][], name: string): [string[], Cell[][]] {
  const at = head.indexOf(name);
  return [head.filter((_, i) => i !== at), rows.map((row) => row.filter((_, i) => i !== at))];
}
const isSame = (rows: Cell[][], at: number) => new Set(rows.map((row) => row[at])).size <= 1;

// my-spaces から、今のチームの行を引く
async function teamRowOf(context: Context, omittedHint: string): Promise<Json | undefined> {
  const { team } = context.connection;
  if (!team) throw usage(TEAM_REQUIRED);
  if (team === 'me') throw usage(AMBIGUOUS_TEAM);
  const slug = team === '/me' ? 'me' : team;
  const body = await context.call('my-spaces');
  const row = listOf(body, 'teams').find((item) => objectOf(item.team)?.slug === slug);
  // my-spaces は読めなかったチームと、上限を超えて読まなかったチームを別に返す。「入っていない」と言わない
  if (row === undefined && listOf(body, 'failed_teams').some((item) => item.slug === slug))
    throw new CliError('invalid_response', 'the server could not read the spaces of this team (try again)');
  if (row === undefined && typeof body.omitted_teams === 'number' && body.omitted_teams > 0)
    throw usage(`cannot look up this team because you are in too many teams (${omittedHint})`);
  return row;
}

// そのチームでの自分のユーザーの ID
export async function meIdOf(context: Context): Promise<string> {
  const id = (await teamRowOf(context, 'run it without --mine'))?.me_id;
  if (typeof id !== 'string') throw usage('you do not belong to this team');
  return id;
}

// スペースが要るコマンドの対象。UUID のほかに、画面の URL と同じ短い名前でも指せる。入っているスペースが1つなら省ける
export async function spaceIdOf(context: Context): Promise<string> {
  // 空の値は未設定と同じ
  const wanted = context.connection.space || undefined;
  if (wanted !== undefined && UUID.test(wanted)) return wanted;
  const row = await teamRowOf(context, 'give the UUID of the space with --space');
  const spaces = row === undefined ? [] : listOf(row, 'spaces');
  const names = spaces.map((space) => textOf(space.space_slug) ?? String(space.id));
  const found =
    wanted === undefined
      ? spaces.length === 1
        ? spaces[0]
        : undefined
      : spaces.find((space) => textOf(space.space_slug) === wanted.toLowerCase());
  if (typeof found?.id === 'string') return found.id;
  if (spaces.length === 0) throw usage('you do not belong to any open space in this team');
  const choices = names.map(cleanLine).join(', ');
  throw usage(
    wanted === undefined
      ? `choose a space with --space (${choices})`
      : `you do not belong to a space with that name (choose from ${choices})`,
  );
}

export type FoundIssue = {
  kind: 'epic' | 'story' | 'subtask';
  id: string;
  key: string;
  title: string;
  spaceId: string;
  completed: boolean;
};

// 課題 ID（MAIN-13）から課題を引く。検索は題名にも当たるので、課題 ID が同じものだけを選ぶ
export async function issueOf(context: Context, raw: string): Promise<FoundIssue> {
  if (!ISSUE_KEY.test(raw)) throw usage('give an issue key such as MAIN-13');
  const key = raw.toUpperCase();
  const hit = listOf(await context.call('issue-search', { query: key }), 'issues').find(
    (issue) => issue.issue_key === key,
  );
  if (hit === undefined) throw new CliError('not_found', `${key} was not found in the open spaces you belong to`);
  const { kind, id, title } = hit;
  const spaceId = objectOf(hit.space)?.id;
  if (
    (kind !== 'epic' && kind !== 'story' && kind !== 'subtask') ||
    typeof id !== 'string' ||
    typeof title !== 'string' ||
    typeof spaceId !== 'string'
  )
    throw new CliError('invalid_response', 'the search response has an invalid shape');
  return { kind, id, key, title, spaceId, completed: typeof hit.completed_at === 'string' };
}

function only(context: Context, count: number, command: ShortCommand): string[] {
  if (context.positional.length !== count) throw usage(`usage: ${command.usage}`);
  return context.positional;
}

const today: ShortCommand = {
  usage: 'banmen today',
  summary: 'Show what you have to do today',
  operations: ['today'],
  everySpace: true,
  async run(context) {
    only(context, 0, today);
    const body = await context.call('today');
    if (context.json) return context.printJson(body);
    const tasks = listOf(body, 'tasks');
    if (tasks.length === 0) return context.print('Nothing to do today.');
    // 未完了を先に、期日の近い順。期日の無いものは後ろ
    const order = (task: Json) => `${task.completed_at === null ? 0 : 1}${textOf(task.due_on) ?? '9999-12-31'}`;
    const sorted = tasks.toSorted((a, b) => (order(a) < order(b) ? -1 : order(a) > order(b) ? 1 : 0));
    let head = ['KEY', 'TYPE', 'DUE', 'PT', 'SPACE', 'TITLE'];
    let rows = sorted.map((task): Cell[] => [
      textOf(task.issue_key) ?? '-',
      textOf(task.issue_type) ?? 'subtask',
      task.completed_at === null
        ? dueCell(task.due_on, textOf(task.today) ?? dateOf(new Date()), false)
        : { text: 'done', color: 'dim' },
      typeof task.points === 'number' ? String(task.points) : '-',
      textOf(task.space_name) ?? '-',
      textOf(task.title) ?? '',
    ]);
    if (isSame(rows, head.indexOf('SPACE'))) [head, rows] = withoutColumn(head, rows, 'SPACE');
    context.print(table(head, rows, context.deps.terminal));
  },
};

// 自分の課題（サーバーが数える担当。ミーティングは参加者）の ID。1回に20件ずつ返るので、最後まで読む
async function myIssueIds(context: Context, space_id: string): Promise<Set<unknown>> {
  const ids = new Set<unknown>();
  let before: Json | undefined;
  do {
    const input = { space_ids: [space_id], assignee_ids: ['me'], status: 'open', ...(before ? { before } : {}) };
    const body: Json = await context.call('issue-search', input);
    for (const issue of listOf(body, 'issues')) ids.add(issue.id);
    before = objectOf(body.next);
  } while (before !== undefined);
  return ids;
}

// 木を自分の課題と、その親だけにする。形は変えない。
// backlog-tree の担当の絞り込みはサブタスクの担当だけを見るので使わない（自分の担当のストーリー、バグ、タスクが漏れる）
function onlyMine(body: Json, ids: ReadonlySet<unknown>): Json {
  const subtasksOf = (parent: Json) => listOf(parent, 'subtasks').filter((subtask) => ids.has(subtask.id));
  const storiesOf = (parent: Json) =>
    listOf(parent, 'stories')
      .map((story): Json => ({ ...story, subtasks: subtasksOf(story) }))
      .filter((story) => ids.has(story.id) || listOf(story, 'subtasks').length > 0);
  const epics = listOf(body, 'epics')
    .map((epic): Json => ({ ...epic, stories: storiesOf(epic) }))
    .filter((epic) => ids.has(epic.id) || listOf(epic, 'stories').length > 0);
  return { ...body, epics, stories: storiesOf(body), subtasks: subtasksOf(body) };
}

const list: ShortCommand = {
  usage: 'banmen list [--mine] [--type story|bug|task|meeting] [--space <name>]',
  summary: 'Show the open issues in the backlog of a space',
  operations: ['backlog-tree', 'column-list', 'issue-search', 'my-spaces'],
  options: [
    ['--mine', 'Show only your issues and their parents'],
    ['--type <type>', `Show only one type: ${ISSUE_TYPES.join(', ')}`],
  ],
  values: ['type'],
  flags: ['mine'],
  async run(context) {
    only(context, 0, list);
    const type = context.values.get('type');
    if (type !== undefined && !ISSUE_TYPES.includes(type))
      throw usage(`--type must be one of ${ISSUE_TYPES.join(', ')}`);
    const mine = context.flags.has('mine');
    const space_id = await spaceIdOf(context);
    const read = async () => {
      const input = { space_id, ...(type === undefined ? {} : { issue_type: type }) };
      const [body, ids] = await Promise.all([
        context.call('backlog-tree', input),
        mine ? myIssueIds(context, space_id) : undefined,
      ]);
      return ids === undefined ? body : onlyMine(body, ids);
    };
    if (context.json) return context.printJson(await read());
    const [body, columns] = await Promise.all([read(), context.call('column-list', { space_id })]);
    const names = statusNames(listOf(columns, 'columns'));
    const now = textOf(body.today) ?? dateOf(new Date());
    // 完了した課題は、未完了の子があるときだけ出す
    const rowsOf = (issue: Json, kind: string, depth: number, children: Cell[][]): Cell[][] => {
      const completed = typeof issue.completed_at === 'string';
      if (completed && children.length === 0) return [];
      const row: Cell[] = [
        textOf(issue.issue_key) ?? '-',
        kind,
        names.get(issue.column_id) ?? '-',
        dueCell(issue.due_on, now, completed),
        nameOf(issue.assignee),
        '  '.repeat(depth) + cleanLine(textOf(issue.title) ?? ''),
      ];
      return [row, ...children];
    };
    const subtaskRows = (parent: Json, depth: number) =>
      listOf(parent, 'subtasks').flatMap((subtask) => rowsOf(subtask, 'subtask', depth, []));
    const storyRows = (parent: Json, depth: number) =>
      listOf(parent, 'stories').flatMap((story) =>
        rowsOf(story, textOf(story.issue_type) ?? 'story', depth, subtaskRows(story, depth + 1)),
      );
    let rows = [
      ...listOf(body, 'epics').flatMap((epic) => rowsOf(epic, 'epic', 0, storyRows(epic, 1))),
      ...storyRows(body, 0),
      ...subtaskRows(body, 0),
    ];
    if (rows.length === 0) return context.print('No issues.');
    let head = ['KEY', 'TYPE', 'STATUS', 'DUE', 'ASSIGNEE', 'TITLE'];
    if (mine && isSame(rows, head.indexOf('ASSIGNEE'))) [head, rows] = withoutColumn(head, rows, 'ASSIGNEE');
    context.print(table(head, rows, context.deps.terminal));
  },
};

const search: ShortCommand = {
  usage: 'banmen search <words> [--space <name>]',
  summary: 'Search issues by title or key in all your spaces',
  operations: ['issue-search', 'my-spaces'],
  async run(context) {
    const query = context.positional.join(' ').trim();
    if (query === '') throw usage(`usage: ${search.usage}`);
    // 設定の既定のスペースでは絞らない
    const scope = context.values.has('space') ? { space_ids: [await spaceIdOf(context)] } : {};
    const body = await context.call('issue-search', { query, ...scope });
    if (context.json) return context.printJson(body);
    const issues = listOf(body, 'issues');
    if (issues.length === 0) return context.print('No issues.');
    let head = ['KEY', 'TYPE', 'STATE', 'UPDATED', 'SPACE', 'TITLE'];
    let rows = issues.map((issue): Cell[] => [
      textOf(issue.issue_key) ?? '-',
      textOf(issue.issue_type) ?? textOf(issue.kind) ?? '-',
      typeof issue.completed_at === 'string' ? { text: 'done', color: 'dim' } : 'open',
      typeof issue.updated_at === 'string' ? dateOf(new Date(issue.updated_at)) : '-',
      nameOf(issue.space),
      textOf(issue.title) ?? '',
    ]);
    if (isSame(rows, head.indexOf('SPACE'))) [head, rows] = withoutColumn(head, rows, 'SPACE');
    context.print(table(head, rows, context.deps.terminal));
    // 表をほかの道具に渡しても混ざらないよう、標準エラーに出す
    if (isJson(body.next)) context.deps.stderr('Only the newest matches are shown. Add words to narrow them.\n');
  },
};

// ミーティングの日時（分は 0 時から数えた数。終わりは 1440 まで）
const timeOf = (minute: unknown) =>
  typeof minute === 'number'
    ? [Math.floor(minute / 60), minute % 60].map((part) => String(part).padStart(2, '0')).join(':')
    : '-';

const DETAIL = { epic: 'epic-get', story: 'story-get', subtask: 'subtask-detail' } as const;

const show: ShortCommand = {
  usage: 'banmen show <key>',
  summary: 'Show one issue, for example banmen show MAIN-13',
  operations: ['issue-search', 'column-list', ...Object.values(DETAIL)],
  everySpace: true,
  async run(context) {
    const [key] = only(context, 1, show);
    const found = await issueOf(context, key!);
    const space_id = found.spaceId;
    const detail = context.call(DETAIL[found.kind], { space_id, [`${found.kind}_id`]: found.id });
    if (context.json) return context.printJson(await detail);
    const [body, columns] = await Promise.all([detail, context.call('column-list', { space_id })]);
    const issue = objectOf(body[found.kind]);
    if (issue === undefined) throw new CliError('invalid_response', `the response has no valid "${found.kind}"`);
    // 完了、担当、ステータスの置き場所は、課題の種類で違う
    const completed = typeof (issue.completed_at ?? body.completed_at) === 'string';
    const names = statusNames(listOf(columns, 'columns'));
    const parent = objectOf(body.story) !== undefined && found.kind === 'subtask' ? body.story : undefined;
    const link = textOf(issue.link_url);
    const children = objectOf(body.children);
    const entries: [string, Cell][] = [
      ['Type', found.kind === 'story' ? (textOf(issue.issue_type) ?? 'story') : found.kind],
      ['Status', names.get(body.column_id ?? objectOf(body.column)?.id) ?? (completed ? 'Done' : '-')],
    ];
    // ミーティングは担当と期日の代わりに、日時と参加者を持つ
    const meeting = objectOf(issue.meeting);
    if (meeting !== undefined) {
      const names = listOf(meeting, 'participants').map(nameOf).join(', ');
      entries.push(
        [
          'When',
          `${textOf(meeting.scheduled_on) ?? '-'} ${timeOf(meeting.start_minute)}-${timeOf(meeting.end_minute)}`,
        ],
        ['Participants', names === '' ? '-' : names],
      );
    } else
      entries.push(
        ['Assignee', nameOf(issue.assignee ?? body.assignee)],
        ['Due', dueCell(issue.due_on, textOf(body.today) ?? dateOf(new Date()), completed, true)],
      );
    if (found.kind !== 'epic' && meeting === undefined)
      entries.push(['Points', typeof issue.points === 'number' ? String(issue.points) : '-']);
    if (isJson(parent)) entries.push(['Parent', `${textOf(parent.issue_key) ?? '-'}  ${textOf(parent.title) ?? ''}`]);
    if (typeof children?.stories === 'number') entries.push(['Issues', String(children.stories)]);
    if (typeof children?.subtasks === 'number') {
      const open = typeof body.open_subtask_count === 'number' ? ` (${body.open_subtask_count} open)` : '';
      entries.push(['Subtasks', `${children.subtasks}${open}`]);
    }
    if (link !== undefined) entries.push(['Link', link]);
    const blocks = [
      `${found.key}  ${cleanLine(textOf(issue.title) ?? found.title)}`,
      fields(entries, context.deps.terminal),
    ];
    const text = textOf(issue.body_md);
    if (text !== undefined) blocks.push(cleanBlock(text));
    const criteria = textOf(issue.acceptance_criteria_md);
    if (criteria !== undefined) blocks.push(`Acceptance criteria:\n${cleanBlock(criteria)}`);
    context.print(blocks.join('\n\n'));
  },
};

const COMMANDS: ReadonlyMap<string, ShortCommand> = new Map(
  Object.entries({ today, list, search, show, ...WRITE_COMMANDS }),
);
export const SHORT_COMMANDS: readonly string[] = [...COMMANDS.keys(), 'help'];

// banmen <コマンド> --help と banmen help <コマンド> の文
function shortPageText(command: ShortCommand): string {
  return pageText({
    summary: command.summary,
    usage: [command.usage],
    options: [
      ...(command.options ?? []),
      ['--json', 'Print the response of the server as JSON'],
      TEAM_OPTION,
      ...(command.everySpace ? [] : [['--space <name>', 'Use this space (name in the URL, or UUID)'] as const]),
      PROFILE_OPTION,
      ['--no-color', 'Do not use colors'],
    ],
  });
}

const TEAM_REQUIRED = 'team is required (give --team, or set it with: banmen config set team <slug>)';

const HELP_TAIL = `Options for the commands above:
  --json                 Print the response of the server as JSON
  --team, --space, --profile
                         Choose where to look instead of the defaults
                         (--space is for list, search, and new)
  --no-color             Do not use colors

Other commands:
  banmen help --all         List every operation of the server
  banmen call <operation>   Call any operation, always in JSON
  banmen ops [<operation>]  Show the operations and their schemas in JSON
  banmen login              Log in with your browser
  banmen logout             Log out and revoke the token
  banmen config             Set the token, team, and space
  banmen update             Install the newest version of banmen
  banmen uninstall          Delete banmen and its cache
  banmen mcp                Run the MCP server for AI tools
  banmen version            Show the version (also --version, -v)
  banmen licenses           Show the licenses of the bundled software

Run "banmen help <command>" or "banmen <command> --help" for the options.

https://github.com/banmen-dev/cli#readme`;

export function helpText(): string {
  const commands = [...COMMANDS.values()];
  const width = Math.max(...commands.map((command) => command.usage.split(' [')[0]!.length));
  const lines = commands.map((command) => `  ${command.usage.split(' [')[0]!.padEnd(width)}  ${command.summary}`);
  return `Usage: banmen <command>\n\n${lines.join('\n')}\n\n${HELP_TAIL}`;
}

const help: ShortCommand = {
  usage: 'banmen help [<command>] [--all]',
  summary: 'Show the commands, or how to use one command',
  operations: [],
  flags: ['all'],
  run: async () => {},
};

async function helpCommand(args: readonly string[], deps: CliDeps): Promise<void> {
  const parsed = parse(args, help);
  const [topic] = parsed.positional;
  if (parsed.positional.length > 1 || (topic !== undefined && parsed.flags.size > 0))
    throw usage(`usage: ${help.usage}`);
  if (topic !== undefined && topic !== 'help') {
    const command = COMMANDS.get(topic);
    if (command !== undefined) return deps.stdout(shortPageText(command) + '\n');
    if (Object.hasOwn(PAGES, topic)) return deps.stdout(pageText(PAGES[topic]!) + '\n');
    // 打たれた語は出さない（トークンを渡されることがある）
    const near = closest(topic, [...SHORT_COMMANDS, ...Object.keys(PAGES)]);
    throw usage(`no such command${near === undefined ? '' : ` (did you mean "${near}"?)`}`);
  }
  // 一覧を取らない help は、トークンと設定を読まず、何も送らない
  if (!parsed.flags.has('all')) {
    if (parsed.flags.has('json')) throw usage('help takes --json only with --all');
    return deps.stdout(helpText() + '\n');
  }
  const operations = await catalogFor(deps, await connectionOf(optionsOf(parsed), deps));
  if (parsed.flags.has('json')) return deps.stdout(JSON.stringify({ operations }, null, 2) + '\n');
  const rows = operations.map((operation) => [operation.name, operation.mode, operation.description]);
  deps.stdout(table(['OPERATION', 'MODE', 'DESCRIPTION'], rows, deps.terminal) + '\n');
}

const optionsOf = (parsed: Parsed): Options => ({
  team: parsed.values.get('team'),
  space: parsed.values.get('space'),
  profile: parsed.values.get('profile'),
  extra: [],
});

// 使う操作を一覧から引く。サーバーの操作の名前が変わった後の古い banmen では、ここで止まる
function selectOperations(command: ShortCommand, catalog: readonly CallableOperation[]) {
  const names = command.operations;
  const selected = new Map(catalog.filter((item) => names.includes(item.name)).map((item) => [item.name, item]));
  const missing = names.filter((name) => !selected.has(name));
  if (missing.length > 0)
    throw usage(
      `this token cannot use ${missing.join(', ')}${command.writes ? ' (writing needs a token that can write)' : ''}, or this banmen is too old for the server (try: banmen update)`,
    );
  return selected;
}

async function runCommand(command: ShortCommand, args: readonly string[], deps: CliDeps): Promise<void> {
  const parsed = parse(args, command);
  const connection = await connectionOf(optionsOf(parsed), deps);
  let loading: ReturnType<typeof load> | undefined;
  const load = () => prepareCall(deps, connection, (catalog) => selectOperations(command, catalog));
  await command.run({
    ...parsed,
    deps,
    connection,
    json: parsed.flags.has('json'),
    async call(name, input = {}) {
      // 一覧は、引数を確かめた後の最初の呼び出しで1回だけ読む。並べて呼んだときも同じ読み込みを待つ
      const selected = await (loading ??= load());
      const operation = selected.prepared.get(name)!;
      if (operation.scope !== 'outside' && !connection.team) throw usage(TEAM_REQUIRED);
      try {
        const body = await callOperation(deps, connection, operation, { ...input }, selected.catalogVersion);
        if (!isJson(body)) throw new CliError('invalid_response', 'the response is not a JSON object');
        return body;
      } catch (error) {
        if (operation.mode === 'write' && isUncertain(error)) maybeSaved.add(error as object);
        throw error;
      }
    },
    print: (text) => deps.stdout(text + '\n'),
    printJson: (body) => deps.stdout(JSON.stringify(body, null, 2) + '\n'),
  });
}

// 書き込みを送った後の誤りで、書けているかもしれないもの（つながらない、5xx、応答が読めない）
const maybeSaved = new WeakSet<object>();
const isUncertain = (error: unknown): boolean =>
  error instanceof ApiCliError
    ? Number((JSON.parse(error.output) as Json).status) >= 500
    : error instanceof CliError && ['connection_failed', 'invalid_response'].includes(error.code);

// 人に見せる誤り。code は JSON と同じものを括弧に入れる
export function errorText(error: unknown): string {
  if (error instanceof ApiCliError) {
    const { status, error: detail, cf_ray } = JSON.parse(error.output) as Json;
    const { code, message, details } = objectOf(detail) ?? {};
    const lines = [
      `Error: ${textOf(message) ?? 'the server returned an error'} (${[textOf(code), `status ${String(status)}`].filter(Boolean).join(', ')})`,
    ];
    if (Array.isArray(details))
      for (const item of details.filter(isJson))
        lines.push(`  ${textOf(item.path) ?? '-'}: ${textOf(item.message) ?? ''}`);
    // 今の状態と合わないときの理由（{ reason: 'changed' } など）
    const reason = textOf(objectOf(details)?.reason);
    if (reason !== undefined) lines.push(`  reason: ${reason}`);
    if (textOf(cf_ray) !== undefined) lines.push(`  cf_ray: ${String(cf_ray)}`);
    return lines.map(cleanLine).join('\n');
  }
  const { code, message } = (JSON.parse(reportOf(error).text) as { error: { code: string; message: string } }).error;
  return `Error: ${cleanLine(message)} (${code})`;
}

export async function shortCommand(name: string, args: readonly string[], given: CliDeps): Promise<number> {
  // -- の後は語として渡されたもの
  const end = args.indexOf('--');
  const flags = end === -1 ? args : args.slice(0, end);
  const deps: CliDeps =
    flags.includes('--no-color') && given.terminal !== undefined
      ? { ...given, terminal: { ...given.terminal, color: false } }
      : given;
  const command = COMMANDS.get(name);
  try {
    if (wantsHelp(args, [...GLOBAL_FLAGS, ...(command?.flags ?? [])])) {
      deps.stdout((command === undefined ? helpText() : shortPageText(command)) + '\n');
    } else if (name === 'help') await helpCommand(args, deps);
    else await runCommand(command!, args, deps);
    return 0;
  } catch (error) {
    // 引数を読み切れなかったときも、--json があれば JSON で出す
    const json = flags.includes('--json');
    const report = reportOf(error);
    deps.stderr((json ? report.text : errorText(error)) + '\n');
    if (!json && loginHint(error, deps) !== undefined) deps.stderr('Run "banmen login" to log in again.\n');
    if (!json && typeof error === 'object' && error !== null && maybeSaved.has(error))
      deps.stderr('The change may have been saved. Check before you run this again.\n');
    return report.exitCode;
  }
}
