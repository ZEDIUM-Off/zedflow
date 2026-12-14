# Changelog

## 0.3.1 — Portable installer

Install on macOS (Apple silicon or Intel) and Linux (ARM64 or x64) with Node.js 24.16+, curl and tar.
The installer now uses Node.js for checksums and file operations instead of requiring GNU coreutils.

```sh
curl -fsSL https://github.com/ZEDIUM-Off/zedflow/releases/download/v0.3.1/install.sh | sh
```

Run the installer to migrate a pre-manager Zedflow command.
Setup backs up recognized launchers at `~/.local/bin/zf` before switching. It preserves external launchers, source checkouts and user data.
Open a new terminal and run `zf doctor`.

Already using the distribution manager? Use `zf update`. This patch changes neither ZCP nor run data formats.

## 0.3.0 — Foundations

**The harness is a program.** Build, run and inspect agent harnesses as TypeScript state machines.

### Install and update

On Linux x64 or ARM64, use Node.js 24.16+, curl and GNU tar.

```sh
curl -fsSL https://github.com/ZEDIUM-Off/zedflow/releases/download/v0.3.0/install.sh | sh
```

Setup installs a private pnpm and adds `~/.local/bin` to your Bash or Zsh profile if needed.
Open a new terminal and run `zf version --packages` or `zf docs`.

The launcher installs private Zedflow archives side by side. pnpm installs locked external dependencies. No global npm package is required.
Use `zf update --check` to inspect the active channel. Use `zf rollback` to switch back without restoring project data.

### Changes since CodeCall

- Inspect and control runs through the client SDK, terminal and ZCP. Register roots explicitly.
- Read the same handbook from the installed CLI, offline site and agent skills.
- Run the verification example without a provider. Compare an accepted result with a rejected result.
- Use Zedflow's original code and documentation under Apache-2.0. Third-party terms still apply.

### Upgrade and compatibility

ZCP now requires `protocolVersion: "0.2.0"` during initialization. Update both peers together. Integer-style strings no longer work.
Replace `projects/list` and `projectId` with `roots/list` and `rootId`.
Archive old run data before switching incompatible storage formats. Port legacy JSON configuration to `zedflow.config.ts`.
A runtime switch does not migrate machines, credentials or runs.
