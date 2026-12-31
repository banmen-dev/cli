# banmen

`banmen` は、[Banmen](https://banmen.ucan-lab.workers.dev) を API トークンで操作するコマンドラインのクライアント。
よく使うものは `banmen today` のような短いコマンドで打ち、表や文で読める（「短いコマンド」）。ほかの操作は `banmen call` で呼ぶ。`banmen call` は操作の定義を持たず、サーバーの `operation-list` で一覧を取り、その JSON Schema から入力を作る。取った一覧は控えておく（「操作の一覧の控え」）。
`banmen mcp` を使うと、手元の AI（Claude Code など）が Banmen の操作を MCP の道具として呼べる。

0.8.0 までのコマンド名は `bop`。入れている人の移り方は「bop から移る」に書く。

## 入れ方

macOS と Linux（x64、arm64）の端末で次の1行を打つ。Node は要らない。

```bash
curl -fsSL https://github.com/banmen-dev/cli/releases/latest/download/install.sh | sh
banmen --version
```

- 版は `banmen version`、`banmen --version`、`banmen -v`、`banmen -V` のどれでも1行出す。どれもトークンと設定を読まず、何も送らない
- 同梱したソフトウェア（Bun と npm のパッケージ）のライセンスの表記は `banmen licenses` で出す（下の「ライセンス」）。トークンと設定を読まず、何も送らない
- `install.sh` は、OS と CPU に合う単体バイナリを [Releases](https://github.com/banmen-dev/cli/releases) から落とし、`checksums.txt` の SHA-256 と合うときだけ `~/.local/bin/banmen` に置く。合わないとき、対応しない OS と CPU のときは、何も置かずに 0 以外で終わる。`sudo` は使わない
- `~/.local/bin` が PATH に無ければ（macOS の既定には無い）、シェルの設定に足す1行を出す
- 置き場所は `BANMEN_INSTALL_DIR`、版は `BANMEN_VERSION`（例 `0.9.0`）で変えられる。`curl … | BANMEN_VERSION=0.9.0 sh` のように `sh` の側に付ける
- プレリリース（`v0.9.0-rc.1` など）は `releases/latest` に出ない。入れるときは、その版の `install.sh` を指して打つ: `curl -fsSL https://github.com/banmen-dev/cli/releases/download/v0.9.0-rc.1/install.sh | BANMEN_VERSION=0.9.0-rc.1 sh`
- 新しいバイナリがその端末で起動できないとき（musl、`noexec` の置き場所など）は、前の `banmen` を残して 0 以外で終わる
- Linux のバイナリは glibc の上で動く（Alpine などの musl では動かない）
- Windows は WSL の中で上の1行を打ち、Linux 版を使う
- バイナリをブラウザで落とすと、macOS の Gatekeeper が止める（公証していないため）。`install.sh` で入れる

### 更新と削除

- 更新: `banmen update` を打つ（下の「update」）
- 削除: `banmen uninstall` を打つ（下の「uninstall」）

### bop から移る

コマンド名は 0.8.0 まで `bop`（Banmen OPerate の略）だった。`bop update` か、入れ方の1行で新しい版にすると、同じ場所に `banmen` が入る。0.5.0 以前の `bop` には `update` が無いので、入れ方の1行を打つ。

- 設定、トークン、控えの置き場所は前から `~/.config/banmen` と `~/.cache/banmen` で、そのまま使う
- 同じ場所の `bop` は `banmen` へのリンクに替わり、`bop` と打っても、スクリプトと `bop mcp` の登録からも、同じように動く。端末で `bop` と打ったときは、結果の後に、名前が変わった旨を標準エラーへ1行出す（パイプ、スクリプト、CI、`bop mcp`、`bop uninstall` では出さない）。リンクが要らなければ `rm ~/.local/bin/bop` で消してよい
- 新しく入れる人には `bop` を置かない。`install.sh` は、同じ名前の別の道具の `bop` には触れない
- 環境変数 `BOP_INSTALL_DIR`、`BOP_VERSION`、`BOP_DOWNLOAD_URL`、`BOP_NO_UPDATE_CHECK` も読む。`BANMEN_` で始まる名前もあれば、そちらが勝つ
- 0.8.0 以前の版に戻すときは、その版の `install.sh` を指して打つ: `curl -fsSL https://github.com/banmen-dev/cli/releases/download/v0.8.0/install.sh | BOP_VERSION=0.8.0 sh`（`bop` という名前で入り、`banmen` は残る）

### 新しい版のお知らせ

端末で `banmen today`、`banmen list`、`banmen search`、`banmen show` などの短いコマンド（`banmen help` を除く）と `banmen ops`、`banmen call` を打ったとき、新しい版が出ていれば、結果の後に標準エラーへ1行出す。

```
A new version of banmen is available: 0.9.0 -> 0.10.0. Run "banmen update" to install it.
```

- 出すのは、標準出力と標準エラーがどちらも端末で、`install.sh` で入れた単体バイナリのときだけ。パイプ、スクリプト、CI（環境変数 `CI`）、`banmen mcp`、ほかのコマンドでは、確かめも出しもしない。標準出力の JSON と終了コードは変わらない
- 確かめる先は GitHub（`https://github.com/banmen-dev/cli/releases/latest`）で、多くても24時間に1回。要求に `banmen` が付けるのは `User-Agent: banmen` だけで、トークン、設定、使っている版は送らない。Banmen のサーバーには問い合わせない
- コマンドと並べて確かめ、コマンドの開始から3秒で諦める。つながらなくても何も出さず、次に確かめるのは24時間後
- 確かめた日時は `$XDG_CACHE_HOME/banmen/update-check`（既定は `~/.cache/banmen/update-check`）の更新日時で持つ。書けないときは確かめない
- 止めるときは、環境変数 `BANMEN_NO_UPDATE_CHECK=1` を付ける（空、`0`、`false` は付いていないのと同じ）

### ソースから動かす

Node 26 以上と pnpm が要る（版は `.node-version` と `package.json` の `packageManager`）。`banmen.ts` は TypeScript のまま Node で動かすので、PATH で先に見つかる `node` が 26 以上であること。

```bash
git clone https://github.com/banmen-dev/cli.git
cd cli
pnpm install
node banmen.ts --version
```

## 設定

API トークンは Banmen の画面で作る。トークンの持ち主が画面で今の版の規約に同意するまで、`me` と `consent-status` 以外の呼び出しは 403 の `terms_required` になる。

```bash
printf '%s\n' '<API トークン>' | banmen config set token   # トークンは標準入力から読む（引数では受けない）
banmen config set team <チームの slug>                         # 既定のチーム
banmen config set space <スペースの ID>           # 既定のスペース
banmen config show                                          # トークンを伏せて設定を出す（banmen config list も同じ）
banmen config get team                                      # 1つの項目を出す
banmen config unset space                                   # 1つの項目を消す
```

- 接続先: URL を設定しなければ本番（`https://banmen.ucan-lab.workers.dev`）へつなぐ。別のサーバーへ向けるときは `banmen config set url <URL>` で設定する
- 接続先の名前: `--profile <名前>` で接続先を分けて設定でき、`banmen config use <名前>` で既定を選ぶ。`__proto__`、`constructor`、`prototype` は名前にできない。`--profile`、`BANMEN_PROFILE`、設定の既定で名指しした接続先が無ければ使い方の誤り（環境変数の `BANMEN_URL` と `BANMEN_TOKEN` の組があっても同じ。名指しの無い既定の `main` だけは無くてよい）
- 1つの項目: `banmen config get <項目>` は設定ファイルの値だけを出し、環境変数は見ない。無ければ `not_found`（終了コード 1）。トークンは出さない。`banmen config unset <項目>` は項目を消し、もう無くても成功にする（`unset token` はこの端末の設定から消すだけで、トークンは無効にならない）。どちらも `--profile` で接続先を選べる
- 保存先: `$XDG_CONFIG_HOME/banmen/config.json`（未設定、空、相対パスなら `~/.config/banmen/config.json`）。書くときの権限は本人だけが読める 0600
- 環境変数: `BANMEN_URL`、`BANMEN_TOKEN`、`BANMEN_TEAM`、`BANMEN_SPACE`、`BANMEN_PROFILE` が設定に勝ち、`--profile` が `BANMEN_PROFILE` に勝つ。環境変数も設定も、空の値は未設定と同じ
- URL とトークンの組: URL とトークンは同じ出どころから取る。`BANMEN_URL` と `BANMEN_TOKEN` の組は、選んだ接続先に勝つ。`BANMEN_URL` だけのときと、選んだ接続先が `url` か `token` を持つのに `BANMEN_TOKEN` だけを足したときは使い方の誤り（明示した別のサーバーへトークンを送らず、読み取りのトークンの接続先を選んだつもりで別のトークンを使わないため）。`BANMEN_TOKEN` だけが残っていて止まるときは、`unset BANMEN_TOKEN` で外せば設定のトークンで動く。URL をどこにも設定しなければ、トークンは本番へ送る。設定にトークンを置いたまま別のトークンで本番を呼ぶなら、`BANMEN_URL` にも本番の URL を明示する
- チームとスペース: `BANMEN_URL` と `BANMEN_TOKEN` の組で別のサーバーへ向けても、`team` と `space` は `--team`・`--space`、`BANMEN_TEAM`・`BANMEN_SPACE`、選んだ接続先の設定の順に取る
- URL の形: `https:` か、ループバック（`localhost`、`127.0.0.1`、`[::1]`）への `http:` だけ。認証情報、問い合わせ（`?`）、断片（`#`）を含む URL は使えない（パスは含めてよく、その下に `/api` を足す）。リダイレクトは追わず、応答を待つのは 30 秒まで

## 使い方

どのコマンドにも効く決まり:

- 使い方: `banmen help <コマンド>`、`banmen <コマンド> --help`、`banmen <コマンド> -h` は同じ使い方を出す。トークンと設定を読まず、Banmen のサーバーには何も送らない。何も付けない `banmen` は、コマンドの一覧を標準エラーに出して 2 で終わる
- オプションの値は、`--team aoba` と `--team=aoba` のどちらでも渡せる。`--` で始まる値は `=` でつなぐ（`--note='--force を外した'`）
- `--` の後は、ハイフンで始まる語もそのまま受ける
- オプションはコマンドの後に書く（`banmen list --team aoba`）
- 打ち間違えたコマンドとオプションには、近い名前があれば案内する（自動では直して走らせない）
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

- 課題は、画面と同じ課題 ID で指す（小文字でもよい）。引けるのは、自分が入っている、閉じていないスペースの課題だけ
- `--team` と `--profile` は `banmen call` と同じ意味
- `--space` は `banmen list`、`banmen search`、`banmen new` が受ける。UUID のほかに、画面の URL と同じ短い名前（`main`）でもよい。スペースが要るのは `banmen list` と `banmen new` で、入っているスペースが1つなら省ける。設定と環境変数の既定のスペースは、この2つだけが使う（短い名前も置けるが、`banmen call` は ID しか受けない）
- `banmen list` は、完了した課題を出さない（未完了の子がある親は出す）。`--mine` は、自分の担当の課題（ミーティングは自分が参加するもの）と、その親だけを出す。`banmen search` は新しい順に20件まで
- 期日を過ぎた課題には `late` と書く。今日から半年以内の期日は年を省く
- 端末では、題名を幅に合わせて `...` で切り、期限切れと完了に色を付ける。`--no-color` か環境変数 `NO_COLOR` があれば色を付けない。パイプやファイルに出すときは、題名を切らず、色も付けない
- 題名や本文にある、端末を操作する文字は取り除いて出す（`--json` の応答は書き換えない）
- 使う操作がサーバーの一覧に無いとき（読めないトークン、サーバーの操作の名前が変わった後の古い `banmen`）は、使い方の誤りで止まる

書くコマンド（`banmen new` から `banmen log` まで）には、書き込みのできるトークンが要る。

```
$ banmen new 請求書の送付先を直す --mine --due 2027-01-10
Created MAIN-27  請求書の送付先を直す

$ banmen done MAIN-27
Done MAIN-27  請求書の送付先を直す
Undo: banmen reopen MAIN-27
```

- `banmen new` はタスクを作る。`--type story|bug|task` で種類を、`--due` で期日を、`--mine` で自分の担当を指す。`--parent` にエピックを渡すとその中に作り、ストーリー、バグ、タスクを渡すとサブタスクを作る（スペースと種類は親で決まるので、`--space` と、サブタスクの `--type` は受けない）
- `banmen move` のステータスは、画面と同じ名前で指す（完了は `done`）。無い名前なら何も変えず、使える名前を並べて 2 で終わる
- `banmen log` の時間は `1h30m`、`2h`、`45m` の形で、15分刻み、15分から24時間まで。`--note` でメモを、`--on 2026-12-31` で作業した日を指す（省くと、この端末の今日）
- 失敗しても自動では送り直さない。つながらなかったとき、サーバーの誤り（`status` が 500 以上）、応答を読めなかったとき（`invalid_response`）は、書き込みが済んでいることがある。文の出力では `The change may have been saved.` の行が付くので、`banmen show` や `banmen search` で確かめてから打ち直す
- ハイフンで始まる題名やコメントは、`--` の後に書く（`banmen comment MAIN-13 -- -h を足した`）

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

スクリプトや AI から使うときは、`--json` か `banmen call` を使う。表と文の形は版で変わりうる。

### ops

```bash
banmen ops                # 呼べる操作の一覧
banmen ops <操作名>       # 説明と、入力と出力の JSON Schema
```

一覧はトークンで絞る。読み取りのトークンで書き込みの操作を呼ぶと、無い操作と同じく使い方の誤りになる。
サーバーが後から足した、この版の banmen が知らない範囲（scope）の操作は一覧から外し、残りを使えるようにする。外した操作を呼ぶのも、無い操作と同じ使い方の誤り。使うには banmen を新しい版にする。

### call

```bash
banmen call <操作名> [JSON] [--<項目> <値>]... [--team <slug>] [--space <ID>] [--profile <名前>]
banmen call me
banmen call subtask-detail --subtask_id <ID>
```

- `--team` と `--space` で既定を上書きする。`space_id` は入力に無いときだけ補う
- 引数の型は、項目の Schema の `type`、`const`、`enum`、`anyOf`、`oneOf` を辿って決める（null を許す項目は `null` で null）。数は10進の書き方だけを受け、整数は安全な範囲に限る。変えられない値は、string を許す項目なら文字列のまま送り、許さなければ使い方の誤り
- `banmen call` と `banmen ops` はいつも JSON を出す。`--json` を付けても同じ
- `allOf` と `$ref` は辿らないので、その項目は JSON で渡す。同じ `--<項目>` を2回渡すのも使い方の誤り

### 操作の一覧の控え

`banmen call` と `banmen mcp` の道具の呼び出しは、前に取った操作の一覧の控えがあればそれを使い、サーバーへの問い合わせを1回減らす。`banmen ops` と MCP の `tools/list` は、いつもサーバーから取って控えを書き直す。

- 置き場所は `$XDG_CACHE_HOME/banmen/operations/`（既定は `~/.cache/banmen/operations/`）。消してもよい。書けないときは、控えずに毎回取る
- 控えるのは、操作の名前、`mode`、範囲、入力の Schema と、サーバーの版（応答の `X-Banmen-Version`）。接続先とトークンの組ごとに分け、ファイル名はその組のハッシュにする。トークンは書かない
- 操作の応答の版が控えと違えば、控えを捨てて次に取り直す。版が同じでも、取ってから24時間で取り直す
- 控えに無い操作や項目を渡したときは、一覧を取り直してから判断する
- サーバーが新しい版になった直後の1回は、古い入力の形で送ることがある。サーバーが断ったら、その誤りをそのまま出す（自動では送り直さない）。もう一度呼ぶと新しい一覧を使う
- 版が `vX.Y.Z` の形でないサーバー（手元の開発用のサーバーの `dev` など）の一覧は控えない

### 個人用を使う

個人用を指定するには、`banmen call` と `banmen mcp` のどちらでも `--team /me` を使う。設定の `team` や環境変数 `BANMEN_TEAM` にも `/me` を指定できる。

```bash
banmen call team --team /me
banmen call delegatee-list --team /me
banmen mcp --team /me
```

- 個人用の操作を呼ぶたびに、同じ接続先とトークンで `my-spaces` を読み、個人用（`team.kind` が `personal`、`team.slug` が `me`）の `me_id` を `X-Personal-User` に付ける。本人 ID の入力や保存は不要。本人を特定できなければ操作を送らない。MCP の書き込みには従来どおり `--allow-write` と書き込み可能なトークンが必要。
- 以前 `me` を使っていた共有チームには `--team ~me` を指定する。古い設定のまま個人用に読み書きするのを防ぐため、`--team me` や設定に残っている `me` ではチーム内の操作を送らない。旧共有チームを退会した後や、チームが停止している場合も同じ。
- アカウント自身の情報を取得する `banmen call me` はチームの指定に関係なく呼べる。

### 出力と終了コード

| 結果 | 出力 | 終了コード |
| --- | --- | --- |
| 成功 | 標準出力に JSON（短いコマンド、`banmen update`、`banmen uninstall` は `--json` のとき。付けなければ表か文） | 0 |
| API のエラー、応答の形が不正（`invalid_response`） | 標準エラーに `{"status", "error", "cf_ray"}`（下の「エラーの原因を追う」） | 1 |
| 使い方の誤り（対象の操作を送る前の誤り） | 標準エラーに `{"error": {"code": "usage", …}}` | 2 |
| `banmen update` の失敗（`update_failed`） | 標準エラーに `{"error": {"code": "update_failed", …}}` | 1 |
| `banmen uninstall` の失敗（`uninstall_failed`） | 標準エラーに `{"error": {"code": "uninstall_failed", …}}` | 1 |
| 課題 ID の課題が無い（短いコマンド）、設定の項目が無い（`banmen config get`）（`not_found`） | 標準エラーに `{"error": {"code": "not_found", …}}` | 1 |
| つながらない（`connection_failed`） | 標準エラーに `{"error": {"code": "connection_failed", …}}` | 3 |

短いコマンドの誤りは、`--json` を付けたときだけ上の JSON で出す。付けなければ `Error: <message> (<code>)` の文で出す（API のエラーは括弧に `status` も入り、項目ごとの理由と `cf_ray` の行が続く）。終了コードはどちらも同じ。

表の見出し、誤りの `message`、`install.sh` の案内は英語で出す。呼び手は `code` と終了コードで分岐する（`message` の文は変わりうる）。サーバーが返す操作の説明（`description`）は、サーバーの文のまま出す。

どの出力にもトークンと設定の中身を出さない。

#### エラーの原因を追う

API のエラーには、応答に Cloudflare の番号（`cf-ray` ヘッダー）があれば `cf_ray` として添える。`banmen mcp` の道具のエラーも同じ。

```json
{ "status": 502, "cf_ray": "a6e9842a6f441b53-EWR" }
```

| `error` | `cf_ray` | 返したところ |
| --- | --- | --- |
| ある | ある | Banmen のサーバー。Workers Logs の `requestId` を、`cf_ray` の `-` より前の部分で探す |
| 無い | ある | Banmen のサーバーの外。Cloudflare か、その手前で応答を変えたもの。`cf_ray` の値で Cloudflare に問い合わせる |
| 無い | 無い | Cloudflare に届く前。手元と Cloudflare の間のプロキシなど |

書き込みの操作が 5xx で終わったときは、書き込まれていることもある。読んで確かめてからやり直す。

### mcp

`banmen mcp` は stdio の MCP サーバー。`--profile`、`--team`、`--space` と環境変数、設定ファイルは `banmen call` と同じ意味で、同じ順に接続先を決める。

```bash
claude mcp add banmen -- banmen mcp
claude mcp add banmen-aoba -- banmen mcp --team aoba                       # チームごとに登録を分ける
claude mcp add banmen-write -- banmen mcp --profile <書き込みの接続先> --allow-write
```

- 道具: 名前は操作の `name`、説明は `description`、入力は `input_schema`。`tools/list` のたびに `operation-list` を取るので、サーバーに操作が増えると道具も増える
- 権限: 既定では読み取りの操作だけを道具に出す。書き込みの道具は、`--allow-write` を付け、かつ書き込みのトークンのときだけ出る。`--allow-write` は道具の見せ方を決めるだけで、境界ではない。書き込みを確実に防ぐのは読み取りのトークン
- 書き込みの道具を、Claude Code の許可（`permissions.allow`）に常には入れない。AI が読んだタスクの本文などの指示に従って、書き込みの道具を呼びかねない
- チーム: トークンはアカウントのすべてのチームに効く。チームを確実に分けるにはトークンを分ける
- 環境変数: `BANMEN_URL` と `BANMEN_TOKEN` の組は `--profile` を明示しても設定に勝つ。Claude Code は起動したシェルの環境変数を道具のサーバーに引き継ぐので、読み取りだけで使うなら、書き込みのトークンの組を `export` したまま Claude Code を起動しない。`BANMEN_TOKEN` だけが残っていて、`--profile` の接続先が `url` か `token` を持つと、`banmen mcp` は起動の誤りで終わる
- 標準出力は MCP のプロトコル専用。接続先の誤りは標準エラーに JSON を出して終了コード 2 で終わる

### update

```bash
banmen update          # Updated banmen 0.9.0 -> 0.10.0 (/home/aoba/.local/bin/banmen)
banmen update --json
```

最新の Release を確かめ、使っている版より新しければ、動いている `banmen` を置き換える。結果は標準出力に1行で出し、`--json` を付けると JSON で出す。誤りはどちらでも、ほかのコマンドと同じ JSON（上の「出力と終了コード」）。

```json
{ "version": "0.10.0", "previous_version": "0.9.0", "updated": true, "path": "/home/aoba/.local/bin/banmen" }
```

- もう最新なら、何も落とさずその旨を出して 0（JSON では `"updated": false`）
- 入れる版の `install.sh` を Release から落として `sh` で走らせる。入れたときと同じく `curl` が要り、`checksums.txt` の SHA-256 と合い、新しいバイナリがその端末で起動できたときだけ置き換える。途中で失敗したら、前の `banmen` がそのまま残る
- 置き場所は、いま動いている `banmen` と同じ場所（シンボリックリンクから呼んだときは、その先の実体）。`BANMEN_INSTALL_DIR` と `BANMEN_VERSION` は見ない。前の版に戻すときは `install.sh` に `BANMEN_VERSION` を付けて打つ（0.8.0 以前は「bop から移る」）
- `install.sh` で入れた `banmen` だけが使える。ソースから動かしたときと、ファイルの名前が `banmen` でないときは使い方の誤り（2）
- プレリリースには上げない
- 動いている `banmen mcp` は、起動し直すまで前の版のまま
- つなぐ先は GitHub だけ。トークンと設定を読まず、Banmen のサーバーには何も送らない
- `BANMEN_DOWNLOAD_URL`（`https:` か `file:`）があれば、公式の Release の代わりに、そこの `install.sh` と資産を使う。版は比べない

### uninstall

```bash
banmen uninstall           # banmen と控えを消し、設定は残す
banmen uninstall --purge   # 設定（API トークン）も消す
```

確かめの質問はせず、すぐに消す。結果は読む文で出し、`--json` を付けると、消したものを `removed`、残したものを `kept` にパスで並べる。

```
Deleted /home/aoba/.local/bin/banmen
Deleted /home/aoba/.cache/banmen/operations
Deleted /home/aoba/.cache/banmen/update-check
Kept /home/aoba/.config/banmen/config.json (it can hold your API token). To delete it:
  rm '/home/aoba/.config/banmen/config.json'
```

- 消す `banmen` は、いま動いているもの（シンボリックリンクから呼んだときは、その先の実体）と、`install.sh` が隣に置いた `bop` のリンク。ほかの場所のリンクは残る。`BANMEN_INSTALL_DIR` は見ない。別の場所にも入れてあれば、そちらは残る
- `install.sh` で入れた `banmen` だけが使える。ソースから動かしたときと、ファイルの名前が `banmen` でないときは使い方の誤り（2）で、何も消さない。ほかの道具（mise など）が `banmen` という名前で置いたものは見分けられないので、その道具で消す
- `banmen` を消せない場所なら `uninstall_failed`（1）で終わり、控えと設定にも触れない
- 設定ファイルはトークンを持つので、`--purge` を付けない限り残し、場所を出す。`--purge` で消しても、トークンは無効にならない。無効にするのは Banmen の画面でする
- `--purge` で設定を消せなかったときは `uninstall_failed`（1）。`banmen` はもう消えているので、出た場所を手で消す
- `banmen` のディレクトリは、空になったときだけ消す
- シェルの設定には触れない。`install.sh` の案内で PATH に足した行は、ほかに使っていなければ手で消す。AI の道具に登録した `banmen mcp` も、その道具で外す（`claude mcp remove banmen` など）
- 設定の中身は読まず、何も送らない

### licenses

```bash
banmen licenses
```

同梱したソフトウェア（banmen、Bun、npm のパッケージ）のライセンスの表記を、Release の `THIRD_PARTY_LICENSES.md` と同じ中身で標準出力に出す。Bun の LGPL-2 の節と、JavaScriptCore と WebKit を差し替えて作り直す手順も入っている（下の「ライセンス」）。トークンと設定を読まず、何も送らない。余分な引数と、単体バイナリでない実行（Node でソースから動かしたとき）は使い方の誤り（2）。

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
BANMEN_URL=http://localhost:5173 BANMEN_TOKEN=<手元のトークン> BANMEN_TEAM=<チーム> pnpm -s banmen ops
```

`package.json` の `exports` は `lib/main.ts`、`lib/mcp-server.ts`、`lib/mcp-tools.ts` を出す。Banmen のサーバーのテストが、この CLI をタグで固定して引き、Workers の実行環境から本物の API の fetch を渡して呼ぶ（CLI と API の食い違いを見つけるため）。そのため、この3つは node の組み込みを直に import しない。

### 単体バイナリ

単体バイナリは `bun build --compile` で作る。Bun の版は `.bun-version` に置く。

```bash
pnpm build                                   # dist/ に Release の7つの資産を作る
node scripts/build.ts --only banmen-darwin-arm64  # 手元で1つだけ作る
BANMEN_BIN=dist/banmen-darwin-arm64 pnpm test      # 子プロセスで起動するテストを、node banmen.ts の代わりにバイナリで走らせる
```

- Bun のバイナリは既定で、実行した場所の dotenv 形式のファイルと `bunfig.toml` を読む。`scripts/release-files.ts` の `COMPILE_FLAGS` でこれを止めており、`lib/entry-runtime.test.ts` がバイナリに対して確かめる
- Bun は環境変数 `BUN_CONFIG_VERBOSE_FETCH` があると、要求のヘッダー（トークン）を標準エラーに出す。`banmen` はこの変数が付いていると（`0` と `false` を除く）、何も送らずに使い方の誤り（2）で終わる。Node で動かすときも同じ
- 環境変数の `BUN_OPTIONS`（`--preload` など）と `BUN_BE_BUN` も Bun が `banmen` より先に読む。`NODE_OPTIONS` と同じく、信頼できない値を付けたまま `banmen` を打たない
- Bun を上げるときは、`.bun-version` と一緒に、その版の `LICENSE.md` を `licenses/bun-v<版>.md` に写す。`scripts/build.ts` が、この文と同梱した npm のパッケージのライセンス文から表記を作り、Release の `THIRD_PARTY_LICENSES.md` と、バイナリに埋め込む `banmen licenses` の出力の両方に同じ中身を使うので、ほかに更新するものは無い（banmen と Bun のソースの入手先は版から組み、WebKit は Bun のソースの指定を指すので、表記の本文は手で直さない）
- 表記は、`scripts/build.ts` がコンパイルの間だけ `notice.generated.md`（git に入れない）に置き、`banmen.ts` が text の import でバイナリに埋め込む。Node は既定でこの import を読めず（`--experimental-import-text` を付けると、`banmen.ts` の隣のファイルを読む）、ソースから動かした `banmen licenses` は使い方の誤り（2）になる。表記が空のときも同じ

## ライセンス

MIT。単体バイナリは Bun と npm のパッケージを含み、それぞれのライセンスの表記を Release の `THIRD_PARTY_LICENSES.md` に置く。同じ表記は、バイナリの中から `banmen licenses` で標準出力に出せる（トークンと設定を読まず、何も送らない。単体バイナリだけの機能で、Node でソースから動かすと使い方の誤り（2））。

### JavaScriptCore と WebKit を差し替えて作り直す

Bun は LGPL-2 の JavaScriptCore（と WebKit）を静的に結合している。単体バイナリは、差し替えた Bun で、`banmen` のソースから作り直せる。

- banmen のソース: `https://github.com/banmen-dev/cli/tree/v<版>`（使っている版は `banmen --version`）
- Bun のソース: `https://github.com/oven-sh/bun/tree/bun-v<Bun の版>`（Bun の版は `.bun-version`）
- WebKit（JavaScriptCore）のソース: <https://github.com/oven-sh/WebKit>。使うコミットは、Bun のソースの `cmake/tools/SetupWebKit.cmake` の `WEBKIT_VERSION`。WebKit を変えたときは、この指定も差し替える
- Bun のビルドの手順: Bun のソースの `CONTRIBUTING.md` の「Release build」と「Building WebKit locally」。WebKit を手元のソースに差し替えたリリースビルドは `bun run build:release:local`

```bash
# 差し替えた Bun（リリースビルド）を PATH の先頭に置く。`bun --version` が `.bun-version` と同じ版を返すこと
# （debug ビルドは `_debug` が付くので、`scripts/build.ts` の版の検査を通らない）
pnpm install --frozen-lockfile
node scripts/set-version.ts <版>  # package.json に版を書く（リポジトリの中は 0.0.0-dev）
node scripts/build.ts --host    # dist/banmen に、PATH の bun を含む単体バイナリを作る
```

- `--host` は `bun build banmen.ts <COMPILE_FLAGS> --outfile=dist/banmen` を走らせる。`COMPILE_FLAGS` は `scripts/release-files.ts` の定義で、実行した場所の dotenv 形式のファイルと `bunfig.toml` などを読まない指定。`--target` を付けないので、実行した `bun` がそのままバイナリに入る。この `bun build` だけを直に打たない。表記の埋め込みは `scripts/build.ts` が先に済ませるので、直に打つと `banmen licenses` が使えないバイナリができる
- `dist/` を作り直し、`banmen` と表記の `THIRD_PARTY_LICENSES.md` だけを置く。同じ手順を、表記の中にも書いている（`banmen licenses`）
- banmen のソースの URL は、`package.json` の `version` のタグを指す。`package.json` の `version` は `0.0.0-dev` で、Release のバイナリはワークフローが版を書いてから作り、作ったコミットにその版のタグが付く。版を書かずに作ったバイナリや、別のコミットから作ったバイナリでは、無いタグや中身と違うコミットを指しうる
