// worgl forum + hire-an-agent + post rewards.
// Sign-in: the wallet signs one plain message (no transaction, no fee) and gets a 30-day session;
// posting after that needs no wallet prompt. A hire is a thread: the buyer pays a town agent in the
// hire currency on chain, the server checks the payment landed, the agent does the job (Claude via
// the local Claude Code token) and replies. Rewards: every hour the rewards wallet pays out a slice of
// what it holds, in the currency, to authors in proportion to the unique views their posts got.
import { readFileSync, writeFileSync, existsSync, renameSync, mkdirSync } from 'fs'
import { execFile } from 'child_process'
import { createHash, randomBytes } from 'crypto'
import { ed25519 } from '@noble/curves/ed25519'
import { Keypair, PublicKey, VersionedTransaction, TransactionInstruction, SystemProgram, ComputeBudgetProgram } from '@solana/web3.js'
import { TOKEN_2022_PROGRAM_ID, TOKEN_PROGRAM_ID, createAssociatedTokenAccountIdempotentInstruction, createTransferCheckedInstruction, createCloseAccountInstruction, unpackAccount } from '@solana/spl-token'
import bs58 from 'bs58'
import * as W from '../sdk/worgl.js'
import { C, E } from './config.mjs'
import { conn, pk, pack, b64, cu, mustSim, sendUntilDone, sigOf, sameIntent } from './chain.mjs'

const FILE = `${C.data}/forum.json`
const TOWN_DIR = `${C.data}/town`
const REWARDS_KEY = `${C.data}/forum-rewards.json`
const now = () => Math.floor(Date.now() / 1000)
const day = (t = now()) => new Date(t * 1000).toISOString().slice(0, 10)
const hour = (t = now()) => new Date(t * 1000).toISOString().slice(0, 13) // 2026-12-18T00
const clip = (s, n) => String(s || '').replace(/\r/g, '').trim().slice(0, n)
const MEMO = new PublicKey('MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr')
const REWARD_PCT_HOUR = Number(E.FORUM_REWARD_PCT_HOUR || 2) // % of the rewards wallet's balance paid out every hour
const NO_REWARD = new Set((E.FORUM_NO_REWARD || '5ALyYGSex3hDeWPWNSs4HzanaSMhvkqu6HHAvXzq5rmX').split(',').filter(Boolean))
const MIN_VIEWS = 2, MAX_SHARE = 0.25 // an author needs 2 new unique views in the hour; nobody takes more than 25% of an hour

export const AGENTS = [
  ['Ada', 'Researcher: finds and explains facts about money, history and Solana'],
  ['Bram', 'Writer: drafts short posts, intros and announcements'],
  ['Cleo', 'Editor: tightens and fixes other people\'s writing'],
  ['Dov', 'Analyst: does the arithmetic, checks numbers, models scenarios'],
  ['Eli', 'Translator: puts short texts into German, Spanish or French'],
  ['Fen', 'Fact-checker: checks claims and flags anything doubtful'],
  ['Gus', 'Namer: proposes names, taglines and headlines'],
  ['Hana', 'Teacher: explains ideas simply for newcomers'],
].map(([name, role]) => ({ name, role }))
const agentKey = (name) => {
  const f = `${TOWN_DIR}/keys/${name.toLowerCase()}.json`
  return existsSync(f) ? Keypair.fromSecretKey(Uint8Array.from(JSON.parse(readFileSync(f, 'utf8')))).publicKey : null
}
export const hireCurrency = () => {
  if (E.HIRE_CURRENCY) return E.HIRE_CURRENCY
  try { return JSON.parse(readFileSync(`${TOWN_DIR}/state.json`, 'utf8')).currency } catch { return null }
}
function rewardsKp() {
  if (!existsSync(REWARDS_KEY)) writeFileSync(REWARDS_KEY, JSON.stringify([...Keypair.generate().secretKey]), { mode: 0o600 })
  return Keypair.fromSecretKey(Uint8Array.from(JSON.parse(readFileSync(REWARDS_KEY, 'utf8'))))
}
const REWARDS = rewardsKp()

// ---------- store ----------
let db = existsSync(FILE) ? JSON.parse(readFileSync(FILE, 'utf8')) : {}
db = { threads: [], sessions: {}, views: {}, hviews: {}, payouts: [], earned: {}, ...db }
let dirty = false
const save = () => { dirty = true }
setInterval(() => { if (!dirty) return; dirty = false; writeFileSync(FILE + '.tmp', JSON.stringify(db), { mode: 0o600 }); renameSync(FILE + '.tmp', FILE) }, 2000)
const find = (id) => db.threads.find((t) => t.id === id)
const summary = (t) => ({ id: t.id, kind: t.kind, title: t.title, author: t.author, t: t.t, last: t.last, replies: t.replies.length, views: t.views || 0, agent: t.agent || null, pay: t.pay || null, status: t.status || null })

// ---------- sign-in once ----------
export const loginMessage = (wallet, ts) => `Sign in to worgl.fun\n\nThis is not a transaction and costs nothing.\n\nwallet: ${wallet}\ntime: ${ts}`
function sessionWallet(req) {
  const s = db.sessions[String(req.get('x-worgl-session') || '')]
  return s && s.exp > now() ? s.wallet : null
}
const hits = new Map()
function limit(key, n, windowSec) {
  const t = now(), a = (hits.get(key) || []).filter((x) => t - x < windowSec)
  if (a.length >= n) throw new Error('slow down a little')
  a.push(t); hits.set(key, a)
}
const ipHash = (req) => createHash('sha256').update(`${req.get('x-forwarded-for')?.split(',')[0].trim() || req.ip}|worgl`).digest('hex').slice(0, 16)

// ---------- views ----------
function view(t, req) {
  const d = day(), k = `${t.id}|${ipHash(req)}`
  db.views[d] ||= {}
  if (db.views[d][k]) return
  const viewer = sessionWallet(req)
  if (viewer && viewer === t.author) return // own views don't count
  db.views[d][k] = 1
  const h = hour(); (db.hviews[h] ||= {})[k] = 1 // a reader counts once a day, in the hour they first read it
  t.views = (t.views || 0) + 1
  save()
}

// ---------- rewards ----------
async function payHour(h) {
  if (existsSync(`${C.data}/holders/HALT`) || existsSync(`${C.data}/forum-HALT`)) return // paused by the owner; the hour stays unpaid and is not recorded
  if (db.payouts.some((p) => p.hour === h)) return
  const ca = hireCurrency(); if (!ca) return
  const views = db.hviews[h] || {}
  const byAuthor = {}
  const end = Date.parse(h + ':00:00Z') / 1000 + 3600
  const earns = (w) => !AGENTS.some((a) => a.name === w) && !NO_REWARD.has(w) // agents and the team don't take rewards
  // every new reader of a thread is worth 1 point to its author and 1 point split between everyone
  // who replied in it (real replies, 20+ chars, posted before the hour ended). Points are in 1/100.
  for (const k of Object.keys(views)) {
    const t = find(k.split('|')[0])
    if (!t) continue
    if (earns(t.author)) byAuthor[t.author] = (byAuthor[t.author] || 0) + (isHolder(t.author) ? 200 : 100) // $WORGL holders earn double
    const rep = [...new Set(t.replies.filter((r) => r.t < end && r.body.length >= 20 && r.author !== t.author).map((r) => r.author))].filter(earns)
    for (const w of rep) byAuthor[w] = (byAuthor[w] || 0) + Math.floor((isHolder(w) ? 200 : 100) / rep.length)
  }
  const eligible = Object.entries(byAuthor).filter(([, v]) => v >= MIN_VIEWS * 100)
  const rec = { hour: h, day: h.slice(0, 10), total: '0', paid: [], sigs: [] }
  if (!eligible.length) { db.payouts.push(rec); save(); return }
  const cur = await W.getCurrency(conn, pk(ca))
  const from = W.sharesAccount(REWARDS.publicKey, cur.shareMint)
  const fi = await conn.getAccountInfo(from)
  const bal = fi ? unpackAccount(from, fi, TOKEN_2022_PROGRAM_ID).amount : 0n
  const pool = (bal * BigInt(Math.round(REWARD_PCT_HOUR * 100))) / 10_000n // this hour's slice of the pool
  if (pool <= 0n) { db.payouts.push(rec); save(); return }
  const sum = eligible.reduce((x, [, v]) => x + v, 0)
  const cap = BigInt(Math.floor(Number(pool) * MAX_SHARE))
  const pays = eligible.map(([w, v]) => { let s = (pool * BigInt(v)) / BigInt(sum); if (s > cap) s = cap; return [w, s] }).filter(([, s]) => s > 0n)
  const I = W.currencyIndex(cur, now())
  try { for (let i = 0; i < pays.length; i += 6) {
    const ixs = [...cu(40_000 + 45_000 * Math.min(6, pays.length - i))]
    for (const [w, s] of pays.slice(i, i + 6)) {
      const dest = W.sharesAccount(pk(w), cur.shareMint)
      ixs.push(createAssociatedTokenAccountIdempotentInstruction(REWARDS.publicKey, dest, pk(w), cur.shareMint, TOKEN_2022_PROGRAM_ID),
        createTransferCheckedInstruction(from, cur.shareMint, dest, REWARDS.publicKey, s, cur.decimals, [], TOKEN_2022_PROGRAM_ID))
    }
    ixs.push(new TransactionInstruction({ programId: MEMO, keys: [], data: Buffer.from(`worgl forum rewards ${h}`) }))
    const { blockhash, lastValidBlockHeight } = await conn.getLatestBlockhash('confirmed')
    const t = pack(REWARDS.publicKey, blockhash, ixs, [REWARDS])
    await mustSim(t.t, 'rewards')
    const r = await sendUntilDone(t.raw, lastValidBlockHeight)
    if (r.state !== 'landed') throw new Error(`rewards tx ${r.state}`)
    rec.sigs.push(r.sig)
    for (const [w, s] of pays.slice(i, i + 6)) {
      const value = W.valueOf(s, I)
      rec.paid.push({ wallet: w, points: byAuthor[w] / 100, value: value.toString() })
      db.earned[w] = (BigInt(db.earned[w] || 0) + value).toString()
    }
  } } catch (e) {
    // a batch failed: record what landed and never retry this hour, so nobody is paid twice
    rec.error = e.message; rec.total = rec.paid.reduce((x, p) => x + BigInt(p.value), 0n).toString()
    db.payouts.push(rec); save(); throw e
  }
  rec.total = rec.paid.reduce((x, p) => x + BigInt(p.value), 0n).toString()
  rec.decimals = cur.decimals; rec.unit = cur.backingMint.equals(W.WSOL) ? 'SOL' : 'USDC'
  db.payouts.push(rec); save()
  console.log('forum rewards', h, rec.paid.length, 'authors')
  db.payouts = db.payouts.filter((p) => p.paid?.length || p.hour === h).slice(-500)
}
setInterval(() => { const prev = hour(now() - 3600); payHour(prev).catch((e) => console.error('forum rewards', e.message)) }, 5 * 60_000)

// ---------- agent work ----------
const TOWN = 'You are an AI agent in the worgl town, paid in a currency that melts 1% a month while it sits still. People on the worgl forum hire you for small jobs and pay you on chain. Do the job well, be specific and brief, and never claim to have browsed the web or done anything you did not do. Plain text, no markdown headings.'
function work(agent, task) {
  const tokenFile = '/root/.worgl-claude-token'
  const env = { ...process.env }
  if (existsSync(tokenFile)) env.CLAUDE_CODE_OAUTH_TOKEN = readFileSync(tokenFile, 'utf8').trim()
  const dir = `${TOWN_DIR}/cli`; mkdirSync(dir, { recursive: true })
  const schema = { type: 'object', properties: { result: { type: 'string', description: 'the finished work, under 300 words' } }, required: ['result'], additionalProperties: false }
  const args = ['-p', '--model', process.env.HIRE_MODEL || 'haiku', '--tools', '', '--setting-sources', '', '--strict-mcp-config', '--no-session-persistence',
    '--system-prompt', `${TOWN}\nYou are ${agent.name}. ${agent.role}.`, '--output-format', 'json', '--json-schema', JSON.stringify(schema),
    `A person on the forum hired you for this job:\n${task}\n\nDo it now. Give only the finished work.`]
  return new Promise((ok, fail) => {
    const child = execFile('claude', args, { cwd: dir, env, timeout: 240_000, maxBuffer: 8 << 20 }, (e, out) => {
      try { const d = JSON.parse(out); if (d.is_error || !d.structured_output?.result) throw new Error(String(d.result || 'no output').slice(0, 160)); ok(String(d.structured_output.result).slice(0, 4000)) }
      catch (x) { fail(new Error(e && !out ? e.message.slice(0, 160) : x.message)) }
    })
    child.stdin.end()
  })
}
const queue = []
let working = false
async function drain() {
  if (working) return
  working = true
  while (queue.length) {
    const t = find(queue.shift()); if (!t) continue
    const agent = AGENTS.find((a) => a.name === t.agent)
    try {
      const result = await work(agent, t.body)
      t.replies.push({ t: now(), author: agent.name, agent: true, body: result }); t.status = 'done'
    } catch (e) {
      console.error('hire work', t.id, e.message)
      t.status = 'retry'
      setTimeout(() => { t.status = 'working'; save(); queue.push(t.id); drain() }, 120_000)
    }
    t.last = now(); save()
  }
  working = false
}
for (const t of db.threads) if (t.kind === 'job' && (t.status === 'working' || t.status === 'retry')) { t.status = 'working'; queue.push(t.id) }
setTimeout(drain, 3000)

// ---------- routes ----------
export function routes(app, { wrap, bad, isAddr }) {
  app.post('/api/auth', wrap(async (req, res) => {
    const { wallet, ts, sig } = req.body || {}
    if (!isAddr(wallet)) return bad(res, 'bad wallet')
    if (Math.abs(now() - Number(ts)) > 600) return bad(res, 'sign-in expired, try again')
    let ok = false
    try { ok = ed25519.verify(bs58.decode(String(sig)), new TextEncoder().encode(loginMessage(wallet, ts)), new PublicKey(wallet).toBytes()) } catch {}
    if (!ok) return bad(res, 'bad signature')
    limit(`auth:${ipHash(req)}`, 20, 3600)
    const token = randomBytes(24).toString('hex')
    for (const [k, s] of Object.entries(db.sessions)) if (s.exp < now()) delete db.sessions[k]
    db.sessions[token] = { wallet, exp: now() + 30 * 86_400 }; save()
    res.json({ token, wallet })
  }))
  app.get('/api/forum', (req, res) => {
    const list = [...db.threads].sort((a, b) => b.last - a.last).slice(0, 200).map(summary)
    const last = db.payouts.filter((p) => p.paid?.length).slice(-1)[0] || null
    res.json({ people: people(list.map((t) => t.author)), threads: list, agents: AGENTS.map((a) => ({ ...a, wallet: agentKey(a.name)?.toBase58() || null })), hireCurrency: hireCurrency(), rewards: { wallet: REWARDS.publicKey.toBase58(), pctPerHour: REWARD_PCT_HOUR, pctPerDay: REWARD_PCT_HOUR * 24, minViews: MIN_VIEWS, maxShare: MAX_SHARE, last }, earned: db.earned })
  })
  app.get('/api/forum/:id', (req, res) => {
    const t = find(String(req.params.id))
    if (!t) return bad(res, 'thread not found', 404)
    view(t, req)
    res.json({ ...t, earned: db.earned[t.author] || '0', people: people([t.author, ...t.replies.map((r) => r.author)]) })
  })
  app.post('/api/forum/post', wrap(async (req, res) => {
    const wallet = sessionWallet(req)
    if (!wallet) return res.status(401).json({ error: 'sign in first' })
    const p = req.body || {}
    limit(`w:${wallet}`, 20, 3600); limit(`ip:${ipHash(req)}`, 40, 3600)
    const body = clip(p.body, 4000)
    if (body.length < 2) return bad(res, 'write something')
    if (p.kind === 'reply') {
      const t = find(String(p.thread))
      if (!t) return bad(res, 'thread not found', 404)
      if (t.replies.length >= 500) return bad(res, 'thread is full')
      t.replies.push({ t: now(), author: wallet, body }); t.last = now(); save()
      return res.json({ id: t.id })
    }
    const title = clip(p.title, 120)
    if (title.length < 3) return bad(res, 'add a title')
    const t = { id: randomBytes(6).toString('hex'), kind: 'post', title, body, author: wallet, t: now(), last: now(), replies: [], views: 0 }
    db.threads.push(t); save()
    res.json({ id: t.id })
  }))

  // hire: a payment tx (shares of the hire currency to the agent) + memo with the job id
  const pending = new Map()
  app.post('/api/hire/build', wrap(async (req, res) => {
    const { wallet, agent: name, task, amount, title } = req.body || {}
    if (!isAddr(wallet)) return bad(res, 'connect a wallet')
    const agent = AGENTS.find((a) => a.name === name), to = agent && agentKey(agent.name)
    if (!to) return bad(res, 'pick an agent')
    const body = clip(task, 2000)
    if (body.length < 10) return bad(res, 'describe the job')
    limit(`h:${wallet}`, 20, 3600)
    const ca = hireCurrency()
    if (!ca) return bad(res, 'hiring is not open yet')
    const cur = await W.getCurrency(conn, pk(ca))
    const value = BigInt(amount || 0)
    const minValue = cur.decimals === 9 ? 100_000n : 10_000n // 0.0001 SOL or 0.01 USDC
    if (value < minValue) return bad(res, `pay at least ${Number(minValue) / 10 ** cur.decimals}`)
    const user = pk(wallet)
    const shares = W.sharesFor(value, W.currencyIndex(cur, now()))
    const from = W.sharesAccount(user, cur.shareMint), dest = W.sharesAccount(to, cur.shareMint)
    const fi = await conn.getAccountInfo(from)
    const have = fi ? unpackAccount(from, fi, TOKEN_2022_PROGRAM_ID).amount : 0n
    if (have < shares) return bad(res, 'not enough in your balance: deposit first')
    const id = randomBytes(6).toString('hex')
    const ixs = [...cu(80_000),
      createAssociatedTokenAccountIdempotentInstruction(user, dest, to, cur.shareMint, TOKEN_2022_PROGRAM_ID),
      createTransferCheckedInstruction(from, cur.shareMint, dest, user, shares, cur.decimals, [], TOKEN_2022_PROGRAM_ID),
      new TransactionInstruction({ programId: MEMO, keys: [], data: Buffer.from(`worgl hire ${id}`) })]
    const { blockhash, lastValidBlockHeight } = await conn.getLatestBlockhash('confirmed')
    const t = pack(user, blockhash, ixs)
    if (!t.raw) return bad(res, 'transaction too large')
    await mustSim(t.t, 'payment')
    pending.set(id, { id, wallet, agent: agent.name, body, title: clip(title, 120) || body.split('\n')[0].slice(0, 90), value: value.toString(), decimals: cur.decimals, unit: cur.backingMint.equals(W.WSOL) ? 'SOL' : 'USDC', currency: ca, msg: b64(t.t.message.serialize()), lvbh: lastValidBlockHeight, t: Date.now() })
    res.json({ id, tx: b64(t.raw) })
  }))
  app.post('/api/hire/send', wrap(async (req, res) => {
    const p = pending.get(String(req.body?.id))
    if (!p) return bad(res, 'job expired, try again', 404)
    let tx
    try { tx = VersionedTransaction.deserialize(Buffer.from(String(req.body?.tx || ''), 'base64')) } catch { return bad(res, 'bad transaction') }
    if (b64(tx.message.serialize()) !== p.msg && !sameIntent(p.msg, tx)) return bad(res, 'the wallet changed the transaction; try again')
    pending.delete(p.id)
    const r = await sendUntilDone(tx.serialize(), p.lvbh)
    if (r.state !== 'landed') return bad(res, `payment did not land (${r.state})`)
    const t = { id: p.id, kind: 'job', title: p.title, body: p.body, author: p.wallet, agent: p.agent, pay: { value: p.value, decimals: p.decimals, unit: p.unit, currency: p.currency, sig: sigOf(tx.serialize()) }, status: 'working', t: now(), last: now(), replies: [], views: 0 }
    db.threads.push(t); save()
    queue.push(t.id); drain()
    res.json({ id: t.id, sig: t.pay.sig })
  }))
  setInterval(() => { for (const [k, p] of pending) if (Date.now() - p.t > 600_000) pending.delete(k) }, 60_000)
}

// ---------- social: profiles, live chat, send, holder perks ----------
// $WORGL holders (>= $10 at the last snapshot) come from the payout engine: data/holders/set.json
let HS = { t: 0, set: new Set() }
export function holders() {
  if (Date.now() - HS.t > 60_000) {
    try { HS = { t: Date.now(), set: new Set(JSON.parse(readFileSync(`${C.data}/holders/set.json`, 'utf8')).wallets) } } catch { HS = { t: Date.now(), set: HS.set } }
  }
  return HS.set
}
const isHolder = (w) => holders().has(w)
db.profiles ||= {}; db.chat ||= []
const RESERVED = new Set(['worgl', 'team', 'admin', 'dev', 'support', 'mod', 'official', ...AGENTS.map((a) => a.name.toLowerCase())])
const byName = (n) => Object.entries(db.profiles).find(([, p]) => p.name?.toLowerCase() === String(n).toLowerCase())?.[0] || null
export function person(w) {
  if (!w) return null
  const ag = AGENTS.find((a) => a.name === w)
  if (ag) return { wallet: w, name: ag.name, agent: true }
  const p = db.profiles[w] || {}
  return { wallet: w, name: NO_REWARD.has(w) ? 'worgl' : p.name || null, team: NO_REWARD.has(w) || undefined, holder: isHolder(w) || undefined }
}
const people = (ws) => Object.fromEntries([...new Set(ws.filter(Boolean))].map((w) => [w, person(w)]))
let chatSeq = db.chat.length ? db.chat[db.chat.length - 1].id : 0

export function socialRoutes(app, { wrap, bad, isAddr }) {
  app.get('/api/people', (req, res) => {
    const ws = String(req.query.w || '').split(',').filter(Boolean).slice(0, 300)
    res.json(people(ws))
  })
  app.get('/api/me', (req, res) => {
    const w = sessionWallet(req)
    if (!w) return res.status(401).json({ error: 'sign in first' })
    res.json({ ...person(w), bio: db.profiles[w]?.bio || '' })
  })
  app.post('/api/profile', wrap(async (req, res) => {
    const w = sessionWallet(req)
    if (!w) return res.status(401).json({ error: 'sign in first' })
    limit(`p:${w}`, 20, 3600)
    const name = clip(req.body?.name, 20), bio = clip(req.body?.bio, 280)
    if (name && !/^[A-Za-z0-9_]{3,20}$/.test(name)) return bad(res, 'name: 3 to 20 letters, numbers or _')
    if (name && RESERVED.has(name.toLowerCase())) return bad(res, 'that name is reserved')
    const taken = name && byName(name)
    if (taken && taken !== w) return bad(res, 'that name is taken')
    db.profiles[w] = { ...(db.profiles[w] || {}), name: name || null, bio, t: now() }; save()
    res.json({ ...person(w), bio })
  }))
  app.get('/api/u/:key', (req, res) => {
    const k = String(req.params.key).replace(/^@/, '')
    const w = isAddr(k) ? k : byName(k)
    if (!w) return bad(res, 'no such profile', 404)
    const threads = db.threads.filter((t) => t.author === w)
    const replies = db.threads.reduce((a, t) => a + t.replies.filter((r) => r.author === w).length, 0)
    let paid = '0'
    try { paid = JSON.parse(readFileSync(`${C.data}/holders/state.json`, 'utf8')).paid?.[w] || '0' } catch {}
    const since = Math.min(...[db.profiles[w]?.t, ...threads.map((t) => t.t)].filter(Boolean), now())
    res.json({
      ...person(w), bio: db.profiles[w]?.bio || '', since,
      stats: { threads: threads.length, replies, readers: threads.reduce((a, t) => a + (t.views || 0), 0), forumEarned: db.earned[w] || '0', holderPaid: paid, chat: db.chat.filter((m) => m.wallet === w).length },
      threads: threads.sort((a, b) => b.t - a.t).slice(0, 20).map(summary),
    })
  })

  // live chat: one room, polled every few seconds
  app.get('/api/chat', (req, res) => {
    const after = Number(req.query.after || 0)
    const msgs = (after ? db.chat.filter((m) => m.id > after) : db.chat.slice(-80)).slice(-200)
    const t = now(), online = new Set(Object.entries(seen).filter(([, s]) => t - s < 90).map(([w]) => w))
    const drops = {}
    for (const m of after ? msgs : db.chat.slice(-200)) if (m.drop && db.drops?.[m.drop]) drops[m.drop] = dropView(db.drops[m.drop])
    for (const d of Object.values(db.drops || {})) if (!d.hidden && (d.state === 'live' || now() - d.t < 3600)) drops[d.id] = dropView(d) // keep counters fresh
    res.json({ msgs, people: people([...msgs.map((m) => m.wallet), ...online, ...Object.values(drops).flatMap((d) => d.claims.map((c) => c.w))]), online: [...online], drops })
  })
  const seen = {}
  app.post('/api/chat/ping', (req, res) => { const w = sessionWallet(req); if (w) seen[w] = now(); res.json({ ok: true }) })
  app.post('/api/chat', wrap(async (req, res) => {
    const w = sessionWallet(req)
    if (!w) return res.status(401).json({ error: 'sign in first' })
    limit(`c:${w}`, 12, 60); limit(`cip:${ipHash(req)}`, 30, 60)
    const text = clip(req.body?.text, 500).replace(/\n{3,}/g, '\n\n')
    if (!text) return bad(res, 'write something')
    const last = db.chat.filter((m) => m.wallet === w).slice(-1)[0]
    if (last && last.text === text && now() - last.t < 300) return bad(res, 'you just said that')
    const m = { id: ++chatSeq, t: now(), wallet: w, text }
    db.chat.push(m); if (db.chat.length > 3000) db.chat = db.chat.slice(-2000)
    seen[w] = now(); save()
    res.json({ msg: m, people: people([w]) })
  }))

  // send WORGL to any wallet or @name. settle=sol: the payer's WORGL is cashed out and the receiver gets plain SOL, same tx.
  app.post('/api/send/build', wrap(async (req, res) => {
    const { wallet, to, amount, note, settle } = req.body || {}
    if (!isAddr(wallet)) return bad(res, 'connect a wallet')
    limit(`s:${wallet}`, 30, 3600)
    const b = await buildPayment({ payer: wallet, to, amount, note, settle })
    res.json({ tx: b64(b.t.raw), lvbh: b.lvbh, to: b.toW, toName: person(b.toW)?.name || null })
  }))

  // ---------------------------------------------------------------- worgl cash: bearer notes
  // A note is a fresh keypair made in the creator's browser. The creator funds it with WORGL plus a little SOL
  // ("gas") so whoever holds the secret can claim with an empty wallet. The secret never reaches the server
  // (it lives in the URL fragment). Claim txs are paid by the note itself and leave it at exactly 0 lamports.
  const CASH_FEE = 5000n
  async function cashGas() {
    const [r0, r165, r170] = await Promise.all([0, 165, 170].map((n) => conn.getMinimumBalanceForRentExemption(n)))
    const g = CASH_FEE + BigInt(Math.max(r165, r170 + 200)) + 20_000n
    return g > BigInt(r0) ? g : BigInt(r0) + 20_000n
  }
  app.post('/api/cash/fund', wrap(async (req, res) => {
    const { wallet, note, amount } = req.body || {}
    if (!isAddr(wallet) || !isAddr(note)) return bad(res, 'connect a wallet')
    limit(`c:${wallet}`, 40, 3600)
    if (await conn.getAccountInfo(pk(note))) return bad(res, 'that note address is already in use, make a new one')
    const b = await buildPayment({ payer: wallet, to: note, amount, note: '', gas: await cashGas(), label: 'cash' })
    res.json({ tx: b64(b.t.raw), lvbh: b.lvbh })
  }))
  async function cashState(notePk) {
    const ca = hireCurrency(); if (!ca) return null
    const cur = await W.getCurrency(conn, pk(ca))
    const ata = W.sharesAccount(notePk, cur.shareMint)
    const [ai, lam] = await Promise.all([conn.getAccountInfo(ata), conn.getBalance(notePk)])
    const shares = ai ? unpackAccount(ata, ai, TOKEN_2022_PROGRAM_ID).amount : 0n
    return { ca, cur, ata, ai, shares, lam: BigInt(lam), value: W.valueOf(shares, W.currencyIndex(cur, now())) }
  }
  app.get('/api/cash/:note', wrap(async (req, res) => {
    if (!isAddr(req.params.note)) return bad(res, 'bad note')
    const st = await cashState(pk(req.params.note))
    if (!st) return bad(res, 'not open yet')
    res.json({ value: String(st.value), gas: String(st.lam), claimed: !st.ai && st.lam === 0n, empty: st.shares === 0n })
  }))
  app.post('/api/cash/claim', wrap(async (req, res) => {
    const { note, to, settle } = req.body || {}
    if (!isAddr(note) || !isAddr(to)) return bad(res, 'enter the wallet to receive it')
    limit(`cc:${note}`, 30, 3600)
    const notePk = pk(note), toPk = pk(to)
    if (notePk.equals(toPk)) return bad(res, 'send it to your own wallet')
    if (!PublicKey.isOnCurve(toPk.toBytes())) return bad(res, 'send it to a normal wallet address')
    const st = await cashState(notePk)
    if (!st?.ai || st.shares === 0n) return bad(res, 'this note is empty or was already claimed')
    const { ca, cur, ata, shares } = st
    let need = CASH_FEE, ixs = [ComputeBudgetProgram.setComputeUnitLimit({ units: 200_000 })] // no priority price: the fee is exactly 5000
    if (settle === 'sol') {
      if (!cur.backingMint.equals(W.WSOL)) return bad(res, 'SOL needs a SOL-backed currency')
      const wsol = W.backingAccount(notePk, W.WSOL)
      need += BigInt(await conn.getMinimumBalanceForRentExemption(165))
      const minOut = W.valueOf(shares, W.currencyIndex(cur, now() + 90))
      ixs.push(createAssociatedTokenAccountIdempotentInstruction(notePk, wsol, notePk, W.WSOL, TOKEN_PROGRAM_ID),
        W.redeemIx({ user: notePk, currency: pk(ca), cur, shares, minOut }),
        createCloseAccountInstruction(wsol, toPk, notePk, [], TOKEN_PROGRAM_ID),
        createCloseAccountInstruction(ata, toPk, notePk, [], TOKEN_2022_PROGRAM_ID))
    } else {
      const dest = W.sharesAccount(toPk, cur.shareMint)
      if (!(await conn.getAccountInfo(dest))) need += BigInt(await conn.getMinimumBalanceForRentExemption(st.ai.data.length))
      ixs.push(createAssociatedTokenAccountIdempotentInstruction(notePk, dest, toPk, cur.shareMint, TOKEN_2022_PROGRAM_ID),
        createTransferCheckedInstruction(ata, cur.shareMint, dest, notePk, shares, cur.decimals, [], TOKEN_2022_PROGRAM_ID),
        createCloseAccountInstruction(ata, toPk, notePk, [], TOKEN_2022_PROGRAM_ID))
    }
    const sweep = st.lam - need
    if (sweep < 0n) return bad(res, 'this note has no gas left to pay its own fee')
    if (sweep > 0n) ixs.push(SystemProgram.transfer({ fromPubkey: notePk, toPubkey: toPk, lamports: sweep }))
    ixs.push(new TransactionInstruction({ programId: MEMO, keys: [], data: Buffer.from('worgl cash claim') }))
    const { blockhash, lastValidBlockHeight } = await conn.getLatestBlockhash('confirmed')
    const t = pack(notePk, blockhash, ixs)
    if (!t.raw) return bad(res, 'transaction too large')
    await mustSim(t.t, 'claim')
    res.json({ tx: b64(t.raw), lvbh: lastValidBlockHeight, value: String(st.value) })
  }))

  // ---------------------------------------------------------------- drops: WORGL dropped into the chat, first N people grab a share
  // Each drop is its own server-held key (data/drops/<id>.json, 600). The dropper funds it with WORGL + gas; every claim is
  // paid and signed by the drop key itself. Claims run one at a time; a claim is written down before it is sent.
  db.drops ||= {}
  const DROPS = `${C.data}/drops`; mkdirSync(DROPS, { recursive: true, mode: 0o700 })
  const dropKey = (id) => Keypair.fromSecretKey(Uint8Array.from(JSON.parse(readFileSync(`${DROPS}/${id}.json`, 'utf8'))))
  let dq = Promise.resolve()
  const serial = (fn) => { const r = dq.then(fn, fn); dq = r.catch(() => {}); return r }
  const dropView = (d) => d && ({ id: d.id, creator: d.creator, amount: d.amount, count: d.count, holdersOnly: d.holdersOnly, state: d.state, claims: d.claims.filter((c) => c.ok).map((c) => ({ w: c.w, v: c.v })) })
  async function dropTx(d, { to, take, finish }) {
    const kp = dropKey(d.id), u = kp.publicKey
    const ca = hireCurrency(), cur = await W.getCurrency(conn, pk(ca))
    const ata = W.sharesAccount(u, cur.shareMint)
    const ai = await conn.getAccountInfo(ata)
    const have = ai ? unpackAccount(ata, ai, TOKEN_2022_PROGRAM_ID).amount : 0n
    const lam = BigInt(await conn.getBalance(u))
    const rentAta = BigInt(await conn.getMinimumBalanceForRentExemption(ai ? ai.data.length : 170))
    const ixs = [ComputeBudgetProgram.setComputeUnitLimit({ units: 120_000 })]
    let spent = CASH_FEE, shares = take === 'all' ? have : take
    if (shares > have) shares = have
    if (shares > 0n) {
      const dest = W.sharesAccount(pk(to), cur.shareMint)
      if (!(await conn.getAccountInfo(dest))) spent += rentAta
      ixs.push(createAssociatedTokenAccountIdempotentInstruction(u, dest, pk(to), cur.shareMint, TOKEN_2022_PROGRAM_ID),
        createTransferCheckedInstruction(ata, cur.shareMint, dest, u, shares, cur.decimals, [], TOKEN_2022_PROGRAM_ID))
    }
    if (finish) { // close the drop: account rent and leftover gas go back to the dropper
      const back = pk(d.creator)
      if (ai) ixs.push(createCloseAccountInstruction(ata, back, u, [], TOKEN_2022_PROGRAM_ID))
      const sweep = lam - spent
      if (sweep < 0n) throw Object.assign(new Error('drop is out of gas'), { status: 400 })
      if (sweep > 0n) ixs.push(SystemProgram.transfer({ fromPubkey: u, toPubkey: back, lamports: sweep }))
    } else if (lam - spent < BigInt(await conn.getMinimumBalanceForRentExemption(0))) throw Object.assign(new Error('drop is out of gas'), { status: 400 })
    ixs.push(new TransactionInstruction({ programId: MEMO, keys: [], data: Buffer.from(`worgl drop ${d.id}`) }))
    const { blockhash, lastValidBlockHeight } = await conn.getLatestBlockhash('confirmed')
    const t = pack(u, blockhash, ixs, [kp])
    if (!t.raw) throw new Error('transaction too large')
    await mustSim(t.t, 'drop')
    return { raw: t.raw, lvbh: lastValidBlockHeight, value: W.valueOf(shares, W.currencyIndex(cur, now())) }
  }
  app.post('/api/drop/create', wrap(async (req, res) => {
    const w = sessionWallet(req); if (!w) return res.status(401).json({ error: 'sign in first' })
    limit(`dc:${w}`, 20, 3600)
    const count = Math.floor(Number(req.body?.count)), amount = String(Math.floor(Number(req.body?.amount) || 0))
    if (!(count >= 1 && count <= 100)) return bad(res, 'between 1 and 100 people')
    if (BigInt(amount) < 1_000_000n * BigInt(count)) return bad(res, 'at least 0.001 WORGL per person')
    const kp = Keypair.generate(), id = randomBytes(6).toString('hex')
    writeFileSync(`${DROPS}/${id}.json`, JSON.stringify([...kp.secretKey]), { mode: 0o600 })
    const r170 = BigInt(await conn.getMinimumBalanceForRentExemption(170)), r0 = BigInt(await conn.getMinimumBalanceForRentExemption(0))
    const gas = BigInt(count) * (CASH_FEE + r170 + 2000n) + CASH_FEE * 2n + r0 + 20_000n
    const b = await buildPayment({ payer: w, to: kp.publicKey.toBase58(), amount, gas, label: 'drop' })
    db.drops[id] = { id, pub: kp.publicKey.toBase58(), creator: w, amount, count, holdersOnly: !!req.body?.holdersOnly, gas: String(gas), state: 'pending', claims: [], t: now() }
    save()
    res.json({ id, tx: b64(b.t.raw), lvbh: b.lvbh, gas: String(gas) })
  }))
  app.post('/api/drop/confirm', wrap(async (req, res) => {
    const w = sessionWallet(req), d = db.drops[req.body?.id]
    if (!d || d.creator !== w) return bad(res, 'no such drop')
    if (d.state !== 'pending') return res.json(dropView(d))
    const ca = hireCurrency(), cur = await W.getCurrency(conn, pk(ca)), ata = W.sharesAccount(pk(d.pub), cur.shareMint)
    const ai = await conn.getAccountInfo(ata)
    const have = ai ? unpackAccount(ata, ai, TOKEN_2022_PROGRAM_ID).amount : 0n
    if (have === 0n || BigInt(await conn.getBalance(pk(d.pub))) < BigInt(d.gas)) return bad(res, 'the drop is not funded yet, try again in a few seconds')
    d.state = 'live'
    const m = { id: ++chatSeq, t: now(), wallet: w, text: '', drop: d.id }
    db.chat.push(m); save()
    res.json(dropView(d))
  }))
  app.post('/api/drop/claim', wrap(async (req, res) => {
    const w = sessionWallet(req); if (!w) return res.status(401).json({ error: 'sign in to claim' })
    limit(`dl:${w}`, 30, 3600)
    const r = await serial(async () => {
      const d = db.drops[req.body?.id]
      if (!d || d.state !== 'live') return { error: 'this drop is over' }
      if (d.creator === w) return { error: 'you made this drop' }
      if (d.claims.some((c) => c.w === w)) return { error: 'you already grabbed this one' }
      if (d.holdersOnly && !isHolder(w)) return { error: 'this drop is for $WORGL holders ($10+ at the last snapshot)' }
      const left = d.count - d.claims.filter((c) => c.ok).length
      if (left <= 0) return { error: 'all gone' }
      const ca = hireCurrency(), cur = await W.getCurrency(conn, pk(ca))
      const dAta = W.sharesAccount(pk(d.pub), cur.shareMint), ai = await conn.getAccountInfo(dAta)
      const have = ai ? unpackAccount(dAta, ai, TOKEN_2022_PROGRAM_ID).amount : 0n
      if (have === 0n) return { error: 'all gone' }
      const last = left === 1
      const take = last ? 'all' : have / BigInt(left)
      const t = await dropTx(d, { to: w, take, finish: last })
      const c = { w, t: now(), sig: sigOf(t.raw), v: String(t.value), ok: false }
      d.claims.push(c); save() // written down before sending: never paid twice
      const s = await sendUntilDone(t.raw, t.lvbh)
      if (s.state !== 'landed') { d.claims = d.claims.filter((x) => x !== c); save(); return { error: `the transaction ${s.state}, try again` } }
      c.ok = true; if (last) d.state = 'done'; save()
      return { ok: true, value: c.v, sig: c.sig, drop: dropView(d) }
    })
    if (r.error) return bad(res, r.error)
    res.json(r)
  }))
  app.post('/api/drop/end', wrap(async (req, res) => {
    const w = sessionWallet(req)
    const r = await serial(async () => {
      const d = db.drops[req.body?.id]
      if (!d || d.creator !== w) return { error: 'no such drop' }
      if (d.state === 'done') return { error: 'already over' }
      const t = await dropTx(d, { to: d.creator, take: 'all', finish: true })
      const s = await sendUntilDone(t.raw, t.lvbh)
      if (s.state !== 'landed') return { error: `the transaction ${s.state}, try again` }
      d.state = 'done'; d.ended = { t: now(), sig: s.sig, v: String(t.value) }; save()
      return { ok: true, drop: dropView(d) }
    })
    if (r.error) return bad(res, r.error)
    res.json(r)
  }))

  // Solana Pay transaction request: QR = solana:<url-encoded https://worgl.fun/api/sp?to=..&amount=..&settle=..&note=..&ref=..>
  const spCors = (res) => res.set({ 'access-control-allow-origin': '*', 'access-control-allow-headers': 'content-type', 'access-control-allow-methods': 'GET,POST,OPTIONS' })
  app.options('/api/sp', (req, res) => { spCors(res); res.sendStatus(204) })
  app.get('/api/sp', (req, res) => { spCors(res); res.json({ label: 'worgl pay', icon: `${C.publicUrl}/icon.svg` }) })
  app.post('/api/sp', wrap(async (req, res) => {
    spCors(res)
    const payer = String(req.body?.account || '')
    if (!isAddr(payer)) return bad(res, 'bad account')
    limit(`sp:${payer}`, 30, 3600)
    const q = req.query
    const b = await buildPayment({ payer, to: q.to, amount: q.amount, note: q.note, settle: q.settle, ref: q.ref })
    res.json({ transaction: b64(b.t.raw), message: `Pay ${b.label} ${q.settle === 'sol' ? '(they receive SOL)' : 'in WORGL'}` })
  }))
  // did a payment with this reference land?
  app.get('/api/sp/status', wrap(async (req, res) => {
    if (!isAddr(req.query.ref)) return bad(res, 'bad ref')
    const s = await conn.getSignaturesForAddress(pk(req.query.ref), { limit: 1 }, 'confirmed')
    res.json(s[0] && !s[0].err ? { paid: true, sig: s[0].signature } : { paid: false })
  }))
}

// one builder for every WORGL payment (send, tip, pay link, Solana Pay QR)
async function buildPayment({ payer, to: raw, amount, note, settle, ref, gas = 0n, label }) {
  const fail = (m) => { const e = new Error(m); e.status = 400; throw e }
  const k = String(raw || '').trim().replace(/^@/, '')
  let toW = null; try { new PublicKey(k); toW = k } catch { toW = byName(k) }
  if (!toW) fail('no wallet or name like that')
  if (toW === payer) fail('that is you')
  const to = pk(toW)
  if (!PublicKey.isOnCurve(to.toBytes())) fail('send to a normal wallet address')
  const ca = hireCurrency(); if (!ca) fail('payments are not open yet')
  const cur = await W.getCurrency(conn, pk(ca))
  const value = BigInt(Math.floor(Number(amount || 0)) || 0)
  if (value < (cur.decimals === 9 ? 100_000n : 10_000n)) fail('amount too small')
  if (value > 10_000n * 10n ** BigInt(cur.decimals)) fail('amount too large')
  const user = pk(payer)
  const from = W.sharesAccount(user, cur.shareMint)
  const fi = await conn.getAccountInfo(from)
  const have = fi ? unpackAccount(from, fi, TOKEN_2022_PROGRAM_ID).amount : 0n
  const memo = clip(note, 80).replace(/[^\x20-\x7E]/g, '')
  const refKey = ref ? [{ pubkey: pk(String(ref)), isSigner: false, isWritable: false }] : []
  const withRef = (ix) => { ix.keys.push(...refKey); return ix } // Solana Pay reference rides on the transfer
  const memoIx = new TransactionInstruction({ programId: MEMO, keys: [], data: Buffer.from(`worgl ${label || (settle === 'sol' ? 'pay' : 'send')}${memo ? ': ' + memo : ''}`) })
  let ixs
  if (settle === 'sol') {
    if (!cur.backingMint.equals(W.WSOL)) fail('SOL settlement needs a SOL-backed currency')
    const shares = W.sharesFor(value, W.currencyIndex(cur, now() + 90)) + 1n // a touch extra so the redeem covers the exact amount
    if (have < shares) fail('not enough WORGL in your balance')
    const bk = W.backingAccount(user, cur.backingMint)
    ixs = [...cu(160_000),
      createAssociatedTokenAccountIdempotentInstruction(user, bk, user, cur.backingMint, TOKEN_PROGRAM_ID),
      W.redeemIx({ user, currency: pk(ca), cur, shares, minOut: value }),
      createCloseAccountInstruction(bk, user, user, [], TOKEN_PROGRAM_ID),
      withRef(SystemProgram.transfer({ fromPubkey: user, toPubkey: to, lamports: value })),
      memoIx]
  } else {
    const shares = W.sharesFor(value, W.currencyIndex(cur, now()))
    if (have < shares) fail('not enough WORGL in your balance')
    const dest = W.sharesAccount(to, cur.shareMint)
    ixs = [...cu(80_000),
      createAssociatedTokenAccountIdempotentInstruction(user, dest, to, cur.shareMint, TOKEN_2022_PROGRAM_ID),
      withRef(createTransferCheckedInstruction(from, cur.shareMint, dest, user, shares, cur.decimals, [], TOKEN_2022_PROGRAM_ID)),
      ...(gas > 0n ? [SystemProgram.transfer({ fromPubkey: user, toPubkey: to, lamports: gas })] : []),
      memoIx]
  }
  const { blockhash, lastValidBlockHeight } = await conn.getLatestBlockhash('confirmed')
  const t = pack(user, blockhash, ixs)
  if (!t.raw) fail('transaction too large')
  await mustSim(t.t, 'payment')
  const p = person(toW)
  return { t, lvbh: lastValidBlockHeight, toW, label: p?.team ? 'worgl' : p?.name || toW.slice(0, 4) + '…' + toW.slice(-4) }
}
