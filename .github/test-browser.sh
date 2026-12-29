#!/usr/bin/env bash
# Runs the tests in e2e/ with the image of Playwright. It contains the browsers with everything they need. Installing that
# separately takes many minutes when the servers of Ubuntu are slow, and nothing could be published meanwhile.
set -euo pipefail

version=$(jq -r '.packages["node_modules/@playwright/test"].version' package-lock.json)
docker run --rm --init --ipc=host -v "$PWD:/work" -w /work -e CI "mcr.microsoft.com/playwright:v$version-noble" npx playwright test
