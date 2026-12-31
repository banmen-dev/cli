// リリースのワークフローが、次の Release のバージョンを package.json に書く（コミットはしない）。使い方: node scripts/set-version.ts <バージョン>
import { readFileSync, writeFileSync } from 'node:fs';
import { withVersion } from './release-files.ts';

const file = new URL('../package.json', import.meta.url);
const version = process.argv[2];
if (process.argv.length !== 3 || !version) throw new Error('使い方: node scripts/set-version.ts <版>');
writeFileSync(file, withVersion(readFileSync(file, 'utf8'), version));
