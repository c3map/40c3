#!/usr/bin/env bash
# Usage: bash .github/propose.sh <number of the issue> < text of the issue
# Puts the places of an issue on a branch of its own, and opens a pull request or renews it.
set -euo pipefail
issue=$1
branch=issue-$issue
title="Add places from issue #$issue"

git fetch --quiet origin main
git switch --quiet --force-create "$branch" origin/main
if ! places=$(node scripts/propose.ts); then
  echo "$places"
  exit 1
fi
git config user.name 'github-actions[bot]'
git config user.email '41898282+github-actions[bot]@users.noreply.github.com'
git add map/places
git commit --quiet --message "$title"
git push --quiet --force origin "$branch"

text="$places

These lines passed all tests before this was opened. The links show the positions. Merging publishes them, and closes the issue. GitHub may ask to approve another run of the tests, which is not necessary.

Closes #$issue"
# A fork can have a branch with the same name.
open=$(gh pr list --repo "$GITHUB_REPOSITORY" --state open --head "$branch" --json number,isCrossRepository --jq 'map(select(.isCrossRepository | not))[0].number // empty')
if [ -n "$open" ]; then
  gh pr edit "$open" --repo "$GITHUB_REPOSITORY" --body "$text"
  exit
fi
if gh pr create --repo "$GITHUB_REPOSITORY" --head "$branch" --base main --title "$title" --body "$text"; then
  next='A pull request is open now.'
else
  echo '::warning::GitHub Actions may not open pull requests. This can be allowed in the settings of the organization and of the repository, in "Actions" > "General".'
  next="[Open a pull request](https://github.com/$GITHUB_REPOSITORY/compare/main...$branch?expand=1) with \`Closes #$issue\` in its text."
fi
bash .github/answer.sh "$issue" <<END_OF_TEXT
Thank you! All tests have passed. The map shows this as soon as somebody has looked at it and accepts it:

$places

$next
END_OF_TEXT
