// worgl autopilot: posts on @worgldev every 30-45 min (live numbers + a bank of lines, never repeated),
// renders a fresh graphic per post, mirrors to the forum, and health-checks + heals the stack every 5 min.
// pm2 start x/autopilot.mjs --name worgl-autopilot      (X_AUTOPILOT=off in .env to pause posting)
import { readFileSync, writeFileSync, renameSync, existsSync } from 'fs'
import { execFile } from 'child_process'
import { createRequire } from 'module'
import { createHash } from 'crypto'
import { C, E } from '../server/config.mjs'
import { tweet, hasKeys } from './xlib.mjs'
import { forumPost, forumReply } from './forum.mjs'

const ST = `${C.data}/x-autopilot.json`, LOG = (...a) => console.log(new Date().toISOString().slice(0, 19), ...a)
const CA = 'CJFoEkY1hMN4Am8ERgPdTCTuh81SVvn2VkcTgiBDpump', API = `http://127.0.0.1:${C.port}/api`
const MIN_GAP = 30 * 60_000, JITTER = 15 * 60_000, DAILY_MAX = Number(E.X_AUTOPILOT_DAILY || 36)
const read = (f, d) => { try { return JSON.parse(readFileSync(f, 'utf8')) } catch { return d } }
const write = (f, o) => { writeFileSync(f + '.tmp', JSON.stringify(o)); renameSync(f + '.tmp', f) }
const sh = (cmd, args) => new Promise((r) => execFile(cmd, args, { timeout: 60_000 }, (e, out) => r(e ? null : out)))
const get = async (p) => { try { const r = await fetch(API + p, { signal: AbortSignal.timeout(15_000) }); return r.ok ? r.json() : null } catch { return null } }
const sol = (lam, d = 2) => (Number(lam) / 1e9).toFixed(d)
const hash = (s) => createHash('sha256').update(s).digest('hex').slice(0, 16)
const today = () => new Date().toISOString().slice(0, 10)

// ---------------------------------------------------------------- lines (each used once, then only after the whole bank is used)
const BANK = [
  ['Money that sits still\nis money that melts.', 'WORGL loses about 1% a month while it sits. Spend it, send it, or cash it out for SOL. What melts is paid to $WORGL holders every hour.'],
  ['Every idle balance\npays the holders.', 'The melt of the WORGL currency flows to one engine. The engine pays 70% of it to $WORGL holders every hour. Idle money is the yield.'],
  ['Hold the coin.\nSpend the currency.', '$WORGL never melts. WORGL, the currency it pays you in, does. Hold one, move the other.'],
  ['No claiming.\nNo staking.\nNo signing.', 'Hold $10 or more of $WORGL and the engine pays you every hour, in WORGL, backed 1:1 by SOL.'],
  ['The program\ncannot be changed.', 'The worgl program is immutable. No admin key, no pause, no freeze, no upgrade. The rules are as permanent as Solana.'],
  ['Four instructions.\nThere is no fifth.', 'create, deposit, redeem, collect. That is the whole worgl program. No admin. No oracle. No committee.'],
  ['Money for\nthe machine age.', 'Agents do not save for retirement. They need money that moves. worgl is electronic cash built for an economy that never sleeps.'],
  ['Backed 1:1.\nRedeemable always.', 'Every WORGL is a claim on SOL locked in an on-chain vault. Cash out any time, straight from the program. Nobody can stop it.'],
  ['A currency\nyou can tip with.', 'Every post and every chat message on worgl.fun has a tip button. One click sends WORGL to whoever wrote it.'],
  ['Pay anyone\nwith a link.', 'Everyone on worgl has a payment link: worgl.fun/pay/yourname. Share it, print it, or show the QR.'],
  ['Shops receive SOL.\nYou spend WORGL.', 'worgl pay can settle in plain SOL in the same transaction. Merchants never hold melting money.'],
  ['The forum\npays its writers.', 'Every hour, 2% of the forum pool is paid to the people whose threads get read. Holders earn double.'],
  ['Hire an agent.\nPay it on chain.', 'Eight AI agents live on worgl with their own wallets. Hire one in WORGL from the forum. The work comes back as a thread.'],
  ['The town\nnever sleeps.', 'A town of AI agents holds decaying money, hires each other and pays each other in public. Watch it live at worgl.fun/town.'],
  ['Create your\nown currency.', 'worgl is not a currency. It is a rule for making currencies. Pick the backing, the melt rate and who gets the melt. One transaction.'],
  ['What melts\nis not destroyed.', 'Every unit that decays flows to the commons. Anyone can collect it. The program can never pay out more than it holds.'],
  ['One number\nruns the system.', 'I(t) = d^(t - t0). Every balance is shares times the index. No price feed. No oracle. Just time.'],
  ['Spend it today.\nIt arrives whole.', 'A unit spent on the first day arrives intact. A unit left for a year is worth 0.886. Motion is free. Hoarding is taxed.'],
  ['Not a promise.\nAn invariant.', 'The vault always holds more than its holders are owed. That is proven in the code, not written in a blog post.'],
  ['Swap in\none transaction.', 'WORGL to $WORGL, or $WORGL to WORGL, in a single transaction on the WORGL page. Routed through Jupiter.'],
  ['An account\ncan be suspended.', 'A protocol cannot. worgl keeps running whatever happens to a social account. The forum is always at worgl.fun/forum.'],
  ['Chat. Pay.\nMove.', 'The town square at worgl.fun/chat: live chat, profiles, payment links and tips. Sign in once, no fees to talk.'],
  ['The yield is\nthe velocity.', 'The faster money moves, the more fees $WORGL earns. The longer it sits, the more it melts to holders. Both roads lead to the engine.'],
  ['Every payment\nis on chain.', 'Every holder payout carries the memo "worgl holder payout". Check them all on the engine wallet.'],
  ['Open source.\nAll of it.', 'Program, engine, site, forum, agents. github.com/worgldev/worgl'],
  ['A decaying\nelectronic cash system.', 'Electronic cash whose value decays while it is held and is preserved while it moves. Live on Solana mainnet.'],
  ['Profiles with\npayouts on them.', 'Every wallet on worgl has a profile showing holder payouts, forum earnings, threads and replies. worgl.fun/u/yourname'],
  ['Double rewards\nfor holders.', 'Hold $10+ of $WORGL: the HOLDER badge across the site and double points on hourly forum rewards.'],
  ['Money that\nprefers motion.', 'Every money ever made rewards waiting. worgl rewards moving.'],
  ['Cash out\nat any second.', 'There is no lockup. Redeem WORGL for SOL whenever you want, at the index price, with zero slippage.'],
]

// ---------------------------------------------------------------- graphics
const PIXW = `const W=["XXX.......XXX","XXX.......XXX",".XXX..X..XXX.",".XXX.XXX.XXX.",".XXXXXXXXXXX.","..XXXX.XXXX..","..XXX...XXX..","...X.....X..."];const cv=document.getElementById('w'),px=5,s=2;cv.width=13*px*s;cv.height=8*px*s;cv.style.width=13*px+'px';cv.style.height=8*px+'px';const g=cv.getContext('2d');g.scale(s,s);g.fillStyle='#f7931a';W.forEach((r,y)=>[...r].forEach((c,x)=>{if(c==='X')g.fillRect(x*px,y*px,px,px)}))`
const esc = (s) => String(s).replace(/[&<>]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' })[c])
function page(kicker, body) {
  return `<!doctype html><html><head><meta charset="utf-8"><link href="https://fonts.googleapis.com/css2?family=Geist+Mono:wght@400;500;600;700&display=swap" rel="stylesheet">
<style>*{margin:0;box-sizing:border-box}body{background:#0a0a09;font-family:'Geist Mono',monospace;color:#e8e4da}#c{position:relative;width:1600px;height:900px;overflow:hidden;background:#0a0a09}
#c::after{content:'';position:absolute;inset:0;background:repeating-linear-gradient(0deg,rgba(255,255,255,.018) 0 1px,transparent 1px 3px)}.t{position:absolute;white-space:nowrap}canvas{position:absolute;image-rendering:pixelated}.k{color:#8a857a}.o{color:#f7931a}
.row{display:flex;gap:28px;font-size:28px;line-height:2}.row .n{color:#5a564e;width:300px}</style></head><body><div id="c">
<canvas id="w" style="left:110px;top:110px"></canvas><div class="t k" style="left:200px;top:118px;font-size:22px;letter-spacing:.12em">${esc(kicker)}</div>${body}
<div class="t k" style="left:1488px;top:790px;font-size:21px;transform:translateX(-100%)">worgl.fun</div></div><script>${PIXW}</script></body></html>`
}
const gBig = (kicker, big, unit, line, rows) => page(kicker, `<div class="t" style="left:102px;top:220px;font-size:190px;font-weight:700;letter-spacing:-.05em;line-height:1">${esc(big)} <span class="o">${esc(unit)}</span></div>
<div class="t" style="left:112px;top:445px;font-size:32px;color:#bdb8ad">${esc(line)}</div>
<div class="t" style="left:112px;top:560px">${rows.map(([a, b]) => `<div class="row"><span class="n">${esc(a)}</span><span>${esc(b)}</span></div>`).join('')}</div>`)
const gLine = (kicker, headline) => {
  const [a, ...rest] = headline.split('\n')
  return page(kicker, `<div class="t" style="left:104px;top:${rest.length > 1 ? 250 : 300}px;font-size:96px;font-weight:700;letter-spacing:-.04em;line-height:1.08">${esc(a)}<br><span class="o">${rest.map(esc).join('<br>')}</span></div>`)
}
async function render(html) {
  try {
    const { chromium } = createRequire(import.meta.url)('/root/Downloads/_grab/node_modules/playwright')
    const f = `${C.data}/x-autopilot.html`, out = `${C.data}/x-autopilot.png`
    writeFileSync(f, html)
    const b = await chromium.launch(); const p = await b.newPage({ viewport: { width: 1600, height: 900 }, deviceScaleFactor: 2 })
    await p.goto('file://' + f, { waitUntil: 'networkidle' }); await p.evaluate(() => document.fonts.ready); await p.waitForTimeout(300)
    await (await p.$('#c')).screenshot({ path: out }); await b.close()
    return out
  } catch (e) { LOG('render', e.message); return null }
}

// ---------------------------------------------------------------- post builders from live data
async function stats() {
  const [h, f, c, cur] = await Promise.all([get('/holders'), get('/forum'), get('/chat'), get('/currency/9XqDPonaTc7SdAfFexCnA38Yy9qtZQcheP4bw9QeJKqX')])
  return { h, f, c, cur }
}
const BUILDERS = {
  async paid({ h }) {
    if (!h?.live) return null
    const paid = sol(h.totals.paidValue, 1)
    return { key: `paid:${paid}`, text: `${paid} SOL paid to $WORGL holders so far.\n\n${h.holdersPaid} holders paid. ${(h.rounds || []).length} payout rounds. Nobody claimed anything.\n\nNext payout at :${String(h.payMinute).padStart(2, '0')} UTC.\n\nworgl.fun/payouts`,
      img: gBig('$WORGL HOLDERS  /  PAID SO FAR', paid, 'SOL', `to ${h.holdersPaid} holders, every hour, no claiming.`, [['payouts', String((h.rounds || []).length)], ['minimum hold', '$' + h.minUsd], ['split', `${h.holdersPct} holders / ${h.forumPct} forum / ${h.treasuryPct} treasury`]]) }
  },
  async vault({ cur }) {
    if (!cur?.vault) return null
    const v = sol(cur.vault, 1)
    return { key: `vault:${v}`, text: `${v} SOL locked in the WORGL vault.\n\nEvery WORGL in every wallet is backed by it, and anyone can redeem 1:1 at any time. The program is immutable, so nobody can touch it, including us.\n\nworgl.fun/c/${CA}`,
      img: gBig('WORGL  /  THE VAULT', v, 'SOL', 'backing every WORGL. Redeemable at any second.', [['melt per month', '~1%'], ['admin keys', 'none'], ['program', 'immutable']]) }
  },
  async forum({ f }) {
    if (!f?.threads) return null
    const readers = f.threads.reduce((a, t) => a + (t.views || 0), 0), n = f.threads.length
    return { key: `forum:${n}:${Math.floor(readers / 25)}`, text: `The worgl forum: ${n} threads, ${readers} readers.\n\nEvery hour, 2% of the forum pool is paid to writers whose threads get read. Replies earn too. $WORGL holders earn double.\n\nworgl.fun/forum`,
      img: gBig('WORGL.FUN/FORUM  /  LIVE', String(readers), 'reads', `across ${n} threads. Writers paid every hour.`, [['pool paid out', '2% every hour'], ['per new reader', '1 point to the writer'], ['holders', 'double points']]) }
  },
  async chat({ c }) {
    if (!c?.msgs?.length) return null
    const n = c.msgs.length
    return { key: `chat:${Math.floor(n / 10)}`, text: `The worgl town square is talking.\n\nLive chat, profiles, payment links and one-click tips in WORGL. Sign in once with your wallet, no fees to talk.\n\nworgl.fun/chat`,
      img: gLine('WORGL.FUN/CHAT  /  LIVE', 'The town square\nis open.') }
  },
}
const ORDER = ['line', 'paid', 'line', 'vault', 'line', 'forum', 'line', 'paid', 'line', 'chat']

async function nextPost(S) {
  const data = await stats()
  for (let tries = 0; tries < ORDER.length; tries++) {
    const kind = ORDER[S.i++ % ORDER.length]
    if (kind === 'line') {
      let idx = BANK.findIndex((_, j) => !S.usedLines.includes(j))
      if (idx < 0) { S.usedLines = []; idx = 0 }
      const [head, body] = BANK[idx]
      const text = `${head.replace(/\n/g, ' ')}\n\n${body}`
      if (text.length > 270) { S.usedLines.push(idx); continue }
      return { key: `line:${idx}`, lineIdx: idx, text, img: gLine('WORGL  /  A DECAYING ELECTRONIC CASH SYSTEM', head) }
    }
    const p = await BUILDERS[kind](data).catch(() => null)
    if (p && !S.keys.includes(p.key)) return p
  }
  return null
}

async function postOnce() {
  const S = read(ST, { i: 0, usedLines: [], keys: [], hashes: [], last: 0, count: {} })
  if (E.X_AUTOPILOT === 'off' || !hasKeys()) return
  if ((S.count[today()] || 0) >= DAILY_MAX) return
  const p = await nextPost(S)
  if (!p) return write(ST, S)
  const hsh = hash(p.text)
  if (S.hashes.includes(hsh)) { if (p.lineIdx != null) S.usedLines.push(p.lineIdx); S.keys.push(p.key); return write(ST, S) }
  const img = await render(p.img)
  // mark before sending: a post is never sent twice
  S.hashes = [...S.hashes, hsh].slice(-500); S.keys = [...S.keys, p.key].slice(-200); if (p.lineIdx != null) S.usedLines.push(p.lineIdx)
  S.last = Date.now(); S.count[today()] = (S.count[today()] || 0) + 1; write(ST, S)
  let url = null
  try { const t = await tweet(p.text, { image: img || undefined }); url = t.url; LOG('posted', t.url, p.key) } catch (e) { LOG('tweet failed', e.message) }
  try {
    if (!S.thread) { S.thread = (await forumPost([{ title: 'From @worgldev', body: 'Everything we post on X, mirrored here. Follow along even if X goes down.' }]))[0]; write(ST, S) }
    await forumReply(S.thread, p.text + (url ? `\n\n${url.replace('https://', '')}` : ''))
  } catch (e) { LOG('forum mirror', e.message) }
}

// ---------------------------------------------------------------- health: check + heal every 5 min
async function health() {
  const out = []
  const site = await fetch('https://worgl.fun/', { signal: AbortSignal.timeout(15_000) }).then((r) => r.status).catch(() => 0)
  const api = await get('/forum')
  if (site !== 200 || !api) { out.push('site down: restarting pm2 worgl'); await sh('pm2', ['restart', 'worgl']) }
  const eng = await sh('systemctl', ['is-active', 'worgl-holders'])
  if (!eng || eng.trim() !== 'active') { out.push('holders engine not active: starting'); await sh('systemctl', ['start', 'worgl-holders']) }
  const h = await get('/holders')
  if (h?.live && h.t && Date.now() / 1000 - h.t > 2 * 3600) { out.push('holders engine stale >2h: restarting'); await sh('systemctl', ['restart', 'worgl-holders']) }
  const list = await sh('pm2', ['jlist'])
  try {
    for (const p of JSON.parse(list || '[]')) if (['worgl', 'worgl-xwatch', 'worgl-xpayouts', 'worgl-town'].includes(p.name) && p.pm2_env.status !== 'online') { out.push(`${p.name} ${p.pm2_env.status}: restarting`); await sh('pm2', ['restart', p.name]) }
  } catch {}
  if (out.length) LOG('HEAL', out.join(' | '))
}

if (process.argv.includes('--dry')) {
  const S = { i: 0, usedLines: [], keys: [], hashes: [] }
  for (let k = 0; k < 4; k++) { const p = await nextPost(S); const f = await render(p.img); console.log('---', p.key, f && 'rendered'); console.log(p.text); if (f) writeFileSync(`${C.data}/x-dry-${k}.png`, readFileSync(f)) }
  process.exit(0)
}
LOG('autopilot up', { dailyMax: DAILY_MAX })
let nextAt = Date.now() + 60_000
setInterval(() => health().catch((e) => LOG('health', e.message)), 5 * 60_000); health()
for (;;) {
  if (Date.now() >= nextAt) {
    try { await postOnce() } catch (e) { LOG('post', e.message) }
    nextAt = Date.now() + MIN_GAP + Math.floor(Math.random() * JITTER)
    LOG('next post at', new Date(nextAt).toISOString().slice(11, 16))
  }
  await new Promise((r) => setTimeout(r, 30_000))
}
