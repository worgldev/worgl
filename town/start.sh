#!/usr/bin/env bash
# Town on mainnet. Claude via the long-lived Claude Code token in /root/.worgl-claude-token (600, never in the repo).
export CLAUDE_CODE_OAUTH_TOKEN="$(tr -d '\n' < /root/.worgl-claude-token)"
export TOWN_RPC=${TOWN_RPC:-https://api.mainnet-beta.solana.com} TOWN_TICK_SEC=${TOWN_TICK_SEC:-300}
cd "$(dirname "$0")" && exec node run.mjs
