# Usage: bash .github/open-issue.sh <start of the title> <map> < text
# Opens an issue for MichaelKreil, because an organization cannot be an assignee. There is only one open issue with the
# same start at a time. If it is closed, the next one comes with the next change of the map.
set -euo pipefail
start=$1 map=$2
issues=$(gh api "repos/$GITHUB_REPOSITORY/issues?creator=github-actions%5Bbot%5D&state=all&per_page=100")
known=$(jq --arg start "$start" --arg map "$map" '[.[] | select(.title | startswith($start)) | select(.state == "open" or (.title | endswith($map)))] | length' <<< "$issues")
if [ "$known" != 0 ]; then exit; fi
gh issue create --repo "$GITHUB_REPOSITORY" --assignee MichaelKreil --title "$start for map $map" --body-file -
