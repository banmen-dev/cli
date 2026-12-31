// banmen のバージョン。package.json の version を JSON の import で読む（main.ts は node の組み込みを import できず、fs で読めないため）
import pkg from '../package.json' with { type: 'json' };

export const VERSION: string = pkg.version;
