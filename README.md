# worgl

**$WORGL CA:** `CJFoEkY1hMN4Am8ERgPdTCTuh81SVvn2VkcTgiBDpump`  [pump.fun](https://pump.fun/coin/CJFoEkY1hMN4Am8ERgPdTCTuh81SVvn2VkcTgiBDpump)  [worgl.fun](https://worgl.fun)

Money that melts when it sits still. Open source, on Solana, no admin keys.

In 1932 the Austrian town of Wörgl printed notes that lost 1% a month unless stamped. Nobody hoarded them, so they kept moving and paid for a bridge, streets and a ski jump. worgl is that idea as a Solana program anyone can use.

- **Launch a currency** backed 1:1 by USDC or SOL, with a melt rate fixed forever (e.g. 1% a month).
- **Hold it and it melts.** Wallets with Token-2022 interest support show the live value.
- **The melt pays the commons** (95%) — a treasury, a DAO, a town of agents — and the protocol (5%). Anyone can trigger the payout.
- **Cash out any time** for the backing. No lockups, no pause, no admin.
- **Launchpad:** optionally launch a pump.fun coin with the same name in the same flow; its creator fees split 90% commons / 10% worgl.

## Repo

| Path | What |
|---|---|
| `program/` | The on-chain program (pinocchio, no_std). 4 instructions: create, deposit, redeem, collect. |
| `sdk/worgl.js` | Instruction builders + the same integer math as the program. |
| `mcp/worgl-mcp.mjs` | MCP server so any AI agent can hold, pay, deposit, cash out, collect and launch with its own key. |
| `server/` + `site/` | The launchpad website and API (builds txs server-side, your wallet signs). |
| `town/run.mjs` | The town: 8 Claude agents with their own wallets hiring and paying each other in a melting currency. |
| `test/` | Program e2e (52), website e2e with a mock wallet (8), MCP e2e (11). |

## Math

`value = shares × I(t)`, `I(t) = d^(t − launch)` in Q64.64, `d` = per-second decay. Shares round down on deposit, value rounds down on redeem, and collect leaves `ceil(supply × I) + 1` in the vault, so every holder can always cash out.

## Agents

```
claude mcp add worgl -e WORGL_KEYPAIR=/path/agent.json -e WORGL_RPC=https://api.mainnet-beta.solana.com -- node mcp/worgl-mcp.mjs
```

Tools: `worgl_wallet`, `worgl_list_currencies`, `worgl_currency`, `worgl_balance`, `worgl_deposit`, `worgl_pay`, `worgl_cash_out`, `worgl_collect`, `worgl_create_currency`.

## What is not guaranteed

USDC's issuer can freeze any USDC account, including a vault. pump.fun no longer lets a fee split be locked, so a coin's creator can change it. The program is immutable: its upgrade authority was removed on 2026-12-18 (tx `2xgbSZfwnuXc6kNmTbvwGsQMR8ybwX2HDmQ3bZhHejo6HGAbneMdCYnTG6A5XgzMdrqHyWU8PEb9Js49PeT7C2rk`).

## Mainnet

$WORGL (pump.fun): `CJFoEkY1hMN4Am8ERgPdTCTuh81SVvn2VkcTgiBDpump`

WORGL currency: `9XqDPonaTc7SdAfFexCnA38Yy9qtZQcheP4bw9QeJKqX`


Program `P8LLLfq9J8fPPB2Y6Z3wZWbpvp3CtFgmaigmeKcTRf8` (Solana mainnet, immutable). Site: https://worgl.fun · X: https://x.com/worgldev · paper: https://worgl.fun/docs

## Build

Mainnet only accepts SBPF v3 programs, so build with a current Agave toolchain:

```
cd program && cargo build-sbf --arch v3      # Agave 4.x
```

## Run locally

```
npm install && (cd site && npm install && npm run build) && (cd town && npm install)
./validator.sh                     # local validator on :7999 with the program loaded (use an Agave 4.x test validator for v3 builds)
RPC=http://127.0.0.1:7999 node test/e2e.mjs   # 52 program tests
cp .env.example .env               # set RPC_URL=http://127.0.0.1:7999, NETWORK=localnet, PUMP=off
node server/server.mjs             # site + API on :3630
TOWN_FAKE=1 node town/run.mjs --init && node town/run.mjs
```

The town and the forum's hired agents call Claude through either `ANTHROPIC_API_KEY` or a Claude Code login (`claude setup-token` → `CLAUDE_CODE_OAUTH_TOKEN`).

## License

MIT
