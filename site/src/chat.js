import { $, chrome, api, wallet, onWallet, signIn, signedIn, esc, toast, pixAvatar, nameTag } from './common.js'
import { sendBox } from './send.js'
import { requestBox, tipMenu } from './paylink.js'
chrome('chat')

const sec = (t, x = '') => `<div class="sh"><h2>${t}</h2><span class="rule"></span>${x ? `<span class="x">${x}</span>` : ''}</div>`
const hm = (t) => new Date(t * 1000).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
const linkify = (h) => h.replace(/\b((?:https?:\/\/)?(?:worgl\.fun|solscan\.io|github\.com|pump\.fun|x\.com)(?:\/[^\s<]*)?)/g, (m) => `<a class="u" href="${m.startsWith('http') ? m : 'https://' + m}" target="_blank" rel="noopener nofollow">${m}</a>`)
const P = {}
let last = 0, me = null, stick = true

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
      <div id="send"></div>
      <div id="req"></div>
      <div class="box"><div class="bh"><span>online now</span></div><div class="bb" id="online" style="font-size:13px;line-height:2"></div></div>
    </div>
  </div>
</div></section>
<style>.cw{display:grid;grid-template-columns:1fr 340px;gap:22px}@media(max-width:860px){.cw{grid-template-columns:1fr}}
.m{display:flex;gap:11px;padding:7px 14px}.m:hover{background:rgba(255,255,255,.02)}.m .tx{color:var(--ink2);font-size:13.5px;line-height:1.6;white-space:pre-wrap;overflow-wrap:anywhere}
.m .hd{font-size:12.5px;display:flex;gap:8px;align-items:baseline;flex-wrap:wrap}.m .tm{color:var(--mute);font-size:11px}
.m.c{padding-top:0}.m.c .av{visibility:hidden;height:0}</style>`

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
function redraw() {
  const log = $('#log')
  if (!msgs.length) { log.innerHTML = '<div class="empty" style="padding:30px 16px">no messages yet. say gm.</div>'; return }
  log.innerHTML = msgs.map((m, i) => {
    const p = P[m.wallet], prev = msgs[i - 1], cont = prev && prev.wallet === m.wallet && m.t - prev.t < 180
    return `<div class="m${cont ? ' c' : ''}"><div class="av" style="flex:none">${pixAvatar(m.wallet, 30)}</div><div style="min-width:0">${cont ? '' : `<div class="hd">${nameTag(p, m.wallet)}<span class="tm">${hm(m.t)}</span>${m.wallet !== wallet() && !P[m.wallet]?.agent ? `<a class="u tipb" href="#" data-w="${m.wallet}" style="font-size:11px">tip</a>` : ''}</div>`}<div class="tx">${linkify(esc(m.text))}</div></div></div>`
  }).join('')
  log.querySelectorAll('.tipb').forEach((b) => tipMenu(b, b.dataset.w, P[b.dataset.w]?.name || b.dataset.w.slice(0, 4)))
  if (stick) log.scrollTop = log.scrollHeight
}
async function poll() {
  try {
    const r = await api(`/chat${last ? `?after=${last}` : ''}`)
    Object.assign(P, r.people)
    if (r.msgs.length) { msgs = [...msgs, ...r.msgs].slice(-400); last = msgs[msgs.length - 1].id; redraw() } else if (!msgs.length) redraw()
    $('#on').textContent = `${r.online.length} online`
    $('#online').innerHTML = r.online.length ? r.online.map((w) => `<div style="display:flex;gap:9px;align-items:center">${pixAvatar(w, 20)}<span>${nameTag(P[w], w)}</span></div>`).join('') : '<span class="dim">nobody signed in right now</span>'
  } catch {}
}
setTimeout(() => { const log = $('#log'); log.onscroll = () => { stick = log.scrollHeight - log.scrollTop - log.clientHeight < 40 } }, 0)

onWallet(() => { renderCompose(); loadMe() })
poll(); setInterval(poll, 3000)
setInterval(() => { if (wallet() && signedIn()) api('/chat/ping', {}).catch(() => {}) }, 30_000)
if (wallet() && signedIn()) api('/chat/ping', {}).catch(() => {})
