# bop

Banmen を API トークンで操作する CLI（`bop`）と MCP のサーバー（`bop mcp`）。使い方と決まりは `README.md` に書く。

## コマンド

Node は `.node-version`、pnpm は `package.json` の `packageManager` の版を使う。TypeScript はビルドせず Node で直に実行する。

- 依存の導入: `pnpm install`
- テスト: `pnpm test`（`node --test lib/*.test.ts scripts/*.test.ts`）。`BOP_BIN=<バイナリ>` を付けると、子プロセスで起動するテストがバイナリを起動する（`bop licenses` のテストは、バイナリと同じ場所の `THIRD_PARTY_LICENSES.md` と出力を比べる）
- 型の検査: `pnpm check`
- lint と整形: `pnpm lint`、`pnpm format:check`、直すときは `pnpm format`
- 手元で動かす: `pnpm -s bop <コマンド>` か `node bop.ts <コマンド>`
- 単体バイナリ: `pnpm build`（Bun は `.bun-version` の版。`dist/` に Release の7つの資産を作る。`--host` は PATH の `bun` を含む `dist/bop` だけを作る。作り直しの手順は README の「ライセンス」）

## リリース

`.github/workflows/release.yml` が、`v*` のタグの push で4つの対象のバイナリを作り、対象の OS のランナーでテストと `install.sh` を通してから、Release に7つの資産（バイナリ4、`install.sh`、`THIRD_PARTY_LICENSES.md`、`checksums.txt`）を置く。PR でも作って確かめるところまで走る。

1. `package.json` の `version` を上げる PR を出してマージする
2. 人の確認を取ってから、マージした `main` の先頭に `v<版>` のタグを打って push する（Release の公開は外向きの操作で、`install.sh` の利用者にすぐ届く）。版に `-` を含むタグ（`v0.2.0-rc.1`）はプレリリースになり、`releases/latest` には出ない
3. ワークフローの成功と、Release の7つの資産を確かめる。タグと `version` が違うと build のジョブで止まる

## 守ること

- `main` に直接コミットも push もしない。変更は PR を通し、CI を通す
- 出力、終了コード、URL とトークンの扱いを変えるときは、同じ PR で `README.md` も直す
- `package.json` の `exports` に出す3つ（`lib/main.ts`、`lib/mcp-server.ts`、`lib/mcp-tools.ts`）は Banmen のサーバーのテストが Workers の実行環境から引くので、node の組み込みを直に import しない。MCP の SDK を import するのは `lib/mcp-server.ts` だけ
- どの出力にもトークンと設定の中身を出さない。誤りの message に URL やトークンを入れない
- 配布済みの `bop update` は、`releases/latest` の転送先（`/releases/tag/v<版>`）で版を知り、その版の `install.sh` を `sh -c` で走らせる。渡すのは `BOP_INSTALL_DIR` と `BOP_VERSION` だけ。タグの形、資産の `install.sh` の名前、この2つの環境変数の意味、失敗したら前の `bop` を残すことを変えると、古い `bop` が更新できなくなる
- 版は `package.json` の `version` の1か所に置く（`lib/version.ts` が JSON の import で読む）。上げたら `v<版>` のタグを打つ
- 例のデータはすべて架空にし、実在の名前を混ぜない
