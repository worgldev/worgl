import { $, chrome, api, wallet, onWallet, connect, act, toast, esc, fmt, units, money, short, unit, config, hexdump } from './common.js'
chrome('currency')

let address = location.pathname.split('/c/')[1]?.replace(/\/$/, '') || new URLSearchParams(location.search).get('a')
let C = null, bal = null, cfg = null
const sol = (a) => `https://solscan.io/account/${a}`

async function load() {
  C = await api(`/currency/${address}`)
  address = C.address // the link may be the coin's CA; everything after uses the currency
  document.title = `${C.name.replace(/ \(worgl\)$/, '')} · worgl`
  render()
  refreshBal()
}
const clean = (n) => n.replace(/ \(worgl\)$/, '')
function render() {
  const c = C, now = Date.now() / 1000, melt = c.monthlyMeltPct
  const raw = c.raw ? Uint8Array.from(atob(c.raw), (x) => x.charCodeAt(0)) : null
  const F = [['tag', 0, 1, 'u8 · 0xc1'], ['bump', 1, 1, 'u8'], ['decimals', 2, 1, 'u8'], ['rate', 4, 2, `i16 · ${c.rateBps} bps/yr`], ['init_ts', 8, 8, `i64 · ${new Date(c.initTs * 1000).toISOString().slice(0, 19)}`], ['decay', 16, 16, 'u128 · Q64.64 / sec'], ['share_mint', 32, 32, short(c.shareMint)], ['backing', 64, 32, short(c.backingMint)], ['vault', 96, 32, 'ata(currency, backing)'], ['commons', 128, 32, short(c.commons)], ['creator', 160, 32, short(c.creator)], ['total_in', 192, 8, 'u64'], ['total_out', 200, 8, 'u64'], ['total_commons', 208, 8, 'u64'], ['total_protocol', 216, 8, 'u64']]
  const lnk = (a, t) => `<a href="${sol(a)}" target="_blank" rel="noopener">${t || short(a)}</a>`
  $('#app').innerHTML = `
  <section class="hero" style="padding-bottom:44px"><div class="wrap">
    <div class="cols w" style="align-items:start">
    <div>
      <div style="display:flex;gap:18px;align-items:center;margin-bottom:18px">
        ${c.image ? `<img src="${esc(c.image)}" alt="" style="width:68px;height:68px;object-fit:cover;border:1px solid var(--line2)">` : ''}
        <h1 style="font-size:clamp(30px,4.6vw,56px);letter-spacing:-.05em">${esc(clean(c.name))}</h1>
      </div>
      <p class="sub" style="margin-top:0">${c.description ? esc(c.description) : `${esc(c.symbol)} is backed 1:1 by ${esc(c.backing)} and melts ${fmt(melt, 2)}% a month while it sits still.`}</p>
      <div class="stats">
        <div><div class="k">held</div><div class="v">${money(c, units(c.held, c.decimals))}</div></div>
        <div><div class="k">paid to commons</div><div class="v">${money(c, units(c.totalCommons, c.decimals))}</div></div>
        <div><div class="k">melt waiting</div><div class="v" id="waiting">${money(c, units(c.meltWaiting, c.decimals), 6)}</div></div>
        <div><div class="k">age</div><div class="v">${age(now - c.initTs)}</div></div>
      </div>
      <div style="display:flex;gap:10px;flex-wrap:wrap;margin-top:16px">
        <button class="btn ghost" id="collect">collect melt → commons</button>
        ${c.coin ? `<a class="btn ghost" href="https://pump.fun/coin/${esc(c.coin)}" target="_blank" rel="noopener">$${esc(c.coinSymbol || c.symbol)} on pump.fun ↗</a>` : ''}
      </div>
      <p class="mute" style="font-size:11.5px;margin-top:8px">permissionless. pays everything above what holders are owed: 95% commons, 5% protocol.</p>
      <div id="splitBox" hidden style="margin-top:16px;border:1px solid var(--btc);padding:14px 16px"><div style="font-size:12.5px;margin-bottom:10px">The coin's fees are not routed to the commons yet. Only the coin's creator can do this, once.</div><button class="btn" id="splitGo">route coin fees to the commons</button></div>
      ${c.coin && c.backing === 'SOL' ? `<div class="box" style="margin-top:22px"><div class="bh"><span>swap ${esc(c.symbol)} ⇄ $${esc(c.coinSymbol || c.symbol)}</span><span class="dim">one transaction · market price</span></div><div class="bb">
        <p class="dim" style="font-size:12.5px;margin:0 0 12px">Escape the melt: cash your ${esc(c.symbol)} out and buy $${esc(c.coinSymbol || c.symbol)} in a single transaction, or sell $${esc(c.coinSymbol || c.symbol)} straight into ${esc(c.symbol)}. Routed through Jupiter (pump.fun curve or PumpSwap).</p>
        <div style="display:flex;gap:10px;flex-wrap:wrap;align-items:center">
          <button class="btn" id="swToCoin">all ${esc(c.symbol)} → $${esc(c.coinSymbol || c.symbol)}</button>
          <input class="input" id="swAmt" inputmode="decimal" placeholder="$${esc(c.coinSymbol || c.symbol)} amount" style="width:180px">
          <button class="btn ghost" id="swToCur">→ ${esc(c.symbol)}</button>
        </div></div></div>` : ''}
    </div>
    <div class="box">
      <div class="bh"><span>price: 1 ${esc(c.symbol)} =</span><span class="dim">${esc(c.backing)}, falling slowly</span></div>
      <div class="bb">
        <div class="big btc" id="perShare" style="font-size:clamp(20px,2.6vw,28px)">…</div>
        <div style="border-top:1px dashed var(--line2);margin:14px 0 12px"></div>
        <div class="dim" style="font-size:11px;text-transform:uppercase;letter-spacing:.08em">your balance</div>
        <div class="big" id="mine">–</div>
        <div class="dim" id="mineSub" style="font-size:12px">connect a wallet to watch your balance melt live.</div>
        <div style="display:flex;gap:10px;margin-top:16px" id="actions"></div>
        <div id="form" hidden style="margin-top:16px;border-top:1px dashed var(--line2);padding-top:16px"></div>
      </div>
    </div>
    </div>
  </div></section>

  <section class="sec"><div class="wrap">
    <div class="sh"><h2>account state</h2><span class="rule"></span><span class="x">${c.slot ? `slot ${c.slot.toLocaleString('en-US')} · ` : ''}${raw ? raw.length : 0} bytes</span></div>
    <div class="cols w" style="align-items:start">
      <pre class="hex">${raw ? hexdump(raw, [{ o: 4, l: 2 }, { o: 16, l: 16 }, { o: 128, l: 32 }]) : 'unavailable'}</pre>
      <div class="tw"><table class="t"><tr><th>field</th><th class="r">@</th><th>value</th></tr>${F.map(([k, o, l, v]) => `<tr><td class="${[4, 16, 128].includes(o) ? 'btc' : ''}">${k}</td><td class="r dim">0x${o.toString(16).padStart(2, '0')}</td><td class="dim">${esc(v)}</td></tr>`).join('')}</table></div>
    </div>
  </div></section>

  <section class="sec"><div class="wrap">
    <div class="sh"><h2>rules</h2><span class="rule"></span><span class="x">fixed at create · no admin</span></div>
    <div class="cols">
      <div class="tw"><table class="t">${[
        ['melt', `${fmt(melt, 3)}%/mo · ${c.rateBps} bps/yr continuous`],
        ['backing', `${esc(c.backing)} · ${lnk(c.backingMint)}`],
        ['commons (95%)', lnk(c.commons)],
        ['currency pda', lnk(c.address)],
        ['share mint (token-2022)', lnk(c.shareMint)],
        ['created by', lnk(c.creator)],
      ].map(([k, v]) => `<tr><td class="dim">${k}</td><td class="r">${v}</td></tr>`).join('')}</table></div>
      <div class="post" style="grid-template-columns:1fr"><div><div class="meta"><span><b>read before depositing</b></span></div><div class="txt">
        <p>Deposits mint ${esc(c.symbol)} at the current index. Cash out any time for the current value. Nobody can stop either.</p>
        ${c.backing === 'USDC' ? '<p>USDC is issued by Circle, which can freeze any USDC account, including this vault. worgl cannot prevent that.</p>' : ''}
        <p>Wallets with Token-2022 interest support show the melted value. Others show the raw share count, which reads slightly higher than what it cashes out for.</p>
      </div></div></div>
    </div>
  </div></section>`
  $('#collect').onclick = () => run({ kind: 'collect' }, 'melt paid to the commons')
  if (c.coin) api(`/split/${address}`).then((sp) => {
    if (sp.split || sp.coin !== c.coin) return
    onWallet((a) => { $("#splitBox").hidden = !(a && (!sp.creator || a === sp.creator)) })
    $('#splitGo').onclick = () => run({}, 'coin fees now go to the commons', '/split/build')
  }).catch(() => {})
  if ($('#swToCoin')) {
    $('#swToCoin').onclick = () => run({ side: 'toCoin', shares: 'all', coin: c.coin }, 'swapped into the coin', '/swap/build')
    $('#swToCur').onclick = () => { const n = Number($('#swAmt').value); if (!(n > 0)) return toast('enter a coin amount'); run({ side: 'toCurrency', tokens: String(Math.round(n * 1e6)), coin: c.coin }, 'swapped into the currency', '/swap/build') }
  }
  tick()
}
const age = (s) => (s < 3600 ? `${Math.max(1, Math.floor(s / 60))} min` : s < 86400 * 2 ? `${Math.floor(s / 3600)} h` : `${Math.floor(s / 86400)} days`)

async function refreshBal() {
  const w = wallet()
  if (!w || !C) { bal = null; drawActions(); return }
  bal = await api(`/balance/${address}/${w}`).catch(() => null)
  drawActions()
}
function drawActions() {
  const a = $('#actions'); if (!a) return
  if (!wallet()) { a.innerHTML = `<button class="btn" id="cw">connect wallet</button>`; $('#cw').onclick = () => connect().catch((e) => toast(e.message)); return }
  a.innerHTML = `<button class="btn" id="dep">deposit</button><button class="btn ghost" id="red"${bal && BigInt(bal.shares) > 0n ? '' : ' disabled'}>cash out</button>`
  $('#dep').onclick = () => form('deposit'); $('#red').onclick = () => form('redeem')
}
function form(kind) {
  const f = $('#form'), c = C
  const max = kind === 'deposit' ? units(bal?.backing || 0, c.decimals) : null
  f.hidden = false
  f.innerHTML = kind === 'deposit'
    ? `<div class="dim" style="margin-bottom:10px">deposit ${c.backing}</div><label class="field"><span>Amount <i>(you have ${fmt(max, c.backing === 'USDC' ? 2 : 4)} ${unit(c)})</i></span><input class="input mono" id="amt" inputmode="decimal" placeholder="0.00"></label>
       <p class="mute" style="font-size:14px;margin:-6px 0 16px">You get ${esc(c.symbol)} one for one. It melts ${fmt(c.monthlyMeltPct, 2)}% a month while you hold it.</p><button class="btn" id="ok" style="width:100%;justify-content:center">deposit</button>`
    : `<div class="dim" style="margin-bottom:10px">cash out</div><p class="mute" style="font-size:15px;margin:0 0 16px">Trade all your ${esc(c.symbol)} back for ${c.backing}: about <b class="mono" style="color:var(--ink)">${money(c, live(), 4)}</b> right now.</p><button class="btn" id="ok" style="width:100%;justify-content:center">cash out everything</button>`
  $('#ok').onclick = () => {
    if (kind === 'redeem') return run({ kind: 'redeem', shares: 'all' }, 'Cashed out')
    const v = Number($('#amt').value)
    if (!(v > 0)) return toast('Enter an amount')
    run({ kind: 'deposit', amount: String(BigInt(Math.round(v * 10 ** c.decimals))) }, 'Deposited')
  }
}
async function run(body, done, path) {
  try {
    if (!wallet()) await connect()
    await act({ ...body, wallet: wallet(), currency: address }, (m) => toast(m, 2500), path)
    toast(done)
    $('#form').hidden = true
    await load()
  } catch (e) { toast(e.message, 5000) }
}
const live = () => (bal ? (Number(bal.shares) / 10 ** C.decimals) * Math.exp((C.rateBps / 10_000) * ((Date.now() / 1000 - C.initTs) / 31_556_736)) : 0)
function tick() {
  if (!C || !$('#mine')) return
  const per = Math.exp((C.rateBps / 10_000) * ((Date.now() / 1000 - C.initTs) / 31_556_736))
  $('#perShare').textContent = per.toFixed(12)
  if (bal) {
    const units = Number(bal.shares) / 10 ** C.decimals
    $('#mine').textContent = units.toLocaleString('en-US', { minimumFractionDigits: 4, maximumFractionDigits: 4 }) + ' ' + C.symbol
    $('#mineSub').textContent = BigInt(bal.shares) > 0n ? `worth ${C.backing === 'USDC' ? '$' + live().toFixed(6) : live().toFixed(9) + ' SOL'}, melting live. Cash out any time for ${C.backing}.` : `You don't hold any ${C.symbol} yet.`
  }
  requestAnimationFrame(tick)
}
onWallet(() => refreshBal())
config().then((c) => (cfg = c))
load().catch((e) => { $('#app').innerHTML = `<section class="hero"><div class="wrap"><h1>Not <em>found.</em></h1><p class="lede">${esc(e.message)}</p><a class="btn" href="/">Back home</a></div></section>` })
if (new URLSearchParams(location.search).get('new')) setTimeout(() => toast('Your currency is live on Solana.', 5000), 800)
