# bop

Banmen を API トークンで操作する CLI（`bop`）と MCP のサーバー（`bop mcp`）。使い方と決まりは `README.md` に書く。

## コマンド

Node は `.node-version`、pnpm は `package.json` の `packageManager` の版を使う。TypeScript はビルドせず Node で直に実行する。

- 依存の導入: `pnpm install`
- テスト: `pnpm test`（`node --test lib/*.test.ts`）
- 型の検査: `pnpm check`
- lint と整形: `pnpm lint`、`pnpm format:check`、直すときは `pnpm format`
- 手元で動かす: `pnpm -s bop <コマンド>` か `node bop.ts <コマンド>`

## 守ること

- `main` に直接コミットも push もしない。変更は PR を通し、CI を通す
- 出力、終了コード、URL とトークンの扱いを変えるときは、同じ PR で `README.md` も直す
- `package.json` の `exports` に出す3つ（`lib/main.ts`、`lib/mcp-server.ts`、`lib/mcp-tools.ts`）は Banmen のサーバーのテストが Workers の実行環境から引くので、node の組み込みを直に import しない。MCP の SDK を import するのは `lib/mcp-server.ts` だけ
- どの出力にもトークンと設定の中身を出さない。誤りの message に URL やトークンを入れない
- 版は `package.json` の `version` の1か所に置く（`lib/version.ts` が JSON の import で読む）。上げたら `v<版>` のタグを打つ
- 例のデータはすべて架空にし、実在の名前を混ぜない
