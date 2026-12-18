// $WORGL holder payouts.
// The engine wallet is the WORGL currency's commons and the coin's fee recipient, so everything that
// melts out of WORGL and every pump.fun creator fee on $WORGL lands here. Each cycle it:
//   1. cranks the coin's creator-fee distribution and the currency's collect (both permissionless)
//   2. deposits all spare SOL into the WORGL currency (SOL → WORGL shares)
//   3. splits it 70% holders / 20% forum rewards wallet / 10% worgl treasury (of the gross)
//   4. snapshots $WORGL holders and allocates the rest pro-rata to min(balance now, balance last
//      snapshot): you must hold across two snapshots to earn, so buying just before one pays nothing
//   5. pays out every holder whose allocation is worth at least PAY_MIN
// Ledger invariant, checked before every payment: allocated-but-unpaid shares ≤ shares held.
// Every payment is written down (with its signature) before it is sent, so a crash can't double-pay.
import { readFileSync, writeFileSync, existsSync, renameSync, mkdirSync } from 'fs'
import { createRequire } from 'module'
import { Keypair, PublicKey, SystemProgram, TransactionInstruction } from '@solana/web3.js'
import { TOKEN_PROGRAM_ID, TOKEN_2022_PROGRAM_ID, createAssociatedTokenAccountIdempotentInstruction, createSyncNativeInstruction, createTransferCheckedInstruction, unpackAccount } from '@solana/spl-token'
import * as W from '../sdk/worgl.js'
import { C, E } from '../server/config.mjs'
import { conn, pk, pack, cu, mustSim, sendUntilDone, sigState, sleep } from '../server/chain.mjs'

const DIR = `${C.data}/holders`; mkdirSync(DIR, { recursive: true })
const KEY = `${C.data}/holders-engine.json`, FILE = `${DIR}/state.json`, PUB = `${DIR}/public.json`, HALT = E.HOLDERS_HALT_FILE || `${DIR}/HALT`
const COIN = E.HOLDERS_COIN, CURRENCY = E.HOLDERS_CURRENCY
const CYCLE = Number(E.HOLDERS_CYCLE_SEC || 3600)
const FORUM_PCT = BigInt(E.HOLDERS_FORUM_PCT ?? 20), TREASURY_PCT = BigInt(E.HOLDERS_TREASURY_PCT ?? 10), FEES_TREASURY_PCT = BigInt(E.HOLDERS_FEES_TREASURY_PCT ?? 0) // set = TREASURY_PCT when the coin sends 100% of fees here // holders get the rest (70)
const MIN_HOLD = BigInt(E.HOLDERS_MIN_TOKENS || 200_000) // whole coins, fallback when no price
const MIN_USD = Number(E.HOLDERS_MIN_USD || 10) // must hold at least this much $WORGL to earn
const PAY_MINUTE = Number(E.HOLDERS_PAY_MINUTE ?? 21), LEAD_SEC = Number(E.HOLDERS_LEAD_SEC || 600) // snapshot 10 min before paying
const RESERVE = Number(E.HOLDERS_RESERVE_LAMPORTS || 30_000_000) // kept for fees + new accounts
const DEPOSIT_MAX = E.HOLDERS_DEPOSIT_MAX_LAMPORTS ? BigInt(E.HOLDERS_DEPOSIT_MAX_LAMPORTS) : null // one-off partial release: cap on fee SOL deposited this run
const PAY_MIN_NEW = BigInt(E.HOLDERS_PAY_MIN_NEW || 5_000_000) // lamports of value, first payment (opens an account)
const PAY_MIN = BigInt(E.HOLDERS_PAY_MIN || 1_000_000)
const EXCLUDE = new Set((E.HOLDERS_EXCLUDE || '').split(',').filter(Boolean))
const MEMO = new PublicKey('MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr')
const now = () => Math.floor(Date.now() / 1000)
const log = (...a) => console.log(new Date().toISOString().slice(0, 19), ...a)

if (!existsSync(KEY)) writeFileSync(KEY, JSON.stringify([...Keypair.generate().secretKey]), { mode: 0o600 })
const ENGINE = Keypair.fromSecretKey(Uint8Array.from(JSON.parse(readFileSync(KEY, 'utf8'))))
if (process.argv[2] === '--address') { console.log(ENGINE.publicKey.toBase58()); process.exit(0) }
const FORUM_WALLET = existsSync(`${C.data}/forum-rewards.json`) ? Keypair.fromSecretKey(Uint8Array.from(JSON.parse(readFileSync(`${C.data}/forum-rewards.json`, 'utf8')))).publicKey : null
EXCLUDE.add(ENGINE.publicKey.toBase58()); EXCLUDE.add(W.TREASURY.toBase58())

let S = existsSync(FILE) ? JSON.parse(readFileSync(FILE, 'utf8')) : {}
S = { owed: {}, paid: {}, prev: null, pending: null, history: [], totals: { deposited: '0', toHolders: '0', toForum: '0', toTreasury: '0', paidValue: '0' }, cycles: 0, ...S }
const save = () => { writeFileSync(FILE + '.tmp', JSON.stringify(S), { mode: 0o600 }); renameSync(FILE + '.tmp', FILE) }
const add = (k, v) => { S.totals[k] = (BigInt(S.totals[k] || 0) + BigInt(v)).toString() }
const owedSum = () => Object.values(S.owed).reduce((a, v) => a + BigInt(v), 0n)
const tokBal = async (acct, program) => { const a = await conn.getAccountInfo(acct); return a ? unpackAccount(acct, a, program).amount : 0n }

async function send(ixs, what, extra = []) {
  const { blockhash, lastValidBlockHeight } = await conn.getLatestBlockhash('confirmed')
  const t = pack(ENGINE.publicKey, blockhash, ixs, [ENGINE, ...extra])
  if (!t.raw) throw new Error(`${what}: tx too large`)
  await mustSim(t.t, what)
  return { t, lvbh: lastValidBlockHeight }
}
async function sendAndWait(ixs, what) {
  const { t, lvbh } = await send(ixs, what)
  const r = await sendUntilDone(t.raw, lvbh)
  if (r.state !== 'landed') throw new Error(`${what} ${r.state}`)
  return r.sig
}

// a payment that was written down but whose fate is unknown (crash mid-send)
async function resolvePending() {
  const p = S.pending; if (!p) return
  let st = await sigState(p.sig, p.lvbh)
  for (let i = 0; st === 'pending' && i < 60; i++) { await sleep(3000); st = await sigState(p.sig, p.lvbh) }
  if (st === 'landed') applyPaid(p)
  else if (st === 'pending') throw new Error('payment still pending, retry next cycle')
  else log('payment', p.sig.slice(0, 12), st, '— not applied')
  S.pending = null; save()
}
function applyPaid(p) {
  for (const [w, sh, value] of p.items) {
    const left = BigInt(S.owed[w] || 0) - BigInt(sh)
    if (left > 0n) S.owed[w] = left.toString(); else delete S.owed[w]
    S.paid[w] = (BigInt(S.paid[w] || 0) + BigInt(value)).toString()
    add('paidValue', value)
  }
  if (round) { round.txs++; round.sigs.push(p.sig); for (const [w, , v] of p.items) round.to[w] = (BigInt(round.to[w] || 0) + BigInt(v)).toString() }
  S.history.unshift({ t: now(), sig: p.sig, n: p.items.length, value: p.items.reduce((a, x) => a + BigInt(x[2]), 0n).toString() })
  S.history = S.history.slice(0, 200)
}

async function crank(cur) {
  if (COIN) {
    try {
      const P = createRequire(import.meta.url)('@pump-fun/pump-sdk'), online = new P.OnlinePumpSdk(conn)
      const min = await online.getMinimumDistributableFee(pk(COIN), ENGINE.publicKey).catch(() => null)
      if (min?.canDistribute) {
        const d = await online.buildDistributeCreatorFeesInstructions(pk(COIN), { payer: ENGINE.publicKey })
        const sig = await sendAndWait([...cu(400_000), ...d.instructions], 'distribute fees')
        log('creator fees distributed', Number(min.distributableFees) / 1e9, 'SOL', sig.slice(0, 12))
      }
    } catch (e) { log('fees: skipped,', e.message.slice(0, 140)) }
  }
  try {
    if (!cur.commons.equals(ENGINE.publicKey)) return log('collect: skipped, engine is not this currency\'s commons')
    const sig = await sendAndWait([...cu(120_000), W.collectIx({ payer: ENGINE.publicKey, currency: pk(CURRENCY), cur })], 'collect')
    log('melt collected', sig.slice(0, 12))
  } catch (e) { log('collect: skipped,', e.message.slice(0, 140)) }
}

// Split of everything that comes in: HOLDERS_PCT / FORUM_PCT / TREASURY_PCT of the gross.
// Coin fees arrive with the treasury's cut already taken by the pump.fun split (TREASURY_PCT), so the
// treasury only takes its cut here from the melt; the forum share is scaled so it is FORUM_PCT of gross.
async function deposit(cur) {
  const u = ENGINE.publicKey, bk = W.backingAccount(u, W.WSOL), sh = W.sharesAccount(u, cur.shareMint)
  const tb = W.backingAccount(W.TREASURY, W.WSOL)
  const sol = await conn.getBalance(u), melt = await tokBal(bk, TOKEN_PROGRAM_ID) // collect pays melt as wSOL
  let fees = BigInt(Math.max(0, sol - RESERVE)) // native SOL above the reserve = coin fees
  if (DEPOSIT_MAX !== null && fees > DEPOSIT_MAX) fees = DEPOSIT_MAX // the rest stays in the engine
  const toTreasury = (melt * TREASURY_PCT) / 100n + (fees * FEES_TREASURY_PCT) / 100n
  const amount = fees + melt - toTreasury
  if (amount < 1_000_000n) return { got: 0n, forum: 0n }
  const before = await tokBal(sh, TOKEN_2022_PROGRAM_ID)
  const minShares = (W.sharesFor(amount, W.currencyIndex(cur, now() + 120)) * 995n) / 1000n
  const sig = await sendAndWait([...cu(180_000),
    createAssociatedTokenAccountIdempotentInstruction(u, bk, u, W.WSOL, TOKEN_PROGRAM_ID),
    ...(fees > 0n ? [SystemProgram.transfer({ fromPubkey: u, toPubkey: bk, lamports: fees }), createSyncNativeInstruction(bk)] : []),
    ...(toTreasury > 0n ? [createAssociatedTokenAccountIdempotentInstruction(u, tb, W.TREASURY, W.WSOL, TOKEN_PROGRAM_ID),
      createTransferCheckedInstruction(bk, W.WSOL, tb, u, toTreasury, 9, [], TOKEN_PROGRAM_ID)] : []),
    createAssociatedTokenAccountIdempotentInstruction(u, sh, u, cur.shareMint, TOKEN_2022_PROGRAM_ID),
    W.depositIx({ user: u, currency: pk(CURRENCY), cur, amount, minShares })], 'deposit')
  add('deposited', amount); add('toTreasury', toTreasury)
  const got = (await tokBal(sh, TOKEN_2022_PROGRAM_ID)) - before
  // forum gets FORUM_PCT of gross. Fees arrive with the treasury's at-source cut already gone
  // (100 - T + FT of gross reach us), the melt arrives whole.
  const forumL = (fees * FORUM_PCT) / (100n - TREASURY_PCT + FEES_TREASURY_PCT) + (melt * FORUM_PCT) / 100n
  const forum = got > 0n ? (got * forumL) / amount : 0n
  log('in: fees', Number(fees) / 1e9, 'melt', Number(melt) / 1e9, '| treasury', Number(toTreasury) / 1e9, '| deposited', Number(amount) / 1e9, 'SOL →', got.toString(), 'shares', sig.slice(0, 12))
  return { got: got > 0n ? got : 0n, forum }
}

async function snapshot() {
  const mint = pk(COIN), mi = await conn.getAccountInfo(mint)
  if (!mi) throw new Error('coin mint not found')
  const dec = mi.data[44]
  let minTok = MIN_HOLD, price = null
  try {
    const j = await (await fetch(`https://lite-api.jup.ag/price/v3?ids=${COIN}`, { signal: AbortSignal.timeout(10_000) })).json()
    price = Number(j?.[COIN]?.usdPrice)
    if (!(price > 0)) throw new Error('no price')
    S.lastPrice = price
  } catch { price = S.lastPrice || null }
  if (price) minTok = BigInt(Math.ceil(MIN_USD / price))
  const min = minTok * 10n ** BigInt(dec)
  const accts = await conn.getProgramAccounts(mi.owner, { filters: [{ memcmp: { offset: 0, bytes: mint.toBase58() } }], dataSlice: { offset: 32, length: 40 } })
  const by = {}
  for (const a of accts) {
    if (a.account.data.length < 40) continue
    const owner = new PublicKey(a.account.data.subarray(0, 32)), amt = a.account.data.readBigUInt64LE(32)
    if (amt === 0n) continue
    const o = owner.toBase58()
    if (EXCLUDE.has(o) || !PublicKey.isOnCurve(owner.toBytes())) continue // pools, curves and programs are PDAs
    by[o] = (by[o] || 0n) + amt
  }
  const cur = {}
  for (const [o, v] of Object.entries(by)) if (v >= min) cur[o] = v.toString()
  return { t: now(), holders: cur, accounts: accts.length, minTokens: minTok.toString(), price }
}

async function allocate(cur, snap, inflow) {
  const u = ENGINE.publicKey, sh = W.sharesAccount(u, cur.shareMint)
  let held = await tokBal(sh, TOKEN_2022_PROGRAM_ID)
  let free = held - owedSum()
  if (free < 0n) throw new Error(`ledger: owed exceeds held by ${-free}, halting`)
  // forum's cut of what arrived this cycle (never of the unallocated remainder, or it would compound)
  if (FORUM_WALLET && inflow.forum > 0n && free > 0n) {
    let f = inflow.forum; if (f > free) f = free
    if (f > 0n) {
      const dest = W.sharesAccount(FORUM_WALLET, cur.shareMint)
      const sig = await sendAndWait([...cu(80_000), createAssociatedTokenAccountIdempotentInstruction(u, dest, FORUM_WALLET, cur.shareMint, TOKEN_2022_PROGRAM_ID),
        createTransferCheckedInstruction(sh, cur.shareMint, dest, u, f, cur.decimals, [], TOKEN_2022_PROGRAM_ID)], 'forum share')
      add('toForum', W.valueOf(f, W.currencyIndex(cur, now())))
      log('forum pool +', f.toString(), 'shares', sig.slice(0, 12)); free -= f
    }
  }
  // weights: min(now, last snapshot), so a holder must span two snapshots
  const prev = S.prev?.holders || {}
  const w = {}
  for (const [o, v] of Object.entries(snap.holders)) if (prev[o]) { const a = BigInt(v), b = BigInt(prev[o]); w[o] = a < b ? a : b }
  const total = Object.values(w).reduce((a, v) => a + v, 0n)
  if (free <= 0n || total === 0n) return { eligible: Object.keys(w).length, allocated: 0n }
  let given = 0n
  for (const [o, v] of Object.entries(w)) {
    const s = (free * v) / total
    if (s > 0n) { S.owed[o] = (BigInt(S.owed[o] || 0) + s).toString(); given += s }
  }
  add('toHolders', W.valueOf(given, W.currencyIndex(cur, now())))
  save()
  log('allocated', given.toString(), 'shares to', Object.keys(w).length, 'holders')
  return { eligible: Object.keys(w).length, allocated: given }
}

async function payout(cur) {
  const u = ENGINE.publicKey, sh = W.sharesAccount(u, cur.shareMint), I = W.currencyIndex(cur, now())
  const due = []
  for (const [o, s] of Object.entries(S.owed)) {
    const value = W.valueOf(BigInt(s), I)
    if (value < PAY_MIN) continue
    due.push([o, BigInt(s), value])
  }
  if (!due.length) return 0
  const exist = await conn.getMultipleAccountsInfo(due.map(([o]) => W.sharesAccount(pk(o), cur.shareMint)))
  const list = due.filter((d, i) => exist[i] || d[2] >= PAY_MIN_NEW).sort((a, b) => (b[2] > a[2] ? 1 : -1))
  let n = 0
  for (let i = 0; i < list.length; i += 6) {
    if (existsSync(HALT)) { log('HALT file present, stopping payouts'); break }
    if (await conn.getBalance(u) < 8_000_000) { log('LOW SOL on engine, payouts paused'); break }
    const batch = list.slice(i, i + 6)
    const held = await tokBal(sh, TOKEN_2022_PROGRAM_ID)
    if (owedSum() > held) throw new Error('ledger: owed exceeds held, halting')
    const ixs = [...cu(40_000 + 45_000 * batch.length)]
    for (const [o, s] of batch) {
      const dest = W.sharesAccount(pk(o), cur.shareMint)
      ixs.push(createAssociatedTokenAccountIdempotentInstruction(u, dest, pk(o), cur.shareMint, TOKEN_2022_PROGRAM_ID),
        createTransferCheckedInstruction(sh, cur.shareMint, dest, u, s, cur.decimals, [], TOKEN_2022_PROGRAM_ID))
    }
    ixs.push(new TransactionInstruction({ programId: MEMO, keys: [], data: Buffer.from('worgl holder payout') }))
    const { t, lvbh } = await send(ixs, 'payout')
    const sig = (await import('bs58')).default.encode(t.t.signatures[0])
    S.pending = { sig, lvbh, items: batch.map(([o, s, v]) => [o, s.toString(), v.toString()]) }; save() // write it down first
    const r = await sendUntilDone(t.raw, lvbh)
    if (r.state === 'landed') { applyPaid(S.pending); n += batch.length }
    else if (r.state === 'pending') throw new Error('payout pending, resolving next cycle')
    else log('payout', r.state, sig.slice(0, 12))
    S.pending = null; save()
  }
  if (n) log('paid', n, 'holders')
  return n
}

function publish(cur, extra) {
  const I = W.currencyIndex(cur, now())
  const top = Object.entries(S.paid).sort((a, b) => (BigInt(b[1]) > BigInt(a[1]) ? 1 : -1)).slice(0, 50)
  writeFileSync(PUB + '.tmp', JSON.stringify({
    t: now(), engine: ENGINE.publicKey.toBase58(), coin: COIN, currency: CURRENCY, cycleSec: CYCLE, minTokens: MIN_HOLD.toString(), forumPct: Number(FORUM_PCT), treasuryPct: Number(TREASURY_PCT), holdersPct: 100 - Number(FORUM_PCT) - Number(TREASURY_PCT),
    totals: S.totals, holdersPaid: Object.keys(S.paid).length, owedValue: W.valueOf(owedSum(), I).toString(), cycles: S.cycles,
    history: S.history.slice(0, 30), top, rounds: (S.rounds || []).map((r, i) => (i < 3 ? r : { ...r, to: undefined, sigs: r.sigs.slice(0, 3) })),
    owedHolders: Object.keys(S.owed).length, payMinute: PAY_MINUTE, leadSec: LEAD_SEC, minUsd: MIN_USD, ...extra,
  }))
  renameSync(PUB + '.tmp', PUB)
}

const getCur = async () => { const cur = await W.getCurrency(conn, pk(CURRENCY)); if (!cur.backingMint.equals(W.WSOL)) throw new Error('holder payouts need a SOL-backed currency'); return cur }
let last = {}
// prepare (5 min before): collect fees + melt, snapshot holders, allocate pro rata. pay: send it.
async function prepare(payAt) {
  if (existsSync(HALT)) return log('HALT file present, skipping cycle')
  const cur = await getCur()
  await resolvePending()
  await crank(cur)
  const inflow = await deposit(cur)
  const snap = await snapshot()
  const a = await allocate(cur, snap, inflow)
  S.prev = snap; S.cycles++; save()
  writeFileSync(`${DIR}/set.json.tmp`, JSON.stringify({ t: snap.t, minTokens: snap.minTokens, wallets: Object.keys(snap.holders) })); renameSync(`${DIR}/set.json.tmp`, `${DIR}/set.json`) // for holder perks on the site
  log('snapshot', Object.keys(snap.holders).length, 'holders >=', snap.minTokens, 'coins ($' + MIN_USD + ')', a.eligible, 'eligible; paying at', new Date(payAt).toISOString().slice(11, 19))
  last = { holders: Object.keys(snap.holders).length, eligible: a.eligible, minTokens: snap.minTokens, minUsd: MIN_USD, price: snap.price, lastSnapshot: now(), nextPay: Math.floor(payAt / 1000) }
  publish(cur, last)
}
let round = null
async function pay() {
  if (existsSync(HALT)) return log('HALT file present, skipping payout')
  const cur = await getCur()
  round = { t: now(), txs: 0, sigs: [], to: {}, snapshot: S.prev ? { t: S.prev.t, holders: Object.keys(S.prev.holders).length, minTokens: S.prev.minTokens, price: S.prev.price } : null, eligible: last.eligible ?? null }
  try {
    await resolvePending()
    await payout(cur)
  } finally {
    const to = Object.entries(round.to).sort((a, b) => (BigInt(b[1]) > BigInt(a[1]) ? 1 : -1))
    if (to.length) {
      S.rounds = [{ t: round.t, holders: to.length, txs: round.txs, value: to.reduce((a, [, v]) => a + BigInt(v), 0n).toString(), sigs: round.sigs, to, snapshot: round.snapshot, eligible: round.eligible }, ...(S.rounds || [])].map((r, i) => (i < 5 ? r : { ...r, to: undefined, sigs: r.sigs.slice(0, 3) })) // every round kept, recipients for the last 5
      save()
    }
    round = null
  }
  last = { ...last, lastCycle: now(), nextPay: Math.floor(nextPay(Date.now() + 1000) / 1000) }
  publish(cur, last)
}
function nextPay(from) { const d = new Date(from); d.setUTCMinutes(PAY_MINUTE, 0, 0); if (d.getTime() <= from) d.setUTCHours(d.getUTCHours() + 1); return d.getTime() }

if (!COIN || !CURRENCY) { console.log('set HOLDERS_COIN and HOLDERS_CURRENCY in .env; engine wallet:', ENGINE.publicKey.toBase58()); process.exit(1) }
log('holder payouts', { engine: ENGINE.publicKey.toBase58(), coin: COIN, currency: CURRENCY, cycle: CYCLE })
const once = process.argv.includes('--once')
// publish right away so the site is current after a restart
try { const o = JSON.parse(readFileSync(PUB, 'utf8')); last = { holders: o.holders, eligible: o.eligible, minTokens: o.minTokens, price: o.price, lastSnapshot: o.lastSnapshot, lastCycle: o.lastCycle, nextPay: Math.floor(nextPay(Date.now() + 1000) / 1000) }; publish(await getCur(), last) } catch (e) { log('startup publish:', e.message) }
// no timeout race: each step finishes before the next starts (RPC calls and sends are bounded)
for (;;) {
  const T = once ? Date.now() : nextPay(Date.now() + 1000)
  if (!once) await sleep(Math.max(0, T - LEAD_SEC * 1000 - Date.now()))
  try { await prepare(T) } catch (e) { log('prepare error:', e.message) }
  if (!once) await sleep(Math.max(0, T - Date.now()))
  try { await pay() } catch (e) { log('pay error:', e.message) }
  if (once) process.exit(0)
}
