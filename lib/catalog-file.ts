// 操作の一覧のキャッシュのストア。接続先とトークンの組ごとに1ファイル。消えても取り直すだけの、キャッシュの置き場所に置く
import type { CatalogStore } from './main.ts';
import { mkdir, readdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

// サーバーのバージョンが変われば banmen が消すので、期限は念のため。使わなくなったトークンのキャッシュを残さないためにも使う
export const CATALOG_MAX_AGE_MS = 24 * 60 * 60 * 1000;
const CLOCK_SKEW_MS = 60 * 1000;

const isMissing = (error: unknown) => (error as NodeJS.ErrnoException).code === 'ENOENT';

async function isExpired(path: string): Promise<boolean> {
  const age = Date.now() - (await stat(path)).mtimeMs;
  // 時計が戻って更新日時が先になったものも、いつのキャッシュか分からないので使わない。
  // 書いた直後の更新日時は Date.now() よりわずかに先になりうるので、少しのずれは許す
  return age < -CLOCK_SKEW_MS || age >= CATALOG_MAX_AGE_MS;
}

async function removeExpired(dir: string): Promise<void> {
  for (const name of await readdir(dir)) {
    const path = join(dir, name);
    try {
      if (await isExpired(path)) await rm(path, { force: true });
    } catch (error) {
      // 同時に動く別の banmen が先に消した
      if (!isMissing(error)) throw error;
    }
  }
}

export function fileCatalogStore(dir: string): CatalogStore {
  const pathOf = (key: string) => join(dir, `${key}.json`);
  return {
    async read(key) {
      try {
        if (await isExpired(pathOf(key))) return undefined;
        return await readFile(pathOf(key), 'utf8');
      } catch (error) {
        if (isMissing(error)) return undefined;
        throw error;
      }
    },
    // 同時に動く別の banmen に書きかけを読ませないよう、別の名前で書いてから置き換える
    async write(key, text) {
      await mkdir(dir, { recursive: true, mode: 0o700 });
      const temporary = join(dir, `${key}.${crypto.randomUUID()}.tmp`);
      try {
        await writeFile(temporary, text, { mode: 0o600 });
        await rename(temporary, pathOf(key));
      } catch (error) {
        await rm(temporary, { force: true });
        throw error;
      }
      await removeExpired(dir);
    },
    remove: (key) => rm(pathOf(key), { force: true }),
  };
}
