# Drives a browser as tests and scrapers do: over pipes and over a WebSocket.
export CHROME=$(ls /opt/google/chrome/chrome /usr/bin/chromium /usr/bin/chromium-browser 2> /dev/null | head -1)
pup() { t puppeteer-pipe node uses.cjs puppeteer pipe; t puppeteer-socket node uses.cjs puppeteer socket; }
play() { t playwright node uses.cjs playwright; t playwright-server node uses.cjs playwright server; }
if [ -n "$CHROME" ]; then parts pup play; else echo "== no browser here"; fi
