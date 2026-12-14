---
description: Read before choosing versions or preparing a GitHub Release.
---

# Release Zedflow

## Purpose

Qualify one [installable distribution](../../installation.md) while allowing each component and [ZCP](../../../clients/zcp.md) to evolve independently.

## Preconditions

Use a [Gitflow mission](../gitflow/PROTOCOL.md).
Keep all manifests private.
Require separate operator approval for promotion, tagging, pushes, drafts on GitHub and publication.

## Operations

1. Run `pnpm release:plan` with fetched release tags or supply a base commit.
2. Review public changes since that base.
3. Set each changed component's version in its own `package.json`.
   After external dependency changes, run `pnpm release:lock` with a populated bootstrap cache. Review the distribution lockfile.
4. Change `PROTOCOL_VERSION` for wire changes. Update both peers, external fixtures and the handshake guide together.
5. Run `pnpm release:prepare <version>` for the distribution alone.
6. Add a `## <version> — <title>` section to `CHANGELOG.md`.
7. Document breaking contracts, affected users, migration steps and data risks. State when automatic migration is unavailable.
8. Regenerate [test attestations](../../qa-and-testing.md#attestations) and commit the reviewed inputs.
9. Run `pnpm release:check` from a clean checkout. Inspect the local draft and checksums under `.artifacts/cli/`.
10. After approval, tag the qualified commit with an annotated `v<version>` tag. Push only approved refs.
11. Use `gh release create --verify-tag --draft` with that tag, notes, archive, manifest, launcher, `install.sh` and `SHA256SUMS`.
12. Mark `dev` and `preview` builds as prereleases. Inspect GitHub asset digests before requesting publication approval.

Use [SemVer](https://semver.org/) without `v` in manifests and on the wire.
Before 1.0, use patches for compatible corrections and minors for public additions or incompatible changes.
Evaluate each contract separately. Internal changes need not change ZCP.
The handshake requires an exact match; coordinate even compatible protocol updates.

| Channel | Version form |
| --- | --- |
| dev | `0.4.0-dev.1` or a linked checkout |
| preview | `0.4.0-alpha.1`, `0.4.0-beta.1`, `0.4.0-rc.1` |
| release | `0.4.0` |

## Failure and recovery

Stop on failed checks or a changed revision.
Rebuild after correcting the source. Never move a published tag or replace its assets.
Publish a new version for corrections.
