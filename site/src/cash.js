import { $, chrome, api, act, wallet, connect, onWallet, esc, toast, short } from './common.js'
import { qrSvg } from './paylink.js'
import { Keypair, VersionedTransaction } from '@solana/web3.js'
import bs58 from 'bs58'
chrome('cash')

const STORE = 'worgl-cash-notes'
const mine = () => { try { return JSON.parse(localStorage.getItem(STORE) || '[]') } catch { return [] } }
const save = (l) => localStorage.setItem(STORE, JSON.stringify(l))
const w = (lam, d = 4) => (Number(lam) / 1e9).toFixed(d).replace(/0+$/, '').replace(/\.$/, '')
const b64 = (u8) => btoa(String.fromCharCode(...u8))
const unb64 = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0))
const link = (n) => `${location.origin}/cash#${n.secret}`
const serial = (pub) => pub.slice(0, 4).toUpperCase() + ' ' + pub.slice(4, 8).toUpperCase()

function noteHtml(n) {
  return `<div class="note" style="border:1px solid var(--line2);background:#0d0c0a;padding:22px;display:grid;grid-template-columns:1fr 150px;gap:18px;max-width:560px;position:relative">
  <div><div class="dim" style="font-size:10.5px;letter-spacing:.14em">WORGL CASH  /  BEARER NOTE</div>
    <div style="font-size:52px;font-weight:700;letter-spacing:-.04em;line-height:1;margin:16px 0 6px">${esc(w(n.amount))} <span class="btc">WORGL</span></div>
    <div class="dim" style="font-size:11.5px;line-height:1.6">Whoever scans this owns it.<br>Backed 1:1 by SOL. Melts about 1% a month until claimed.</div>
    <div class="dim" style="font-size:10.5px;margin-top:14px;letter-spacing:.1em">No. ${serial(n.pub)}  /  worgl.fun/cash</div></div>
  <div style="background:#fff;padding:8px;align-self:center">${qrSvg(link(n))}</div></div>`
}

// ---------------------------------------------------------------- claim view (/cash#<secret>)
async function claimView(secret) {
  let kp
  try { kp = Keypair.fromSecretKey(bs58.decode(secret)) } catch { return ($('#app').innerHTML = hero('This note link is broken.', 'Check that the whole link was copied.')) }
  const pub = kp.publicKey.toBase58()
  const st = await api(`/cash/${pub}`).catch(() => null)
  if (!st) return ($('#app').innerHTML = hero('Could not read this note.', 'Try again in a moment.'))
  if (st.empty) return ($('#app').innerHTML = hero('This note was already claimed.', `No. ${serial(pub)}. Cash can only be spent once.`))
  $('#app').innerHTML = `<section class="hero" style="padding-bottom:26px"><div class="wrap">
  <div class="kick"><span class="btc">worgl cash</span>No. ${serial(pub)}</div>
  <h1 style="font-size:clamp(46px,8vw,96px)">${esc(w(st.value))} <span class="btc">WORGL</span></h1>
  <p class="sub">Someone handed you cash. Claim it to your wallet. The note pays its own fee, so an empty wallet works.</p></div></section>
<section class="sec" style="padding-top:0"><div class="wrap"><div class="box" style="max-width:620px"><div class="bh"><span>claim</span><span class="dim">≈ ${esc(w(st.value))} SOL</span></div><div class="bb">
  <label class="dim" style="font-size:11px;text-transform:uppercase;letter-spacing:.08em">your wallet address</label>
  <div style="display:flex;gap:8px;margin:6px 0 12px"><input class="input" id="to" style="flex:1" placeholder="paste a Solana address" value="${wallet() || ''}"><button class="btn ghost sm" id="cw">use connected</button></div>
  <label style="display:flex;gap:8px;align-items:center;font-size:13px;margin-bottom:14px"><input type="checkbox" id="sol"> receive plain SOL instead of WORGL</label>
  <button class="btn" id="go" style="width:100%">claim ${esc(w(st.value))} WORGL</button>
  <div class="dim" id="msg" style="font-size:12.5px;margin-top:12px;min-height:1em"></div></div></div></div></section>`
  $('#cw').onclick = async () => { try { if (!wallet()) await connect(); $('#to').value = wallet() } catch (e) { $('#msg').textContent = e.message } }
  $('#go').onclick = async () => {
    const msg = $('#msg'), btn = $('#go'); btn.disabled = true
    try {
      msg.textContent = 'Preparing…'
      const b = await api('/cash/claim', { note: pub, to: $('#to').value.trim(), settle: $('#sol').checked ? 'sol' : '' })
      const t = VersionedTransaction.deserialize(unb64(b.tx)); t.sign([kp])
      msg.textContent = 'Sending…'
      const r = await api('/tx/send', { tx: b64(t.serialize()), lvbh: b.lvbh })
      if (r.state !== 'landed') throw new Error(`The transaction ${r.state}. Nothing changed, try again.`)
      $('#app').querySelector('.sec .wrap').innerHTML = `<div class="box" style="max-width:620px"><div class="bb" style="text-align:center;padding:40px 20px"><div class="btc" style="font-size:44px;letter-spacing:-.04em">Claimed ✓</div><div class="dim" style="margin-top:12px;font-size:13px">${esc(w(b.value))} ${$('#sol').checked ? 'SOL' : 'WORGL'} is in your wallet. <a class="u" href="https://solscan.io/tx/${r.sig}" target="_blank" rel="noopener">view the transaction</a></div><div style="margin-top:18px"><a class="u" href="/cash">make your own cash</a></div></div></div>`
      toast('Claimed')
    } catch (e) { msg.textContent = e.message; btn.disabled = false }
  }
}
const hero = (h, s) => `<section class="hero"><div class="wrap"><div class="kick"><span class="btc">worgl cash</span></div><h1>${esc(h)}</h1><p class="sub">${esc(s)} <a class="u" href="/cash">Make cash</a>.</p></div></section>`

// ---------------------------------------------------------------- maker view (/cash)
function makerView() {
  $('#app').innerHTML = `<section class="hero" style="padding-bottom:26px"><div class="wrap">
  <div class="kick"><span class="btc">worgl cash</span>electronic cash you can hold in your hand</div>
  <h1>Print money.<br><span class="btc">Hand it to anyone.</span></h1>
  <p class="sub">A worgl note is real WORGL locked to a QR code. Print it, write it on a card, send it in a DM. Whoever scans it claims it to their wallet, even an empty one. Once claimed, the note is spent.</p></div></section>
<section class="sec" style="padding-top:0"><div class="wrap"><div class="cols">
  <div class="box"><div class="bh"><span>make a note</span><span class="dim">from your WORGL</span></div><div class="bb">
    <label class="dim" style="font-size:11px;text-transform:uppercase;letter-spacing:.08em">amount in WORGL (1 WORGL ≈ 1 SOL)</label>
    <input class="input" id="amt" inputmode="decimal" placeholder="0.05" style="width:100%;margin:6px 0 10px;font-size:22px">
    <div style="display:flex;gap:6px;margin-bottom:14px">${['0.01', '0.05', '0.1', '0.5'].map((a) => `<button class="btn ghost sm pre" data-a="${a}">${a}</button>`).join('')}</div>
    <button class="btn" id="mk" style="width:100%">make note</button>
    <div class="dim" id="msg" style="font-size:12.5px;margin-top:12px;min-height:1em"></div>
    <div class="dim" style="font-size:12px;line-height:1.7;margin-top:10px">The note also carries about 0.0008 SOL so it can pay its own claim fee. That goes to whoever claims it. Notes are saved in this browser until you clear them.</div>
  </div></div>
  <div class="box"><div class="bh"><span>how it works</span></div><div class="bb" style="font-size:13px;line-height:1.8">
    <div><span class="btc">01</span>  your browser makes a fresh key. The key never leaves it.</div>
    <div><span class="btc">02</span>  you send WORGL to that key, in one transaction.</div>
    <div><span class="btc">03</span>  the key becomes a QR code: the note.</div>
    <div><span class="btc">04</span>  anyone who scans it claims the WORGL, or plain SOL.</div>
    <div class="dim" style="margin-top:12px">Treat a note like a banknote: anyone who sees the QR can spend it. Lost it? Claim it back yourself from the list below.</div>
  </div></div>
</div>
<div id="list" style="margin-top:34px"></div></div></section>`
  document.querySelectorAll('.pre').forEach((b) => (b.onclick = () => ($('#amt').value = b.dataset.a)))
  $('#mk').onclick = make
  renderList()
}

async function make() {
  const msg = $('#msg'), btn = $('#mk')
  const a = Number($('#amt').value.replace(',', '.'))
  if (!(a >= 0.001)) return (msg.textContent = 'minimum 0.001 WORGL')
  btn.disabled = true
  try {
    if (!wallet()) await connect()
    const kp = Keypair.generate()
    const n = { pub: kp.publicKey.toBase58(), secret: bs58.encode(kp.secretKey), amount: String(Math.round(a * 1e9)), t: Date.now(), from: wallet(), funded: false }
    const list = mine(); list.unshift(n); save(list) // saved before funding, so a closed tab never loses money
    await act({ wallet: wallet(), note: n.pub, amount: n.amount }, (s) => (msg.textContent = s), '/cash/fund')
    const l2 = mine(); const x = l2.find((y) => y.pub === n.pub); if (x) x.funded = true; save(l2)
    msg.textContent = ''; toast('Note made')
    renderList(n.pub)
  } catch (e) {
    msg.textContent = e.message // the note stays in the list: if the transaction did land after all, its key is still here
    renderList()
  } finally { btn.disabled = false }
}

async function renderList(focus) {
  const el = $('#list'); if (!el) return
  const l = mine()
  if (!l.length) return (el.innerHTML = '')
  el.innerHTML = `<div class="dim" style="font-size:11px;letter-spacing:.12em;text-transform:uppercase;margin-bottom:14px">your notes</div>` +
    l.map((n) => `<div class="nrow" data-p="${n.pub}" style="display:grid;grid-template-columns:minmax(0,560px) 1fr;gap:22px;align-items:center;margin-bottom:22px">${noteHtml(n)}
    <div style="font-size:12.5px;line-height:2"><div class="st dim">checking…</div>
    <a class="u cp" href="#">copy link</a><br><a class="u pr" href="#">print</a><br><a class="u" href="/cash#${n.secret}">claim it back</a><br><a class="u rm dim" href="#">remove from list</a></div></div>`).join('')
  el.querySelectorAll('.nrow').forEach(async (row) => {
    const n = l.find((x) => x.pub === row.dataset.p)
    row.querySelector('.cp').onclick = (e) => { e.preventDefault(); navigator.clipboard.writeText(link(n)); toast('Link copied') }
    row.querySelector('.pr').onclick = (e) => { e.preventDefault(); printNote(n) }
    row.querySelector('.rm').onclick = (e) => { e.preventDefault(); if (row.querySelector('.st').dataset.live === '1' && !confirm('This note still holds money. Remove it from this list? Keep the link somewhere first.')) return; save(mine().filter((x) => x.pub !== n.pub)); renderList() }
    const st = await api(`/cash/${n.pub}`).catch(() => null)
    const s = row.querySelector('.st')
    if (!st) s.textContent = 'status unknown'
    else if (st.empty) s.innerHTML = !n.funded ? 'not funded' : '<b>spent</b>'
    else { s.innerHTML = `<span class="btc">live: ${w(st.value)} WORGL</span>`; s.dataset.live = '1' }
    if (focus === n.pub) row.scrollIntoView({ behavior: 'smooth', block: 'center' })
  })
}

function printNote(n) {
  const win = window.open('', '_blank')
  win.document.write(`<!doctype html><html><head><title>worgl cash ${serial(n.pub)}</title><style>body{margin:40px;font-family:ui-monospace,Menlo,monospace;color:#111}.n{border:2px solid #111;padding:26px;display:grid;grid-template-columns:1fr 190px;gap:22px;width:620px}.k{font-size:11px;letter-spacing:.14em;color:#555}.a{font-size:60px;font-weight:700;letter-spacing:-.04em;margin:16px 0 8px}.s{font-size:12px;color:#444;line-height:1.6}</style></head><body>
  <div class="n"><div><div class="k">WORGL CASH / BEARER NOTE</div><div class="a">${esc(w(n.amount))} WORGL</div><div class="s">Scan with your phone camera to claim.<br>Whoever scans this owns it. Backed 1:1 by SOL.<br>Melts about 1% a month until claimed.</div><div class="k" style="margin-top:16px">No. ${serial(n.pub)} / worgl.fun/cash</div></div><div>${qrSvg(link(n))}</div></div>
  <script>setTimeout(()=>print(),300)<\/script></body></html>`)
  win.document.close()
}

onWallet(() => {})
const secret = location.hash.slice(1)
if (secret) claimView(secret)
else makerView()
addEventListener('hashchange', () => location.reload())
