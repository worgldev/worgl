#!/usr/bin/env bash
# Town on mainnet. Claude via the long-lived Claude Code token in /root/.worgl-claude-token (600, never in the repo).
export CLAUDE_CODE_OAUTH_TOKEN="$(tr -d '\n' < /root/.worgl-claude-token)"
cd "$(dirname "$0")"
export TOWN_RPC=${TOWN_RPC:-$(grep '^RPC_URL=' ../.env | cut -d= -f2-)} TOWN_TICK_SEC=${TOWN_TICK_SEC:-300}
exec node run.mjs
