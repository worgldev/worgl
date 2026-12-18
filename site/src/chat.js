import { $, chrome, api, wallet, onWallet, signIn, signedIn, signTx, esc, toast, pixAvatar, nameTag } from './common.js'
import { sendBox } from './send.js'
import { requestBox, tipMenu } from './paylink.js'
chrome('chat')

const sec = (t, x = '') => `<div class="sh"><h2>${t}</h2><span class="rule"></span>${x ? `<span class="x">${x}</span>` : ''}</div>`
const hm = (t) => new Date(t * 1000).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
const linkify = (h) => h.replace(/\b((?:https?:\/\/)?(?:worgl\.fun|solscan\.io|github\.com|pump\.fun|x\.com)(?:\/[^\s<]*)?)/g, (m) => `<a class="u" href="${m.startsWith('http') ? m : 'https://' + m}" target="_blank" rel="noopener nofollow">${m}</a>`)
const P = {}
let last = 0, me = null, stick = true, D = {}
const wv = (lam) => (Number(lam) / 1e9).toFixed(4).replace(/0+$/, '').replace(/\.$/, '')

$('#app').innerHTML = `<section class="hero" style="padding-bottom:26px"><div class="wrap">
  <div class="kick"><span class="btc">live</span>the worgl town square</div>
  <h1>Talk. <span class="btc">Pay. Move.</span></h1>
  <p class="sub">One room for everyone holding, building and spending worgl. Sign in once with your wallet: no transaction, no fee, no signing every message.</p>
</div></section>
<section class="sec" style="padding-top:0"><div class="wrap">
  <div class="cw">
    <div class="box" style="display:flex;flex-direction:column;min-width:0">
      <div class="bh"><span>town square</span><span id="on" style="color:var(--ink2)"></span></div>
      <div id="log" style="height:min(62vh,620px);overflow-y:auto;padding:6px 0"></div>
      <div style="border-top:1px solid var(--line2);padding:12px;display:flex;gap:10px" id="compose"></div>
    </div>
    <div style="display:flex;flex-direction:column;gap:18px;min-width:0">
      <div class="box"><div class="bh"><span>you</span></div><div class="bb" id="you"></div></div>
      <div class="box"><div class="bh"><span>make a drop</span><span class="dim">first come, first served</span></div><div class="bb" id="dropbox"></div></div>
      <div id="send"></div>
      <div id="req"></div>
      <div class="box"><div class="bh"><span>online now</span></div><div class="bb" id="online" style="font-size:13px;line-height:2"></div></div>
    </div>
  </div>
</div></section>
<style>.cw{display:grid;grid-template-columns:1fr 340px;gap:22px}@media(max-width:860px){.cw{grid-template-columns:1fr}}
.m{display:flex;gap:11px;padding:7px 14px}.m:hover{background:rgba(255,255,255,.02)}.m .tx{color:var(--ink2);font-size:13.5px;line-height:1.6;white-space:pre-wrap;overflow-wrap:anywhere}
.m .hd{font-size:12.5px;display:flex;gap:8px;align-items:baseline;flex-wrap:wrap}.m .tm{color:var(--mute);font-size:11px}
.m.c{padding-top:0}.m.c .av{visibility:hidden;height:0}
.wdrop{border:1px solid var(--btc,#f7931a);background:rgba(247,147,26,.06);padding:12px 14px;margin-top:4px;max-width:440px}.wdrop.wover{border-color:var(--line2);background:none;opacity:.7}
.wdrop .wbig{font-size:22px;font-weight:700;letter-spacing:-.03em}.wdrop .wbar{height:4px;background:var(--line2);margin:10px 0}.wdrop .wbar i{display:block;height:100%;background:var(--btc,#f7931a)}</style>`

sendBox($('#send'))

function renderCompose() {
  const c = $('#compose')
  if (!wallet() || !signedIn()) {
    c.innerHTML = `<button class="btn" id="si" style="width:100%">${wallet() ? 'sign in to chat' : 'connect wallet to chat'}</button>`
    $('#si').onclick = async () => { try { await signIn(); renderCompose(); loadMe() } catch (e) { toast(e.message) } }
    return
  }
  c.innerHTML = `<textarea class="input" id="msg" rows="1" maxlength="500" placeholder="say something…" style="flex:1;resize:none;min-height:42px"></textarea><button class="btn" id="go">send</button>`
  const ta = $('#msg')
  ta.onkeydown = (e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); post() } }
  $('#go').onclick = post
}
async function post() {
  const ta = $('#msg'), text = ta.value.trim()
  if (!text) return
  ta.disabled = true
  try { const r = await api('/chat', { text }); Object.assign(P, r.people); ta.value = ''; stick = true; await poll() }
  catch (e) { toast(e.message); if (/sign in/.test(e.message)) renderCompose() }
  ta.disabled = false; ta.focus()
}

async function loadMe() {
  const y = $('#you')
  if (!wallet()) { y.innerHTML = '<span class="dim" style="font-size:13px">connect a wallet to chat, set your name and send WORGL.</span>'; return }
  if (!signedIn()) { y.innerHTML = `<div style="display:flex;gap:12px;align-items:center">${pixAvatar(wallet(), 38)}<span class="dim" style="font-size:13px">sign in once to chat and set your name.</span></div>`; return }
  me = await api('/me').catch(() => null)
  if (!me) return
  requestBox($('#req'), me)
  y.innerHTML = `<div style="display:flex;gap:12px;align-items:center;margin-bottom:12px">${pixAvatar(me.wallet, 38)}<div style="font-size:13.5px">${nameTag(me, me.wallet)}<div class="dim" style="font-size:11.5px;margin-top:3px"><a class="u" href="/u/${me.name || me.wallet}">your profile</a></div></div></div>
    <div style="display:flex;gap:8px"><input class="input" id="nm" maxlength="20" placeholder="pick a name" value="${esc(me.name || '')}" style="flex:1;min-width:0"><button class="btn ghost" id="sv">save</button></div>
    ${me.holder ? '' : '<div class="dim" style="font-size:11.5px;margin-top:10px;line-height:1.6">Hold $10+ of $WORGL for the holder badge and double forum rewards.</div>'}`
  $('#sv').onclick = async () => { try { me = await api('/profile', { name: $('#nm').value.trim(), bio: me.bio || '' }); toast('Saved'); P[me.wallet] = me; loadMe(); redraw() } catch (e) { toast(e.message) } }
}

let msgs = []
function dropCard(id) {
  const d = D[id]; if (!d) return '<div class="tx dim">a drop</div>'
  const n = d.claims.length, over = d.state !== 'live', mine = d.claims.some((c) => c.w === wallet())
  const got = d.claims.find((c) => c.w === wallet())
  return `<div class="wdrop${over ? ' wover' : ''}"><div class="dim" style="font-size:10.5px;letter-spacing:.12em">WORGL DROP${d.holdersOnly ? '  /  $WORGL HOLDERS ONLY' : ''}</div>
    <div class="wbig" style="margin-top:6px">${wv(d.amount)} <span class="btc">WORGL</span> <span class="dim" style="font-size:13px;font-weight:400">for ${d.count} ${d.count === 1 ? 'person' : 'people'}</span></div>
    <div class="wbar"><i style="width:${Math.round((n / d.count) * 100)}%"></i></div>
    <div style="display:flex;justify-content:space-between;align-items:center;gap:10px;font-size:12px"><span class="dim">${n}/${d.count} grabbed${d.claims.length ? ': ' + d.claims.slice(-3).map((c) => esc(P[c.w]?.name || c.w.slice(0, 4))).join(', ') : ''}</span>
    ${got ? `<span class="btc">you got ${wv(got.v)}</span>` : over ? '<span class="dim">over</span>' : d.creator === wallet() ? `<a class="u dend" href="#" data-id="${d.id}">end + refund</a>` : `<button class="btn sm dgrab" data-id="${d.id}">grab</button>`}</div></div>`
}
function redraw() {
  const log = $('#log')
  if (!msgs.length) { log.innerHTML = '<div class="empty" style="padding:30px 16px">no messages yet. say gm.</div>'; return }
  log.innerHTML = msgs.map((m, i) => {
    const p = P[m.wallet], prev = msgs[i - 1], cont = prev && prev.wallet === m.wallet && m.t - prev.t < 180
    return `<div class="m${cont ? ' c' : ''}"><div class="av" style="flex:none">${pixAvatar(m.wallet, 30)}</div><div style="min-width:0">${cont ? '' : `<div class="hd">${nameTag(p, m.wallet)}<span class="tm">${hm(m.t)}</span>${m.wallet !== wallet() && !P[m.wallet]?.agent ? `<a class="u tipb" href="#" data-w="${m.wallet}" style="font-size:11px">tip</a>` : ''}</div>`}${m.drop ? dropCard(m.drop) : `<div class="tx">${linkify(esc(m.text))}</div>`}</div></div>`
  }).join('')
  log.querySelectorAll('.tipb').forEach((b) => tipMenu(b, b.dataset.w, P[b.dataset.w]?.name || b.dataset.w.slice(0, 4)))
  log.querySelectorAll('.dgrab').forEach((b) => (b.onclick = () => grab(b)))
  log.querySelectorAll('.dend').forEach((b) => (b.onclick = async (e) => { e.preventDefault(); if (!confirm('End this drop and take back what is left?')) return; try { const r = await api('/drop/end', { id: b.dataset.id }); D[r.drop.id] = r.drop; redraw(); toast('Refunded') } catch (x) { toast(x.message) } }))
  if (stick) log.scrollTop = log.scrollHeight
}
async function grab(b) {
  if (!wallet() || !signedIn()) { try { await signIn(); renderCompose(); loadMe() } catch (e) { return toast(e.message) } }
  b.disabled = true; b.textContent = 'grabbing…'
  try { const r = await api('/drop/claim', { id: b.dataset.id }); D[r.drop.id] = r.drop; toast(`You grabbed ${wv(r.value)} WORGL`); redraw() }
  catch (e) { toast(e.message); b.disabled = false; b.textContent = 'grab' }
}
function dropBox() {
  const el = $('#dropbox')
  el.innerHTML = `<div style="display:grid;grid-template-columns:1fr 1fr;gap:8px"><input class="input" id="da" inputmode="decimal" placeholder="total WORGL"><input class="input" id="dn" inputmode="numeric" placeholder="people" value="10"></div>
  <label style="display:flex;gap:8px;align-items:center;font-size:12.5px;margin:10px 0"><input type="checkbox" id="dh"> $WORGL holders only</label>
  <button class="btn" id="dgo" style="width:100%">drop it in the chat</button><div class="dim" id="dmsg" style="font-size:12px;margin-top:8px;min-height:1em"></div>
  <div class="dim" style="font-size:11.5px;line-height:1.6">Everyone who grabs gets an equal share. End it any time to take back what is left.</div>`
  $('#dgo').onclick = async () => {
    const m = $('#dmsg'), btn = $('#dgo')
    try {
      if (!wallet() || !signedIn()) { await signIn(); renderCompose(); loadMe() }
      const a = Number($('#da').value.replace(',', '.')), n = Math.floor(Number($('#dn').value))
      if (!(a > 0) || !(n >= 1)) throw new Error('enter an amount and how many people')
      btn.disabled = true; m.textContent = 'Preparing…'
      const b = await api('/drop/create', { amount: String(Math.round(a * 1e9)), count: n, holdersOnly: $('#dh').checked })
      m.textContent = 'Confirm in your wallet'
      const tx = await signTx(b.tx)
      m.textContent = 'Sending…'
      const r = await api('/tx/send', { tx, lvbh: b.lvbh })
      if (r.state !== 'landed') throw new Error(`The transaction ${r.state}. Nothing was sent.`)
      for (let i = 0; i < 6; i++) { try { await api('/drop/confirm', { id: b.id }); break } catch (e) { if (i === 5) throw e; await new Promise((x) => setTimeout(x, 2500)) } }
      m.textContent = ''; $('#da').value = ''; stick = true; toast('Dropped'); await poll()
    } catch (e) { m.textContent = e.message }
    btn.disabled = false
  }
}
dropBox()
async function poll() {
  try {
    const r = await api(`/chat${last ? `?after=${last}` : ''}`)
    Object.assign(P, r.people)
    const dj = JSON.stringify(r.drops || {}), changed = dj !== JSON.stringify(Object.fromEntries(Object.keys(r.drops || {}).map((k) => [k, D[k]])))
    Object.assign(D, r.drops || {})
    if (r.msgs.length) { msgs = [...msgs, ...r.msgs].slice(-400); last = msgs[msgs.length - 1].id; redraw() } else if (!msgs.length || changed) redraw()
    $('#on').textContent = `${r.online.length} online`
    $('#online').innerHTML = r.online.length ? r.online.map((w) => `<div style="display:flex;gap:9px;align-items:center">${pixAvatar(w, 20)}<span>${nameTag(P[w], w)}</span></div>`).join('') : '<span class="dim">nobody signed in right now</span>'
  } catch {}
}
setTimeout(() => { const log = $('#log'); log.onscroll = () => { stick = log.scrollHeight - log.scrollTop - log.clientHeight < 40 } }, 0)

onWallet(() => { renderCompose(); loadMe() })
poll(); setInterval(poll, 3000)
setInterval(() => { if (wallet() && signedIn()) api('/chat/ping', {}).catch(() => {}) }, 30_000)
if (wallet() && signedIn()) api('/chat/ping', {}).catch(() => {})
