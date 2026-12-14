#!/bin/sh
# Release template. The build pins the launcher, distribution and pnpm digests.
set -eu

fail() { printf 'Zedflow: %s\n' "$*" >&2; exit 1; }
get() { curl -fsSL --proto '=https' --proto-redir '=https' --retry 2 -o "$2" "$1"; }

install_pnpm() {
  platform=$(node -p 'process.arch + (process.report.getReport().header.glibcVersionRuntime ? "" : "-musl")')
  case "$platform" in
    arm64) hash='@ARM64@' ;;
    arm64-musl) hash='@ARM64_MUSL@' ;;
    x64) hash='@X64@' ;;
    x64-musl) hash='@X64_MUSL@' ;;
    *) fail "Unsupported Linux architecture: $platform" ;;
  esac
  pkg="exe.linux-$platform"
  printf 'Installing private pnpm %s...\n' '@PNPM@'
  get "https://registry.npmjs.org/@pnpm/$pkg/-/$pkg-@PNPM@.tgz" pnpm.tgz
  printf '%s  pnpm.tgz\n' "$hash" | sha512sum -c -
  mkdir -p managed/tools
  tar -xzf pnpm.tgz --strip-components=1 --no-same-owner -C managed/tools
  chmod 755 managed/tools/pnpm
}

expose() {
  mkdir -p "$HOME/.local/bin"
  if [ ! -L "$link" ]; then ln -sT "$home/bin/zf" "$link"; fi
  case ":$PATH:" in *":$HOME/.local/bin:"*) return ;; esac
  profile=''
  case "${SHELL:-}" in
    */bash) profile="$HOME/.bashrc" ;;
    */zsh) profile="${ZDOTDIR:-$HOME}/.zshrc" ;;
  esac
  line='export PATH="$PATH:$HOME/.local/bin"'
  if [ "${ZF_NO_MODIFY_PATH:-0}" != 1 ] && [ -n "$profile" ] && [ ! -L "$profile" ]; then
    if ! grep -Fqx "$line" "$profile" 2>/dev/null; then
      printf '\n# Zedflow\n%s\n' "$line" >> "$profile"
      printf 'Added ~/.local/bin to PATH in %s. Open a new terminal.\n' "$profile"
    fi
  fi
  printf 'For this shell: %s\n' "$line"
}

main() {
  umask 077
  case "$#:$*" in
    0:|'2:--channel release'|'2:--channel preview'|'2:--channel dev') ;;
    '2:--version '*) printf '%s\n' "$2" | grep -Eq '^[0-9]+\.[0-9]+\.[0-9]+(-(alpha|beta|rc|dev)\.[0-9]+)?$' || fail 'Invalid version' ;;
    *) fail 'Usage: install.sh [--channel release|preview|dev | --version x.y.z]' ;;
  esac
  for tool in node curl tar sha256sum sha512sum; do
    command -v "$tool" >/dev/null || fail "Missing $tool"
  done
  node -e 'const [major,minor]=process.versions.node.split(".").map(Number);process.exit(process.platform==="linux" && (major>24 || major===24 && minor>=16) ? 0 : 1)' || fail 'Requires Linux and Node.js 24.16+'
  case "${HOME:-}" in /*) ;; *) fail 'Set HOME to an absolute path' ;; esac
  home=${ZF_INSTALL_HOME:-${XDG_DATA_HOME:-$HOME/.local/share}/zedflow}
  case "$home" in /*) ;; *) fail 'Use an absolute installation directory' ;; esac
  link="$HOME/.local/bin/zf"
  if [ -e "$link" ] || [ -L "$link" ]; then
    [ "$(readlink "$link" || :)" = "$home/bin/zf" ] || fail "Refusing to replace $link"
  fi
  existing=$(command -v zf || :)
  case "$existing" in ''|"$link"|"$home/bin/zf") ;; *) fail "Another zf is on PATH: $existing" ;; esac
  if [ -e "$home" ] || [ -L "$home" ]; then
    [ -x "$home/bin/zf" ] && [ -f "$home/installations.json" ] || fail "Refusing to replace $home"
    expose
    printf 'Already installed. Use zf update to upgrade.\n'
    return
  fi
  parent=$(dirname "$home")
  mkdir -p "$parent"
  work=$(mktemp -d "$parent/.zedflow-setup-XXXXXXXX")
  trap 'rm -rf -- "$work"' EXIT
  trap 'exit 1' HUP INT TERM
  cd "$work"
  export ZF_INSTALL_HOME="$work/managed"
  base='https://github.com/ZEDIUM-Off/zedflow/releases/download/v@VERSION@'
  printf 'Installing Zedflow %s...\n' '@VERSION@'
  get "$base/zf.mjs" zf.mjs
  printf '%s  zf.mjs\n' '@LAUNCHER@' | sha256sum -c -
  install_pnpm
  node zf.mjs setup >/dev/null
  if [ "$#" = 0 ]; then
    get "$base/zedflow-@VERSION@.tgz" archive.tgz
    managed/bin/zf install ./archive.tgz --sha256 '@ARCHIVE@'
    managed/bin/zf use '@VERSION@'
  else
    managed/bin/zf install "$2"
    managed/bin/zf use "$2"
  fi
  managed/bin/zf --version
  mv -Tn managed "$home"
  [ ! -d managed ] || fail "Refusing to replace $home"
  expose
  printf 'Ready. Try zf docs or run "%s" docs now.\n' "$link"
}

main "$@"
