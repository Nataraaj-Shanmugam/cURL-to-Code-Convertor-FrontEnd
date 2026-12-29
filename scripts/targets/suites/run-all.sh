#!/usr/bin/env bash
# Generates every suite of definitions.ts as one kind of project, runs each against the harness's API, and
# searches the output and the reports of failing runs for the secrets.
# Usage: scripts/targets/suites/run-all.sh <out-dir> <project>     (a project of generate.ts, like python-pytest)
set -euo pipefail
out=$1
project=$2
here=$(cd "$(dirname "$0")" && pwd)
cd "$here/../../.."
npx vite-node scripts/targets/suites/generate.ts "$out" "/$project"

suites="accounts wide framework session certificates"
# Without a JSON library the flow of these two has no value to pass on.
[[ $project == java-httpclient* ]] || suites="$suites orders example"

case $project in
  playwright-ts)
    for suite in $suites options; do
      dir=$out/$suite/$project
      # Each suite lists the packages it needs, and an own framework brings its own package.json.
      [ -e "$dir/package.json" ] || cp "$out/accounts/$project/package.json" "$dir/package.json"
      (cd "$dir" && npm install --prefer-offline --no-audit --no-fund && npm install --no-save --prefer-offline --no-audit --no-fund typescript@5)
      # An own framework brings a tsconfig of its own.
      [ -e "$dir/tsconfig.json" ] || echo '{"compilerOptions":{"strict":true,"target":"ES2022","module":"ESNext","moduleResolution":"bundler","noEmit":true,"noUnusedLocals":true,"skipLibCheck":true,"types":["node"]},"include":["**/*.ts"],"exclude":["node_modules"]}' > "$dir/tsconfig.json"
      (cd "$dir" && npx tsc -p .)
    done
    run=(npx playwright test)
    ;;
  python-pytest)
    python -m pip install -q pyflakes
    for suite in $suites options; do
      # An own framework has its requirements already.
      [ ! -e "$out/$suite/$project/requirements.txt" ] || python -m pip install -q -r "$out/$suite/$project/requirements.txt"
      (cd "$out/$suite/$project" && python -m pyflakes .)
    done
    run=(python -m pytest -q)
    ;;
  *)
    (cd "$out/options/$project" && mvn -q -B test-compile)
    run=(mvn -q -B test)
    ;;
esac

for suite in $suites; do
  echo "::group::$suite"
  node "$here/run.mjs" "$out/$suite/$project" -- "${run[@]}"
  node "$here/leaks.mjs" "$out/$suite/$project" -- "${run[@]}"
  echo "::endgroup::"
done
node "$here/run.mjs" "$out/accounts/$project" --dotenv -- "${run[@]}"
node "$here/run.mjs" "$out/accounts/$project" --environment=qa -- "${run[@]}"
