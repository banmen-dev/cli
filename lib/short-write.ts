// 書く短いコマンド（new、move、done、reopen、comment、log）。
// 引数の誤りは送る前に止め、書き込みは1回だけ送る（失敗しても送り直さない）。
// node の組み込みは import しない（main.ts から Banmen の Workers のテストに入るため）
import { CliError, usage } from './main.ts';
import {
  dateOf,
  issueOf,
  listOf,
  meIdOf,
  objectOf,
  spaceIdOf,
  textOf,
  type Context,
  type FoundIssue,
  type ShortCommand,
} from './short.ts';
import { cleanLine } from './view.ts';

const NEW_TYPES = ['story', 'bug', 'task'];
const KINDS = ['epic', 'story', 'subtask'] as const;
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const DURATION = /^(?=\d)(?:(\d{1,3})h)?(?:(\d{1,4})m)?$/;

const refOf = (issue: FoundIssue) => ({ space_id: issue.spaceId, [`${issue.kind}_id`]: issue.id });
const labelOf = (issue: FoundIssue) => `${issue.key}  ${cleanLine(issue.title)}`;

function dateValue(context: Context, name: string): string | undefined {
  const value = context.values.get(name);
  if (value !== undefined && !DATE.test(value)) throw usage(`--${name} must be a date such as 2027-01-31`);
  return value;
}

// 最初の語を課題 ID、残りを空白でつないだ1つの文として読む
function keyAndText(context: Context, command: ShortCommand): [string, string] {
  const [key, ...words] = context.positional;
  // 字下げに意味のある本文があるので、前後の空白は空かどうかを見るだけにする
  const text = words.join(' ');
  if (key === undefined || text.trim() === '') throw usage(`usage: ${command.usage}`);
  return [key, text];
}

const create: ShortCommand = {
  usage: 'banmen new <title> [--type story|bug|task] [--parent <key>] [--due <date>] [--mine] [--space <name>]',
  summary: 'Create a task, or a subtask with --parent',
  operations: ['story-create', 'subtask-create', 'issue-search', 'my-spaces'],
  options: [
    ['--type <type>', `Type of the issue: ${NEW_TYPES.join(', ')} (default: task)`],
    ['--parent <key>', 'Create it in this epic, or as a subtask of this issue'],
    ['--due <date>', 'Due date, such as 2027-01-31'],
    ['--mine', 'Assign it to you'],
  ],
  writes: true,
  values: ['type', 'parent', 'due'],
  flags: ['mine'],
  async run(context) {
    const title = context.positional.join(' ').trim();
    if (title === '') throw usage(`usage: ${create.usage}`);
    const type = context.values.get('type');
    if (type !== undefined && !NEW_TYPES.includes(type)) throw usage(`--type must be one of ${NEW_TYPES.join(', ')}`);
    const due = dateValue(context, 'due');
    const parentKey = context.values.get('parent');
    if (parentKey !== undefined && context.values.has('space'))
      throw usage('--parent decides the space, so do not give --space with it');
    const parent = parentKey === undefined ? undefined : await issueOf(context, parentKey);
    if (parent?.kind === 'subtask') throw usage('a subtask cannot be a parent');
    if (parent?.kind === 'story' && type !== undefined)
      throw usage('an issue under a story, bug, or task is always a subtask, so do not give --type');
    const space_id = parent?.spaceId ?? (await spaceIdOf(context));
    const input = {
      space_id,
      title,
      ...(due === undefined ? {} : { due_on: due }),
      ...(context.flags.has('mine') ? { assignee_user_id: await meIdOf(context) } : {}),
    };
    const subtask = parent?.kind === 'story';
    const body = subtask
      ? await context.call('subtask-create', { ...input, story_id: parent.id })
      : await context.call('story-create', {
          ...input,
          issue_type: type ?? 'task',
          ...(parent === undefined ? {} : { epic_id: parent.id }),
        });
    if (context.json) return context.printJson(body);
    const created = objectOf(subtask ? body.subtask : body.story);
    // 書き込みは済んでいるので、応答の形が違っても失敗とは言わない
    const parts = [textOf(created?.issue_key), textOf(created?.title) ?? title];
    context.print(`Created ${cleanLine(parts.filter((part) => part !== undefined).join('  '))}`);
  },
};

const move: ShortCommand = {
  usage: 'banmen move <key> <status>',
  summary: 'Change the status ("done" completes the issue)',
  operations: ['issue-search', 'column-list', ...KINDS.map((kind) => `${kind}-status-set`)],
  writes: true,
  everySpace: true,
  async run(context) {
    const [key, status] = keyAndText(context, move);
    const issue = await issueOf(context, key);
    const columns = listOf(await context.call('column-list', { space_id: issue.spaceId }), 'columns');
    // 完了のステータスは名前を持たない（column-list の name が空）ので、done で指す
    const nameOf = (column: Record<string, unknown>) =>
      column.is_done === true ? 'done' : (textOf(column.name) ?? '');
    const wanted = status.trim().toLowerCase();
    const matches = columns.filter((item) => nameOf(item).toLowerCase() === wanted);
    // 同じ名前のステータスがあっても、done は完了に当てる。大文字と小文字だけが違う名前は、同じ書き方のものを選ぶ
    const column =
      matches.length > 1
        ? matches.find((item) => (wanted === 'done' ? item.is_done === true : nameOf(item) === status.trim()))
        : matches[0];
    if (column === undefined)
      throw usage(`no status "${status}" in this space (choose from ${columns.map(nameOf).join(', ')})`);
    if (typeof column.id !== 'string') throw new CliError('invalid_response', 'the statuses have an invalid shape');
    const body = await context.call(`${issue.kind}-status-set`, { ...refOf(issue), column_id: column.id });
    if (context.json) return context.printJson(body);
    context.print(`Moved ${labelOf(issue)}\nStatus: ${cleanLine(nameOf(column))}`);
  },
};

const done: ShortCommand = {
  usage: 'banmen done <key>',
  summary: 'Complete an issue',
  operations: ['issue-search', ...KINDS.map((kind) => `${kind}-complete`)],
  writes: true,
  everySpace: true,
  async run(context) {
    if (context.positional.length !== 1) throw usage(`usage: ${done.usage}`);
    const issue = await issueOf(context, context.positional[0]!);
    // サーバーは conflict としか言わないので、送る前に分かる形で止める
    if (issue.completed) throw usage(`${issue.key} is already done`);
    const body = await context.call(`${issue.kind}-complete`, refOf(issue));
    if (context.json) return context.printJson(body);
    context.print(`Done ${labelOf(issue)}\nUndo: banmen reopen ${issue.key}`);
  },
};

const reopen: ShortCommand = {
  usage: 'banmen reopen <key>',
  summary: 'Undo the completion of an issue',
  operations: ['issue-search', ...KINDS.map((kind) => `${kind}-reopen`)],
  writes: true,
  everySpace: true,
  async run(context) {
    if (context.positional.length !== 1) throw usage(`usage: ${reopen.usage}`);
    const issue = await issueOf(context, context.positional[0]!);
    if (!issue.completed) throw usage(`${issue.key} is not done`);
    const body = await context.call(`${issue.kind}-reopen`, refOf(issue));
    if (context.json) return context.printJson(body);
    context.print(`Reopened ${labelOf(issue)}`);
  },
};

const comment: ShortCommand = {
  usage: 'banmen comment <key> <text>',
  summary: 'Comment on a subtask',
  operations: ['issue-search', 'comment-create'],
  writes: true,
  everySpace: true,
  async run(context) {
    const [key, text] = keyAndText(context, comment);
    const issue = await issueOf(context, key);
    if (issue.kind !== 'subtask') throw usage('only subtasks have comments');
    const body = await context.call('comment-create', { ...refOf(issue), body_md: text });
    if (context.json) return context.printJson(body);
    context.print(`Commented on ${labelOf(issue)}`);
  },
};

// 1h30m、2h、45m を分にする。刻みと上限はサーバーが確かめる
function minutesOf(text: string): number {
  const match = DURATION.exec(text);
  if (!match) throw usage('give the time as 1h30m, 2h, or 45m');
  return Number(match[1] ?? 0) * 60 + Number(match[2] ?? 0);
}
const durationOf = (minutes: number) =>
  [[Math.floor(minutes / 60), 'h'] as const, [minutes % 60, 'm'] as const]
    .filter(([value]) => value > 0)
    .map(([value, unit]) => `${value}${unit}`)
    .join('') || '0m';

const log: ShortCommand = {
  usage: 'banmen log <key> <time> [--note <text>] [--on <date>]',
  summary: 'Log your work, as in banmen log MAIN-13 1h30m',
  operations: ['issue-search', 'work-log-add'],
  options: [
    ['--note <text>', 'Add a note'],
    ['--on <date>', 'Date of the work, such as 2027-01-31 (default: today)'],
  ],
  writes: true,
  everySpace: true,
  values: ['note', 'on'],
  async run(context) {
    if (context.positional.length !== 2) throw usage(`usage: ${log.usage}`);
    const [key, time] = context.positional as [string, string];
    const minutes = minutesOf(time);
    const note = context.values.get('note');
    const worked_on = dateValue(context, 'on') ?? dateOf(new Date());
    const issue = await issueOf(context, key);
    if (issue.kind === 'epic') throw usage('an epic has no work log');
    const body = await context.call('work-log-add', {
      ...refOf(issue),
      worked_on,
      minutes,
      ...(note === undefined ? {} : { note }),
    });
    if (context.json) return context.printJson(body);
    const total = typeof body.total_minutes === 'number' ? `\nTotal: ${durationOf(body.total_minutes)}` : '';
    context.print(`Logged ${durationOf(minutes)} on ${worked_on} for ${labelOf(issue)}${total}`);
  },
};

export const WRITE_COMMANDS = { new: create, move, done, reopen, comment, log };
