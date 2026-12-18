import { $, chrome, api, act, wallet, connect, onWallet, esc, toast, pixAvatar, nameTag, short } from './common.js'
import { solanaPayUri, qrSvg, newRef, payUrl } from './paylink.js'
chrome('pay')

const to = decodeURIComponent((location.pathname.match(/^\/pay\/([^/?#]+)/) || [])[1] || '')
const q = new URLSearchParams(location.search)
const fixedAmt = q.get('amount') || '', note = (q.get('note') || '').slice(0, 80), settle = q.get('settle') === 'sol' ? 'sol' : ''
let U = null, ref = null, timer = null

async function load() {
  if (!to) { $('#app').innerHTML = `<section class="hero"><div class="wrap"><h1>worgl pay</h1><p class="sub">Open someone's payment link, or make your own from <a class="u" href="/chat">the chat</a> or your profile.</p></div></section>`; return }
  try { U = await api(`/u/${encodeURIComponent(to)}`) } catch { $('#app').innerHTML = `<section class="hero"><div class="wrap"><h1>Nobody here by that name.</h1><p class="sub">Check the link. <a class="u" href="/chat">Go to the chat</a>.</p></div></section>`; return }
  ref = await newRef()
  render()
}

function render() {
  const label = U.team ? 'worgl' : U.name || short(U.wallet)
  $('#app').innerHTML = `<section class="hero" style="padding-bottom:30px"><div class="wrap">
  <div class="kick"><span class="btc">worgl pay</span>${settle ? 'paid in WORGL, received as SOL' : 'paid in WORGL'}</div>
  <div style="display:flex;gap:20px;align-items:center;flex-wrap:wrap">
    <div style="border:1px solid var(--line2)">${pixAvatar(U.wallet, 72)}</div>
    <div><div style="font-size:clamp(26px,4vw,44px);letter-spacing:-.04em;line-height:1.1">Pay ${nameTag(U, U.wallet)}</div>
    ${note ? `<div class="sub" style="margin:10px 0 0">for: ${esc(note)}</div>` : ''}</div>
  </div>
</div></section>
<section class="sec" style="padding-top:0"><div class="wrap"><div class="cols">
  <div class="box"><div class="bh"><span>pay from this browser</span><span class="dim" id="bal"></span></div><div class="bb">
    <label class="dim" style="font-size:11px;text-transform:uppercase;letter-spacing:.08em">amount in WORGL (1 WORGL ≈ 1 SOL)</label>
    <input class="input" id="amt" inputmode="decimal" value="${esc(fixedAmt)}" ${fixedAmt ? 'readonly' : ''} placeholder="0.05" style="width:100%;margin:6px 0 14px;font-size:22px">
    <button class="btn" id="go" style="width:100%">pay ${esc(label)}</button>
    <div class="dim" id="msg" style="font-size:12.5px;margin-top:12px;min-height:1em"></div>
    <div class="dim" style="font-size:12px;line-height:1.7;margin-top:14px">${settle ? `${esc(label)} receives plain SOL: your WORGL is cashed out and sent as SOL in the same transaction.` : `${esc(label)} receives WORGL, money that melts about 1% a month if it sits, so it gets spent.`} No WORGL yet? <a class="u" href="/c/CJFoEkY1hMN4Am8ERgPdTCTuh81SVvn2VkcTgiBDpump">get some</a>.</div>
  </div></div>
  <div class="box"><div class="bh"><span>or scan with your phone</span><span class="dim">Phantom · Solflare</span></div><div class="bb">
    <div id="qr" style="max-width:300px;margin:0 auto">${fixedAmt ? '' : '<div class="dim" style="font-size:13px;padding:30px 0;text-align:center">enter an amount to show the QR code</div>'}</div>
    <div id="state" style="text-align:center;margin-top:14px;font-size:13px" class="dim"></div>
  </div></div>
</div></div></section>`
  const drawQr = () => {
    const a = Number($('#amt').value.replace(',', '.'))
    if (!(a > 0)) { $('#qr').innerHTML = '<div class="dim" style="font-size:13px;padding:30px 0;text-align:center">enter an amount to show the QR code</div>'; return }
    $('#qr').innerHTML = qrSvg(solanaPayUri(U.wallet, { amount: a, note, settle, ref }))
    $('#state').textContent = 'waiting for payment…'
    watch()
  }
  $('#amt').oninput = drawQr
  if (fixedAmt) drawQr()
  $('#go').onclick = async () => {
    const msg = $('#msg')
    try {
      if (!wallet()) await connect()
      const a = Number($('#amt').value.replace(',', '.'))
      if (!(a > 0)) throw new Error('enter an amount')
      const sig = await act({ wallet: wallet(), to: U.wallet, amount: String(Math.round(a * 1e9)), note, settle }, (s) => (msg.textContent = s), '/send/build')
      done(sig)
    } catch (e) { msg.textContent = e.message }
  }
}

function watch() {
  clearInterval(timer)
  timer = setInterval(async () => {
    const s = await api(`/sp/status?ref=${ref}`).catch(() => null)
    if (s?.paid) { clearInterval(timer); done(s.sig) }
  }, 2500)
}
function done(sig) {
  clearInterval(timer)
  $('#app').querySelector('.sec .wrap').innerHTML = `<div class="box"><div class="bb" style="text-align:center;padding:40px 20px">
    <div style="font-size:clamp(30px,5vw,52px);letter-spacing:-.04em" class="btc">Paid ✓</div>
    <div class="dim" style="margin-top:12px;font-size:13px"><a class="u" href="https://solscan.io/tx/${sig}" target="_blank" rel="noopener">view the transaction</a></div></div></div>`
  toast('Paid')
}

onWallet(() => {})
load()
