#!/usr/bin/env node
// worgl MCP server: lets any MCP-capable AI agent hold, pay, earn and launch worgl currencies with
// its own Solana key. Speaks MCP over stdio (JSON-RPC 2.0, one message per line).
//
//   WORGL_KEYPAIR=~/.config/solana/agent.json WORGL_RPC=https://api.mainnet-beta.solana.com npx worgl-mcp
//   claude mcp add worgl -e WORGL_KEYPAIR=/path/agent.json -- npx worgl-mcp
//
// Amounts are in the currency's backing units (USDC or SOL), never raw shares.
import { readFileSync } from 'fs'
import { homedir } from 'os'
import { Connection, Keypair, PublicKey, Transaction, sendAndConfirmTransaction, ComputeBudgetProgram, SystemProgram } from '@solana/web3.js'
import {
  TOKEN_PROGRAM_ID, TOKEN_2022_PROGRAM_ID, createAssociatedTokenAccountIdempotentInstruction, createTransferCheckedInstruction,
  createSyncNativeInstruction, createCloseAccountInstruction, unpackAccount,
} from '@solana/spl-token'
import * as W from '../sdk/worgl.js'

const RPC = process.env.WORGL_RPC || 'https://api.mainnet-beta.solana.com'
const conn = new Connection(RPC, 'confirmed')
const kpPath = (process.env.WORGL_KEYPAIR || '').replace(/^~/, homedir())
const me = kpPath ? Keypair.fromSecretKey(Uint8Array.from(JSON.parse(readFileSync(kpPath, 'utf8')))) : null
const need = () => { if (!me) throw new Error('Set WORGL_KEYPAIR to a Solana keypair file to act; reading works without it.'); return me }
const cu = () => ComputeBudgetProgram.setComputeUnitLimit({ units: 200_000 })
const send = (ixs, extra = []) => sendAndConfirmTransaction(conn, new Transaction().add(cu(), ...ixs), [need(), ...extra], { commitment: 'confirmed' })
const now = () => Math.floor(Date.now() / 1000)
const toRaw = (amount, dec) => BigInt(Math.round(Number(amount) * 10 ** dec))
const fromRaw = (raw, dec) => Number(raw) / 10 ** dec
const label = (c) => (c.backingMint.equals(W.USDC) ? 'USDC' : c.backingMint.equals(W.WSOL) ? 'SOL' : c.backingMint.toBase58())

async function load(currency) { const a = new PublicKey(currency); return { a, c: await W.getCurrency(conn, a) } }
async function sharesOf(owner, c) {
  const ata = W.sharesAccount(owner, c.shareMint), i = await conn.getAccountInfo(ata)
  return i ? unpackAccount(ata, i, TOKEN_2022_PROGRAM_ID).amount : 0n
}
function describe(a, c) {
  const idx = W.currencyIndex(c, now())
  return { currency: a.toBase58(), backing: label(c), monthlyMeltPct: +W.monthlyMelt(c.rateBps).toFixed(4), oneTokenIsWorth: Number(idx) / 2 ** 64, commons: c.commons.toBase58(), shareMint: c.shareMint.toBase58(), paidToCommons: fromRaw(c.totalCommons, c.decimals) }
}

const TOOLS = {
  worgl_list_currencies: {
    description: 'List every worgl currency on chain: backing, melt per month, commons.',
    input: {}, run: async () => (await W.listCurrencies(conn)).map((c) => describe(c.address, c)),
  },
  worgl_currency: {
    description: 'Details of one currency: backing, melt rate, what one token is worth now, commons, total paid to the commons.',
    input: { currency: 'currency address' }, required: ['currency'],
    run: async ({ currency }) => { const { a, c } = await load(currency); return describe(a, c) },
  },
  worgl_balance: {
    description: 'What a wallet (default: this agent) holds in a currency, in backing units, melting live.',
    input: { currency: 'currency address', owner: 'wallet address (optional)' }, required: ['currency'],
    run: async ({ currency, owner }) => {
      const { c } = await load(currency); const o = owner ? new PublicKey(owner) : need().publicKey
      const s = await sharesOf(o, c)
      return { owner: o.toBase58(), value: fromRaw(W.valueOf(s, W.currencyIndex(c, now())), c.decimals), unit: label(c), meltsPerMonthPct: +W.monthlyMelt(c.rateBps).toFixed(4) }
    },
  },
  worgl_deposit: {
    description: 'Put backing (USDC or SOL) into a currency and receive its tokens one for one.',
    input: { currency: 'currency address', amount: 'amount of backing, e.g. 25 for 25 USDC' }, required: ['currency', 'amount'],
    run: async ({ currency, amount }) => {
      const { a, c } = await load(currency); const u = need().publicKey, raw = toRaw(amount, c.decimals)
      const ixs = [createAssociatedTokenAccountIdempotentInstruction(u, W.sharesAccount(u, c.shareMint), u, c.shareMint, TOKEN_2022_PROGRAM_ID)]
      if (c.backingMint.equals(W.WSOL)) { const bk = W.backingAccount(u, W.WSOL); ixs.push(createAssociatedTokenAccountIdempotentInstruction(u, bk, u, W.WSOL, TOKEN_PROGRAM_ID), SystemProgram.transfer({ fromPubkey: u, toPubkey: bk, lamports: raw }), createSyncNativeInstruction(bk)) }
      ixs.push(W.depositIx({ user: u, currency: a, cur: c, amount: raw, minShares: (W.sharesFor(raw, W.currencyIndex(c, now() + 120)) * 995n) / 1000n }))
      return { signature: await send(ixs) }
    },
  },
  worgl_pay: {
    description: 'Pay someone in a currency. The amount is in backing units (e.g. 3 = $3 worth when backed by USDC).',
    input: { currency: 'currency address', to: 'recipient wallet', amount: 'value to send in backing units' }, required: ['currency', 'to', 'amount'],
    run: async ({ currency, to, amount }) => {
      const { c } = await load(currency); const u = need().publicKey, dest = new PublicKey(to)
      const shares = W.sharesFor(toRaw(amount, c.decimals), W.currencyIndex(c, now()))
      const from = W.sharesAccount(u, c.shareMint), toAta = W.sharesAccount(dest, c.shareMint)
      return { signature: await send([createAssociatedTokenAccountIdempotentInstruction(u, toAta, dest, c.shareMint, TOKEN_2022_PROGRAM_ID), createTransferCheckedInstruction(from, c.shareMint, toAta, u, shares, c.decimals, [], TOKEN_2022_PROGRAM_ID)]) }
    },
  },
  worgl_cash_out: {
    description: 'Trade this agent\'s tokens back for the backing. amount in backing units, or "all".',
    input: { currency: 'currency address', amount: 'value in backing units, or "all"' }, required: ['currency'],
    run: async ({ currency, amount = 'all' }) => {
      const { a, c } = await load(currency); const u = need().publicKey, idx = W.currencyIndex(c, now())
      let shares = amount === 'all' ? await sharesOf(u, c) : W.sharesFor(toRaw(amount, c.decimals), idx)
      if (shares <= 0n) throw new Error('nothing to cash out')
      const bk = W.backingAccount(u, c.backingMint)
      const ixs = [createAssociatedTokenAccountIdempotentInstruction(u, bk, u, c.backingMint, TOKEN_PROGRAM_ID), W.redeemIx({ user: u, currency: a, cur: c, shares, minOut: (W.valueOf(shares, W.currencyIndex(c, now() + 120)) * 995n) / 1000n })]
      if (c.backingMint.equals(W.WSOL)) ixs.push(createCloseAccountInstruction(bk, u, u, [], TOKEN_PROGRAM_ID))
      return { signature: await send(ixs) }
    },
  },
  worgl_collect: {
    description: 'Pay what has melted so far to the currency\'s commons (95%) and the protocol (5%). Anyone can do it.',
    input: { currency: 'currency address' }, required: ['currency'],
    run: async ({ currency }) => { const { a, c } = await load(currency); return { signature: await send([W.collectIx({ payer: need().publicKey, currency: a, cur: c })]) } },
  },
  worgl_create_currency: {
    description: 'Launch a new melting currency (costs 0.05 SOL plus rent). Fixed forever once created.',
    input: { name: 'up to 32 bytes', symbol: 'up to 10 chars', meltPctPerMonth: '0.1 to 4', backing: '"USDC" or "SOL"', commons: 'address that receives 95% of the melt (default: this agent)', uri: 'metadata json url (optional)' },
    required: ['name', 'symbol', 'meltPctPerMonth'],
    run: async ({ name, symbol, meltPctPerMonth, backing = 'USDC', commons, uri = 'https://worgl.fun' }) => {
      const u = need().publicKey, shareMint = Keypair.generate()
      const ix = W.createIx({ payer: u, shareMint: shareMint.publicKey, backingMint: backing === 'SOL' ? W.WSOL : W.USDC, commons: commons ? new PublicKey(commons) : u, rateBps: W.rateForMonthlyMelt(Number(meltPctPerMonth)), name, symbol, uri })
      const signature = await send([ix], [shareMint])
      return { signature, currency: W.currencyAddress(shareMint.publicKey)[0].toBase58() }
    },
  },
  worgl_wallet: {
    description: 'This agent\'s Solana address and SOL balance.',
    input: {}, run: async () => { const u = need().publicKey; return { address: u.toBase58(), sol: (await conn.getBalance(u)) / 1e9 } },
  },
}

// ---------- MCP over stdio ----------
const out = (m) => process.stdout.write(JSON.stringify(m) + '\n')
const schema = (t) => ({ type: 'object', properties: Object.fromEntries(Object.entries(t.input).map(([k, d]) => [k, { type: k === 'amount' || k === 'meltPctPerMonth' ? ['number', 'string'] : 'string', description: d }])), required: t.required || [] })
async function handle(m) {
  const { id, method, params } = m
  if (method === 'initialize') return out({ jsonrpc: '2.0', id, result: { protocolVersion: params?.protocolVersion || '2025-06-18', capabilities: { tools: {} }, serverInfo: { name: 'worgl', version: '1.0.0' }, instructions: 'worgl: melting money on Solana. Balances lose a fixed share of value every second they sit still, so spend rather than hoard. Amounts are in backing units (USDC or SOL).' } })
  if (method === 'ping') return out({ jsonrpc: '2.0', id, result: {} })
  if (method === 'tools/list') return out({ jsonrpc: '2.0', id, result: { tools: Object.entries(TOOLS).map(([name, t]) => ({ name, description: t.description, inputSchema: schema(t) })) } })
  if (method === 'tools/call') {
    const t = TOOLS[params?.name]
    if (!t) return out({ jsonrpc: '2.0', id, error: { code: -32602, message: `unknown tool ${params?.name}` } })
    try { const r = await t.run(params.arguments || {}); return out({ jsonrpc: '2.0', id, result: { content: [{ type: 'text', text: JSON.stringify(r, null, 2) }] } }) }
    catch (e) { return out({ jsonrpc: '2.0', id, result: { isError: true, content: [{ type: 'text', text: String(e.message || e) }] } }) }
  }
  if (id !== undefined) out({ jsonrpc: '2.0', id, error: { code: -32601, message: `method not found: ${method}` } })
}
let buf = ''
process.stdin.on('data', (d) => {
  buf += d
  let i
  while ((i = buf.indexOf('\n')) >= 0) {
    const line = buf.slice(0, i).trim(); buf = buf.slice(i + 1)
    if (!line) continue
    let m; try { m = JSON.parse(line) } catch { continue }
    handle(m).catch((e) => m.id !== undefined && out({ jsonrpc: '2.0', id: m.id, error: { code: -32603, message: e.message } }))
  }
})
