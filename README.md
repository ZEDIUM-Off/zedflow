# Zedflow

Build [machines](docs/domains/product/terms/machine/TERM.md) in TypeScript with XState v6.
Choose where to use models, tools and ordinary code.
Inspect and resume individual [runs](docs/domains/product/terms/run/TERM.md) on your own host.

Zedflow is a source-available pre-release under [PolyForm Noncommercial 1.0.0](LICENSE), for noncommercial use only.

## Start from source

Check `engines` and `packageManager` in [package.json](package.json).
Run these commands at the project root:

```sh
bash scripts/install.sh
pnpm zf --help
pnpm docs:dev
```

Start with the [documentation index](docs/index.md).
Build a [counter](docs/domains/clients/authoring.md) and [connect two terminals](docs/domains/clients/operations.md) without a model provider.
Read [local documentation](docs/domains/development/handbook.md) to use the same pages offline or from an agent.
