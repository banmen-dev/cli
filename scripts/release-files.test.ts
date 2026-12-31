import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { describe, test } from 'node:test';
import { checksumsOf, COMPILE_FLAGS, packageRootsOf, TARGETS, thirdPartyNotice, withVersion } from './release-files.ts';

describe('packageRootsOf', () => {
  test('pnpm の置き方と scope 付きの名前から、パッケージの根を重ねずに出し、自分のソースは含めない', () => {
    const roots = packageRootsOf([
      'banmen.ts',
      'lib/main.ts',
      'node_modules/.pnpm/zod@3.25.76/node_modules/zod/v3/types.js',
      'node_modules/.pnpm/zod@3.25.76/node_modules/zod/index.js',
      'node_modules/.pnpm/@modelcontextprotocol+sdk@1.32.2/node_modules/@modelcontextprotocol/sdk/dist/esm/server/index.js',
      'node_modules/ajv/dist/ajv.js',
    ]);
    assert.deepEqual(roots, [
      'node_modules/.pnpm/@modelcontextprotocol+sdk@1.32.2/node_modules/@modelcontextprotocol/sdk',
      'node_modules/.pnpm/zod@3.25.76/node_modules/zod',
      'node_modules/ajv',
    ]);
  });

  test('入れ子の node_modules は、内側のパッケージを別に数える', () => {
    assert.deepEqual(packageRootsOf(['node_modules/a/node_modules/b/index.js', 'node_modules/a/index.js']), [
      'node_modules/a',
      'node_modules/a/node_modules/b',
    ]);
  });
});

describe('thirdPartyNotice', () => {
  test('banmen、Bun のバージョンと出典、パッケージを名前の順に、ライセンス文ごと並べる', () => {
    const text = thirdPartyNotice({
      cliLicense: 'MIT License banmen\n',
      cliVersion: '0.2.1',
      bunVersion: '1.3.11',
      bunLicense: 'Bun itself is MIT-licensed.\n\n## JavaScriptCore\n\n本文\n',
      packages: [
        { name: 'zod', version: '3.25.76', license: 'MIT', text: 'zod の文' },
        { name: 'ajv', version: '8.17.1', license: 'MIT', text: 'ajv の文' },
      ],
    });
    assert.ok(text.includes('## Bun 1.3.11'));
    assert.ok(text.includes('https://github.com/oven-sh/bun/blob/bun-v1.3.11/LICENSE.md'));
    for (const part of ['MIT License banmen', 'Bun itself is MIT-licensed.', 'ajv の文', 'zod の文'])
      assert.ok(text.includes(part));
    assert.ok(text.indexOf('## ajv@8.17.1（MIT）') < text.indexOf('## zod@3.25.76（MIT）'));
    assert.ok(text.endsWith('\n'));
    // 写した文の見出しは各節の下に下げる
    assert.ok(text.includes('\n#### JavaScriptCore\n'));
    assert.ok(!/^## JavaScriptCore$/m.test(text));
  });

  test('LGPL の部分を差し替えて作り直す案内に、banmen と Bun のソースのバージョンつきの入手先、WebKit の指定の場所、手順、コンパイルのフラグを書く', () => {
    const text = thirdPartyNotice({
      cliLicense: 'MIT License banmen\n',
      cliVersion: '0.2.1',
      bunVersion: '1.3.11',
      bunLicense: 'Bun itself is MIT-licensed.\n',
      packages: [],
    });
    assert.ok(text.includes('## JavaScriptCore と WebKit を差し替えて作り直す'));
    for (const part of [
      'https://github.com/banmen-dev/cli/tree/v0.2.1',
      'https://github.com/oven-sh/bun/tree/bun-v1.3.11',
      'https://github.com/oven-sh/WebKit',
      '`cmake/tools/SetupWebKit.cmake` の `WEBKIT_VERSION`',
      '`.bun-version`（1.3.11）',
      'node scripts/set-version.ts 0.2.1',
      'node scripts/build.ts --host',
      COMPILE_FLAGS.join(' '),
    ])
      assert.ok(text.includes(part), part);
    // 案内は Bun の LICENSE.md より前に置き、利用者が先に読める
    assert.ok(text.indexOf('## JavaScriptCore と WebKit を差し替えて作り直す') < text.indexOf('## banmen\n'));
  });
});

describe('checksumsOf', () => {
  test('sha256sum と同じ形で名前の順に並べる', () => {
    const b = new TextEncoder().encode('b');
    const a = new TextEncoder().encode('a');
    const hex = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex');
    assert.equal(
      checksumsOf([
        { name: 'banmen-linux-x64', bytes: b },
        { name: 'banmen-darwin-arm64', bytes: a },
      ]),
      `${hex(a)}  banmen-darwin-arm64\n${hex(b)}  banmen-linux-x64\n`,
    );
  });
});

describe('withVersion', () => {
  const source = readFileSync(new URL('../package.json', import.meta.url), 'utf8');

  test('version だけを替え、ほかの欄と順は残す', () => {
    for (const version of ['0.7.0', '0.7.0-rc.1']) {
      const replaced = withVersion(source, version);
      assert.deepEqual(JSON.parse(replaced), { ...(JSON.parse(source) as object), version });
      assert.deepEqual(Object.keys(JSON.parse(replaced) as object), Object.keys(JSON.parse(source) as object));
      assert.ok(replaced.endsWith('}\n'));
    }
  });

  test('バージョンの形でないものは断る', () => {
    for (const version of ['', 'v0.7.0', '0.7', '0.7.0-', '0.7.0 ', '0.7.0"', 'latest'])
      assert.throws(() => withVersion(source, version), /版の形/);
  });
});

describe('作り方の決まり', () => {
  test('対象は macOS と Linux の x64 と arm64 の4つで、資産名は install.sh の判定と同じ形', () => {
    assert.deepEqual(
      TARGETS.map((target) => target.asset),
      ['banmen-darwin-arm64', 'banmen-darwin-x64', 'banmen-linux-x64', 'banmen-linux-arm64'],
    );
    const install = readFileSync(new URL('../install.sh', import.meta.url), 'utf8');
    assert.ok(install.includes('asset="banmen-${os}-${arch}"'));
  });

  test('実行した場所の dotenv 形式のファイルと bunfig.toml を読まない指定を付ける', () => {
    assert.ok(COMPILE_FLAGS.includes('--no-compile-autoload-dotenv'));
    assert.ok(COMPILE_FLAGS.includes('--no-compile-autoload-bunfig'));
  });

  test('同梱する Bun のライセンス文は .bun-version のバージョンのものがある', () => {
    const version = readFileSync(new URL('../.bun-version', import.meta.url), 'utf8').trim();
    assert.match(version, /^\d+\.\d+\.\d+$/);
    const license = readFileSync(new URL(`../licenses/bun-v${version}.md`, import.meta.url), 'utf8');
    assert.ok(license.startsWith('Bun itself is MIT-licensed.'));
  });
});
