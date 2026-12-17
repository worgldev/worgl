import { $, chrome, api, connect, wallet, onWallet, signTx, toast, esc, fmt, config, hexdump } from './common.js'
chrome('create')

$('#app').innerHTML = `
<section class="hero" style="padding-bottom:70px"><div class="wrap">
  <h1 style="font-size:clamp(32px,5vw,58px)">Create a <span class="btc">currency.</span></h1>
  <p class="sub">Name, melt rate, backing, and who the melt pays. All of it is written to Solana once and can never change, not even by you.</p>
  <div class="cols" style="align-items:start">
  <form id="f" autocomplete="off" class="box"><div class="bh"><span>post new currency</span><span class="dim">fields are permanent</span></div><div class="bb">
      <div style="display:grid;grid-template-columns:1.6fr 1fr;gap:12px">
        <label class="field"><span>name <i>≤ 32 bytes</i></span><input class="input" id="name" maxlength="32" placeholder="Wörgl Dollar" required></label>
        <label class="field"><span>ticker <i>≤ 10</i></span><input class="input" id="symbol" maxlength="10" placeholder="WORGL" required></label>
      </div>
      <label class="field"><span>image <i>optional · also used for the coin · ≤ 2 MB</i></span>
        <div class="drop" id="drop"><img id="img" alt="" hidden><span id="dropText">choose file…</span><input type="file" id="file" accept="image/png,image/jpeg,image/webp,image/gif" hidden></div></label>
      <label class="field"><span>description <i>optional</i></span><textarea class="input" id="desc" maxlength="600" placeholder="what is this currency for?"></textarea></label>
      <label class="field"><span>melt <i id="meltOut">1.00%/mo</i></span><input type="range" id="melt" min="0.25" max="4" step="0.25" value="1"><div class="hint" id="meltHint"></div></label>
      <div style="display:grid;grid-template-columns:auto 1fr;gap:12px 20px;align-items:start">
        <label class="field"><span>backing</span><div class="seg" id="backing"><button type="button" data-v="USDC" class="on">USDC</button><button type="button" data-v="SOL">SOL</button></div></label>
        <label class="field"><span>commons <i>gets 95% of the melt</i></span><div class="seg" id="who"><button type="button" data-v="me" class="on">my wallet</button><button type="button" data-v="other">other address</button></div></label>
      </div>
      <input class="input" id="commons" placeholder="treasury / dao / multisig address" style="margin:-4px 0 16px" hidden>
      <label class="check" id="coinRow"><input type="checkbox" id="coin" checked><span><b>also launch on pump.fun</b><br><span class="dim" style="font-size:12px">same name + image. creator fees: 90% → commons, 10% → worgl.</span></span></label>
      <label class="field" id="buyRow"><span>dev buy <i>SOL · optional</i></span><input class="input" id="buy" inputmode="decimal" placeholder="0"></label>
      <div id="cost" style="margin:4px 0 18px"></div>
      <button class="btn lg" id="go" type="submit" style="width:100%;justify-content:center">connect wallet</button>
      <div class="err" id="err"></div>
      <div id="progress" hidden></div>
  </div></form>
  <div style="position:sticky;top:100px;display:grid;gap:16px">
    <div class="term"><div class="tb"><i></i><i></i><i></i><span>tx preview — worgl::create</span></div><div class="tl"><div class="ln" id="cli"></div><div class="hex" id="ixhex"></div><div class="ln dim" id="ixnote" style="margin-top:10px;font-size:11.5px"></div></div></div>
    <div class="box"><div class="bh"><span id="pLabel">preview</span><span class="dim" id="pSub">t = 0</span></div><div class="bb">
      <div class="dim" id="pName" style="font-size:12px">Wörgl Dollar</div>
      <div class="big" id="pAmt">$100.00</div>
      <div class="stamps" id="pStamps">${'jan feb mar apr may jun jul aug sep oct nov dec'.split(' ').map((m) => `<div>${m}</div>`).join('')}</div>
      <div class="mute" style="margin-top:12px;font-size:12px" id="pYear"></div>
      <span id="pSeal" hidden></span>
    </div></div>
  </div>
  </div>
</div></section>`

let image = '', cfg = null
const val = (id) => $('#' + id).value.trim()
const seg = (id) => $(`#${id} .on`).dataset.v
for (const id of ['backing', 'who']) $('#' + id).onclick = (e) => { const b = e.target.closest('button'); if (!b) return; $$(id).forEach((x) => x.classList.toggle('on', x === b)); update() }
function $$(id) { return [...document.querySelectorAll(`#${id} button`)] }
$('#drop').onclick = () => $('#file').click()
$('#file').onchange = () => {
  const f = $('#file').files[0]; if (!f) return
  if (f.size > 2_000_000) return toast('Image must be under 2 MB')
  const r = new FileReader()
  r.onload = () => { image = r.result; $('#img').src = image; $('#img').hidden = false; $('#dropText').textContent = f.name; update() }
  r.readAsDataURL(f)
}
for (const id of ['name', 'symbol', 'melt', 'buy', 'commons', 'coin', 'desc']) $('#' + id).addEventListener('input', update)
$('#symbol').addEventListener('input', () => { $('#symbol').value = $('#symbol').value.toUpperCase().replace(/[^A-Z0-9]/g, '') })

let t0 = performance.now()
function update() {
  const m = Number($('#melt').value), name = val('name') || 'Wörgl Dollar', sym = val('symbol') || 'WORGL', usd = seg('backing') === 'USDC'
  const yearLeft = 100 * Math.pow(1 - m / 100, 12)
  $('#meltOut').textContent = `${fmt(m, 2)}%/mo`
  $('#meltHint').textContent = `${usd ? '$100' : '1 SOL'} held for a year becomes ${usd ? '$' + fmt(yearLeft) : fmt(yearLeft / 100, 4) + ' SOL'}. Wörgl used 1%.`
  $('#pName').textContent = name; $('#pSeal').textContent = sym.slice(0, 6)
  $('#pLabel').textContent = `${sym} · ${fmt(m, 2)}%/mo`
  $('#pYear').textContent = `After 12 months: ${usd ? '$' + fmt(yearLeft) : fmt(yearLeft / 100, 4) + ' SOL'} left. ${usd ? '$' + fmt(100 - yearLeft) : fmt(1 - yearLeft / 100, 4) + ' SOL'} paid the commons.`
  $('#commons').hidden = seg('who') !== 'other'
  $('#buyRow').hidden = !$('#coin').checked
  const coin = $('#coin').checked && cfg?.pump !== false, buy = Number(val('buy')) || 0
  $('#coinRow').hidden = cfg?.pump === false
  const row = (k, v, c = '') => `<tr><td class="${c}">${k}</td><td class="r ${c}">${v}</td></tr>`
  $('#cost').innerHTML = `<div class="tw"><table class="t"><tr><th>cost</th><th class="r">sol</th></tr>${row('worgl create fee', '0.050')}${row('rent (mint + vault + state)', '~0.010', 'dim')}${coin ? row('pump.fun coin + fee split', '~0.030', 'dim') : ''}${coin && buy > 0 ? row('dev buy', fmt(buy, 3), 'dim') : ''}${row('<b>total ≈</b>', `<b>${fmt(0.06 + (coin ? 0.03 + buy : 0), 3)}</b>`)}</table></div>`
  $('#go').textContent = wallet() ? `launch ${sym}` : 'connect wallet'
  const rate = Math.round(Math.log(1 - m / 100) * 12 * 10_000), enc = new TextEncoder(), nb = enc.encode(name + ' (worgl)').slice(0, 40), sb = enc.encode(sym)
  const bytes = [0x00, 0xff, rate & 0xff, (rate >> 8) & 0xff, nb.length, ...nb, sb.length, ...sb]
  $('#cli').innerHTML = `<span class="c">$</span> worgl create --name "${esc(name)}" --symbol ${esc(sym)} --rate ${rate} --backing ${usd ? 'USDC' : 'SOL'}${$('#coin').checked && cfg?.pump !== false ? ' --pump' : ''}`
  $('#ixhex').innerHTML = hexdump(bytes, [{ o: 2, l: 2 }])
  $('#ixnote').innerHTML = `ix 0x00 create · <span class="btc">rate i16 le = ${rate}</span> bps/yr · bump 0xff resolved at build · + uri<br>accounts: payer, currency pda, share mint, backing, vault, commons, treasury, token, token-2022, ata, system`
}
function animate() {
  const m = Number($('#melt').value), usd = seg('backing') === 'USDC'
  const p = ((performance.now() - t0) % 6000) / 6000, months = p * 12
  const v = 100 * Math.pow(1 - m / 100, months)
  $('#pAmt').textContent = usd ? '$' + fmt(v, 2) : fmt(v / 100, 4) + ' SOL'
  $('#pSub').textContent = `t = ${fmt(months, 1)} mo`
  document.querySelectorAll('#pStamps div').forEach((s, i) => s.classList.toggle('on', i < months))
  requestAnimationFrame(animate)
}
config().then((c) => { cfg = c; update() }).catch(() => update())
onWallet(update)
animate()

$('#f').onsubmit = async (e) => {
  e.preventDefault()
  $('#err').textContent = ''
  try {
    if (!wallet()) { await connect(); return }
    const name = val('name'), symbol = val('symbol')
    if (!name || !symbol) throw new Error('Add a name and a ticker')
    if (seg('who') === 'other' && !val('commons')) throw new Error('Paste the commons address, or choose My wallet')
    $('#go').disabled = true
    step('Uploading the image…')
    const img = image ? (await api('/media', { data: image })).url : ''
    const L = await api('/launch', {
      wallet: wallet(), name, symbol, description: val('desc'), image: img, meltPct: Number($('#melt').value), backing: seg('backing'),
      commons: seg('who') === 'other' ? val('commons') : '', coin: $('#coin').checked, buySol: Number(val('buy')) || 0,
    })
    for (;;) {
      const n = await api(`/launch/${L.id}/next`, { wallet: wallet() })
      if (n.done) break
      if (n.wait) { await sleep(1500); continue }
      step(`Step ${n.index + 1} of ${n.total}: ${n.label}. Confirm in your wallet.`)
      const tx = await signTx(n.tx)
      step(`Step ${n.index + 1} of ${n.total}: ${n.label}. Sending…`)
      await api(`/launch/${L.id}/send`, { tx })
      for (let i = 0; ; i++) {
        await sleep(1500)
        const s = await api(`/launch/${L.id}`)
        if (s.failed) throw new Error(`${s.failed}. Nothing after it was sent; try again.`)
        if (!s.sending && s.done.length > n.index) break
        if (i > 120) throw new Error('Solana is slow right now. Check your wallet in a minute.')
      }
    }
    step('Done. Opening your currency…')
    location.href = `/c/${L.currency}?new=1`
  } catch (x) {
    $('#err').textContent = x.message
    $('#progress').hidden = true
    $('#go').disabled = false
  }
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
function step(msg) { const p = $('#progress'); p.hidden = false; p.innerHTML = `<div class="pill"><span class="sq"></span>${esc(msg)}</div>` }
