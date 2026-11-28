// リリースのワークフローが、push されたタグと package.json の version が同じかを確かめる。使い方: node scripts/check-tag.ts <タグ>
import { readFileSync } from 'node:fs';
import { releaseVersionOf } from './release-files.ts';

const pkg = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')) as { version: string };
const tag = process.argv[2];
if (process.argv.length !== 3 || !tag) throw new Error('使い方: node scripts/check-tag.ts <タグ>');
process.stdout.write(releaseVersionOf(tag, pkg.version) + '\n');
