# Usage: bash .github/is-live.sh <address of the page> <status.json of the new page> [seconds]
# Waits until the live page has the new data. Fails if it still has not after three minutes. Every page has another
# status.json, because it contains the time when c3nav was asked for a new map.
set -euo pipefail
page=${1%/} new=$(cat "$2") seconds=${3:-180}
while true; do
	# The parameter avoids a copy in GitHub's cache.
	live=$(curl -fsSL -m 10 "$page/status.json?time=$(date +%s)" || true)
	if [ "$live" = "$new" ]; then echo "The page is live after $SECONDS seconds."; exit; fi
	if [ "$SECONDS" -ge "$seconds" ]; then break; fi
	sleep 5
done
echo "New:  $new"
echo "Live: $live"
exit 1
