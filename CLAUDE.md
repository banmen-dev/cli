# banmen

Banmen を操作する CLI（`banmen`）と MCP のサーバー（`banmen mcp`）。使い方と決まりは `README.md` に書く。

## コマンド

Node は `.node-version`、pnpm は `package.json` の `packageManager` のバージョンを使う。TypeScript はビルドせず Node で直に実行する。

- 依存の導入: `pnpm install`
- テスト: `pnpm test`（`node --test lib/*.test.ts scripts/*.test.ts`）。`BANMEN_BIN=<バイナリ>` を付けると、子プロセスで起動するテストがバイナリを起動する（`banmen licenses` のテストは、バイナリと同じ場所の `THIRD_PARTY_LICENSES.md` と出力を比べる）
- 型の検査: `pnpm check`
- lint と整形: `pnpm lint`、`pnpm format:check`、直すときは `pnpm format`
- 手元で動かす: `pnpm -s banmen <コマンド>` か `node banmen.ts <コマンド>`
- 単体バイナリ: `pnpm build`（Bun は `.bun-version` のバージョン。`dist/` に Release の7つの資産を作る。`--host` は PATH の `bun` を含む `dist/banmen` だけを作る。作り直しの手順は README の「ライセンス」）

## リリース

出すのは、人が GitHub の Releases の画面で下書きを publish する操作だけ。タグは publish のときに GitHub が打つ。

1. PR をマージすると、`.github/workflows/release.yml` が次のバージョンを決め、4つの対象のバイナリを作り、対象の OS のランナーでテストと `install.sh` を通してから、7つの資産（バイナリ4、`install.sh`、`THIRD_PARTY_LICENSES.md`、`checksums.txt`）を載せた下書きの Release に置き換える
2. 人が [Releases](https://github.com/banmen-dev/cli/releases) で `v<バージョン>` の下書きを開き、ノートを確かめて publish する。`install.sh` の利用者にすぐ届く

バージョンとノート

- 次のバージョンは、前の Release から後にマージした PR のタイトルの種別で決まる（`.github/release-drafter.yml`）。`feat:` があれば minor、無ければ patch。`feat!:` も 0.x のあいだは minor。1.0.0 からの非互換の変更は、人が PR に `release:breaking` のラベルを付けて major にする
- `package.json` の `version` は `0.0.0-dev` のまま変えない。ワークフローが作る前に次のバージョンを書く（`scripts/set-version.ts`。コミットはしない）
- 下書きのノートを手で直しても、次のマージで作り直される。直すのは publish の直前にする

気を付けること

- 公開した Release は変えられず、資産も後から足せない（リポジトリの immutable releases）。消しても同じタグは使い直せない。Release の画面の「Draft a new release」とタグの手での push は使わない。資産の無い Release が `releases/latest` になり、`install.sh` と `banmen update` が失敗する
- 「準備中（publish しない）」の下書きは、資産を載せている途中のもの。間違えて publish しても、バージョンのタグは使われず、`releases/latest` も動かない。前の下書きは、新しい下書きがそろうまで publish できる
- テストか `install.sh` の確かめが落ちると、新しい下書きはできず、前の下書きが前のコミットと資産のまま残る。どこまでの変更が入った下書きかは、ノートに並ぶ PR で分かる。落ちたジョブは Actions から走らせ直す
- ワークフローの途中で前の下書きを publish すると、同じバージョンは使えないので draft のジョブが落ちる。全部のジョブを走らせ直すと、次のバージョンで作り直す
- プレリリース（`v0.7.0-rc.0` など）は、Actions の release を main で手で走らせ、`prerelease` を選ぶ。できた下書きを publish する。`releases/latest` には出ない

## 守ること

- `main` に直接コミットも push もしない。変更は PR を通し、CI を通す
- 出力、終了コード、URL とトークンの扱いを変えるときは、同じ PR で `README.md` も直す
- `package.json` の `exports` に出す4つ（`lib/login.ts`、`lib/main.ts`、`lib/mcp-server.ts`、`lib/mcp-tools.ts`）と、そこから取り込む `lib/help.ts`、`lib/short.ts`、`lib/short-write.ts`、`lib/view.ts` は、Banmen のサーバーのテストが Workers の実行環境から引くので、node の組み込みを直に import しない。MCP の SDK を import するのは `lib/mcp-server.ts` だけ
- 短いコマンド（`lib/short.ts`、書くものは `lib/short-write.ts`）は、呼ぶ操作の名前と応答の項目を持つ。`--json` は操作の応答をそのまま出し、形を作り替えない。サーバーから来た文を端末に出すときは `lib/view.ts` を通す（制御文字を取り除く）
- コマンドとオプションを足すときは `--help` の文も直す（短いコマンドは `ShortCommand` の `options`、ほかは `lib/help.ts` の `PAGES`）
- 端末に新しくファイルを置くときは、`banmen uninstall` でも消す（キャッシュは `banmen.ts` の `caches` に足す）。トークンの入った設定は `--purge` のときだけ消す
- `banmen login` の `127.0.0.1` の待ち受けは、`state` が自分の依頼と同じ返事だけを受ける。ログインで得たトークンには設定に `login` の印（出したサーバーの URL とトークンのハッシュの先頭を含む）を付け、`banmen logout` は印のあるトークンだけをサーバーで取り消す。`token` を書き換えるコードは、印も消すか書き直す
- どの出力にもトークン、ログインのコード、設定の中身を出さない。誤りの message に URL やトークンを入れない
- 配布済みの `banmen update`（0.8.0 までは `bop update`）は、`releases/latest` の転送先（`/releases/tag/v<バージョン>`）でバージョンを知り、そのバージョンの `install.sh` を `sh -c` で走らせる。渡すのは `BANMEN_INSTALL_DIR` と `BANMEN_VERSION` だけ（0.8.0 までは `BOP_INSTALL_DIR` と `BOP_VERSION`）。0.8.0 までのバージョンは、終わった後に同じ場所の `bop` の `--version` を読む。タグの形、資産の `install.sh` の名前、この環境変数の意味、`bop` を `banmen` へのリンクに替えること、失敗したら前の `banmen` を残すことを変えると、古い `banmen` が更新できなくなる
- バージョンは `package.json` の `version` の1か所から読む（`lib/version.ts` が JSON の import で読む）。値はリリースのワークフローだけが書き、PR では変えない。`banmen update` の「もう最新」のテストは、正式なバージョンが書いてあるときだけ走る（リリースのワークフロー）
- PR のタイトルは `feat:`、`fix:`、`docs:`、`refactor:`、`chore:`、`test:`、`ci:` のどれかで始める。次のバージョンとノートの分類が決まる
- 例のデータはすべて架空にし、実在の名前を混ぜない
