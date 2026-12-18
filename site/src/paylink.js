// worgl pay: payment links, Solana Pay QR codes, tips.
import qrcode from 'qrcode-generator'
import { $, api, act, wallet, connect, toast, esc } from './common.js'

export const ORIGIN = location.origin
/** https link people share: /pay/<name|wallet>?amount=&note=&settle= */
export function payUrl(to, { amount, note, settle } = {}) {
  const u = new URL(`${ORIGIN}/pay/${encodeURIComponent(to)}`)
  if (amount) u.searchParams.set('amount', amount)
  if (note) u.searchParams.set('note', note)
  if (settle === 'sol') u.searchParams.set('settle', 'sol')
  return u.toString()
}
/** solana: transaction-request URI that Phantom / Solflare can scan */
export function solanaPayUri(to, { amount, note, settle, ref }) {
  const u = new URL(`${ORIGIN}/api/sp`)
  u.searchParams.set('to', to)
  u.searchParams.set('amount', String(Math.round(Number(amount) * 1e9)))
  if (note) u.searchParams.set('note', note)
  if (settle === 'sol') u.searchParams.set('settle', 'sol')
  if (ref) u.searchParams.set('ref', ref)
  return 'solana:' + encodeURIComponent(u.toString())
}
export function qrSvg(text, px = 4) {
  const q = qrcode(0, 'M'); q.addData(text); q.make()
  return q.createSvgTag({ cellSize: px, margin: 3, scalable: true }).replace('<svg ', '<svg style="display:block;width:100%;height:auto;background:#fff" ')
}
export async function newRef() {
  const { Keypair } = await import('@solana/web3.js')
  return Keypair.generate().publicKey.toBase58()
}

/** one-click tip in WORGL; amount in SOL value */
export async function tip(to, label, amount) {
  if (!wallet()) await connect()
  const sig = await act({ wallet: wallet(), to, amount: String(Math.round(amount * 1e9)), note: 'tip' }, (s) => toast(s, 2500), '/send/build')
  toast(`Tipped ${label} ${amount} WORGL`)
  return sig
}
/** small tip menu attached to a button */
export function tipMenu(btn, to, label) {
  btn.onclick = async (e) => {
    e.preventDefault(); e.stopPropagation()
    const old = document.querySelector('.tipm'); if (old) old.remove()
    const m = document.createElement('span')
    m.className = 'tipm'
    m.style.cssText = 'display:inline-flex;gap:6px;margin-left:8px;align-items:center'
    m.innerHTML = [0.01, 0.05, 0.1].map((a) => `<a class="u" href="#" data-a="${a}">${a}</a>`).join('') + '<span class="dim" style="font-size:11px">WORGL</span>'
    btn.after(m)
    m.querySelectorAll('a').forEach((x) => (x.onclick = async (ev) => { ev.preventDefault(); m.remove(); try { await tip(to, label, Number(x.dataset.a)) } catch (err) { toast(err.message) } }))
  }
}

/** "request a payment" box: makes a link + QR for your own wallet/name */
export function requestBox(el, me) {
  el.innerHTML = `<div class="box"><div class="bh"><span>get paid</span><span class="dim">link + QR</span></div><div class="bb">
    <input class="input" id="rq-amt" inputmode="decimal" placeholder="amount in WORGL (optional)" style="width:100%;margin-bottom:10px">
    <input class="input" id="rq-note" maxlength="80" placeholder="what for (optional)" style="width:100%;margin-bottom:10px">
    <label style="display:flex;gap:8px;align-items:center;font-size:12.5px;color:var(--ink2);margin-bottom:12px"><input type="checkbox" id="rq-sol"> receive plain SOL (payer's WORGL is cashed out for you)</label>
    <button class="btn" id="rq-go" style="width:100%">make payment link</button>
    <div id="rq-out" style="margin-top:12px"></div></div></div>`
  $('#rq-go', el).onclick = () => {
    const to = me.name || me.wallet, amount = $('#rq-amt', el).value.replace(',', '.').trim(), note = $('#rq-note', el).value.trim(), settle = $('#rq-sol', el).checked ? 'sol' : ''
    const link = payUrl(to, { amount, note, settle })
    $('#rq-out', el).innerHTML = `<div style="display:flex;gap:8px"><input class="input" readonly value="${esc(link)}" style="flex:1;min-width:0;font-size:12px"><button class="btn ghost" id="rq-cp">copy</button></div>
      <div class="dim" style="font-size:11.5px;margin-top:8px">Share it anywhere, or open it to show a QR code people can scan with Phantom.</div>
      <a class="u" href="${esc(link)}" target="_blank" rel="noopener" style="font-size:12.5px;display:inline-block;margin-top:6px">open payment page →</a>`
    $('#rq-cp', el).onclick = () => { navigator.clipboard.writeText(link); toast('Link copied') }
  }
}
