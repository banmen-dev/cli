#!/bin/sh
# bop を GitHub Releases から入れる。
#   curl -fsSL https://github.com/banmen-dev/cli/releases/latest/download/install.sh | sh
# 環境変数
#   BOP_INSTALL_DIR   置き場所（既定は ~/.local/bin）。sudo は使わない
#   BOP_VERSION       入れる版（例 0.2.0）。既定は最新の Release
#   BOP_DOWNLOAD_URL  資産を落とす場所（https: か file:）。既定は BOP_VERSION から決める
set -eu

RELEASES=https://github.com/banmen-dev/cli/releases

fail() {
  printf 'bop の導入: %s\n' "$1" >&2
  exit 1
}

unsupported() {
  fail "対応していない OS か CPU（$(uname -s) $(uname -m)）。macOS と Linux の x64 と arm64 に対応する。Windows は WSL で Linux 版を使う"
}

os() {
  case "$(uname -s)" in
    Darwin) echo darwin ;;
    Linux) echo linux ;;
    *) return 1 ;;
  esac
}

arch() {
  case "$(uname -m)" in
    x86_64 | amd64) cpu=x64 ;;
    arm64 | aarch64) cpu=arm64 ;;
    *) return 1 ;;
  esac
  # Rosetta 2 の上のシェルは x86_64 と答える。Apple シリコンの Mac には arm64 版を入れる
  if [ "$1" = darwin ] && [ "$cpu" = x64 ] && [ "$(sysctl -n sysctl.proc_translated 2>/dev/null || true)" = 1 ]; then
    cpu=arm64
  fi
  echo "$cpu"
}

sha256() {
  if command -v sha256sum >/dev/null 2>&1; then
    sha256sum "$1" | cut -d ' ' -f 1
  else
    shasum -a 256 "$1" | cut -d ' ' -f 1
  fi
}

download() {
  curl -fsSL --retry 3 --proto '=https,file' --proto-redir '=https' -o "$2" "$1"
}

# 判定と道具の確かめは、何かを落とす前に済ませる
os=$(os) || unsupported
arch=$(arch "$os") || unsupported
asset="bop-$os-$arch"

command -v curl >/dev/null 2>&1 || fail 'curl が要る'
command -v sha256sum >/dev/null 2>&1 || command -v shasum >/dev/null 2>&1 || fail 'SHA-256 を計る sha256sum か shasum が要る'

if [ -n "${BOP_DOWNLOAD_URL:-}" ]; then
  base=$BOP_DOWNLOAD_URL
elif [ -n "${BOP_VERSION:-}" ]; then
  case $BOP_VERSION in
    *[!0-9A-Za-z.-]*) fail "BOP_VERSION の形が不正（例 0.2.0）" ;;
  esac
  base="$RELEASES/download/v$BOP_VERSION"
else
  base="$RELEASES/latest/download"
fi
dir=${BOP_INSTALL_DIR:-$HOME/.local/bin}

work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
trap 'exit 1' HUP INT TERM

download "$base/checksums.txt" "$work/checksums.txt" || fail "checksums.txt を落とせない（$base）"
download "$base/$asset" "$work/$asset" || fail "$asset を落とせない（$base）"

expected=$(awk -v name="$asset" '$2 == name { print $1 }' "$work/checksums.txt")
[ -n "$expected" ] || fail "checksums.txt に $asset が無い"
[ "$(sha256 "$work/$asset")" = "$expected" ] || fail "$asset の SHA-256 が checksums.txt と合わない。置かずに止める"

mkdir -p "$dir"
chmod 755 "$work/$asset"
# 同じディレクトリに一時の名前で写してから名前を替える。前の bop を、書きかけのファイルで置き換えないため
cp "$work/$asset" "$dir/.bop.$$"
mv -f "$dir/.bop.$$" "$dir/bop"

version=$("$dir/bop" --version) || fail "入れた $dir/bop を起動できない"
printf 'bop %s を %s に入れた\n' "$version" "$dir/bop"

case ":$PATH:" in
  *":$dir:"*) ;;
  *)
    printf '%s は PATH に無い。シェルの設定（~/.zshrc か ~/.bashrc）に次の1行を足す:\n' "$dir"
    printf '  export PATH="%s:$PATH"\n' "$dir"
    ;;
esac
