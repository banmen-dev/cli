# banmen

`banmen` は、[Banmen](https://banmen.ucan-lab.workers.dev) を操作するコマンドラインのクライアント。`banmen login` でブラウザから許可すると使い始められる。

- よく使う操作には `banmen today` のような短いコマンドがあり、結果を表や文で読める（「短いコマンド」）
- ほかの操作は `banmen call` で呼ぶ。`banmen call` は操作の定義を持たない。サーバーの `operation-list` で操作の一覧を取り、その JSON Schema から入力を作る。取った一覧はキャッシュする（「操作の一覧のキャッシュ」）
- `banmen mcp` を使うと、手元の AI（Claude Code など）が Banmen の操作を MCP のツールとして呼べる

0.8.0 までのコマンド名は `bop`。すでに入れている人は「bop から移る」を読む。

## 入れ方

macOS と Linux（x64、arm64）のターミナルで次の1行を実行する。Node は要らない。

```bash
curl -fsSL https://github.com/banmen-dev/cli/releases/latest/download/install.sh | sh
banmen login
```

`install.sh` の動き

- OS と CPU に合う単体バイナリを [Releases](https://github.com/banmen-dev/cli/releases) からダウンロードし、`checksums.txt` の SHA-256 と合うときだけ `~/.local/bin/banmen` に置く。`sudo` は使わない
- SHA-256 が合わないときと、対応しない OS や CPU のときは、何も置かずに 0 以外で終わる
- 新しいバイナリがその端末で起動できないとき（musl、`noexec` の置き場所など）は、前の `banmen` を残して 0 以外で終わる
- `~/.local/bin` が PATH に無ければ（macOS の既定には無い）、シェルの設定に足す1行を表示する

置き場所とバージョンの指定

- 置き場所は `BANMEN_INSTALL_DIR`、バージョンは `BANMEN_VERSION`（例 `0.9.0`）で変えられる。`curl … | BANMEN_VERSION=0.9.0 sh` のように `sh` の側に付ける
- プレリリース（`v0.9.0-rc.1` など）は `releases/latest` に出ない。入れるときはそのバージョンの `install.sh` を指定する: `curl -fsSL https://github.com/banmen-dev/cli/releases/download/v0.9.0-rc.1/install.sh | BANMEN_VERSION=0.9.0-rc.1 sh`

対応する環境

- Linux のバイナリは glibc の上で動く（Alpine などの musl では動かない）
- Windows では WSL の中で上の1行を実行し、Linux 版を使う
- バイナリをブラウザでダウンロードすると、公証していないため macOS の Gatekeeper が止める。`install.sh` で入れる

バージョンとライセンスの表示（どちらもトークンと設定を読まず、何も送らない）

- `banmen version`、`banmen --version`、`banmen -v`、`banmen -V` は、どれもバージョンを1行で出す
- `banmen licenses` は、同梱したソフトウェア（Bun と npm のパッケージ）のライセンス表記を出す（下の「ライセンス」）

### 更新と削除

- 更新: `banmen update` を実行する（下の「update」）
- 削除: `banmen uninstall` を実行する（下の「uninstall」）

### bop から移る

コマンド名は 0.8.0 まで `bop`（Banmen OPerate の略）だった。`bop update` か「入れ方」の1行で新しいバージョンにすると、同じ場所に `banmen` が入る。0.5.0 以前の `bop` には `update` が無いので、「入れ方」の1行を実行する。

- 設定、トークン、キャッシュの置き場所は前から `~/.config/banmen` と `~/.cache/banmen` で、そのまま使える
- 同じ場所の `bop` は `banmen` へのリンクに替わる。`bop` と打っても、スクリプトや `bop mcp` の登録から呼んでも、同じように動く。リンクが要らなければ `rm ~/.local/bin/bop` で消してよい
- ターミナルで `bop` と打ったときは、結果の後に、名前が変わったことを標準エラーへ1行出す。パイプ、スクリプト、CI、`bop mcp`、`bop uninstall` では出さない
- 新しく入れる人には `bop` を置かない。`install.sh` は、同じ名前の別のツールの `bop` には触れない
- 環境変数 `BOP_INSTALL_DIR`、`BOP_VERSION`、`BOP_DOWNLOAD_URL`、`BOP_NO_UPDATE_CHECK` も読む。`BANMEN_` で始まる名前もあれば、そちらを優先する
- 0.8.0 以前に戻すときはそのバージョンの `install.sh` を指定する: `curl -fsSL https://github.com/banmen-dev/cli/releases/download/v0.8.0/install.sh | BOP_VERSION=0.8.0 sh`（`bop` という名前で入り、`banmen` は残る）

### 新しいバージョンのお知らせ

新しいバージョンが出ていれば、コマンドの結果の後に標準エラーへ1行出す。対象は、`banmen today`、`banmen list`、`banmen search`、`banmen show` などの短いコマンド（`banmen help` を除く）と、`banmen ops`、`banmen call`。

```
A new version of banmen is available: 0.9.0 -> 0.10.0. Run "banmen update" to install it.
```

- 出すのは、標準出力と標準エラーがどちらもターミナルで、`install.sh` で入れた単体バイナリのときだけ。パイプ、スクリプト、CI（環境変数 `CI`）、`banmen mcp`、ほかのコマンドでは、確認も表示もしない。標準出力の JSON と終了コードは変わらない
- 確認する先は GitHub（`https://github.com/banmen-dev/cli/releases/latest`）で、多くても24時間に1回。Banmen のサーバーには問い合わせない
- リクエストに `banmen` が付けるのは `User-Agent: banmen` だけ。トークン、設定、使っているバージョンは送らない
- コマンドと並行して確認し、コマンドの開始から3秒で諦める。つながらなくても何も出さず、次に確認するのは24時間後
- 確認した日時は `$XDG_CACHE_HOME/banmen/update-check`（既定は `~/.cache/banmen/update-check`）の更新日時で記録する。書けないときは確認しない
- 止めるには環境変数 `BANMEN_NO_UPDATE_CHECK=1` を付ける（空、`0`、`false` は付いていないのと同じ）

### ソースから動かす

Node 26 以上と pnpm が要る（バージョンは `.node-version` と `package.json` の `packageManager`）。`banmen.ts` は TypeScript のまま Node で動かすので、PATH で先に見つかる `node` が 26 以上であること。

```bash
git clone https://github.com/banmen-dev/cli.git
cd cli
pnpm install
node banmen.ts --version
```

## 設定

トークンは、`banmen login` で受け取る（下の「ログイン」）。Banmen の画面で作った API トークンを貼ることもできる。トークンの持ち主が画面で現在の規約に同意するまで、`me` と `consent-status` 以外の呼び出しは 403 の `terms_required` になる。

```bash
printf '%s\n' '<API トークン>' | banmen config set token   # トークンは標準入力から読む（引数では受けない）
banmen config set team <チームの slug>                         # 既定のチーム
banmen config set space <スペースの ID>           # 既定のスペース
banmen config show                                          # トークンを伏せて設定を出す（banmen config list も同じ）
banmen config get team                                      # 1つの項目を出す
banmen config unset space                                   # 1つの項目を消す
```

### ログイン

```bash
banmen login                # ブラウザで許可し、トークンを設定に保存する
banmen login --no-browser   # 出てきた URL を好きなブラウザで開き、画面のコードを貼る
banmen logout               # トークンをサーバーで取り消し、設定から消す
```

```
$ banmen login
Opening your browser to log in to Banmen.
If it does not open, visit: https://banmen.ucan-lab.workers.dev/connect/cli#...
Waiting for approval...
Logged in (profile main, read-only, expires 2027-03-31)
```

`banmen login`

- 開いた画面で、トークンの名前と範囲（読み取りか書き込み）を選んで許可する。受け取るのは画面で作るものと同じ API トークンで、Banmen の「AI・API 連携」の一覧に出る
- 期限は90日。自動では延びないので、切れたらもう一度 `banmen login` を実行する
- ログインし直すと、前に `banmen login` で得たトークンは取り消す。貼り付けたトークンは取り消さず、有効なままだと知らせる
- `--profile <名前>` の接続先に保存する。無ければ作る。ほかのサーバーへログインするときは、先に `banmen config set url <URL>` で接続先を決める
- 許可は `127.0.0.1` で10分まで待つ。SSH でつないでいるときは、手元のブラウザから届かないので、自分で `--no-browser` の形にする。WSL などでブラウザから戻れないときも `--no-browser` を使う
- `BANMEN_URL` か `BANMEN_TOKEN` があると、保存したトークンより優先されるので、ブラウザを開く前に使い方のエラー（2）で止まる

`banmen logout`

- `banmen login` で得たトークンを取り消してから、設定から消す。つながらないときは、設定を残して止まる
- 取り消しの送り先は、トークンを出したサーバー。後から接続先の URL を変えていても、新しい接続先へは送らない
- 貼り付けたトークンは設定から消すだけで、無効にならない。無効にするには Banmen の画面で操作する
- トークンが無くても成功にする

どちらも結果を文で出し、`--json` を付けると JSON で出す（ログインは `profile`、`url`、`scope`、`expires_at`、ログアウトは `profile`、`logged_out`、`revoked`）。経過の案内は標準エラーに出す。

`banmen mcp` で使うとき

- 書き込みのツールを使うには、許可の画面で「書き込み」を選び、`--allow-write` を付けて起動する
- 動いている `banmen mcp` は前のトークンのまま。ログインし直したら、AI のツールで `banmen mcp` を起動し直す

### 接続先と保存先

接続先

- URL を設定しなければ本番（`https://banmen.ucan-lab.workers.dev`）へつなぐ。別のサーバーへつなぐときは `banmen config set url <URL>` で設定する
- `--profile <名前>` で、接続先ごとに設定を分けられる。既定の接続先は `banmen config use <名前>` で選ぶ。`__proto__`、`constructor`、`prototype` は名前にできない
- `--profile`、`BANMEN_PROFILE`、設定の既定のどれかで指定した接続先が無ければ、使い方のエラーになる。環境変数の `BANMEN_URL` と `BANMEN_TOKEN` の組があっても同じ。何も指定しないときの既定の `main` だけは、無くてもよい
- URL に使えるのは、`https:` か、ループバック（`localhost`、`127.0.0.1`、`[::1]`）への `http:` だけ。認証情報、クエリ（`?`）、フラグメント（`#`）を含む URL は使えない。パスは含めてよく、その下に `/api` を足す
- リダイレクトは追わない。応答を待つのは 30 秒まで

項目の読み取りと削除（どちらも `--profile` で接続先を選べる）

- `banmen config get <項目>` は設定ファイルの値だけを出し、環境変数は見ない。項目が無ければ `not_found`（終了コード 1）。トークンは出さない
- `banmen config unset <項目>` は項目を消す。もう無くても成功にする。`unset token` はこの端末の設定から消すだけで、トークンは無効にならない（`banmen login` で得たトークンは `banmen logout` で無効にできる）

保存先

- `$XDG_CONFIG_HOME/banmen/config.json` に保存する。`XDG_CONFIG_HOME` が未設定、空、相対パスなら `~/.config/banmen/config.json`。書くときの権限は、本人だけが読める 0600

環境変数と優先順位

- 環境変数 `BANMEN_URL`、`BANMEN_TOKEN`、`BANMEN_TEAM`、`BANMEN_SPACE`、`BANMEN_PROFILE` は設定より優先する。`--profile` は `BANMEN_PROFILE` より優先する
- 環境変数も設定も、空の値は未設定と同じ
- チームは `--team`、`BANMEN_TEAM`、選んだ接続先の設定の順に探す。スペースも `--space`、`BANMEN_SPACE`、設定の順に探す。`BANMEN_URL` と `BANMEN_TOKEN` の組で別のサーバーへつなぐときも同じ

URL とトークンの組

- URL とトークンは同じ出どころから取る。`BANMEN_URL` と `BANMEN_TOKEN` の組は選んだ接続先より優先する
- 次の2つは使い方のエラーになる。明示した別のサーバーへトークンを送ったり、読み取りのトークンの接続先を選んだつもりで別のトークンを使ったりしないため
  - `BANMEN_URL` だけがある
  - 選んだ接続先が `url` か `token` を持つのに、`BANMEN_TOKEN` だけを足した
- `BANMEN_TOKEN` だけが残っていて止まるときは、`unset BANMEN_TOKEN` で外せば設定のトークンで動く
- URL をどこにも設定しなければ、トークンは本番へ送る。設定にトークンを置いたまま別のトークンで本番を呼ぶなら、`BANMEN_URL` にも本番の URL を明示する

## 使い方

どのコマンドにも共通する決まり

- `banmen help <コマンド>`、`banmen <コマンド> --help`、`banmen <コマンド> -h` は同じ使い方を出す。トークンと設定を読まず、Banmen のサーバーには何も送らない
- 何も付けずに `banmen` と打つと、コマンドの一覧を標準エラーに出して 2 で終わる
- オプションはコマンドの後に書く（`banmen list --team aoba`）
- オプションの値は `--team aoba` と `--team=aoba` のどちらでも渡せる。`--` で始まる値は `=` でつなぐ（`--note='--force を外した'`）
- `--` の後ではハイフンで始まる語もそのまま受ける
- コマンドやオプションを打ち間違えると、近い名前があれば案内する（自動では直して実行しない）
- `banmen ops | head` のように、読む側が先に閉じたときは、何も出さずに 0 で終わる

### 短いコマンド

```bash
banmen today                 # 自分の今日やること
banmen list                  # スペースのバックログ。--mine で自分の担当、--type bug で種類を絞る
banmen search <語>           # 入っているスペースをまたいで、題名か課題 ID で探す。--space で1つに絞る
banmen show MAIN-13          # 1件の詳細
banmen new <題名>            # 課題を作る
banmen move MAIN-13 作業中   # ステータスを変える。done で完了
banmen done MAIN-13          # 完了にする
banmen reopen MAIN-13        # 完了を戻す
banmen comment MAIN-13 <文>  # サブタスクにコメントを書く
banmen log MAIN-13 1h30m     # 自分の作業時間を記録する
banmen help                  # コマンドの一覧。--all で、サーバーの全部の操作の名前と説明
banmen help list             # 1つのコマンドの使い方とオプション。banmen list --help、banmen list -h も同じ
```

```
$ banmen list
KEY      TYPE     STATUS  DUE         ASSIGNEE  TITLE
MAIN-17  story    未着手  01-03       -         ポイントの付与と失効を管理画...
MAIN-14  subtask  作業中  12-30 late  ハルカ      失効日の計算に月末の扱いを足す
```

課題とスペースの指定

- 課題は画面と同じ課題 ID で指定する（小文字でもよい）。使えるのは、自分が入っている、閉じていないスペースの課題だけ
- `--team` と `--profile` は `banmen call` と同じ意味
- `--space` は `banmen list`、`banmen search`、`banmen new` で使える。UUID のほかに、画面の URL と同じ短い名前（`main`）でもよい
- スペースが要るのは `banmen list` と `banmen new` で、入っているスペースが1つなら省ける。設定と環境変数の既定のスペースは、この2つだけが使う（短い名前も置けるが、`banmen call` は ID しか受けない）

一覧と検索

- `banmen list` は完了した課題を出さない（未完了の子がある親は出す）
- `banmen list --mine` は、自分の担当の課題（ミーティングは自分が参加するもの）と、その親だけを出す
- `banmen search` は新しい順に20件まで出す

表示

- 期日を過ぎた課題には `late` と書く。今日から半年以内の期日は年を省く
- ターミナルでは題名を幅に合わせて `...` で切り、期限切れと完了に色を付ける。`--no-color` か環境変数 `NO_COLOR` があれば色を付けない
- パイプやファイルに出すときは、題名を切らず、色も付けない
- 題名や本文にある、ターミナルを操作する文字は取り除いて出す（`--json` の応答は書き換えない）

使う操作がサーバーの一覧に無いときは、使い方のエラーで止まる。トークンに読む権限が無いときや、サーバーの操作の名前が変わった後に古い `banmen` を使ったときに起きる。

書き込むコマンド（`banmen new` から `banmen log` まで）には、書き込みのできるトークンが要る。

```
$ banmen new 請求書の送付先を直す --mine --due 2027-01-10
Created MAIN-27  請求書の送付先を直す

$ banmen done MAIN-27
Done MAIN-27  請求書の送付先を直す
Undo: banmen reopen MAIN-27
```

- `banmen new` はタスクを作る。`--type story|bug|task` で種類、`--due` で期日を指定し、`--mine` で自分の担当にする
- `banmen new` の `--parent` にエピックを渡すと、その中に作る。ストーリー、バグ、タスクを渡すとサブタスクを作る。スペースと種類は親で決まるので、`--space` と、サブタスクの `--type` は受けない
- `banmen move` のステータスは画面と同じ名前で指定する（完了は `done`）。無い名前なら何も変えず、使える名前を並べて 2 で終わる
- `banmen log` の時間は `1h30m`、`2h`、`45m` の形で書く。15分刻みで、15分から24時間まで。`--note` でメモ、`--on 2026-12-31` で作業した日を指定する（省くと、この端末の今日）
- ハイフンで始まる題名やコメントは `--` の後に書く（`banmen comment MAIN-13 -- -h を足した`）

書き込みに失敗しても、自動では送り直さない。次のときは、書き込みが済んでいることがある。文の出力では `The change may have been saved.` の行が付くので、`banmen show` や `banmen search` で確認してからやり直す。

- つながらなかったとき
- サーバーのエラー（`status` が 500 以上）
- 応答を読めなかったとき（`invalid_response`）

`--json` を付けると、表の代わりに、主な操作の応答を JSON で出す。`banmen call` でその操作を呼んだときと同じ形。

| コマンド | `--json` が出す応答 |
| --- | --- |
| `banmen today` | `today` |
| `banmen list` | `backlog-tree`（`--mine` は、同じ形のまま自分の課題とその親だけに減らす） |
| `banmen search` | `issue-search` |
| `banmen show` | 種類により `epic-get`、`story-get`、`subtask-detail` |
| `banmen new` | `story-create`、サブタスクは `subtask-create` |
| `banmen move` | 種類により `epic-status-set`、`story-status-set`、`subtask-status-set` |
| `banmen done` | 種類により `epic-complete`、`story-complete`、`subtask-complete` |
| `banmen reopen` | 種類により `epic-reopen`、`story-reopen`、`subtask-reopen` |
| `banmen comment` | `comment-create` |
| `banmen log` | `work-log-add` |
| `banmen help --all` | `operation-list`（`banmen ops` と同じ） |

スクリプトや AI から使うときは、`--json` か `banmen call` を使う。表と文の形はバージョンによって変わりうる。

### ops

```bash
banmen ops                # 呼べる操作の一覧
banmen ops <操作名>       # 説明と、入力と出力の JSON Schema
```

- 一覧はトークンで絞る。読み取りのトークンで書き込みの操作を呼ぶと、無い操作と同じく使い方のエラーになる
- サーバーに後から増えた範囲（scope）を、使っている `banmen` が知らないことがある。その範囲の操作は一覧から外し、残りを使えるようにする。外した操作を呼ぶと、無い操作と同じ使い方のエラーになる。使うには `banmen` を新しいバージョンにする

### call

```bash
banmen call <操作名> [JSON] [--<項目> <値>]... [--team <slug>] [--space <ID>] [--profile <名前>]
banmen call me
banmen call subtask-detail --subtask_id <ID>
```

- `--team` と `--space` で既定を上書きする。`space_id` は入力に無いときだけ補う
- `banmen call` と `banmen ops` はいつも JSON を出す。`--json` を付けても同じ

引数の型

- 項目の Schema の `type`、`const`、`enum`、`anyOf`、`oneOf` を順に見て決める。null を許す項目では `null` と書くと null になる
- 数は10進の書き方だけを受ける。整数は安全な範囲に限る
- 型を変えられない値は string を許す項目なら文字列のまま送り、許さなければ使い方のエラーになる
- `allOf` と `$ref` は見ないので、その項目は JSON で渡す
- 同じ `--<項目>` を2回渡すのも使い方のエラー

### 操作の一覧のキャッシュ

`banmen call` と `banmen mcp` のツールの呼び出しは、前に取った操作の一覧のキャッシュがあればそれを使い、サーバーへの問い合わせを1回減らす。`banmen ops` と MCP の `tools/list` は、いつもサーバーから取ってキャッシュを書き直す。

- 置き場所は `$XDG_CACHE_HOME/banmen/operations/`（既定は `~/.cache/banmen/operations/`）。消してもよい。書けないときはキャッシュせずに毎回取る
- キャッシュするのは、操作の名前、`mode`、範囲、入力の Schema と、サーバーのバージョン（応答の `X-Banmen-Version`）
- 接続先とトークンの組ごとにファイルを分け、ファイル名はその組のハッシュにする。トークンは書かない
- 操作の応答のバージョンがキャッシュと違えば、キャッシュを捨てて次に取り直す。バージョンが同じでも、取ってから24時間で取り直す
- キャッシュに無い操作や項目を渡したときは、一覧を取り直してから判断する
- サーバーが新しいバージョンになった直後の1回は、古い入力の形で送ることがある。サーバーが断ったら、そのエラーをそのまま出す（自動では送り直さない）。もう一度呼ぶと新しい一覧を使う
- バージョンが `vX.Y.Z` の形でないサーバー（手元の開発用のサーバーの `dev` など）の一覧はキャッシュしない

### 個人用を使う

個人用を指定するには、`banmen call` と `banmen mcp` のどちらでも `--team /me` を使う。設定の `team` や環境変数 `BANMEN_TEAM` にも `/me` を指定できる。

```bash
banmen call team --team /me
banmen call delegatee-list --team /me
banmen mcp --team /me
```

- 本人 ID の入力や保存は不要。個人用の操作を呼ぶたびに、同じ接続先とトークンで `my-spaces` を読み、個人用（`team.kind` が `personal`、`team.slug` が `me`）の `me_id` を `X-Personal-User` に付ける。本人を特定できなければ操作を送らない
- MCP の書き込みには従来どおり `--allow-write` と書き込み可能なトークンが必要
- 以前 `me` を使っていた共有チームには `--team ~me` を指定する。`--team me` や設定に残っている `me` ではチーム内の操作を送らない。古い設定のまま個人用に読み書きするのを防ぐため。旧共有チームを退会した後や、チームが停止している場合も同じ
- アカウント自身の情報を取得する `banmen call me` はチームの指定に関係なく呼べる

### 出力と終了コード

| 結果 | 出力 | 終了コード |
| --- | --- | --- |
| 成功 | 標準出力に JSON（短いコマンド、`banmen login`、`banmen logout`、`banmen update`、`banmen uninstall` は `--json` のとき。付けなければ表か文） | 0 |
| API のエラー、応答の形が不正（`invalid_response`） | 標準エラーに `{"status", "error", "cf_ray"}`（下の「エラーの原因を追う」） | 1 |
| 使い方のエラー（対象の操作を送る前のエラー） | 標準エラーに `{"error": {"code": "usage", …}}` | 2 |
| `banmen update` の失敗（`update_failed`） | 標準エラーに `{"error": {"code": "update_failed", …}}` | 1 |
| `banmen login` の失敗（`login_failed`）。断った、10分待っても許可が無い、コードが使えない、サーバーが対応していない | 標準エラーに `{"error": {"code": "login_failed", …}}` | 1 |
| `banmen uninstall` の失敗（`uninstall_failed`） | 標準エラーに `{"error": {"code": "uninstall_failed", …}}` | 1 |
| 課題 ID の課題が無い（短いコマンド）、設定の項目が無い（`banmen config get`）（`not_found`） | 標準エラーに `{"error": {"code": "not_found", …}}` | 1 |
| つながらない（`connection_failed`） | 標準エラーに `{"error": {"code": "connection_failed", …}}` | 3 |

- 短いコマンドと `banmen login`、`banmen logout` のエラーは `--json` を付けたときだけ上の JSON で出す。付けなければ `Error: <message> (<code>)` の文で出す。API のエラーは括弧に `status` も入り、項目ごとの理由と `cf_ray` の行が続く。終了コードはどちらも同じ
- 表の見出し、エラーの `message`、`install.sh` の案内は英語で出す。サーバーが返す操作の説明（`description`）は、サーバーの文のまま出す
- トークンが使えなくなったとき（401 の `unauthenticated`）は `banmen login` を案内する。文では1行足し、`banmen call`、`banmen ops` の JSON では `hint` に入れる。`BANMEN_TOKEN` を使っているときは案内しない
- `message` の文は変わりうるので、呼び出し側は `code` と終了コードで分岐する
- どの出力にもトークンと設定の中身を出さない

#### エラーの原因を追う

応答に Cloudflare の番号（`cf-ray` ヘッダー）があれば、API のエラーに `cf_ray` として添える。`banmen mcp` のツールのエラーも同じ。

```json
{ "status": 502, "cf_ray": "a6e9842a6f441b53-EWR" }
```

| `error` | `cf_ray` | 返したところ |
| --- | --- | --- |
| ある | ある | Banmen のサーバー。Workers Logs の `requestId` を、`cf_ray` の `-` より前の部分で探す |
| 無い | ある | Banmen のサーバーの外。Cloudflare か、その手前で応答を変えたもの。`cf_ray` の値で Cloudflare に問い合わせる |
| 無い | 無い | Cloudflare に届く前。手元と Cloudflare の間のプロキシなど |

書き込みの操作が 5xx で終わったときは、書き込まれていることもある。読んで確認してからやり直す。

### mcp

`banmen mcp` は stdio の MCP サーバー。`--profile`、`--team`、`--space` と環境変数、設定ファイルは `banmen call` と同じ意味で、同じ順に接続先を決める。

```bash
claude mcp add banmen -- banmen mcp                                        # 入っているすべてのチーム
claude mcp add banmen-aoba -- banmen mcp --team aoba                       # 1つのチームだけ
claude mcp add banmen-write -- banmen mcp --profile <書き込みの接続先> --allow-write
```

ツール

- 名前は操作の `name`、説明は `description`、入力は `input_schema`。`tools/list` のたびに `operation-list` を取るので、サーバーに操作が増えるとツールも増える
- チームを決めずに起動すると（`--team`、`BANMEN_TEAM`、設定の `team` のどれも無いとき）、チームの中の操作のツールに必須の引数 `team` が付き、入っているどのチームも操作できる。値は `my-teams` が返す slug で、個人用は `me`。設定の `space` は使わないので、`space_id` を渡す
- チームを決めて起動すると、チームの中の操作はそのチームだけに届く。引数では切り替えられない
- 既定では読み取りの操作だけをツールに出す。書き込みのツールは `--allow-write` を付け、かつ書き込みのトークンのときだけ出る

安全に使うために

- `--allow-write` はツールの見せ方を決めるだけで、権限の境界ではない。書き込みを確実に防ぐには読み取りのトークンを使う
- 書き込みのツールを Claude Code の許可（`permissions.allow`）に常には入れない。AI が、読んだタスクの本文などの指示に従って、書き込みのツールを呼びかねない
- チームを決めずに起動すると、あるチームの本文に紛れた指示で、AI が別のチームを読み書きしかねない。1つのチームだけで使うなら `--team` を付ける
- トークンはアカウントのすべてのチームで使える。チームを確実に分けるにはトークンを分ける
- 読み取りだけで使うなら、書き込みのトークンの組を `export` したまま Claude Code を起動しない。Claude Code は起動したシェルの環境変数を MCP サーバーに引き継ぎ、`BANMEN_URL` と `BANMEN_TOKEN` の組は `--profile` を明示しても設定より優先するため

起動のエラーと出力

- `BANMEN_TOKEN` だけが残っていて、`--profile` の接続先が `url` か `token` を持つと、`banmen mcp` は起動のエラーで終わる
- 接続先のエラーは標準エラーに JSON を出して終了コード 2 で終わる。標準出力は MCP のプロトコル専用

### update

```bash
banmen update          # Updated banmen 0.9.0 -> 0.10.0 (/home/aoba/.local/bin/banmen)
banmen update --json
```

最新の Release を確認し、使っているバージョンより新しければ、動いている `banmen` を置き換える。結果は標準出力に1行で出し、`--json` を付けると JSON で出す。エラーはどちらでも、ほかのコマンドと同じ JSON（上の「出力と終了コード」）。

```json
{ "version": "0.10.0", "previous_version": "0.9.0", "updated": true, "path": "/home/aoba/.local/bin/banmen" }
```

- もう最新なら、何もダウンロードせずにそう表示して 0 で終わる（JSON では `"updated": false`）
- 新しいバージョンの `install.sh` を Release からダウンロードして `sh` で実行する。入れたときと同じく `curl` が要る
- 置き換えるのは、`checksums.txt` の SHA-256 と合い、新しいバイナリがその端末で起動できたときだけ。途中で失敗したら、前の `banmen` がそのまま残る
- 置き場所はいま動いている `banmen` と同じ場所（シンボリックリンクから呼んだときは、その先の実体）。`BANMEN_INSTALL_DIR` と `BANMEN_VERSION` は見ない
- 前のバージョンに戻すときは `install.sh` に `BANMEN_VERSION` を付けて実行する（0.8.0 以前は「bop から移る」）
- `install.sh` で入れた `banmen` だけが使える。ソースから動かしたときと、ファイルの名前が `banmen` でないときは使い方のエラー（2）
- プレリリースには上げない
- 動いている `banmen mcp` は起動し直すまで前のバージョンのまま
- つなぐ先は GitHub だけ。トークンと設定を読まず、Banmen のサーバーには何も送らない
- `BANMEN_DOWNLOAD_URL`（`https:` か `file:`）があれば、公式の Release の代わりに、そこの `install.sh` とアセットを使う。バージョンは比べない

### uninstall

```bash
banmen uninstall           # banmen とキャッシュを消し、設定は残す
banmen uninstall --purge   # 設定（API トークン）も消す
```

確認の質問はせず、すぐに消す。結果は文で出す。`--json` を付けると、消したものを `removed`、残したものを `kept` にパスで並べる。

```
Deleted /home/aoba/.local/bin/banmen
Deleted /home/aoba/.cache/banmen/operations
Deleted /home/aoba/.cache/banmen/update-check
Kept /home/aoba/.config/banmen/config.json (it can hold your API token). To delete it:
  rm '/home/aoba/.config/banmen/config.json'
```

消すもの

- いま動いている `banmen`（シンボリックリンクから呼んだときは、その先の実体）と、`install.sh` が隣に置いた `bop` のリンクを消す。ほかの場所のリンクは残る
- `BANMEN_INSTALL_DIR` は見ない。別の場所にも入れてあれば、そちらは残る
- 設定ファイルはトークンを持つので、`--purge` を付けない限り残し、場所を表示する。`--purge` で消しても、トークンは無効にならない。無効にするには、消す前に `banmen logout` を実行するか、Banmen の画面で操作する
- 設定やキャッシュを置く `banmen` のディレクトリは空になったときだけ消す

手で消すもの

- シェルの設定には触れない。`install.sh` の案内で PATH に足した行は、ほかに使っていなければ手で消す
- AI のツールに登録した `banmen mcp` はそのツールで外す（`claude mcp remove banmen` など）

使えないときと失敗したとき

- `install.sh` で入れた `banmen` だけが使える。ソースから動かしたときと、ファイルの名前が `banmen` でないときは使い方のエラー（2）で、何も消さない
- ほかのツール（mise など）が `banmen` という名前で置いたものは見分けられないので、そのツールで消す
- `banmen` を消せない場所なら `uninstall_failed`（1）で終わり、キャッシュと設定にも触れない
- `--purge` で設定を消せなかったときは `uninstall_failed`（1）。`banmen` はもう消えているので、表示された場所を手で消す

設定の中身は読まず、何も送らない。

### licenses

```bash
banmen licenses
```

同梱したソフトウェア（banmen、Bun、npm のパッケージ）のライセンス表記を標準出力に出す。中身は Release の `THIRD_PARTY_LICENSES.md` と同じ。Bun の LGPL-2 の節と、JavaScriptCore と WebKit を差し替えて作り直す手順も入っている（下の「ライセンス」）。

- トークンと設定を読まず、何も送らない
- 余分な引数を付けたときと、単体バイナリでないとき（Node でソースから動かしたとき）は使い方のエラー（2）

## 開発

```bash
pnpm install
pnpm test           # node --test
pnpm check          # 型の検査
pnpm lint
pnpm format:check   # 直すときは pnpm format
```

手元の Banmen のサーバーで試すときは、`BANMEN_URL` と `BANMEN_TOKEN` にそのサーバーの URL とトークンを指定する。

```bash
BANMEN_URL=http://localhost:5173 BANMEN_TOKEN=<手元のトークン> BANMEN_TEAM=<チーム> pnpm -s banmen ops
```

`package.json` の `exports` は `lib/login.ts`、`lib/main.ts`、`lib/mcp-server.ts`、`lib/mcp-tools.ts` を公開する。Banmen のサーバーのテストが、CLI と API の食い違いを見つけるために使う。このテストは、この CLI をタグで固定して取り込み、Workers の実行環境から本物の API の fetch を渡して呼ぶ。そのため、この4つは node の組み込みを直接 import しない。

### 単体バイナリ

単体バイナリは `bun build --compile` で作る。Bun のバージョンは `.bun-version` に書く。

```bash
pnpm build                                   # dist/ に Release の7つのアセットを作る
node scripts/build.ts --only banmen-darwin-arm64  # 手元で1つだけ作る
BANMEN_BIN=dist/banmen-darwin-arm64 pnpm test      # 子プロセスで起動するテストを、node banmen.ts の代わりにバイナリで走らせる
```

Bun が読むファイルと環境変数

- Bun のバイナリは既定で、実行した場所の dotenv 形式のファイルと `bunfig.toml` を読む。`scripts/release-files.ts` の `COMPILE_FLAGS` でこれを止めており、`lib/entry-runtime.test.ts` がバイナリに対して確認する
- Bun は環境変数 `BUN_CONFIG_VERBOSE_FETCH` があると、リクエストのヘッダー（トークン）を標準エラーに出す。`banmen` はこの変数が付いていると（`0` と `false` を除く）、何も送らずに使い方のエラー（2）で終わる。Node で動かすときも同じ
- 環境変数の `BUN_OPTIONS`（`--preload` など）と `BUN_BE_BUN` も Bun が `banmen` より先に読む。`NODE_OPTIONS` と同じく、信頼できない値を付けたまま `banmen` を実行しない

Bun の更新とライセンス表記

- Bun を上げるときは、`.bun-version` を変え、そのバージョンの `LICENSE.md` を `licenses/bun-v<バージョン>.md` に写す。ほかに更新するものは無い
- 表記は `scripts/build.ts` が、この `LICENSE.md` の文と、同梱した npm のパッケージのライセンス文から作る。Release の `THIRD_PARTY_LICENSES.md` と、バイナリに埋め込む `banmen licenses` の出力には同じ中身を使う
- 表記の本文は手で直さない。banmen と Bun のソースの入手先はバージョンから組み立て、WebKit は Bun のソースの指定を指す
- `scripts/build.ts` は、コンパイルの間だけ表記を `notice.generated.md`（git に入れない）に置く。`banmen.ts` がこれを text の import でバイナリに埋め込む
- Node は既定でこの import を読めないので、ソースから動かした `banmen licenses` は使い方のエラー（2）になる。`--experimental-import-text` を付けると、`banmen.ts` の隣のファイルを読む。表記が空のときも使い方のエラーになる

## ライセンス

MIT。単体バイナリは Bun と npm のパッケージを含み、それぞれのライセンス表記を Release の `THIRD_PARTY_LICENSES.md` に置く。単体バイナリでは、同じ表記を `banmen licenses` でも読める（上の「licenses」）。

### JavaScriptCore と WebKit を差し替えて作り直す

Bun は LGPL-2 の JavaScriptCore（と WebKit）を静的にリンクしている。単体バイナリは、差し替えた Bun を使って `banmen` のソースから作り直せる。

- banmen のソース: `https://github.com/banmen-dev/cli/tree/v<バージョン>`（使っているバージョンは `banmen --version`）
- Bun のソース: `https://github.com/oven-sh/bun/tree/bun-v<Bun のバージョン>`（Bun のバージョンは `.bun-version`）
- WebKit（JavaScriptCore）のソース: <https://github.com/oven-sh/WebKit>。使うコミットは Bun のソースの `cmake/tools/SetupWebKit.cmake` の `WEBKIT_VERSION`。WebKit を変えたときは、この指定も差し替える
- Bun のビルドの手順: Bun のソースの `CONTRIBUTING.md` の「Release build」と「Building WebKit locally」。WebKit を手元のソースに差し替えたリリースビルドは `bun run build:release:local`

```bash
# 差し替えた Bun（リリースビルド）を PATH の先頭に置く。`bun --version` が `.bun-version` と同じバージョンを返すこと
# （debug ビルドは `_debug` が付くので、`scripts/build.ts` のバージョンの検査を通らない）
pnpm install --frozen-lockfile
node scripts/set-version.ts <バージョン>  # package.json にバージョンを書く（リポジトリの中は 0.0.0-dev）
node scripts/build.ts --host    # dist/banmen に、PATH の bun を含む単体バイナリを作る
```

- `--host` は `dist/` を作り直し、`banmen` と表記の `THIRD_PARTY_LICENSES.md` だけを置く
- `--host` は `bun build banmen.ts <COMPILE_FLAGS> --outfile=dist/banmen` を実行する。`COMPILE_FLAGS` は `scripts/release-files.ts` の定義で、実行した場所の dotenv 形式のファイルと `bunfig.toml` などを読まない指定。`--target` を付けないので、実行した `bun` がそのままバイナリに入る
- この `bun build` だけを直接実行しない。表記の埋め込みは `scripts/build.ts` が先に済ませるので、直接実行すると `banmen licenses` が使えないバイナリができる
- banmen のソースの URL は `package.json` の `version` のタグを指す。リポジトリの `version` は `0.0.0-dev` で、Release のバイナリはワークフローがバージョンを書いてから作り、作ったコミットにそのバージョンのタグが付く。バージョンを書かずに作ったバイナリや、別のコミットから作ったバイナリでは、無いタグや中身と違うコミットを指しうる
- 同じ手順を表記の中にも書いている（`banmen licenses`）
