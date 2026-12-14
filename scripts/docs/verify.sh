#!/usr/bin/env bash
# Exercise the packaged CLI from a clean consumer. Use only the bootstrap store.
set -euo pipefail
root=$(pwd -P)
export TMPDIR="$root/.artifacts/tmp"
test -s .artifacts/docs/site/index.html
test -s .artifacts/docs/site/brand.css
test -s .artifacts/docs/site/zedflow.svg
definition=$(sed -n "s/^description: //p" docs/domains/product/terms/run/TERM.md)
grep -Fq "<p>$definition</p>" .artifacts/docs/site/domains/product/terms/run/TERM.html
compgen -G '.artifacts/docs/site/assets/chunks/@localSearchIndex*.js' >/dev/null
archive=$(node -p 'const p=require("./package.json"); `${p.name}-${p.version}.tgz`')
consumer=$(mktemp -d "$root/.artifacts/cli/consumer-XXXXXX")
cd "$consumer"
printf '{"private":true,"type":"module","dependencies":{"zedflow":"file:../%s"}}\n' "$archive" >package.json
pnpm --ignore-workspace --store-dir="$root/.artifacts/pnpm-store" \
  --config.cache-dir="$root/.artifacts/pnpm-cache" install --offline --ignore-scripts
mkdir -p project/docs
cd project
printf 'Decoy\n' > docs/index.md
printf 'throw Error("Documentation must not load this file");\n' > zedflow.config.ts
zf="$consumer/node_modules/.bin/zf"
package=$(realpath "$consumer/node_modules/zedflow")
test "$("$zf" docs path)" = "$package/docs"
"$zf" docs | cmp - "$root/docs/index.md"
"$zf" docs domains/product/terms/run/TERM.md | cmp - "$root/docs/domains/product/terms/run/TERM.md"
"$zf" docs ../../docs/domains/agents/runtime.md | cmp - "$root/docs/domains/agents/runtime.md"
diff -r "$root/docs/domains" "$package/docs/domains"
diff -r "$root/.artifacts/docs/site" "$package/docs-site"
cmp "$root/docs/public/zedflow-banner.svg" "$package/docs/public/zedflow-banner.svg"

for source in docs skills; do
  (cd "$root" && find "$source" -type f ! -path 'docs/.vitepress/*' ! -path 'docs/public/*' -print0) |
    while IFS= read -r -d '' file; do cmp "$root/$file" "$package/$file"; done
done

# From outside the checkout, a coding agent follows an installed route without loading the project.
python3 -I "$root/scripts/docs/installed.py" "$zf" "$package"
