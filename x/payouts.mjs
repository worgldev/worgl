// Announces holder payouts. Forum: every round as a reply in one "payout log" thread.
// X: rounds worth >= X_ROUND_MIN_SOL (default 1) and a daily recap, max X_DAILY_MAX (default 10) posts a day (free tier ~500/month).
import { readFileSync, writeFileSync, renameSync } from 'fs'
import { C, E } from '../server/config.mjs'
import { tweet, hasKeys } from './xlib.mjs'
import { forumPost, forumReply } from './forum.mjs'

const PUB = `${C.data}/holders/public.json`, ST = `${C.data}/x-payouts.json`
const MIN = Number(E.X_ROUND_MIN_SOL || 1) * 1e9, DAILY_MAX = Number(E.X_DAILY_MAX || 10)
const CA = 'CJFoEkY1hMN4Am8ERgPdTCTuh81SVvn2VkcTgiBDpump'
const log = (...a) => console.log(new Date().toISOString().slice(0, 19), ...a)
const read = (f, d) => { try { return JSON.parse(readFileSync(f, 'utf8')) } catch { return d } }
const write = (f, o) => { writeFileSync(f + '.tmp', JSON.stringify(o)); renameSync(f + '.tmp', f) }
const sol = (v, d = 2) => (Number(v) / 1e9).toFixed(d)
const today = () => new Date().toISOString().slice(0, 10)

import { createRequire } from 'module'
// a fresh graphic per post, rendered from the payout template with the real numbers
async function graphic(kicker, big, line) {
  try {
    const { chromium } = createRequire(import.meta.url)('/root/Downloads/_grab/node_modules/playwright')
    const esc = (x) => String(x).replace(/[<>&]/g, '')
    let h = readFileSync(`${C.root}brand/launch/x/paid/paid.html`, 'utf8')
    h = h.replace('$WORGL HOLDER PAYOUT  /  HOUR ONE', esc(kicker)).replace('43.8 <span class="o">SOL</span>', `${esc(big)} <span class="o">SOL</span>`).replace('paid to 379 holders. No claiming. No staking.', esc(line))
    const f = `${C.data}/x-graphic.html`, out = `${C.data}/x-graphic.png`
    writeFileSync(f, h)
    const b = await chromium.launch(); const p = await b.newPage({ viewport: { width: 1600, height: 900 }, deviceScaleFactor: 2 })
    await p.goto('file://' + f, { waitUntil: 'networkidle' }); await p.evaluate(() => document.fonts.ready); await p.waitForTimeout(300)
    await (await p.$('#c')).screenshot({ path: out }); await b.close()
    return out
  } catch (e) { log('graphic', e.message); return null }
}
async function xPost(S, text, img) {
  if (!hasKeys() || E.X_AUTOPOST === 'off') return null
  S.xcount ||= {}; if ((S.xcount[today()] || 0) >= DAILY_MAX) { log('x daily cap reached'); return null }
  const t = await tweet(text, { image: img || undefined }); S.xcount[today()] = (S.xcount[today()] || 0) + 1; log('x', t.url); return t
}

async function tick() {
  const P = read(PUB, null); if (!P?.rounds) return
  const S = read(ST, null)
  if (!S) { write(ST, { seen: P.rounds.map((r) => r.t), recap: today() }); return log('initialized, existing rounds marked as announced') }
  const fresh = P.rounds.filter((r) => !S.seen.includes(r.t)).sort((a, b) => a.t - b.t)
  for (const r of fresh) {
    const n = P.rounds.length - P.rounds.indexOf(r), when = new Date(r.t * 1000).toISOString().slice(11, 16)
    S.seen.push(r.t); write(ST, S) // mark first: never announce twice
    try {
      if (!S.logThread) S.logThread = (await forumPost([{ title: '$WORGL holder payout log', body: 'Every hourly $WORGL holder payout is logged in this thread, with its transactions. Full dashboard: worgl.fun/payouts' }]))[0]
      await forumReply(S.logThread, `Round #${n} at ${when} UTC: ${sol(r.value, 4)} SOL paid to ${r.holders} holders in ${r.txs} transactions.\nFirst tx: solscan.io/tx/${r.sigs[0]}\nTotal paid so far: ${sol(P.totals.paidValue)} SOL.`)
      write(ST, S)
    } catch (e) { log('forum', e.message) }
    if (Number(r.value) >= MIN) {
      try { await xPost(S, `$WORGL holder payout #${n}\n\n${sol(r.value)} SOL paid to ${r.holders} holders, ${when} UTC.\n\nNo claiming. Hold $10+ and get paid every hour.\n\nsolscan.io/tx/${r.sigs[0]}\n\nworgl.fun/payouts`, await graphic(`$WORGL HOLDER PAYOUT  /  ROUND ${n}`, sol(r.value), `paid to ${r.holders} holders at ${when} UTC. No claiming.`)) } catch (e) { log('x', e.message) }
      write(ST, S)
    }
  }
  // daily recap just after midnight UTC
  const d = today()
  if (S.recap !== d && new Date().getUTCHours() >= 0 && new Date().getUTCMinutes() >= 30) {
    const y = new Date(Date.now() - 86_400_000).toISOString().slice(0, 10)
    const rs = P.rounds.filter((r) => new Date(r.t * 1000).toISOString().slice(0, 10) === y)
    S.recap = d; write(ST, S)
    if (rs.length) {
      const v = rs.reduce((a, r) => a + Number(r.value), 0)
      try { await xPost(S, `$WORGL holders, ${y}:\n\n${(v / 1e9).toFixed(2)} SOL paid in ${rs.length} hourly payouts.\n${sol(P.totals.paidValue)} SOL paid to ${P.holdersPaid} holders since launch.\n\nworgl.fun/payouts\n\nCA: ${CA}`, await graphic(`$WORGL HOLDERS  /  ${y}`, (v / 1e9).toFixed(2), `paid in ${rs.length} hourly payouts. ${sol(P.totals.paidValue)} SOL since launch.`)) } catch (e) { log('x', e.message) }
      write(ST, S)
    }
  }
}

if (process.argv.includes('--once')) { await tick(); process.exit(0) }
for (;;) { try { await tick() } catch (e) { log('tick', e.message) } await new Promise((r) => setTimeout(r, 120_000)) }
