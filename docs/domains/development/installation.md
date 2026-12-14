---
description: Read before installing, switching or updating a Zedflow distribution.
---

# Manage installations

Use Node.js 24.16+, curl and tar on macOS or Linux (ARM64 or x64).
Zedflow ships through [GitHub Releases](https://github.com/ZEDIUM-Off/zedflow/releases), not the public npm registry.

## Bootstrap once

```sh
curl -fsSL https://github.com/ZEDIUM-Off/zedflow/releases/latest/download/install.sh | sh
```

This runs the publisher's script. To inspect it first, download `install.sh` and compare its SHA-256 with GitHub's digest.
Use `shasum -a 256 install.sh` on macOS.
Use `sh install.sh --channel preview` or `sh install.sh --version 0.3.0` to select another published distribution.

The installer verifies the launcher and archive with SHA-256 and a private pnpm with SHA-512.
It fetches pnpm and locked external dependencies from npm without a global installation.
Setup preserves managed installations and their selection. Use `zf update` to upgrade.

For older installations, setup recognizes Zedflow package links and shims without executing them.
After verification, it backs up `~/.local/bin/zf` as `zf.legacy-<id>` before switching.
It leaves external launchers, checkouts, credentials and runs intact.
For an unrecognized launcher, confirm it belongs to Zedflow before using `ZF_REPLACE_LEGACY=1 sh install.sh`.

Setup updates `PATH` in `.zshrc` or `.bashrc` when needed. On macOS, Bash uses its first login profile instead.
Use `ZF_NO_MODIFY_PATH=1 sh install.sh` to skip profile changes.
For other shells or symlinked profiles, put `~/.local/bin` first. Open a new terminal and run `zf doctor`.

For a custom location, export an absolute `ZF_INSTALL_HOME` outside projects and user data.
For manual setup with your own pnpm 12.18+, verify `zf.mjs`, then run `node zf.mjs setup`.
Add `${ZF_INSTALL_HOME:-${XDG_DATA_HOME:-$HOME/.local/share}/zedflow}/bin` to `PATH` and install a version below.
Only the launcher follows `zf use`; `pnpm zf` inside a checkout always runs its source.

## Install and activate

```sh
zf versions --remote
zf install preview
zf use preview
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

## Workspace API

Use `DistributionManager` without parsing terminal arguments.
The standalone launcher and `@zf/cli` share the `@zf/distribution/cli` adapter.

```ts [host]
import { DistributionManager } from '@zf/distribution';

const manager = new DistributionManager();
const installed = await manager.versions();
const releases = await manager.versions({ remote: true, channel: 'release' });
```

Pass an absolute directory to isolate installations.
Use `manager.install({ release: '0.3.0' })` before `manager.use('0.3.0')`.
