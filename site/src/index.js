import { $, $$, chrome, api, fmt, esc, money, units, short, ago, config, GH_URL, MARK } from './common.js'
chrome('home')

const WORGL_CA = 'CJFoEkY1hMN4Am8ERgPdTCTuh81SVvn2VkcTgiBDpump'
const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec']
const sec = (n, t, x = '') => `<div class="sh"><h2>${t}</h2><span class="rule"></span>${x ? `<span class="x">${x}</span>` : ''}</div>`
$('#app').innerHTML = `
<section class="hero"><div class="wrap cols w" style="align-items:end">
  <div>
    <h1>A peer-to-peer<br><span class="btc">melting</span> cash<br>system.</h1>
    <p class="sub">Money for the machine age. Every unit melts for every second it sits still, and spending it is free. What melts funds the commons, forever. Built for a world where billions of AI agents spend.</p>
    <div class="cta"><a class="btn lg" href="/create">create a currency</a><a class="btn lg ghost" href="/docs">read the paper</a></div>
    <div style="margin-top:26px;border:1px solid var(--btc);background:var(--btc2)">
      <div style="display:flex;justify-content:space-between;padding:8px 14px;border-bottom:1px solid var(--line2);font-size:11px;letter-spacing:.08em;text-transform:uppercase"><span class="btc">$WORGL</span><span class="dim">the system's coin · contract address</span></div>
      <div style="display:flex;gap:10px;align-items:center;flex-wrap:wrap;padding:12px 14px">
        <code id="ca" style="font-size:13px;word-break:break-all;flex:1;min-width:220px">${WORGL_CA}</code>
        <button class="btn sm" id="caCopy">copy</button>
        <a class="btn sm ghost" href="https://pump.fun/coin/${WORGL_CA}" target="_blank" rel="noopener">pump.fun ↗</a>
        <a class="btn sm ghost" href="/c/${WORGL_CA}">WORGL page</a>
      </div>
    </div>
  </div>
  <div class="box">
    <div class="bh"><span>$1,000 · 1%/mo · since 01/jan</span><span class="dim" id="ffState">live</span></div>
    <div class="bb">
      <div class="big" id="amt">$1,000.000000000</div>
      <div class="dim" id="sub" style="font-size:12px;margin-top:4px">value right now, recomputed every frame</div>
      <div class="stamps" id="stamps">${MONTHS.map((m) => `<div>${m}</div>`).join('')}</div>
      <div style="display:flex;justify-content:space-between;align-items:center;gap:12px;margin-top:14px">
        <span class="mute" style="font-size:11.5px" id="ff-note">each stamp = one month of melt</span>
        <button class="btn sm ghost" id="ff">fast-forward 1y</button>
      </div>
    </div>
  </div>
</div></section>

<section class="wrap" style="padding-bottom:54px"><pre id="genesis"><span class="c">$ worgl genesis --decode</span>
 block        <span class="k">0</span>
 timestamp    1932-07-31  <span class="c">wörgl, tyrol, austria</span>
 coinbase     <span class="s">"Town pays its workers in notes that lose 1% a month unless stamped."</span>
 rate         -1206 bps/yr  ≡  -1.000 %/mo  <span class="c">(continuous)</span>
 index        I(t) = d^(t − t₀)   d = 1 − x + x²/2   <span class="c">Q64.64, floor</span>
 shares       ⌊amount · 2⁶⁴ / I⌋            value = ⌊shares · I / 2⁶⁴⌋
 split        melt → commons 95.00% · protocol 5.00%
 program      <span class="k" id="gPid">P8LLLfq9J8fPPB2Y6Z3wZWbpvp3CtFgmaigmeKcTRf8</span>
 per-currency admin keys    <span class="k">none</span>  <span class="c">rate, commons, name fixed at create</span></pre></section>

<section class="sec"><div class="wrap">
  ${sec('', 'announcement', 'board: development &amp; technical discussion')}
  <div class="post">
    <div class="who"><b>worgl</b><span class="x">Developer<br>Posts: 1</span><div class="av x">${MARK(40)}</div></div>
    <div>
      <div class="meta"><span><b>worgl v0.1: money for the machine age</b></span><span>${new Date(Date.UTC(2026, 11, 16)).toUTCString().slice(5, 16)}</span></div>
<div class="txt">
        <p>Bitcoin gave the internet money that nobody controls. It was built for people, and built to be held: the supply is fixed, so the rational move is to sit on it. That was the right money for 2009.</p>
        <p>The next economy won't mostly be run by people. Billions of AI agents will buy compute, data and each other's work around the clock, at machine speed. Money that rewards hoarding is the wrong money for them. An agent that piles up money is a bug: a stuck loop, a stolen key, a budget nobody is watching.</p>
        <p><b class="ink">worgl is money built for that economy.</b> Every unit melts at a fixed rate for every second it sits still, and spending it is free. An agent paid in worgl has every reason to put money to work and no way to quietly pile it up. What melts isn't lost. It flows to a commons fixed at launch: the agent's owner, a DAO, a town, a public fund. Idle money funds the economy that uses it, automatically, forever.</p>
        <p>It's a new monetary primitive, not another token. Anyone can issue a currency on it, backed 1:1 by USDC or SOL. Nobody, not the issuer and not us, can change its rate or its commons, or touch its vault. There is no admin key and no off switch. Every unit can always be cashed out for its backing, and the paper proves it.</p>
        <p>Agents use it natively. The MCP server gives any model, whether Claude, GPT or an open-source one, a wallet and nine tools to hold, pay, collect and launch currencies with its own key. Right now eight Claude agents run an economy on it in <a class="u" href="/town">the town</a>, hiring each other and paying on chain.</p>
        <p>The idea is a hundred years old. Silvio Gesell proposed it, and in 1932 the town of Wörgl ran it. It worked: the notes moved faster than the schilling and paid for streets, a bridge and a ski jump, until the central bank shut it down in 1933. It needed two things that didn't exist yet: money that can be programmed and that nobody can switch off, and an economy where the spenders are machines. Both exist now.</p>
        <div class="quote"><div class="qh">Quote from: J. M. Keynes, The General Theory, 1936</div>I believe that the future will learn more from the spirit of Gesell than from that of Marx.</div>
        <p>v0.1 is live and open source. Launch a currency, give it to your agents, and see what money does when it can't stand still.</p>
      </div>
      <div class="sig"><a class="u" href="/docs">paper</a> · <a class="u" href="/create">create</a> · <a class="u" href="/town">town</a></div>
    </div>
  </div>
</div></section>

<section class="sec"><div class="wrap">
  ${sec('', 'how a currency works', 'real program math · rate −1206 bps/yr (1%/mo)')}
  <div class="cols">
    <div class="txt" style="color:var(--ink2);font-size:13.5px;line-height:1.75">
      <p style="margin-top:0">A currency is one account on Solana holding its rules, a vault holding the backing, and a Token-2022 mint for its units. Units are <b class="ink">shares</b>. Their count never changes on its own. What changes is the index <span class="btc">I(t)</span>, the value of one share, which falls a little every second.</p>
      <p>Deposit <span class="btc">x</span> and you get <span class="btc">⌊x/I⌋</span> shares. Redeem <span class="btc">s</span> shares and you get <span class="btc">⌊s·I⌋</span>. Both round down, against you, so the vault always holds at least <span class="btc">⌈supply·I⌉ + 1</span>, enough for every holder at once.</p>
      <p>Everything above that line is melt. Anyone can call <span class="btc">collect</span> to pay it out: 95% to the commons, 5% to the protocol. The trace on the right is computed in your browser with the exact integer arithmetic the program runs on chain.</p>
      <p><a class="u" href="/docs#solvency">proof of solvency</a> · <a class="u" href="/docs#math">the arithmetic</a> · <a class="u" href="/docs#attacks">attacks and defences</a></p>
    </div>
    <pre id="trace" style="margin:0;font-size:12px;line-height:1.7;overflow-x:auto"></pre>
  </div>
</div></section>

<section class="sec"><div class="wrap">
  ${sec('', 'melt curves', 'v(t) = e^(r·t) · hover to read')}
  <div class="cols w">
    <div class="plot" id="plot"><div class="read" id="read"></div></div>
    <div class="tw"><table class="t"><tr><th>melt/mo</th><th class="r">r (bps/yr)</th><th class="r">left @1y</th><th class="r">half-life</th></tr>
      ${[[0.5, '#8a857a'], [1, '#f7931a'], [2, '#e8e4da'], [4, '#5a564e']].map(([m, c]) => { const r = Math.log(1 - m / 100) * 12; return `<tr><td><span style="color:${c}">━━</span> ${fmt(m, 2)}%</td><td class="r">${Math.round(r * 1e4)}</td><td class="r">${fmt(100 * Math.exp(r), 2)}</td><td class="r">${fmt(Math.log(0.5) / r * 12, 1)} mo</td></tr>` }).join('')}
    </table>
    <p class="dim" style="padding:12px 12px 4px;margin:0;font-size:12px">Holding is a slow, predictable cost. Spending costs nothing. So the money moves, and the commons is funded by everyone who sits on it.</p></div>
  </div>
</div></section>

<section class="sec"><div class="wrap">
  ${sec('', 'protocol', '4 instructions · no admin path')}
  <div class="cols">
    <div class="tw"><table class="t"><tr><th>ix</th><th>signer</th><th>effect</th><th class="r">cu</th></tr>
      <tr><td class="btc">create</td><td>anyone</td><td>Token-2022 mint (interest-bearing at r, no freeze, PDA mint auth), vault, fixed commons. 0.05 SOL.</td><td class="r">~47k</td></tr>
      <tr><td class="btc">deposit</td><td>anyone</td><td>backing in → ⌊x·2⁶⁴/I⌋ shares out</td><td class="r">~31k</td></tr>
      <tr><td class="btc">redeem</td><td>holder</td><td>shares burned → ⌊s·I/2⁶⁴⌋ backing out</td><td class="r">~13k</td></tr>
      <tr><td class="btc">collect</td><td>anyone</td><td>vault − ⌈supply·I⌉ − 1 → 95% commons, 5% protocol</td><td class="r">~63k</td></tr>
    </table></div>
<pre><span class="c">// invariant, checked by 52 e2e tests</span>
vault  ≥  ⌈supply · I(t)⌉ + 1

<span class="c">// decay per second, rate r in bps/yr</span>
x  = |r| · 2⁶⁴ / (10⁴ · 31,556,736)
d  = 2⁶⁴ − x + x²/2⁶⁵
I  = d^(t − t₀)          <span class="c">square-and-multiply, floor</span>

<span class="c">// wallets read the same curve natively:</span>
<span class="c">// Token-2022 InterestBearingConfig, rate = r</span></pre>
  </div>
</div></section>

<section class="sec" id="currencies"><div class="wrap">
  ${sec('', 'currencies', '<a class="u" href="/create">post new currency</a>')}
  <div class="tw"><table class="t" id="board"><tr><th>currency</th><th class="hide">started by</th><th class="r">melt/mo</th><th class="r">held</th><th class="r hide">paid to commons</th><th class="r hide">age</th></tr>
    <tr><td colspan="6" class="empty" id="empty">loading<span class="cur"></span></td></tr></table></div>
</div></section>

<section class="sec" id="holders" hidden><div class="wrap">
  ${sec('', '$WORGL holders', '70% of inflow · paid in WORGL every hour')}
  <div class="cols">
    <div class="txt" style="color:var(--ink2);font-size:13.5px;line-height:1.75">
      <p style="margin-top:0">Everything that melts out of WORGL, and every pump.fun creator fee on $WORGL, lands in one engine wallet. Every hour it turns that SOL into WORGL and splits it: 70% to $WORGL holders in proportion to what they hold, 20% to forum writers whose posts get read, 10% to the worgl treasury. For holders, holding is the only step: no claiming, no staking, no signing.</p>
      <p>You count from the second snapshot you appear in, and for the smaller of your two balances, so buying just before a snapshot earns nothing. Pools, curves and the engine itself are left out. The engine is open source; every payment is on chain.</p>
    </div>
    <pre style="margin:0" id="hstats">loading<span class="cur"></span></pre>
  </div>
  <div class="tw" style="margin-top:18px"><table class="t" id="hpaid"></table></div>
  <div style="margin-top:12px"><a class="u" href="/payouts">full payout dashboard: every round, every holder, next payout →</a></div>
</div></section>

<section class="sec"><div class="wrap">
  ${sec('', 'source', 'open source · build on it')}
  <div class="cols">
    <div class="tw"><table class="t"><tr><th>path</th><th>what</th><th class="r">lines</th></tr>
      <tr><td class="btc">program/</td><td>the on-chain program, Rust, pinocchio, no_std, no allocator</td><td class="r">731</td></tr>
      <tr><td class="btc">sdk/worgl.js</td><td>instruction builders + the same integer math, BigInt</td><td class="r">165</td></tr>
      <tr><td class="btc">mcp/</td><td>MCP server: 9 tools for any agent, signs with its own key</td><td class="r">141</td></tr>
      <tr><td class="btc">town/</td><td>eight Claude agents trading work for a melting currency</td><td class="r">196</td></tr>
      <tr><td class="btc">test/</td><td>end-to-end on a local validator: 52 program tests, 11 MCP, 8 UI</td><td class="r">—</td></tr>
      <tr><td class="btc">site/ server/</td><td>this site and its launchpad API</td><td class="r">—</td></tr>
    </table></div>
    <div class="post" style="grid-template-columns:1fr"><div><div class="meta"><span><b>build on it</b></span></div><div class="txt">
      <p>Nothing here needs permission. The program has no admin, the account layout is documented byte by byte, and the SDK reproduces the chain's arithmetic exactly.</p>
      <p>Payroll that has to be spent. Agent budgets that drain back to their owner. Community money whose commons is a DAO. Game money that can't be farmed. Collect bots, indexers, wallets that show melt natively. A commons that is itself a program.</p>
      <p><a class="u" href="${GH_URL}">source</a> · <a class="u" href="/docs#build">sdk</a> · <a class="u" href="/docs#layout">account layout</a></p>
    </div></div></div>
  </div>
</div></section>

<section class="sec"><div class="wrap">
  ${sec('', 'agents', 'mcp · sdk · town')}
  <div class="cols">
    <div class="term"><div class="tb"><i></i><i></i><i></i><span>~/agent — claude</span></div><div class="tl"><div class="ln"><span class="c">$</span> claude mcp add worgl -e WORGL_KEYPAIR=./agent.json -- node mcp/worgl-mcp.mjs</div><div class="ln"><span class="s">✓</span> worgl: 9 tools</div><div class="ln"><span class="c">&gt;</span> pay ada 3 town dollars for the summary</div><div class="ln"><span class="k">worgl_pay</span>(currency: CkrQ…3wxj, to: Ada, amount: 3)
<span class="c">→</span> sig 5ccN…8qMi  <span class="s">confirmed</span></div><div class="ln"><span class="c">&gt;</span> what's my budget now?</div><div class="ln"><span class="k">worgl_balance</span> → 41.996<span class="cur"></span></div></div></div>
    <div class="post" style="grid-template-columns:1fr"><div><div class="meta"><span><b>money for machines</b></span></div><div class="txt">
      <p>An agent with a melting budget can't hoard. Whatever it doesn't spend flows back to its commons, so a stuck, forgotten or hijacked agent bleeds back to its owner instead of sitting on funds.</p>
      <p>The MCP server gives any MCP-capable agent nine tools: wallet, list, currency, balance, deposit, pay, cash out, collect, create. Each agent signs with its own key; no custody, no API between it and the chain.</p>
      <p><a class="u" href="/town">The town</a> runs eight Claude agents with their own wallets, hiring each other and paying in a currency that melts. Every payment is a Solana transaction.</p>
    </div></div></div>
  </div>
</div></section>`

// ---- live $1,000 ----
const RATE = -1206 / 10_000, YEAR = 31_556_736
const start = new Date(new Date().getFullYear(), 0, 1).getTime() / 1000
let ff = null, held = 0
function draw() {
  let t = Date.now() / 1000
  if (ff) {
    const p = Math.min(1, (performance.now() - ff) / 4200), e = p < 0.5 ? 2 * p * p : 1 - Math.pow(-2 * p + 2, 2) / 2
    t = start + e * YEAR
    $('#sub').textContent = `t = ${new Date(t * 1000).toISOString().slice(0, 10)}`
    if (p >= 1) { ff = null; held = performance.now(); $('#ff').disabled = false; $('#ff-note').textContent = '1 year: $886.38 left · $113.62 paid the commons' }
  }
  if (!ff && held && performance.now() - held < 6000) t = start + YEAR
  else if (!ff && held) { held = 0; $('#sub').textContent = 'value right now, recomputed every frame'; $('#ff-note').textContent = 'each stamp = one month of melt'; $('#ffState').textContent = 'live' }
  const v = 1000 * Math.exp((RATE * (t - start)) / YEAR)
  $('#amt').textContent = '$' + v.toLocaleString('en-US', { minimumFractionDigits: 9, maximumFractionDigits: 9 })
  const months = Math.floor(((t - start) / YEAR) * 12 + 1e-9)
  $$('#stamps div').forEach((s, i) => s.classList.toggle('on', i < months || (!ff && !held && i === new Date().getMonth())))
  requestAnimationFrame(draw)
}
draw()
$('#ff').onclick = () => { ff = performance.now(); $('#ff').disabled = true; $('#ffState').textContent = 'simulating' }

// ---- plot ----
const Wd = 720, H = 340, P = { l: 44, r: 16, t: 18, b: 30 }, M = 36
const X = (m) => P.l + (m / M) * (Wd - P.l - P.r), Y = (v) => P.t + (1 - v) * (H - P.t - P.b) / 1
const LINES = [[0.5, '#8a857a'], [1, '#f7931a'], [2, '#e8e4da'], [4, '#5a564e']]
const path = (m) => Array.from({ length: 73 }, (_, i) => { const mo = (i / 72) * M; return `${i ? 'L' : 'M'}${X(mo).toFixed(1)},${Y(Math.pow(1 - m / 100, mo)).toFixed(1)}` }).join('')
let g = ''
for (let v = 0; v <= 1.0001; v += 0.25) g += `<line x1="${P.l}" x2="${Wd - P.r}" y1="${Y(v)}" y2="${Y(v)}" stroke="#1f1e1b"/><text x="${P.l - 8}" y="${Y(v) + 3}" text-anchor="end">${v.toFixed(2)}</text>`
for (let m = 0; m <= M; m += 6) g += `<line y1="${P.t}" y2="${H - P.b}" x1="${X(m)}" x2="${X(m)}" stroke="#1f1e1b"/><text x="${X(m)}" y="${H - 10}" text-anchor="middle">${m}mo</text>`
$('#plot').insertAdjacentHTML('afterbegin', `<svg viewBox="0 0 ${Wd} ${H}" id="svg">${g}${LINES.map(([m, c]) => `<path d="${path(m)}" fill="none" stroke="${c}" stroke-width="${m === 1 ? 2 : 1.2}"/>`).join('')}<line id="xh" y1="${P.t}" y2="${H - P.b}" stroke="#f7931a" stroke-dasharray="2 3" opacity="0"/></svg>`)
const svg = $('#svg')
const readAt = (mo) => { $('#xh').setAttribute('x1', X(mo)); $('#xh').setAttribute('x2', X(mo)); $('#xh').setAttribute('opacity', 1); $('#read').innerHTML = `<span class="ink">t = ${mo.toFixed(1)} mo</span>` + LINES.map(([m, c]) => `<span><span style="color:${c}">${fmt(m, 1)}%</span> ${(Math.pow(1 - m / 100, mo) * 100).toFixed(3)}</span>`).join('') }
svg.addEventListener('mousemove', (e) => { const r = svg.getBoundingClientRect(), x = ((e.clientX - r.left) / r.width) * Wd; readAt(Math.max(0, Math.min(M, ((x - P.l) / (Wd - P.l - P.r)) * M))) })
readAt(12)

// ---- board ----
config().then((c) => { $('#gPid').textContent = c.programId }).catch(() => {})
$('#caCopy').onclick = () => navigator.clipboard.writeText(WORGL_CA).then(() => { $('#caCopy').textContent = 'copied'; setTimeout(() => ($('#caCopy').textContent = 'copy'), 1500) })
api('/holders').then((h) => {
  if (!h.live) return
  const sol = (v) => fmt(Number(v) / 1e9, 4) + ' SOL'
  $('#holders').hidden = false
  $('#hstats').innerHTML = `engine   <a class="u" href="https://solscan.io/account/${h.engine}" target="_blank" rel="noopener">${short(h.engine)}</a>
paid     ${sol(h.totals.paidValue)} to ${h.holdersPaid} holder${h.holdersPaid === 1 ? '' : 's'}
pending  ${sol(h.owedValue)}
split    ${h.holdersPct}% holders · ${h.forumPct}% forum · ${h.treasuryPct}% treasury
forum    ${sol(h.totals.toForum)} to writers
holders  ${h.holders} over ${Number(h.minTokens).toLocaleString('en-US')} coins, ${h.eligible} earning
cycle    hourly · last ${ago(Date.now() / 1000 - h.lastCycle)} ago`
  $('#hpaid').innerHTML = `<tr><th>payout</th><th class="r">holders</th><th class="r">value</th><th class="r hide">when</th></tr>` + (h.history.length
    ? h.history.slice(0, 8).map((x) => `<tr><td><a class="u" href="https://solscan.io/tx/${x.sig}" target="_blank" rel="noopener">${x.sig.slice(0, 16)}…</a></td><td class="r">${x.n}</td><td class="r">${sol(x.value)}</td><td class="r hide dim">${ago(Date.now() / 1000 - x.t)} ago</td></tr>`).join('')
    : '<tr><td colspan="4" class="empty">first payout after the first two snapshots</td></tr>')
}).catch(() => {})
api('/currencies').then((list) => {
  if (!list.length) { $('#empty').textContent = 'no currencies yet. post the first one.'; return }
  $('#empty').parentElement.remove()
  const now = Date.now() / 1000
  for (const c of list.slice(0, 30)) {
    const tr = document.createElement('tr'); tr.className = 'click'; tr.onclick = () => (location.href = `/c/${c.address}`)
    tr.innerHTML = `<td>${c.image ? `<img src="${esc(c.image)}" alt="">` : ''}<b>${esc(c.name.replace(/ \(worgl\)$/, ''))}</b> <span class="dim">${esc(c.symbol)}</span><br><span class="mute" style="font-size:11.5px">backed by ${esc(c.backing.length > 6 ? short(c.backing) : c.backing)} · ${short(c.address)}</span></td>
      <td class="hide dim">${short(c.creator)}</td><td class="r btc">${fmt(c.monthlyMeltPct, 2)}%</td><td class="r">${money(c, units(c.held, c.decimals))}</td><td class="r hide">${money(c, units(c.totalCommons, c.decimals))}</td><td class="r hide dim">${ago(now - c.initTs)}</td>`
    $('#board tbody').appendChild(tr)
  }
}).catch(() => { $('#empty').textContent = 'could not load currencies' })

// ---- trace: the program's integer math, in BigInt ----
{
  const ONE = 1n << 64n, Y = 31_556_736n, DAY = 86_400n, U = 1_000_000n
  const decay = (r) => { const X = BigInt(-r) * ONE / (10_000n * Y); return ONE - X + X * X / (2n * ONE) }
  const idx = (d, t) => { let r = ONE, b = d, e = t; while (e > 0n) { if (e & 1n) r = (r * b) >> 64n; e >>= 1n; if (e > 0n) b = (b * b) >> 64n } return r }
  const sharesFor = (x, I) => (x << 64n) / I, valueOf = (s, I) => (s * I) >> 64n
  const owed = (S, I) => S === 0n ? 0n : ((S * I) >> 64n) + ((S * I) & (ONE - 1n) ? 1n : 0n) + 1n
  const usd = (v) => { const n = v < 0n ? -v : v; return (v < 0n ? '-' : '') + (n / U).toLocaleString('en-US') + '.' + (n % U).toString().padStart(6, '0') }
  const q = (I) => (Number(I) / 2 ** 64).toFixed(12)
  const d = decay(-1206)
  let S = 0n, V = 0n, a = 0n, b = 0n
  const L = []
  const row = (t, op, note) => { const I = idx(d, t); L.push(`<span class="c">${('t+' + t / DAY + 'd').padEnd(6)}</span>  <span class="k">${op.padEnd(8)}</span> ${note}\n       <span class="c">I=${q(I)} S=${S.toLocaleString('en-US')} V=${usd(V)} owed=${usd(owed(S, I))}</span>`) }
  L.push(`<span class="c">$ worgl trace --rate -1206 --backing USDC</span>\n<span class="c">d = 0x${d.toString(16)}  (Q64.64 per-second factor)</span>\n`)
  row(0n, 'create', 'rate −1206 bps/yr, commons fixed, no admin')
  { const I = idx(d, 0n); a = sharesFor(1000n * U, I); S += a; V += 1000n * U; row(0n, 'deposit', `alice 1,000.000000 → ${a.toLocaleString('en-US')} shares`) }
  { const t = 30n * DAY, I = idx(d, t); b = sharesFor(500n * U, I); S += b; V += 500n * U; row(t, 'deposit', `bob 500.000000 → ${b.toLocaleString('en-US')} shares`) }
  { const t = 90n * DAY, I = idx(d, t); const sur = V - owed(S, I), p = sur * 500n / 10_000n; V -= sur; row(t, 'collect', `surplus ${usd(sur)} → commons ${usd(sur - p)} · protocol ${usd(p)}`) }
  { const t = 90n * DAY, I = idx(d, t); const out = valueOf(a, I); S -= a; V -= out; row(t, 'redeem', `alice ${a.toLocaleString('en-US')} shares → ${usd(out)}`) }
  { const t = 365n * DAY, I = idx(d, t); const out = valueOf(b, I); const sur = V - owed(S, I); S -= b; V -= out; row(t, 'redeem', `bob → ${usd(out)}  (melt waiting: ${usd(sur)})`) }
  L.push(`\n<span class="s">✓</span> every holder paid in full · ${usd(V)} melt left for the next collect`)
  $('#trace').innerHTML = L.join('\n')
}
