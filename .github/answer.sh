#!/usr/bin/env bash
# Usage: bash .github/answer.sh <number of the issue> < text
# Writes a comment to an issue, or replaces the last one from here, so that there is only one with the newest result.
set -euo pipefail
gh issue comment "$1" --repo "$GITHUB_REPOSITORY" --edit-last --create-if-none --body-file -
