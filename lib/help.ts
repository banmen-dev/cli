// コマンドごとの使い方の文（banmen <コマンド> --help と banmen help <コマンド>）と、打ち間違いの案内。
// 短いコマンドの使い方は short.ts が持ち、ここには、ほかのコマンドの使い方と組み方を置く。
// 何も import しない（main.ts から Banmen の Workers のテストに入るため）

export type HelpEntry = readonly [name: string, description: string];
export type HelpPage = {
  summary: string;
  usage: readonly string[];
  options?: readonly HelpEntry[];
  // オプションの後に置く節（config の項目など）
  notes?: readonly string[];
};

export const HELP_OPTION: HelpEntry = ['-h, --help', 'Show this help'];
export const PROFILE_OPTION: HelpEntry = ['--profile <name>', 'Use this profile of the config file'];
export const TEAM_OPTION: HelpEntry = ['--team <slug>', 'Use this team instead of the default'];

const LONG_NAME = 24;

// 長い名前の説明は次の行に置く
function entriesText(entries: readonly HelpEntry[]): string {
  const width = Math.max(...entries.map(([name]) => name.length).filter((length) => length <= LONG_NAME));
  return entries
    .map(([name, description]) =>
      name.length > width
        ? `  ${name}\n  ${' '.repeat(width)}  ${description}`
        : `  ${name.padEnd(width)}  ${description}`,
    )
    .join('\n');
}

export function pageText({ summary, usage, options = [], notes = [] }: HelpPage): string {
  return [
    summary,
    `Usage: ${usage.join('\n       ')}`,
    `Options:\n${entriesText([...options, HELP_OPTION])}`,
    ...notes,
  ].join('\n\n');
}

const SPACE_ID_OPTION: HelpEntry = ['--space <id>', 'Use this space instead of the default'];

// main.ts の main と、banmen.ts が直に走らせる login、logout、update、uninstall、mcp の使い方
export const PAGES: Readonly<Record<string, HelpPage>> = {
  ops: {
    summary: 'Show the operations of the server and their schemas in JSON',
    usage: ['banmen ops [<operation>]'],
    options: [PROFILE_OPTION],
  },
  call: {
    summary: 'Call any operation of the server. The output is always JSON',
    usage: ['banmen call <operation> [<json>] [--<field> <value>]...'],
    options: [
      ['--<field> <value>', 'Set one field of the input (see: banmen ops <operation>)'],
      TEAM_OPTION,
      SPACE_ID_OPTION,
      PROFILE_OPTION,
    ],
    notes: ['Examples:\n  banmen call me\n  banmen call subtask-detail --subtask_id <id>'],
  },
  config: {
    summary: 'Show and change the config file',
    usage: [
      'banmen config show',
      'banmen config get <key>',
      'banmen config set <key> <value>',
      'banmen config set token < <file>',
      'banmen config unset <key>',
      'banmen config use <profile>',
    ],
    options: [['--profile <name>', 'Get, set, or unset in this profile']],
    notes: [
      `Keys:\n${entriesText([
        ['token', 'API token. It is read from standard input and never shown'],
        ['team', 'Default team (slug)'],
        ['space', 'Default space'],
        ['url', 'Server to connect to'],
      ])}`,
      'BANMEN_TOKEN, BANMEN_TEAM, BANMEN_SPACE, BANMEN_URL, and BANMEN_PROFILE\noverride the config file. These commands show and change only the file.',
    ],
  },
  login: {
    summary: 'Log in with your browser and save an API token to the config file',
    usage: ['banmen login'],
    options: [
      ['--no-browser', 'Show the page to open in any browser, and paste the code from it'],
      ['--profile <name>', 'Save the token to this profile, and create it if needed'],
      ['--json', 'Print the result as JSON'],
    ],
    notes: ['The token expires after 90 days. Run this again to get a new one.'],
  },
  logout: {
    summary: 'Revoke the token from banmen login and delete it from the config file',
    usage: ['banmen logout'],
    options: [PROFILE_OPTION, ['--json', 'Print the result as JSON']],
    notes: ['A token set with "banmen config set token" is only deleted here. It is not revoked.'],
  },
  update: {
    summary: 'Install the newest version of banmen',
    usage: ['banmen update'],
    options: [['--json', 'Print the result as JSON']],
  },
  uninstall: {
    summary: 'Delete banmen and its cache. The config file is kept',
    usage: ['banmen uninstall [--purge]'],
    options: [
      ['--purge', 'Also delete the config file, which can hold your API token'],
      ['--json', 'Print the result as JSON'],
    ],
  },
  mcp: {
    summary: 'Run the MCP server for AI tools on standard input and output',
    usage: ['banmen mcp'],
    options: [['--allow-write', 'Also offer the tools that write'], TEAM_OPTION, SPACE_ID_OPTION, PROFILE_OPTION],
    notes: ['Example:\n  claude mcp add banmen -- banmen mcp'],
  },
  version: { summary: 'Show the version of banmen', usage: ['banmen version', 'banmen --version'] },
  licenses: { summary: 'Show the licenses of the bundled software', usage: ['banmen licenses'] },
};

// 使い方を求めているか。-- の後と、値を取るオプションの直後の -h（--title -h など）は語として扱う。
// --help は値にならない（値は -- で始められない）ので、どこにあってもよい。flags は値を取らないオプション
export function wantsHelp(args: readonly string[], flags: readonly string[]): boolean {
  const end = args.indexOf('--');
  return (end === -1 ? args : args.slice(0, end)).some((arg, index) => {
    if (arg === '--help') return true;
    const before = args[index - 1] ?? '';
    return arg === '-h' && (!before.startsWith('--') || before.includes('=') || flags.includes(before.slice(2)));
  });
}

// 隣り合う字の入れ替えも1回と数える編集の距離
function distance(a: string, b: string): number {
  const rows = Array.from({ length: a.length + 1 }, (_, i) => Array.from({ length: b.length + 1 }, (_, j) => i || j));
  for (let i = 1; i <= a.length; i++)
    for (let j = 1; j <= b.length; j++) {
      const same = a[i - 1] === b[j - 1] ? 0 : 1;
      let best = Math.min(rows[i - 1]![j]! + 1, rows[i]![j - 1]! + 1, rows[i - 1]![j - 1]! + same);
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1])
        best = Math.min(best, rows[i - 2]![j - 2]! + 1);
      rows[i]![j] = best;
    }
  return rows[a.length]![b.length]!;
}

// 打ち間違いに近い名前。短い名前では1字、長い名前では2字の違いまで。打った語は出さない（トークンを渡されることがある）
export function closest(word: string, names: readonly string[]): string | undefined {
  if (word.length > 20) return undefined;
  return names
    .map((name) => ({ name, far: distance(word.toLowerCase(), name) }))
    .filter(({ name, far }) => far <= (name.length <= 4 ? 1 : 2) && far < word.length)
    .toSorted((a, b) => a.far - b.far)[0]?.name;
}
