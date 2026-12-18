import { $, chrome, api, short, ago, fmt } from './common.js'
chrome('payouts')

const sec = (t, x = '') => `<div class="sh"><h2>${t}</h2><span class="rule"></span>${x ? `<span class="x">${x}</span>` : ''}</div>`
const sol = (lamports, d = 3) => `${fmt(Number(lamports) / 1e9, d)} SOL`
const tx = (s, n = 10) => `<a class="u" href="https://solscan.io/tx/${s}" target="_blank" rel="noopener">${s.slice(0, n)}…</a>`
const acct = (a, label) => `<a class="u" href="https://solscan.io/account/${a}" target="_blank" rel="noopener">${label || short(a)}</a>`
const utc = (t) => new Date(t * 1000).toISOString().slice(0, 16).replace('T', ' ') + ' utc'
const hm = (t) => new Date(t * 1000).toISOString().slice(11, 16)
const nowS = () => Date.now() / 1000
const clock = (s) => { s = Math.max(0, s | 0); return `${String((s / 60) | 0).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}` }
const mm = (m) => ':' + String(((m % 60) + 60) % 60).padStart(2, '0')
let H = null, showAll = false

$('#app').innerHTML = `<section class="hero" style="padding-bottom:34px"><div class="wrap">
  <div class="kick"><span class="btc">$WORGL</span>holder payouts</div>
  <h1>Hold $WORGL.<br><span class="btc">Get paid every hour.</span></h1>
  <p class="sub">70% of everything that flows into the worgl engine is paid to $WORGL holders, pro rata, every hour, in WORGL. No claiming, no staking, no signing. Every payment is on chain.</p>
</div></section>
<div id="body"><section class="sec"><div class="wrap"><pre>loading<span class="cur"></span></pre></div></section></div>`

function render() {
  const h = H, rounds = h.rounds || [], r0 = rounds[0]
  const next = h.nextPay || 0
  const recips = r0 ? (showAll ? r0.to : r0.to.slice(0, 15)) : []
  $('#body').innerHTML = `
<section class="sec" style="padding-top:0"><div class="wrap">
  <div class="box"><div class="bh"><span>total paid to holders</span><span id="live" style="color:var(--ink2)"></span></div>
  <div class="bb" style="padding:26px 22px 22px">
    <div style="font-size:clamp(44px,8vw,96px);font-weight:700;letter-spacing:-.05em;line-height:1">${fmt(Number(h.totals.paidValue) / 1e9, 2)} <span class="btc">SOL</span></div>
    <div style="color:var(--ink2);margin-top:12px;font-size:14px">to ${h.holdersPaid.toLocaleString('en-US')} holders in ${rounds.length} payout${rounds.length === 1 ? '' : 's'}, paid as WORGL</div>
  </div>
  <div class="stats" style="border:0;border-top:1px solid var(--line2)">
    <div><div class="k">next payout</div><div class="v"><span id="cd">--:--</span> <span class="dim" style="font-size:12px">${next ? hm(next) + ' utc' : ''}</span></div></div>
    <div><div class="k">pending</div><div class="v">${sol(h.owedValue, 4)} <span class="dim" style="font-size:12px">${h.owedHolders ?? ''} wallets</span></div></div>
    <div><div class="k">eligible now</div><div class="v">${h.eligible ?? '-'} <span class="dim" style="font-size:12px">of ${h.holders ?? '-'}</span></div></div>
    <div><div class="k">minimum hold</div><div class="v">$${h.minUsd} <span class="dim" style="font-size:12px">${Number(h.minTokens).toLocaleString('en-US')} coins</span></div></div>
  </div></div>
</div></section>

<section class="sec"><div class="wrap">
  ${sec('schedule', 'every hour, utc')}
  <div class="tw"><table class="t">
    <tr><th>step</th><th>when</th><th class="hide">what happens</th><th class="r">status</th></tr>
    <tr><td><b>snapshot</b></td><td>${mm(h.payMinute - h.leadSec / 60)}</td><td class="hide dim">fees and melt are collected, holders are snapshotted, shares are allocated pro rata</td><td class="r" id="st1"></td></tr>
    <tr><td><b>payout</b></td><td>${mm(h.payMinute)}</td><td class="hide dim">every holder owed at least 0.001 SOL is paid (0.005 SOL for a first payment), 6 per transaction</td><td class="r" id="st2"></td></tr>
  </table></div>
</div></section>

${r0 ? `<section class="sec"><div class="wrap">
  ${sec('last payout', utc(r0.t))}
  <div class="stats" style="margin-bottom:14px">
    <div><div class="k">paid</div><div class="v">${sol(r0.value)}</div></div>
    <div><div class="k">holders</div><div class="v">${r0.holders}</div></div>
    <div><div class="k">transactions</div><div class="v">${r0.txs}</div></div>
    <div><div class="k">snapshot</div><div class="v">${r0.snapshot ? `${r0.snapshot.holders} holders` : '-'}</div></div>
  </div>
  <div class="tw"><table class="t">
    <tr><th>#</th><th>holder</th><th class="r">paid</th><th class="r hide">share</th></tr>
    ${recips.map(([w, v], i) => `<tr><td class="dim">${i + 1}</td><td>${acct(w)}</td><td class="r">${sol(v, 4)}</td><td class="r hide dim">${fmt((Number(v) / Number(r0.value)) * 100, 2)}%</td></tr>`).join('')}
  </table></div>
  ${r0.to.length > 15 ? `<div style="margin-top:10px"><a class="u" href="#" id="more">${showAll ? 'show top 15' : `show all ${r0.to.length} holders`}</a></div>` : ''}
</div></section>` : ''}

<section class="sec"><div class="wrap">
  ${sec('payout history', `${rounds.length} round${rounds.length === 1 ? '' : 's'}`)}
  <div class="tw"><table class="t">
    <tr><th>payout</th><th class="r">holders</th><th class="r">paid</th><th class="r hide">txs</th><th class="r hide">first tx</th></tr>
    ${rounds.length ? rounds.map((r) => `<tr><td>${utc(r.t)}</td><td class="r">${r.holders}</td><td class="r">${sol(r.value)}</td><td class="r hide">${r.txs}</td><td class="r hide">${r.sigs[0] ? tx(r.sigs[0]) : ''}</td></tr>`).join('') : '<tr><td colspan="5" class="empty">no payouts yet</td></tr>'}
  </table></div>
</div></section>

<section class="sec"><div class="wrap">
  ${sec('top holders by total received', 'all time')}
  <div class="tw"><table class="t">
    <tr><th>#</th><th>holder</th><th class="r">received</th></tr>
    ${(h.top || []).slice(0, 20).map(([w, v], i) => `<tr><td class="dim">${i + 1}</td><td>${acct(w)}</td><td class="r">${sol(v, 4)}</td></tr>`).join('')}
  </table></div>
</div></section>

<section class="sec"><div class="wrap">
  ${sec('how it works')}
  <div class="cols">
    <div class="txt" style="color:var(--ink2);font-size:13.5px;line-height:1.75">
      <p style="margin-top:0">Every pump.fun creator fee on $WORGL, and everything that melts out of the WORGL currency, lands in one engine wallet. Every hour the engine deposits it into WORGL and splits it: ${h.holdersPct}% to holders, ${h.forumPct}% to forum writers, ${h.treasuryPct}% to the treasury.</p>
      <p>Your share is pro rata to the smaller of your balances in the last two snapshots, so buying just before a snapshot earns nothing. You need at least $${h.minUsd} of $WORGL. Pools, curves and the engine itself are left out. Small amounts carry over until they are worth paying.</p>
      <p>You are paid in WORGL, which is backed 1:1 by SOL. Swap it to SOL or $WORGL in one transaction on the <a class="u" href="/c/${h.coin}">WORGL page</a>.</p>
    </div>
    <pre style="margin:0">engine    ${acct(h.engine)}
coin      ${acct(h.coin)}
currency  ${acct(h.currency)}
split     ${h.holdersPct} / ${h.forumPct} / ${h.treasuryPct}
forum     ${sol(h.totals.toForum)} to date
source    <a class="u" href="https://github.com/worgldev/worgl/tree/main/holders" target="_blank" rel="noopener">holders/run.mjs</a></pre>
  </div>
</div></section>`
  const m = $('#more'); if (m) m.onclick = (e) => { e.preventDefault(); showAll = !showAll; render() }
  tick()
}

function tick() {
  if (!H) return
  const t = nowS(), next = H.nextPay || 0, snapAt = next - (H.leadSec || 600)
  const cd = $('#cd'); if (cd) cd.textContent = next > t ? clock(next - t) : 'paying…'
  const snapped = H.lastSnapshot && H.lastSnapshot >= snapAt - 120
  const s1 = $('#st1'), s2 = $('#st2')
  if (s1) s1.innerHTML = snapped ? '<span class="btc">done ✓</span>' : t < snapAt ? `<span class="dim">in ${clock(snapAt - t)}</span>` : 'running…'
  if (s2) s2.innerHTML = t < next ? `<span class="dim">in ${clock(next - t)}</span>` : 'running…'
  const l = $('#live'); if (l) l.textContent = `updated ${ago(t - H.t)} ago`
}

async function load() { try { const h = await api('/holders'); if (h.live) { H = h; render() } } catch {} }
load(); setInterval(load, 30_000); setInterval(tick, 1000)
