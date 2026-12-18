// worgl server: the site, chain reads, and every transaction a wallet signs (built and simulated here,
// signed in the wallet, sent from here). No private keys of users ever touch this server.
import { createRequire } from 'module'
import express from 'express'
import { createHash, randomBytes } from 'crypto'
import { readFileSync, writeFileSync, existsSync } from 'fs'
import { Keypair, PublicKey, SystemProgram, LAMPORTS_PER_SOL, VersionedTransaction, TransactionMessage } from '@solana/web3.js'
import {
  TOKEN_PROGRAM_ID, TOKEN_2022_PROGRAM_ID, getMint, getTokenMetadata, createAssociatedTokenAccountIdempotentInstruction,
  createSyncNativeInstruction, createCloseAccountInstruction, unpackAccount,
} from '@solana/spl-token'
import * as W from '../sdk/worgl.js'
import { C, E } from './config.mjs'
import { conn, pk, pack, b64, cu, mustSim, sendUntilDone, sigOf, sleep, TX_MAX, sameIntent } from './chain.mjs'
import * as pump from './pump.mjs'
import * as forum from './forum.mjs'
import { buildSwap } from './swap.mjs'

const app = express()
app.disable('x-powered-by')
app.set('trust proxy', 'loopback')
app.use(express.json({ limit: '3mb' }))
const BACKINGS = { USDC: W.USDC, SOL: W.WSOL }
const bad = (res, msg, code = 400) => res.status(code).json({ error: msg })
const wrap = (fn) => (req, res) => fn(req, res).catch((e) => { console.error(req.path, e.message); bad(res, e.message || 'error', e.status || 500) })
const isAddr = (s) => { try { new PublicKey(s); return true } catch { return false } }
const now = () => Math.floor(Date.now() / 1000)

// ---------------------------------------------------------------- media + metadata (pump.fun reads the json)
const MEDIA = `${C.data}/media`
app.post('/api/media', wrap(async (req, res) => {
  const m = String(req.body?.data || '').match(/^data:image\/(png|jpeg|webp|gif);base64,([A-Za-z0-9+/=]+)$/)
  if (!m) return bad(res, 'send a png, jpg, webp or gif')
  const buf = Buffer.from(m[2], 'base64')
  if (buf.length > 2_000_000) return bad(res, 'image must be under 2 MB')
  const ext = m[1] === 'jpeg' ? 'jpg' : m[1]
  const id = createHash('sha256').update(buf).digest('hex').slice(0, 20)
  writeFileSync(`${MEDIA}/${id}.${ext}`, buf)
  res.json({ url: `${C.publicUrl}/m/${id}.${ext}` })
}))
app.get('/m/:f', (req, res) => {
  const f = String(req.params.f)
  if (!/^[a-f0-9]{20}\.(png|jpg|webp|gif|json)$/.test(f) || !existsSync(`${MEDIA}/${f}`)) return res.status(404).end()
  res.set('cache-control', 'public, max-age=31536000, immutable').sendFile(`${MEDIA}/${f}`)
})
function saveMeta(obj) {
  const s = JSON.stringify(obj)
  const id = createHash('sha256').update(s).digest('hex').slice(0, 20)
  writeFileSync(`${MEDIA}/${id}.json`, s)
  return `${C.publicUrl}/m/${id}.json`
}

// ---------------------------------------------------------------- registry (launch info the chain doesn't hold)
const REG = `${C.data}/launches.json`
const reg = existsSync(REG) ? JSON.parse(readFileSync(REG, 'utf8')) : {}
const saveReg = () => writeFileSync(REG, JSON.stringify(reg, null, 1))

// ---------------------------------------------------------------- reads
app.get('/api/config', (req, res) => res.json({ network: C.network, programId: W.PROGRAM_ID.toBase58(), treasury: W.TREASURY.toBase58(), backings: Object.fromEntries(Object.entries(BACKINGS).map(([k, v]) => [k, v.toBase58()])), launchFeeShareBps: C.launchFeeShareBps, createFeeSol: W.CREATE_FEE_LAMPORTS / LAMPORTS_PER_SOL, pump: C.pump }))

const metaCache = new Map()
async function shareMeta(shareMint) {
  const k = shareMint.toBase58()
  if (metaCache.has(k)) return metaCache.get(k)
  let m = null
  try { const t = await getTokenMetadata(conn, shareMint, 'confirmed'); m = { name: t.name, symbol: t.symbol, uri: t.uri } } catch {}
  if (m?.uri?.startsWith(C.publicUrl + '/m/')) { try { const f = m.uri.split('/m/')[1]; Object.assign(m, { info: JSON.parse(readFileSync(`${MEDIA}/${f}`, 'utf8')) }) } catch {} }
  if (m) metaCache.set(k, m)
  return m
}
function view(address, cur, supply, vaultBal, meta) {
  const t = now()
  const index = W.currencyIndex(cur, t)
  const owed = W.valueOf(supply, index)
  const backing = Object.entries(BACKINGS).find(([, v]) => v.equals(cur.backingMint))?.[0] || cur.backingMint.toBase58()
  const r = reg[address] || {}
  return {
    address, shareMint: cur.shareMint.toBase58(), backingMint: cur.backingMint.toBase58(), backing, decimals: cur.decimals,
    rateBps: cur.rateBps, monthlyMeltPct: W.monthlyMelt(cur.rateBps), initTs: cur.initTs, decay: cur.decay.toString(), now: t, index: index.toString(),
    supply: supply.toString(), held: owed.toString(), vault: vaultBal.toString(), meltWaiting: (vaultBal > owed ? vaultBal - owed : 0n).toString(),
    totalIn: cur.totalIn.toString(), totalOut: cur.totalOut.toString(), totalCommons: cur.totalCommons.toString(), totalProtocol: cur.totalProtocol.toString(),
    commons: cur.commons.toBase58(), creator: cur.creator.toBase58(),
    name: meta?.name || '?', symbol: meta?.symbol || '?', image: meta?.info?.image || null, description: meta?.info?.description || '',
    coin: r.coin || meta?.info?.coin || null, coinSymbol: r.coinSymbol || null,
  }
}
async function readCurrency(address) {
  const a = pk(address)
  const cur = await W.getCurrency(conn, a)
  const [mintInfo, vaultInfo] = await conn.getMultipleAccountsInfo([cur.shareMint, cur.vault], 'confirmed')
  const supply = mintInfo ? mintInfo.data.readBigUInt64LE(36) : 0n
  const vaultBal = vaultInfo ? unpackAccount(cur.vault, vaultInfo, TOKEN_PROGRAM_ID).amount : 0n
  return view(a.toBase58(), cur, supply, vaultBal, await shareMeta(cur.shareMint))
}
let listCache = { t: 0, v: [] }
app.get('/api/currencies', wrap(async (req, res) => {
  if (Date.now() - listCache.t > 20_000) {
    const all = await W.listCurrencies(conn)
    const out = []
    for (const c of all) { try { out.push(await readCurrency(c.address)) } catch (e) { console.error('read', c.address.toBase58(), e.message) } }
    out.sort((a, b) => b.initTs - a.initTs)
    listCache = { t: Date.now(), v: out }
  }
  res.json(listCache.v)
}))
// /c/<coin CA> opens the coin's currency. data/aliases.json (private, never committed) maps a coin
// that isn't public yet to its currency, so its page works by link without being listed anywhere.
const aliasOf = (a) => {
  try { const al = JSON.parse(readFileSync(`${C.data}/aliases.json`, 'utf8')); if (al[a]) return al[a] } catch {}
  for (const [cur, r] of Object.entries(reg)) if (r.coin === a) return { currency: cur, coinSymbol: r.coinSymbol }
  return null
}
app.get('/api/currency/:a', wrap(async (req, res) => {
  if (!isAddr(req.params.a)) return bad(res, 'bad address')
  const al = aliasOf(req.params.a), addr = al ? al.currency : req.params.a
  const [c, raw] = await Promise.all([readCurrency(addr), conn.getAccountInfo(pk(addr))])
  res.json({ ...c, ...(al ? { coin: req.params.a, coinSymbol: al.coinSymbol || c.coinSymbol } : {}), raw: raw ? Buffer.from(raw.data).toString('base64') : null, slot: await conn.getSlot().catch(() => null) })
}))
app.get('/api/balance/:a/:wallet', wrap(async (req, res) => {
  if (!isAddr(req.params.a) || !isAddr(req.params.wallet)) return bad(res, 'bad address')
  const cur = await W.getCurrency(conn, pk(req.params.a)), w = pk(req.params.wallet)
  const sh = W.sharesAccount(w, cur.shareMint), bk = W.backingAccount(w, cur.backingMint)
  const [si, bi, sol] = await Promise.all([conn.getAccountInfo(sh), conn.getAccountInfo(bk), conn.getBalance(w)])
  const shares = si ? unpackAccount(sh, si, TOKEN_2022_PROGRAM_ID).amount : 0n
  let backing = bi ? unpackAccount(bk, bi, TOKEN_PROGRAM_ID).amount : 0n
  if (cur.backingMint.equals(W.WSOL)) backing += BigInt(Math.max(0, sol - 10_000_000)) // spendable SOL (keeps 0.01 for fees)
  res.json({ shares: shares.toString(), backing: backing.toString(), sol })
}))

// ---------------------------------------------------------------- deposit / redeem / collect: built + simulated here, signed in the wallet
app.post('/api/tx/build', wrap(async (req, res) => {
  const { kind, wallet, currency } = req.body || {}
  if (!isAddr(wallet) || !isAddr(currency)) return bad(res, 'bad address')
  const user = pk(wallet), ca = pk(currency)
  const cur = await W.getCurrency(conn, ca)
  const isSol = cur.backingMint.equals(W.WSOL)
  const bk = W.backingAccount(user, cur.backingMint), sh = W.sharesAccount(user, cur.shareMint)
  const ixs = [...cu(200_000)]
  if (kind === 'deposit') {
    const amount = BigInt(req.body.amount || 0)
    if (amount <= 0n) return bad(res, 'enter an amount')
    const minShares = (W.sharesFor(amount, W.currencyIndex(cur, now() + 120)) * 995n) / 1000n
    ixs.push(createAssociatedTokenAccountIdempotentInstruction(user, sh, user, cur.shareMint, TOKEN_2022_PROGRAM_ID))
    if (isSol) ixs.push(createAssociatedTokenAccountIdempotentInstruction(user, bk, user, W.WSOL, TOKEN_PROGRAM_ID), SystemProgram.transfer({ fromPubkey: user, toPubkey: bk, lamports: amount }), createSyncNativeInstruction(bk))
    ixs.push(W.depositIx({ user, currency: ca, cur, amount, minShares }))
  } else if (kind === 'redeem') {
    let shares = req.body.shares === 'all' ? null : BigInt(req.body.shares || 0)
    if (shares === null) { const si = await conn.getAccountInfo(sh); shares = si ? unpackAccount(sh, si, TOKEN_2022_PROGRAM_ID).amount : 0n }
    if (shares <= 0n) return bad(res, 'nothing to redeem')
    const minOut = (W.valueOf(shares, W.currencyIndex(cur, now() + 120)) * 995n) / 1000n
    ixs.push(createAssociatedTokenAccountIdempotentInstruction(user, bk, user, cur.backingMint, TOKEN_PROGRAM_ID))
    ixs.push(W.redeemIx({ user, currency: ca, cur, shares, minOut }))
    if (isSol) ixs.push(createCloseAccountInstruction(bk, user, user, [], TOKEN_PROGRAM_ID))
  } else if (kind === 'collect') {
    ixs.push(W.collectIx({ payer: user, currency: ca, cur }))
  } else return bad(res, 'unknown action')
  const { blockhash, lastValidBlockHeight } = await conn.getLatestBlockhash('confirmed')
  const t = pack(user, blockhash, ixs)
  if (!t.raw) return bad(res, 'transaction too large')
  await mustSim(t.t, kind)
  res.json({ tx: b64(t.raw), lvbh: lastValidBlockHeight })
}))
// send a wallet-signed tx; only txs that call worgl, pump.fun or set up token accounts are relayed
const RELAY_OK = new Set([W.PROGRAM_ID.toBase58(), '6EF8rrecthR5Dkzon8Nwu78hRvfCKubJ14M5uBEwF6P', 'pfeeUxB6jkeY1Hxd7CsFCAjcbHA9rWtchMGdZ6VojVZ'])
app.post('/api/tx/send', wrap(async (req, res) => {
  const raw = Buffer.from(String(req.body?.tx || ''), 'base64')
  let t
  try { t = VersionedTransaction.deserialize(raw) } catch { return bad(res, 'bad transaction') }
  const progs = t.message.compiledInstructions.map((i) => t.message.staticAccountKeys[i.programIdIndex].toBase58())
  const MEMO_ID = 'MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr'
  const worglMemo = t.message.compiledInstructions.some((i) => t.message.staticAccountKeys[i.programIdIndex].toBase58() === MEMO_ID && Buffer.from(i.data).toString().startsWith('worgl '))
  if (!worglMemo && !progs.some((p) => RELAY_OK.has(p))) return bad(res, 'not a worgl transaction')
  const r = await sendUntilDone(raw, Number(req.body.lvbh) || 0)
  listCache.t = 0
  res.json(r)
}))

// ---------------------------------------------------------------- coin fee split, for a coin whose launch stopped before it
app.get('/api/split/:a', wrap(async (req, res) => {
  const coin = reg[req.params.a]?.coin
  if (!coin) return res.json({ coin: null })
  const st = await pump.splitState(coin).catch(() => null)
  const P = createRequire(import.meta.url)('@pump-fun/pump-sdk')
  const bi = await conn.getAccountInfo(P.bondingCurvePda(pk(coin))).catch(() => null)
  const creator = bi ? P.PUMP_SDK.decodeBondingCurve(bi).creator.toBase58() : null
  res.json({ coin, split: st, creator })
}))
app.post('/api/split/build', wrap(async (req, res) => {
  const { wallet, currency } = req.body || {}
  if (!isAddr(wallet) || !isAddr(currency)) return bad(res, 'bad address')
  const coin = reg[currency]?.coin
  if (!coin) return bad(res, 'this currency has no coin')
  if (await pump.splitState(coin)) return bad(res, 'the fee split is already set')
  const cur = await W.getCurrency(conn, pk(currency))
  const holders = [{ address: cur.commons.toBase58(), shareBps: 10_000 - C.launchFeeShareBps }, { address: W.TREASURY.toBase58(), shareBps: C.launchFeeShareBps }]
  const { blockhash, lastValidBlockHeight } = await conn.getLatestBlockhash('confirmed')
  const t = pack(pk(wallet), blockhash, [...cu(300_000), ...(await pump.splitIxs({ user: pk(wallet), mint: pk(coin), holders }))])
  await mustSim(t.t, 'Send the coin\'s fees to the commons')
  res.json({ tx: b64(t.raw), lvbh: lastValidBlockHeight })
}))

// ---------------------------------------------------------------- forum, hire, swap
forum.routes(app, { wrap, bad, isAddr })
forum.socialRoutes(app, { wrap, bad, isAddr })
app.post('/api/swap/build', wrap(async (req, res) => {
  const { wallet, currency, side, shares, tokens } = req.body || {}
  if (!isAddr(wallet) || !isAddr(currency)) return bad(res, 'bad address')
  const asked = isAddr(req.body?.coin) ? req.body.coin : null
  const coin = asked && aliasOf(asked)?.currency === currency ? asked : reg[currency]?.coin
  if (!coin) return bad(res, 'this currency has no coin to swap with')
  res.json(await buildSwap({ wallet, currency, coin, side, shares, tokens }))
}))

// ---------------------------------------------------------------- launchpad: currency (+ pump.fun coin + fee split), step by step
const launches = new Map()
const clip = (s, n) => String(s || '').trim().slice(0, n)
app.post('/api/launch', wrap(async (req, res) => {
  const b = req.body || {}
  if (!isAddr(b.wallet)) return bad(res, 'connect your wallet')
  const name = clip(b.name, 32), symbol = clip(b.symbol, 10).replace(/[^A-Za-z0-9]/g, '')
  if (!name || !symbol) return bad(res, 'name and ticker are required')
  if (Buffer.byteLength(name) > 32) return bad(res, 'name is too long')
  const meltPct = Number(b.meltPct)
  if (!(meltPct >= 0.1 && meltPct <= 4)) return bad(res, 'melt must be between 0.1% and 4% a month')
  const rateBps = W.rateForMonthlyMelt(meltPct)
  const backing = BACKINGS[b.backing] ? b.backing : 'USDC'
  const commons = b.commons && isAddr(b.commons) ? b.commons : b.wallet
  const withCoin = !!b.coin && C.pump
  const buySol = Math.max(0, Math.min(Number(b.buySol) || 0, 50))
  const image = /^https?:\/\//.test(b.image || '') ? b.image : ''
  const shareMint = Keypair.generate(), coinMint = withCoin ? Keypair.generate() : null
  const [currency] = W.currencyAddress(shareMint.publicKey)
  const uri = saveMeta({
    name, symbol, description: clip(b.description, 600) || `${name}: money that melts ${meltPct}% a month when it sits still. Made on worgl.`,
    image, showName: true, createdOn: C.publicUrl, website: `${C.publicUrl}/c/${currency.toBase58()}`,
    currency: currency.toBase58(), coin: coinMint?.publicKey.toBase58() || null, meltPctPerMonth: meltPct, backing,
  })
  const id = randomBytes(12).toString('hex')
  launches.set(id, {
    id, wallet: b.wallet, name, symbol, uri, rateBps, backing, commons, currency: currency.toBase58(), shareMint, coinMint, buyLamports: BigInt(Math.round(buySol * 1e9)),
    steps: ['currency', ...(withCoin ? ['coin', 'split'] : [])], done: [], sending: null, t: Date.now(),
  })
  res.json({ id, currency: currency.toBase58(), coin: coinMint?.publicKey.toBase58() || null, steps: launches.get(id).steps })
}))
async function buildStep(L) {
  const step = L.steps.find((s) => !L.done.includes(s))
  if (!step) return null
  const user = pk(L.wallet)
  const { blockhash, lastValidBlockHeight } = await conn.getLatestBlockhash('confirmed')
  // the wallet signs FIRST (Phantom flags txs that arrive already signed by someone else); the
  // server adds the new mint's signature after, in /send, once the message is proven unchanged
  let t, label, signer = null
  if (step === 'currency') {
    label = 'Create the currency'
    t = pack(user, blockhash, [...cu(120_000), W.createIx({ payer: user, shareMint: L.shareMint.publicKey, backingMint: BACKINGS[L.backing], commons: pk(L.commons), rateBps: L.rateBps, name: L.name, symbol: L.symbol, uri: L.uri })])
    signer = L.shareMint
  } else if (step === 'coin') {
    label = 'Launch the coin on pump.fun'
    const { create, buy } = await pump.createCoinIxs({ user, mint: L.coinMint.publicKey, name: L.name, symbol: L.symbol, uri: L.uri, buyLamports: L.buyLamports })
    t = pack(user, blockhash, [...cu(400_000), create, ...buy])
    if (t.size > TX_MAX) t = pack(user, blockhash, [...cu(400_000), create])
    signer = L.coinMint
  } else {
    label = 'Send the coin\'s fees to the commons'
    const holders = [{ address: L.commons, shareBps: 10_000 - C.launchFeeShareBps }, { address: W.TREASURY.toBase58(), shareBps: C.launchFeeShareBps }]
    t = pack(user, blockhash, [...cu(300_000), ...(await pump.splitIxs({ user, mint: L.coinMint.publicKey, holders }))])
  }
  if (!t.raw) throw new Error(`${label}: transaction too large`)
  await mustSim(t.t, label)
  return { step, label, tx: b64(t.raw), lvbh: lastValidBlockHeight, msg: b64(t.t.message.serialize()), signer }
}
app.post('/api/launch/:id/next', wrap(async (req, res) => {
  const L = launches.get(req.params.id)
  if (!L || L.wallet !== req.body?.wallet) return bad(res, 'launch not found', 404)
  if (L.sending) return res.json({ wait: true })
  let s
  try { s = await buildStep(L) } catch (e) {
    if (/11111111111111111111111111111111 failed: custom program error: 0x1\b|insufficient (funds|lamports)/i.test(e.message)) {
      const have = (await conn.getBalance(pk(L.wallet)).catch(() => 0)) / 1e9
      const left = L.steps.filter((x) => !L.done.includes(x))
      const need = (left.includes('currency') ? 0.062 : 0) + (left.includes('coin') ? 0.025 + Number(L.buyLamports) / 1e9 : 0) + (left.includes('split') ? 0.006 : 0)
      return bad(res, `Not enough SOL in your wallet: it has ${have.toFixed(4)} SOL, the launch needs about ${need.toFixed(3)} SOL${Number(L.buyLamports) > 0 ? ` (including your ${(Number(L.buyLamports) / 1e9).toFixed(3)} SOL dev buy)` : ''}. Top up and press launch again.`)
    }
    throw e
  }
  if (!s) return res.json({ done: true, currency: L.currency, coin: L.coinMint?.publicKey.toBase58() || null })
  L.pending = s
  res.json({ step: s.step, label: s.label, tx: s.tx, total: L.steps.length, index: L.done.length })
}))
app.post('/api/launch/:id/send', wrap(async (req, res) => {
  const L = launches.get(req.params.id)
  if (!L || !L.pending) return bad(res, 'launch not found', 404)
  let t
  try { t = VersionedTransaction.deserialize(Buffer.from(String(req.body?.tx || ''), 'base64')) } catch { return bad(res, 'bad transaction') }
  if (b64(t.message.serialize()) !== L.pending.msg && !sameIntent(L.pending.msg, t)) {
    try { console.error('launch send refused', L.wallet, TransactionMessage.decompile(t.message).instructions.map((i) => i.programId.toBase58()).join(',')) } catch (e) { console.error('launch send refused', L.wallet, e.message) }
    return bad(res, 'the wallet changed the transaction; try again')
  }
  const s = L.pending
  if (s.signer) t.sign([s.signer])
  L.pending = null
  L.sending = { step: s.step, sig: sigOf(t.serialize()), state: 'pending' }
  res.json({ sig: L.sending.sig })
  const r = await sendUntilDone(t.serialize(), s.lvbh).catch((e) => ({ state: 'failed', err: e.message }))
  L.sending.state = r.state
  if (r.state === 'landed') {
    L.done.push(s.step)
    if (s.step === 'coin') { reg[L.currency] = { ...(reg[L.currency] || {}), coin: L.coinMint.publicKey.toBase58(), coinSymbol: L.symbol }; saveReg() }
    if (s.step === 'currency') { reg[L.currency] = { ...(reg[L.currency] || {}), launchedAt: now() }; saveReg(); listCache.t = 0 }
  }
  L.failed = r.state === 'landed' ? null : `${s.label}: ${r.state}`
  L.sending = null
}))
app.get('/api/launch/:id', (req, res) => {
  const L = launches.get(req.params.id)
  if (!L) return bad(res, 'launch not found', 404)
  res.json({ done: L.done, steps: L.steps, sending: !!L.sending, failed: L.failed || null, currency: L.currency, coin: L.coinMint?.publicKey.toBase58() || null })
})
setInterval(() => { for (const [k, L] of launches) if (Date.now() - L.t > 3 * 3600_000) launches.delete(k) }, 600_000)

// ---------------------------------------------------------------- town (agents) state is written by town/run.mjs
app.get('/api/holders', (req, res) => {
  try { res.json({ live: true, ...JSON.parse(readFileSync(`${C.data}/holders/public.json`, 'utf8')) }) } catch { res.json({ live: false }) }
})
// site-wide notice (e.g. the X account got suspended): data/notice.json {on, text}, set by x/watch.mjs or by hand
app.get('/api/notice', (req, res) => {
  try { const n = JSON.parse(readFileSync(`${C.data}/notice.json`, 'utf8')); res.json(n.on ? { on: true, text: String(n.text || '').slice(0, 400) } : { on: false }) } catch { res.json({ on: false }) }
})
app.get('/api/town', (req, res) => {
  try { res.json(JSON.parse(readFileSync(`${C.data}/town.json`, 'utf8'))) } catch { res.json({ live: false }) }
})

// ---------------------------------------------------------------- site
const DIST = `${C.root}site/dist`
// X OAuth 2.0 (PKCE) callback: x/auth.mjs writes data/x-pkce.json; X redirects back here with ?code&state
app.get(['/', '/x/callback'], (req, res, next) => {
  const { code, state } = req.query
  if (!code || !state) return next()
  let pk; try { pk = JSON.parse(readFileSync(`${C.data}/x-pkce.json`, 'utf8')) } catch { return next() }
  if (pk.state !== state || Date.now() - pk.t > 15 * 60_000) return next()
  fetch('https://api.x.com/2/oauth2/token', {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded', authorization: 'Basic ' + Buffer.from(`${E.X_CLIENT_ID}:${E.X_CLIENT_SECRET}`).toString('base64') },
    body: new URLSearchParams({ grant_type: 'authorization_code', code: String(code), redirect_uri: pk.redirect, code_verifier: pk.verifier, client_id: E.X_CLIENT_ID }).toString(),
  }).then((r) => r.json()).then((d) => {
    if (!d.access_token) return res.status(400).send('X login failed: ' + JSON.stringify(d).slice(0, 200))
    writeFileSync(`${C.data}/x-oauth2.json`, JSON.stringify({ access: d.access_token, refresh: d.refresh_token, exp: Math.floor(Date.now() / 1000) + (d.expires_in || 7200) - 120, scope: d.scope }), { mode: 0o600 })
    writeFileSync(`${C.data}/x-pkce.json`, '{}')
    res.send('<body style="background:#0a0a09;color:#e8e4da;font:16px monospace;padding:40px">X connected. Scopes: ' + String(d.scope).replace(/[<>]/g, '') + '<br><br>You can close this tab.</body>')
  }).catch((e) => res.status(500).send('X login error: ' + e.message))
})
app.use(express.static(DIST, { extensions: ['html'], maxAge: '5m' }))
app.get('/c/:a', (req, res) => res.sendFile(`${DIST}/currency.html`))
app.get('/f/:id', (req, res) => res.sendFile(`${DIST}/forum.html`))
app.get('/u/:key', (req, res) => res.sendFile(`${DIST}/profile.html`))
app.get('/pay/:to', (req, res) => res.sendFile(`${DIST}/pay.html`))
app.get('/cash', (req, res) => res.sendFile(`${DIST}/cash.html`))
app.use((req, res) => res.status(404).sendFile(`${DIST}/404.html`, (e) => e && res.end()))

app.listen(C.port, C.host, () => console.log(`worgl on ${C.host}:${C.port} (${C.network}, rpc ${C.rpc.replace(/api-key=.*/, 'api-key=…')})`))
