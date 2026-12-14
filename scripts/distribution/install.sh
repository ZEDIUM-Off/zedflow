#!/bin/sh
# Release template. The build pins the launcher, distribution and pnpm digests.
set -eu

fail() { printf 'Zedflow: %s\n' "$*" >&2; exit 1; }
get() { curl -fsSL --proto '=https' --proto-redir '=https' --retry 2 -o "$2" "$1"; }

verify() {
  node -e '
    const [algorithm, expected, path] = process.argv.slice(1);
    const actual = require("node:crypto").createHash(algorithm).update(require("node:fs").readFileSync(path)).digest("hex");
    if (actual !== expected) { console.error(`Checksum mismatch: ${path}`); process.exit(1); }
  ' "$@"
}

activate() {
  node --input-type=module - "$home" "$link" "$existing" "$@" <<'ZEDFLOW_ACTIVATE'
@ACTIVATE@
ZEDFLOW_ACTIVATE
}

platform_pin() {
  platform=$(node -p 'process.platform + "-" + process.arch + (process.platform === "linux" && !process.report.getReport().header.glibcVersionRuntime ? "-musl" : "")')
  case "$platform" in
    darwin-arm64) hash='@DARWIN_ARM64@' ;;
    darwin-x64) hash='@DARWIN_X64@' ;;
    linux-arm64) hash='@LINUX_ARM64@' ;;
    linux-arm64-musl) hash='@LINUX_ARM64_MUSL@' ;;
    linux-x64) hash='@LINUX_X64@' ;;
    linux-x64-musl) hash='@LINUX_X64_MUSL@' ;;
    *) fail "Unsupported platform: $platform. Use Linux or macOS on x64 or ARM64." ;;
  esac
  pkg="exe.$platform"
}

install_pnpm() {
  printf 'Installing private pnpm %s...\n' '@PNPM@'
  get "https://registry.npmjs.org/@pnpm/$pkg/-/$pkg-@PNPM@.tgz" pnpm.tgz
  verify sha512 "$hash" pnpm.tgz
  mkdir -p managed/tools
  tar -xzf pnpm.tgz --strip-components=1 --no-same-owner -C managed/tools
  chmod 755 managed/tools/pnpm
}

expose() {
  case "$existing" in
    ''|"$link"|"$home/bin/zf") case ":$PATH:" in *":$HOME/.local/bin:"*) return ;; esac ;;
    *) printf 'Leaving the previous Zedflow at %s. Prioritizing ~/.local/bin.\n' "$existing" ;;
  esac
  profile=''
  case "${SHELL:-}" in
    */bash)
      profile="$HOME/.bashrc"
      case "$platform" in
        darwin-*)
          # Terminal.app opens login shells. Do not mask an existing login profile.
          profile="$HOME/.bash_profile"
          for file in .bash_profile .bash_login .profile; do
            if [ -f "$HOME/$file" ]; then profile="$HOME/$file"; break; fi
          done ;;
      esac ;;
    */zsh) profile="${ZDOTDIR:-$HOME}/.zshrc" ;;
  esac
  line='export PATH="$HOME/.local/bin:$PATH"'
  if [ "${ZF_NO_MODIFY_PATH:-0}" != 1 ] && [ -n "$profile" ] && [ ! -L "$profile" ]; then
    if ! grep -Fqx "$line" "$profile" 2>/dev/null; then
      printf '\n# Zedflow\n%s\n' "$line" >> "$profile"
      printf 'Added ~/.local/bin to PATH in %s. Open a new terminal.\n' "$profile"
    elif [ -n "$existing" ] && [ "$existing" != "$link" ]; then
      printf 'If the old zf still takes precedence, move the Zedflow PATH line to the end of %s.\n' "$profile"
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
  for tool in node curl tar; do
    command -v "$tool" >/dev/null || fail "Missing $tool"
  done
  node -e 'const [major,minor]=process.versions.node.split(".").map(Number);process.exit((major>24 || major===24 && minor>=16) ? 0 : 1)' || fail 'Requires Node.js 24.16+'
  platform_pin
  case "${HOME:-}" in /*) ;; *) fail 'Set HOME to an absolute path' ;; esac
  home=${ZF_INSTALL_HOME:-${XDG_DATA_HOME:-$HOME/.local/share}/zedflow}
  case "$home" in /*) ;; *) fail 'Use an absolute installation directory' ;; esac
  link="$HOME/.local/bin/zf"
  existing=$(command -v zf || :)
  activate
  if [ -f "$home/installations.json" ]; then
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
  verify sha256 '@LAUNCHER@' zf.mjs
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
  activate "$work/managed"
  expose
  printf 'Ready. Try zf docs or run "%s" docs now.\n' "$link"
}

main "$@"
