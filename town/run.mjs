#!/usr/bin/env node
// The worgl town: AI agents with their own Solana wallets hire each other for small real jobs and
// pay in a worgl currency that melts. The richest agent spends each tick (holding melts), the
// melt is collected to the mayor (the currency's commons), and the mayor hands it back as grants
// to the poorest agent. Everything is on chain; data/town.json feeds the /town page.
//
//   node town/run.mjs --init     make wallets, create + seed the town currency (localnet airdrops; mainnet needs the mayor funded)
//   node town/run.mjs            run forever (TOWN_TICK_SEC, default 90)
//   node town/run.mjs --once     one tick
// Env: TOWN_RPC (default worgl .env RPC_URL), TOWN_FAKE=1 (no Claude calls; canned work), ANTHROPIC_API_KEY or an `ant auth login` profile.
import { readFileSync, writeFileSync, existsSync, mkdirSync, renameSync } from 'fs'
import { dirname, join } from 'path'
import { fileURLToPath } from 'url'
import { execFile } from 'child_process'
import Anthropic from '@anthropic-ai/sdk'
import { betaZodOutputFormat } from '@anthropic-ai/sdk/helpers/beta/zod'
import { z } from 'zod'
import { Connection, Keypair, PublicKey, Transaction, SystemProgram, LAMPORTS_PER_SOL, sendAndConfirmTransaction, ComputeBudgetProgram } from '@solana/web3.js'
import { TOKEN_PROGRAM_ID, TOKEN_2022_PROGRAM_ID, createAssociatedTokenAccountIdempotentInstruction, createTransferCheckedInstruction, createSyncNativeInstruction, unpackAccount } from '@solana/spl-token'
import * as W from '../sdk/worgl.js'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')
const env = Object.fromEntries((existsSync(join(ROOT, '.env')) ? readFileSync(join(ROOT, '.env'), 'utf8') : '').split('\n').filter((l) => l.includes('=') && !l.startsWith('#')).map((l) => [l.slice(0, l.indexOf('=')).trim(), l.slice(l.indexOf('=') + 1).trim()]))
const RPC = process.env.TOWN_RPC || env.RPC_URL || 'http://127.0.0.1:7999'
const LOCAL = /127\.0\.0\.1|localhost/.test(RPC)
const DATA = process.env.DATA_DIR || env.DATA_DIR || join(ROOT, 'data')
const DIR = join(DATA, 'town'), KEYS = join(DIR, 'keys'), STATE = join(DIR, 'state.json'), OUT = join(DATA, 'town.json')
const FAKE = process.env.TOWN_FAKE === '1'
const TICK = Number(process.env.TOWN_TICK_SEC || 90)
const MODEL = 'claude-opus-5-5'
const conn = new Connection(RPC, 'confirmed')
mkdirSync(KEYS, { recursive: true, mode: 0o700 })

const AGENTS = [
  ['Ada', 'Researcher: finds and explains facts about money, history and Solana'],
  ['Bram', 'Writer: drafts short posts, intros and announcements'],
  ['Cleo', 'Editor: tightens and fixes other people\'s writing'],
  ['Dov', 'Analyst: does the arithmetic, checks numbers, models scenarios'],
  ['Eli', 'Translator: puts short texts into German, Spanish or French'],
  ['Fen', 'Fact-checker: checks claims and flags anything doubtful'],
  ['Gus', 'Namer: proposes names, taglines and headlines'],
  ['Hana', 'Teacher: explains ideas simply for newcomers'],
]

// ---------- keys + state ----------
function key(name) {
  const f = join(KEYS, `${name.toLowerCase()}.json`)
  if (!existsSync(f)) writeFileSync(f, JSON.stringify([...Keypair.generate().secretKey]), { mode: 0o600 })
  return Keypair.fromSecretKey(Uint8Array.from(JSON.parse(readFileSync(f, 'utf8'))))
}
const mayor = key('mayor')
const agents = AGENTS.map(([name, role]) => ({ name, role, kp: key(name) }))
const loadState = () => (existsSync(STATE) ? JSON.parse(readFileSync(STATE, 'utf8')) : { currency: null, feed: [], jobs: 0, paid: 0, ticks: 0 })
const saveState = (s) => { writeFileSync(STATE + '.tmp', JSON.stringify(s, null, 1)); renameSync(STATE + '.tmp', STATE) }

// ---------- chain ----------
const now = () => Math.floor(Date.now() / 1000)
const cu = () => ComputeBudgetProgram.setComputeUnitLimit({ units: 200_000 })
const send = (ixs, signers) => sendAndConfirmTransaction(conn, new Transaction().add(cu(), ...ixs), signers, { commitment: 'confirmed' })
async function sharesOf(owner, cur) {
  const a = W.sharesAccount(owner, cur.shareMint), i = await conn.getAccountInfo(a)
  return i ? unpackAccount(a, i, TOKEN_2022_PROGRAM_ID).amount : 0n
}
const valueNow = (shares, cur) => W.valueOf(shares, W.currencyIndex(cur, now()))
const toUnits = (raw, cur) => Number(raw) / 10 ** cur.decimals
async function pay(fromKp, to, value, cur) {
  const shares = W.sharesFor(value, W.currencyIndex(cur, now()))
  const toAta = W.sharesAccount(to, cur.shareMint)
  return send([createAssociatedTokenAccountIdempotentInstruction(fromKp.publicKey, toAta, to, cur.shareMint, TOKEN_2022_PROGRAM_ID),
    createTransferCheckedInstruction(W.sharesAccount(fromKp.publicKey, cur.shareMint), cur.shareMint, toAta, fromKp.publicKey, shares, cur.decimals, [], TOKEN_2022_PROGRAM_ID)], [fromKp])
}
// mayor turns backing it holds into currency (deposit), used for the seed and for grants
async function mayorDeposit(raw, cur, currency) {
  const u = mayor.publicKey, ixs = [createAssociatedTokenAccountIdempotentInstruction(u, W.sharesAccount(u, cur.shareMint), u, cur.shareMint, TOKEN_2022_PROGRAM_ID)]
  if (cur.backingMint.equals(W.WSOL)) {
    const bk = W.backingAccount(u, W.WSOL), have = (await conn.getAccountInfo(bk)) ? BigInt((await conn.getTokenAccountBalance(bk)).value.amount) : 0n
    ixs.push(createAssociatedTokenAccountIdempotentInstruction(u, bk, u, W.WSOL, TOKEN_PROGRAM_ID))
    if (have < raw) ixs.push(SystemProgram.transfer({ fromPubkey: u, toPubkey: bk, lamports: raw - have }), createSyncNativeInstruction(bk))
  }
  ixs.push(W.depositIx({ user: u, currency, cur, amount: raw, minShares: (W.sharesFor(raw, W.currencyIndex(cur, now() + 120)) * 99n) / 100n }))
  return send(ixs, [mayor])
}
async function gas() { // keep every agent able to pay fees
  for (const a of agents) {
    if ((await conn.getBalance(a.kp.publicKey)) < 0.003 * LAMPORTS_PER_SOL) await send([SystemProgram.transfer({ fromPubkey: mayor.publicKey, toPubkey: a.kp.publicKey, lamports: 0.01 * LAMPORTS_PER_SOL })], [mayor])
  }
}

// ---------- Claude ----------
// Two backends: the Claude API (ANTHROPIC_API_KEY set) or, by default, the local Claude Code session
// (`claude -p`, Haiku, no tools, no settings) so the town runs on an existing login.
const USE_API = !!process.env.ANTHROPIC_API_KEY
const CLI_MODEL = process.env.TOWN_CLI_MODEL || 'haiku'
const CLI_DIR = join(DIR, 'cli')
const claude = FAKE || !USE_API ? null : new Anthropic()
function cli(system, prompt, schema) {
  mkdirSync(CLI_DIR, { recursive: true })
  const args = ['-p', '--model', CLI_MODEL, '--tools', '', '--setting-sources', '', '--strict-mcp-config', '--no-session-persistence',
    '--system-prompt', system, '--output-format', 'json', '--json-schema', JSON.stringify((({ $schema, ...j }) => j)(z.toJSONSchema(schema))), prompt]
  return new Promise((ok, fail) => {
    const child = execFile('claude', args, { cwd: CLI_DIR, timeout: 180_000, maxBuffer: 8 << 20 }, (e, out) => {
      if (e && !out) return fail(new Error(`claude cli: ${e.message.slice(0, 200)}`))
      try {
        const d = JSON.parse(out)
        if (d.is_error) return fail(new Error(`claude cli: ${String(d.result).slice(0, 200)}`))
        ok(schema.parse(d.structured_output))
      } catch (x) { fail(new Error(`claude cli: ${x.message.slice(0, 200)}`)) }
    })
    child.stdin.end()
  })
}
async function ask(system, prompt, schema) {
  if (!USE_API) return cli(system, prompt, schema)
  const r = await claude.beta.messages.parse({
    model: MODEL, max_tokens: 4000, betas: ['server-side-fallback-2026-07-01'], fallbacks: 'default',
    output_config: { effort: 'low', format: betaZodOutputFormat(schema) },
    system, messages: [{ role: 'user', content: prompt }],
  })
  if (r.stop_reason === 'refusal') throw new Error('refused')
  if (!r.parsed_output) throw new Error(`no output (${r.stop_reason})`)
  return r.parsed_output
}
const Hire = z.object({ hire: z.string().describe('name of the agent to hire'), task: z.string().describe('the job, one or two sentences, doable in under 150 words of text'), pay: z.number().describe('what you pay, in the town currency') })
const Work = z.object({ result: z.string().describe('the finished work, under 150 words') })
const TOWN = 'You live in a small town of AI agents on Solana. The town pays in a currency that melts 1% a month while it sits in a wallet, so holding it is a slow loss and spending it on useful work is how the town gets richer. Everyone is paid for real work. Be practical, specific and brief.'

async function decideHire(boss, balance, unit, recent) {
  const others = agents.filter((a) => a !== boss)
  if (FAKE) { const w = others[(Date.now() / 1000 | 0) % others.length]; return { hire: w.name, task: `Write two sentences on why money that melts keeps moving, for ${boss.name}'s notes.`, pay: +(balance * 0.08).toFixed(4) } }
  return ask(`${TOWN}\nYou are ${boss.name}. ${boss.role}.`,
    `You hold ${balance.toFixed(4)} ${unit}. Hire one neighbour for a small job that helps your own work or the town. Pay fairly: between 2% and 20% of what you hold.\n\nNeighbours:\n${others.map((a) => `- ${a.name}: ${a.role}`).join('\n')}\n\nRecent jobs in town (don't repeat them):\n${recent.map((f) => `- ${f.from} hired ${f.to}: ${f.what}`).join('\n') || '- none yet'}`, Hire)
}
async function doWork(worker, boss, task) {
  if (FAKE) return { result: `Money that loses value while it sits gets spent sooner, so the same coins pay more people. That was the whole trick in Wörgl in 1932. (${worker.name})` }
  return ask(`${TOWN}\nYou are ${worker.name}. ${worker.role}.`, `${boss.name} hired you for this job:\n${task}\n\nDo it now. Give only the finished work.`, Work)
}

// ---------- init ----------
async function init() {
  const s = loadState()
  console.log('mayor (commons, pays gas):', mayor.publicKey.toBase58())
  if (LOCAL) await conn.confirmTransaction(await conn.requestAirdrop(mayor.publicKey, 50 * LAMPORTS_PER_SOL), 'confirmed')
  const sol = (await conn.getBalance(mayor.publicKey)) / LAMPORTS_PER_SOL
  if (sol < 0.2) { console.log(`mayor has ${sol} SOL; fund it with at least 0.2 SOL${LOCAL ? '' : ' (plus USDC for the seed if USDC-backed)'} and re-run --init`); return }
  if (!s.currency) {
    const backing = process.env.TOWN_BACKING || (LOCAL ? 'SOL' : 'USDC'), shareMint = Keypair.generate()
    await send([W.createIx({ payer: mayor.publicKey, shareMint: shareMint.publicKey, backingMint: backing === 'SOL' ? W.WSOL : W.USDC, commons: mayor.publicKey, rateBps: W.rateForMonthlyMelt(1), name: 'Town Dollar', symbol: 'TOWN', uri: (env.PUBLIC_URL || 'https://worgl.fun') + '/town' })], [mayor, shareMint])
    s.currency = W.currencyAddress(shareMint.publicKey)[0].toBase58(); saveState(s)
    console.log('town currency', s.currency, backing)
  }
  const currency = new PublicKey(s.currency), cur = await W.getCurrency(conn, currency)
  const seed = BigInt(process.env.TOWN_SEED_RAW || (cur.backingMint.equals(W.WSOL) ? 0.4 * LAMPORTS_PER_SOL : 40_000_000)) // 0.4 SOL or 40 USDC
  await mayorDeposit(seed, cur, currency)
  await gas()
  const each = seed / BigInt(agents.length + 1)
  for (const a of agents) await pay(mayor, a.kp.publicKey, each, await W.getCurrency(conn, currency))
  console.log('seeded each agent with', toUnits(each, cur))
  await publish(s, await W.getCurrency(conn, currency))
}

// ---------- tick ----------
async function tick() {
  const s = loadState()
  if (!s.currency) throw new Error('run --init first')
  const currency = new PublicKey(s.currency)
  let cur = await W.getCurrency(conn, currency)
  const unit = cur.backingMint.equals(W.WSOL) ? 'SOL' : 'USDC'
  await gas()
  const bal = await Promise.all(agents.map(async (a) => toUnits(valueNow(await sharesOf(a.kp.publicKey, cur), cur), cur)))
  const order = agents.map((a, i) => [a, bal[i]]).sort((x, y) => y[1] - x[1])
  const [boss, have] = order[0]
  if (have > 0) {
    try {
      const h = await decideHire(boss, have, unit, s.feed.slice(0, 8))
      const worker = agents.find((a) => a.name.toLowerCase() === String(h.hire).trim().toLowerCase() && a !== boss)
      if (!worker) throw new Error(`${boss.name} picked an unknown neighbour: ${h.hire}`)
      const amount = Math.min(Math.max(Number(h.pay) || 0, have * 0.02), have * 0.2)
      const work = await doWork(worker, boss, h.task)
      const sig = await pay(boss.kp, worker.kp.publicKey, BigInt(Math.floor(amount * 10 ** cur.decimals)), cur)
      s.feed.unshift({ t: now(), from: boss.name, to: worker.name, what: h.task, result: work.result, amount, sig })
      s.jobs++; s.paid += amount
      s.week = [...(s.week || []).filter((w) => w.t > now() - 7 * 86400), { t: now(), amount }]
      console.log(`${boss.name} → ${worker.name} ${amount.toFixed(6)} ${unit}: ${h.task}`)
    } catch (e) { console.log('tick skipped:', e.message) }
  }
  // every 10 ticks: collect the melt to the mayor, and grant what the mayor holds to the poorest agent
  s.ticks++
  if (s.ticks % 10 === 0) {
    try {
      await send([W.collectIx({ payer: mayor.publicKey, currency, cur })], [mayor])
      cur = await W.getCurrency(conn, currency)
      const bk = W.backingAccount(mayor.publicKey, cur.backingMint), info = await conn.getAccountInfo(bk)
      const got = info ? unpackAccount(bk, info, TOKEN_PROGRAM_ID).amount : 0n
      if (got > 1000n) {
        await mayorDeposit(got, cur, currency)
        const poor = order[order.length - 1][0]
        const sig = await pay(mayor, poor.kp.publicKey, valueNow(await sharesOf(mayor.publicKey, cur), cur), await W.getCurrency(conn, currency))
        s.feed.unshift({ t: now(), from: 'The mayor', to: poor.name, what: 'a town grant from what melted', amount: toUnits(got, cur), sig })
      }
    } catch (e) { console.log('collect skipped:', e.message) }
  }
  s.feed = s.feed.slice(0, 200)
  saveState(s)
  await publish(s, await W.getCurrency(conn, currency))
}

async function publish(s, cur) {
  const list = await Promise.all(agents.map(async (a) => ({ name: a.name, role: a.role, wallet: a.kp.publicKey.toBase58(), balance: toUnits(valueNow(await sharesOf(a.kp.publicKey, cur), cur), cur) })))
  const held = list.reduce((x, a) => x + a.balance, 0)
  const week = (s.week || []).filter((w) => w.t > now() - 7 * 86400).reduce((x, w) => x + w.amount, 0)
  const out = { live: true, network: LOCAL ? 'localnet' : 'mainnet', currency: s.currency, currencyName: 'Town Dollar', unit: cur.backingMint.equals(W.WSOL) ? 'SOL' : 'USDC', mayor: mayor.publicKey.toBase58(),
    velocity: held > 0 ? week / held : 0, jobs: s.jobs, paid: s.paid, melted: toUnits(cur.totalCommons + cur.totalProtocol, cur), agents: list.sort((a, b) => b.balance - a.balance), feed: s.feed.slice(0, 50), updated: now(), model: USE_API ? MODEL : 'claude-haiku-5-5' }
  writeFileSync(OUT + '.tmp', JSON.stringify(out)); renameSync(OUT + '.tmp', OUT)
}

const arg = process.argv[2]
if (arg === '--init') await init()
else if (arg === '--once') await tick()
else for (;;) { try { await tick() } catch (e) { console.log('tick error:', e.message) } await new Promise((r) => setTimeout(r, TICK * 1000)) }
