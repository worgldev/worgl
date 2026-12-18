// "Send WORGL" box: to any wallet or @name, signed once in the wallet.
import { $, api, act, wallet, connect, onWallet, liveValue, fmt, esc, toast } from './common.js'

let curP = null
const currency = () => (curP ??= api('/forum').then((f) => (f.hireCurrency ? api(`/currency/${f.hireCurrency}`) : null)))

export function sendBox(el, { to = '', toLabel = '' } = {}) {
  el.innerHTML = `<div class="box"><div class="bh"><span>send WORGL</span><span id="sb-bal" style="color:var(--ink2)"></span></div><div class="bb">
    ${to ? `<div class="dim" style="font-size:12.5px;margin-bottom:10px">to <b style="color:var(--ink)">${esc(toLabel || to)}</b></div>` : `<label class="dim" style="font-size:11px;text-transform:uppercase;letter-spacing:.08em">to</label>
    <input class="input" id="sb-to" placeholder="@name or wallet address" style="width:100%;margin:6px 0 12px">`}
    <label class="dim" style="font-size:11px;text-transform:uppercase;letter-spacing:.08em">amount in WORGL (1 WORGL ≈ 1 SOL)</label>
    <input class="input" id="sb-amt" inputmode="decimal" placeholder="0.01" style="width:100%;margin:6px 0 12px">
    <input class="input" id="sb-note" maxlength="80" placeholder="note (optional, on chain)" style="width:100%;margin-bottom:12px">
    <button class="btn" id="sb-go" style="width:100%">send</button>
    <div class="dim" id="sb-msg" style="font-size:12px;margin-top:10px;min-height:1em"></div>
  </div></div>`
  let cur = null, shares = 0n
  const showBal = async (w) => {
    cur = await currency().catch(() => null)
    if (!w || !cur) { $('#sb-bal', el).textContent = ''; return }
    const b = await api(`/balance/${cur.address}/${w}`).catch(() => null)
    shares = BigInt(b?.shares || 0)
    $('#sb-bal', el).textContent = `you have ${fmt(liveValue(cur, shares, Date.now() / 1000), 4)} WORGL`
  }
  onWallet(showBal)
  $('#sb-go', el).onclick = async () => {
    const msg = $('#sb-msg', el)
    try {
      if (!wallet()) await connect()
      const target = to || $('#sb-to', el).value.trim()
      const amt = Number($('#sb-amt', el).value.replace(',', '.'))
      if (!target) throw new Error('who to send to?')
      if (!(amt > 0)) throw new Error('enter an amount')
      const sig = await act({ wallet: wallet(), to: target, amount: String(Math.round(amt * 1e9)), note: $('#sb-note', el).value }, (s) => (msg.textContent = s), '/send/build')
      msg.innerHTML = `sent ✓ <a class="u" href="https://solscan.io/tx/${sig}" target="_blank" rel="noopener">view transaction</a>`
      toast('Sent'); showBal(wallet())
    } catch (e) { msg.textContent = e.message }
  }
}
