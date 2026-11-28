#!/bin/sh
# bop を GitHub Releases から入れる。
#   curl -fsSL https://github.com/banmen-dev/cli/releases/latest/download/install.sh | sh
# 環境変数
#   BOP_INSTALL_DIR   置き場所（既定は ~/.local/bin）。sudo は使わない
#   BOP_VERSION       入れる版（例 0.2.0）。既定は最新の Release
#   BOP_DOWNLOAD_URL  資産を落とす場所（https: か file:）。公式の Release の代わりに使う
#
# 本体は main の中に置き、最後の行で呼ぶ。curl | sh で途中までしか届かなかったとき、届いた分だけを実行しないため。
# 変数の直後に全角の文字を続けるときは ${名前} と書く（macOS の /bin/sh の bash 3.2 は、UTF-8 のロケールで全角の文字を変数名に含める）
set -eu

RELEASES=https://github.com/banmen-dev/cli/releases

fail() {
  printf 'bop install: %s\n' "$1" >&2
  exit 1
}

unsupported() {
  fail "unsupported OS or CPU ($(uname -s) $(uname -m)). macOS and Linux on x64 and arm64 are supported. On Windows, use the Linux build under WSL"
}

detect_os() {
  case "$(uname -s)" in
    Darwin) echo darwin ;;
    Linux) echo linux ;;
    *) return 1 ;;
  esac
}

detect_arch() {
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

# 置き場所を、末尾のスラッシュを外した絶対パスにする。PATH の案内と、PATH に入っているかの判定に使うため
install_dir() {
  if [ -n "${BOP_INSTALL_DIR:-}" ]; then
    target=$BOP_INSTALL_DIR
  elif [ -n "${HOME:-}" ]; then
    target=$HOME/.local/bin
  else
    fail 'HOME or BOP_INSTALL_DIR is required'
  fi
  case $target in
    /*) ;;
    *) target=$PWD/$target ;;
  esac
  while [ "$target" != / ] && [ "${target%/}" != "$target" ]; do target=${target%/}; done
  echo "$target"
}

main() {
  # 判定と道具の確かめは、何かを落とす前に済ませる
  os=$(detect_os) || unsupported
  arch=$(detect_arch "$os") || unsupported
  asset="bop-${os}-${arch}"

  command -v curl >/dev/null 2>&1 || fail 'curl is required'
  command -v sha256sum >/dev/null 2>&1 || command -v shasum >/dev/null 2>&1 || fail 'sha256sum or shasum is required to compute SHA-256'

  if [ -n "${BOP_DOWNLOAD_URL:-}" ]; then
    base=$BOP_DOWNLOAD_URL
    # checksums.txt も同じ場所から来るので、照合は場所そのものの正しさを保証しない
    printf 'bop install: downloading from a location that is not the official Release (%s)\n' "$base" >&2
  elif [ -n "${BOP_VERSION:-}" ]; then
    case $BOP_VERSION in
      *[!0-9A-Za-z.-]*) fail "BOP_VERSION has an invalid format (for example 0.2.0)" ;;
    esac
    base="$RELEASES/download/v${BOP_VERSION}"
  else
    base="$RELEASES/latest/download"
  fi
  dir=$(install_dir) || exit 1
  [ -d "$dir/bop" ] && fail "cannot install: ${dir}/bop is a directory"

  work=$(mktemp -d)
  staged=
  trap 'rm -rf "$work"; [ -z "$staged" ] || rm -f "$staged"' EXIT
  trap 'exit 1' HUP INT TERM

  download "$base/checksums.txt" "$work/checksums.txt" || fail "cannot download checksums.txt (${base})"
  download "$base/$asset" "$work/$asset" || fail "cannot download ${asset} (${base})"

  expected=$(awk -v name="$asset" '$2 == name { print $1 }' "$work/checksums.txt")
  [ -n "$expected" ] || fail "checksums.txt has no entry for ${asset}"
  [ "$(sha256 "$work/$asset")" = "$expected" ] || fail "the SHA-256 of ${asset} does not match checksums.txt; nothing was installed"

  # 同じディレクトリに一時の名前で写し、起動できると確かめてから名前を替える。
  # 前の bop を、書きかけのファイルや動かないバイナリ（musl や noexec の環境）で置き換えないため
  mkdir -p "$dir"
  staged=$(mktemp "$dir/.bop.XXXXXX")
  cat "$work/$asset" >"$staged"
  chmod 755 "$staged"
  version=$("$staged" --version 2>/dev/null) || fail "${asset} cannot run in this environment; the previous bop was kept"
  mv -f "$staged" "$dir/bop"
  staged=
  printf 'installed bop %s at %s\n' "$version" "$dir/bop"

  case ":$PATH:" in
    *":$dir:"*) ;;
    *)
      printf '%s is not in PATH. Add this line to your shell config (~/.zshrc or ~/.bashrc):\n' "$dir"
      # shellcheck disable=SC2016 # 利用者が設定に書く1行なので、$PATH は展開せずに出す
      printf '  export PATH="%s:$PATH"\n' "$dir"
      ;;
  esac
}

main "$@"
