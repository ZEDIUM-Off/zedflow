# Changelog

## 0.3.0 — Foundations

**The harness is a program.** Build, run and inspect agent harnesses as TypeScript state machines.

### Install and update

Download `zf.mjs` from this GitHub Release. Verify its SHA-256 digest against the GitHub asset metadata before execution.
Use GNU tar, Node.js 24.16+ and pnpm 12.18+ on Linux.

```sh
node zf.mjs setup
export PATH="${ZF_INSTALL_HOME:-${XDG_DATA_HOME:-$HOME/.local/share}/zedflow}/bin:$PATH"
zf install 0.3.0
zf use 0.3.0
zf version --packages
zf docs
```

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
