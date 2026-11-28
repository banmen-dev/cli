# bop

`bop` は、[Banmen](https://banmen.ucan-lab.workers.dev) を API トークンで操作するコマンドラインのクライアント。
操作の定義は持たず、呼ぶたびにサーバーの `operation-list` で一覧を取り、その JSON Schema から入力を作る。
`bop mcp` を使うと、手元の AI（Claude Code など）が Banmen の操作を MCP の道具として呼べる。

## 入れ方

Node 26 以上と pnpm が要る（版は `.node-version` と `package.json` の `packageManager`）。`bop.ts` は TypeScript のまま Node で動かすので、PATH で先に見つかる `node` が 26 以上であること。

```bash
git clone https://github.com/banmen-dev/cli.git
cd cli
pnpm install
mkdir -p ~/.local/bin
ln -sf "$PWD/bop.ts" ~/.local/bin/bop   # PATH の通ったディレクトリに置く（-f で前のリンクを置き換える）
bop --version
```

`~/.local/bin` が PATH に無ければ（macOS の既定には無い）、PATH の通った別のディレクトリにリンクを置くか、シェルの設定で PATH に足す。
リンクを置かないなら、`bop` の代わりに `node <clone した場所>/bop.ts` と打つ。clone した場所を動かしたり消したりすると、リンクは切れる。

## 設定

API トークンは Banmen の画面で作る。トークンの持ち主が画面で今の版の規約に同意するまで、`me` と `consent-status` 以外の呼び出しは 403 の `terms_required` になる。

```bash
printf '%s\n' '<API トークン>' | bop config set token   # トークンは標準入力から読む（引数では受けない）
bop config set org <組織の slug>                         # 既定の組織
bop config set workspace <ワークスペースの ID>           # 既定のワークスペース
bop config show                                          # トークンを伏せて設定を出す
```

- 接続先: URL を設定しなければ本番（`https://banmen.ucan-lab.workers.dev`）へつなぐ。別のサーバーへ向けるときは `bop config set url <URL>` で設定する
- 接続先の名前: `--profile <名前>` で接続先を分けて設定でき、`bop config use <名前>` で既定を選ぶ。`__proto__`、`constructor`、`prototype` は名前にできない。`--profile`、`BANMEN_PROFILE`、設定の既定で名指しした接続先が無ければ使い方の誤り（環境変数の `BANMEN_URL` と `BANMEN_TOKEN` の組があっても同じ。名指しの無い既定の `main` だけは無くてよい）
- 保存先: `$XDG_CONFIG_HOME/banmen/config.json`（未設定、空、相対パスなら `~/.config/banmen/config.json`）。書くときの権限は本人だけが読める 0600
- 環境変数: `BANMEN_URL`、`BANMEN_TOKEN`、`BANMEN_ORG`、`BANMEN_WORKSPACE`、`BANMEN_PROFILE` が設定に勝ち、`--profile` が `BANMEN_PROFILE` に勝つ。環境変数も設定も、空の値は未設定と同じ
- URL とトークンの組: URL とトークンは同じ出どころから取る。`BANMEN_URL` と `BANMEN_TOKEN` の組は、選んだ接続先に勝つ。`BANMEN_URL` だけのときと、選んだ接続先が `url` か `token` を持つのに `BANMEN_TOKEN` だけを足したときは使い方の誤り（明示した別のサーバーへトークンを送らず、読み取りのトークンの接続先を選んだつもりで別のトークンを使わないため）。URL をどこにも設定しなければ、トークンは本番へ送る。設定にトークンを置いたまま別のトークンで本番を呼ぶなら、`BANMEN_URL` にも本番の URL を明示する
- 組織とワークスペース: `BANMEN_URL` と `BANMEN_TOKEN` の組で別のサーバーへ向けても、`org` と `workspace` は `--org`・`--workspace`、`BANMEN_ORG`・`BANMEN_WORKSPACE`、選んだ接続先の設定の順に取る
- URL の形: `https:` か、ループバック（`localhost`、`127.0.0.1`、`[::1]`）への `http:` だけ。認証情報、問い合わせ（`?`）、断片（`#`）を含む URL は使えない（パスは含めてよく、その下に `/api` を足す）。リダイレクトは追わず、応答を待つのは 30 秒まで

## 使い方

### ops

```bash
bop ops                # 呼べる操作の一覧
bop ops <操作名>       # 説明と、入力と出力の JSON Schema
```

一覧はトークンで絞る。読み取りのトークンで書き込みの操作を呼ぶと、無い操作と同じく使い方の誤りになる。
サーバーが後から足した、この版の bop が知らない範囲（scope）の操作は一覧から外し、残りを使えるようにする。外した操作を呼ぶのも、無い操作と同じ使い方の誤り。使うには bop を新しい版にする。

### call

```bash
bop call <操作名> [JSON] [--<項目> <値>]... [--org <slug>] [--workspace <ID>] [--profile <名前>]
bop call me
bop call task-get --task_id <ID>
```

- `--org` と `--workspace` で既定を上書きする。`workspace_id` は入力に無いときだけ補う
- 引数の型は、項目の Schema の `type`、`const`、`enum`、`anyOf`、`oneOf` を辿って決める（null を許す項目は `null` で null）。数は10進の書き方だけを受け、整数は安全な範囲に限る。変えられない値は、string を許す項目なら文字列のまま送り、許さなければ使い方の誤り
- `allOf` と `$ref` は辿らないので、その項目は JSON で渡す。同じ `--<項目>` を2回渡すのも使い方の誤り

### 出力と終了コード

| 結果 | 出力 | 終了コード |
| --- | --- | --- |
| 成功 | 標準出力に JSON | 0 |
| API のエラー、応答の形が不正（`invalid_response`） | 標準エラーに `{"status", "error"}` | 1 |
| 使い方の誤り（サーバーへ送る前の誤り） | 標準エラーに `{"error": {"code": "usage", …}}` | 2 |
| つながらない（`connection_failed`） | 標準エラーに `{"error": {"code": "connection_failed", …}}` | 3 |

どの出力にもトークンと設定の中身を出さない。

### mcp

`bop mcp` は stdio の MCP サーバー。`--profile`、`--org`、`--workspace` と環境変数、設定ファイルは `bop call` と同じ意味で、同じ順に接続先を決める。

```bash
claude mcp add banmen -- bop mcp
claude mcp add banmen-aoba -- bop mcp --org aoba                       # 組織ごとに登録を分ける
claude mcp add banmen-write -- bop mcp --profile <書き込みの接続先> --allow-write
```

- 道具: 名前は操作の `name`、説明は `description`、入力は `input_schema`。`tools/list` のたびに `operation-list` を取るので、サーバーに操作が増えると道具も増える
- 権限: 既定では読み取りの操作だけを道具に出す。書き込みの道具は、`--allow-write` を付け、かつ書き込みのトークンのときだけ出る。`--allow-write` は道具の見せ方を決めるだけで、境界ではない。書き込みを確実に防ぐのは読み取りのトークン
- 書き込みの道具を、Claude Code の許可（`permissions.allow`）に常には入れない。AI が読んだタスクの本文などの指示に従って、書き込みの道具を呼びかねない
- 組織: トークンはアカウントのすべての組織に効く。組織を確実に分けるにはトークンを分ける
- 環境変数: `BANMEN_URL` と `BANMEN_TOKEN` の組は `--profile` を明示しても設定に勝つ。Claude Code は起動したシェルの環境変数を道具のサーバーに引き継ぐので、読み取りだけで使うなら、書き込みのトークンの組を `export` したまま Claude Code を起動しない。`BANMEN_TOKEN` だけが残っていて、`--profile` の接続先が `url` か `token` を持つと、`bop mcp` は起動の誤りで終わる
- 標準出力は MCP のプロトコル専用。接続先の誤りは標準エラーに JSON を出して終了コード 2 で終わる

## 開発

```bash
pnpm install
pnpm test           # node --test
pnpm check          # 型の検査
pnpm lint
pnpm format:check   # 直すときは pnpm format
```

手元の Banmen のサーバーで試すときは、`BANMEN_URL` と `BANMEN_TOKEN` をそのサーバーとトークンに向ける。

```bash
BANMEN_URL=http://localhost:5173 BANMEN_TOKEN=<手元のトークン> BANMEN_ORG=<組織> pnpm -s bop ops
```

`package.json` の `exports` は `lib/main.ts`、`lib/mcp-server.ts`、`lib/mcp-tools.ts` を出す。Banmen のサーバーのテストが、この CLI をタグで固定して引き、Workers の実行環境から本物の API の fetch を渡して呼ぶ（CLI と API の食い違いを見つけるため）。そのため、この3つは node の組み込みを直に import しない。

## ライセンス

MIT
