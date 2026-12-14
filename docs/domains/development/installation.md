---
description: Read before installing, switching or updating a Zedflow distribution.
---

# Manage installations

Install GNU tar, Node.js 24.16+ and pnpm 12.18+ on Linux.
The launcher uses POSIX symlinks and `execve`.
Zedflow ships through [GitHub Releases](https://github.com/ZEDIUM-Off/zedflow/releases), not the public npm registry.
pnpm installs external dependencies from the frozen lockfile inside the verified archive.

## Bootstrap once

Choose a release with a `zf.mjs` launcher.
Download it from the official repository.
Compare `sha256sum zf.mjs` with the asset digest on GitHub before executing it.
Alternatively, use `.artifacts/cli/zf.mjs` after `pnpm pack:cli` in a trusted, bootstrapped checkout.

```sh
node zf.mjs setup
export PATH="${ZF_INSTALL_HOME:-${XDG_DATA_HOME:-$HOME/.local/share}/zedflow}/bin:$PATH"
command -v zf
zf versions --help
```

Persist that PATH in your shell profile.
Set an absolute `ZF_INSTALL_HOME` before setup to use another private directory.
Keep it outside projects and separate from credentials and run data.
Setup leaves existing PATH entries and checkout links alone.
Only the launcher follows `zf use`; `pnpm zf` inside a checkout always runs its source.

## Install and activate

```sh
zf versions --remote
zf install release
zf use release
zf --version
zf version --packages
zf doctor
```

`install` stages and probes a distribution without selecting it.
`use` selects an installed version for subsequent launches.
Replace `release` with `preview`, `dev` or an exact version without `v`.
Remote installs verify the archive against the official GitHub asset digest over HTTPS.
This trusts GitHub and the publisher, not a separate signing key.

For a local archive, keep its trusted `SHA256SUMS` beside it or supply `--sha256 <hex>`.
A matching checksum alone does not establish trust.
Installation executes the selected code to check it.

```sh
zf install ./zedflow-0.3.0.tgz
zf use 0.3.0
zf install --link /absolute/path/to/zedflow
zf use local
```

Link only a trusted checkout after running `bash scripts/install.sh` there.
Update that checkout yourself with Git.

## Maintain

```sh
zf versions --json
zf versions --remote --channel preview
zf update --check
zf update
zf rollback
zf uninstall local
```

Review [migration notes](protocols/release/PROTOCOL.md) before updating across minor versions.
`update` activates a newer distribution on the same channel, never a downgrade.
Updates do not replace the standalone launcher.
`rollback` switches to the previous installation, even when the active runtime cannot start.
Neither operation restores or converts run data.
Stop affected processes before removing an inactive version with `zf uninstall <version>`.
Removing `local` forgets the link without deleting the checkout.

After an interrupted write, check for running installers before inspecting `.changing` under the installation home.
Compare `installations.json` with `versions/`. Move unregistered folders aside before removing a stale lock.
