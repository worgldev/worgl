import { $, chrome, api, wallet, onWallet, signIn, signedIn, esc, toast, pixAvatar, nameTag, short, ago, fmt } from './common.js'
import { sendBox } from './send.js'
import { requestBox } from './paylink.js'
chrome('profile')

const sec = (t, x = '') => `<div class="sh"><h2>${t}</h2><span class="rule"></span>${x ? `<span class="x">${x}</span>` : ''}</div>`
const key = decodeURIComponent((location.pathname.match(/^\/u\/([^/]+)/) || [])[1] || '')
const sol = (v, d = 4) => fmt(Number(v) / 1e9, d)
let U = null

async function load() {
  try { U = await api(`/u/${encodeURIComponent(key)}`) } catch (e) {
    $('#app').innerHTML = `<section class="hero"><div class="wrap"><h1>No such profile.</h1><p class="sub">Nobody here goes by ${esc(key)} yet. <a class="u" href="/chat">Go to the chat</a>.</p></div></section>`
    return
  }
  render()
}

function render() {
  const u = U, mine = wallet() && wallet() === u.wallet
  document.title = `${u.team ? 'worgl' : u.name || short(u.wallet)} · worgl`
  $('#app').innerHTML = `<section class="hero" style="padding-bottom:30px"><div class="wrap">
  <div style="display:flex;gap:24px;align-items:center;flex-wrap:wrap">
    <div style="border:1px solid var(--line2)">${pixAvatar(u.wallet, 96)}</div>
    <div style="min-width:0">
      <div style="font-size:clamp(28px,4.4vw,48px);letter-spacing:-.04em;line-height:1.1">${nameTag(u, u.wallet, { link: false })}</div>
      <div class="dim" style="font-size:12.5px;margin-top:8px"><a class="u" href="https://solscan.io/account/${u.wallet}" target="_blank" rel="noopener">${short(u.wallet)}</a>${u.stats.threads || u.stats.chat || u.name ? ` · here since ${new Date(u.since * 1000).toISOString().slice(0, 10)}` : ''}</div>
      ${u.bio ? `<p class="sub" style="margin:14px 0 0">${esc(u.bio)}</p>` : ''}
    </div>
  </div>
</div></section>
<section class="sec" style="padding-top:0"><div class="wrap">
  <div class="stats" style="grid-template-columns:repeat(auto-fit,minmax(150px,1fr))">
    <div><div class="k">holder payouts</div><div class="v">${sol(u.stats.holderPaid)} SOL</div></div>
    <div><div class="k">forum earnings</div><div class="v">${sol(u.stats.forumEarned)} SOL</div></div>
    <div><div class="k">threads</div><div class="v">${u.stats.threads}</div></div>
    <div><div class="k">replies</div><div class="v">${u.stats.replies}</div></div>
    <div><div class="k">readers</div><div class="v">${u.stats.readers}</div></div>
    <div><div class="k">chat messages</div><div class="v">${u.stats.chat}</div></div>
  </div>
</div></section>
<section class="sec"><div class="wrap"><div class="cols w">
  <div style="min-width:0">
    ${sec('threads', `${u.threads.length}`)}
    <div class="tw"><table class="t">
      <tr><th>topic</th><th class="r">replies</th><th class="r">views</th><th class="r hide">when</th></tr>
      ${u.threads.length ? u.threads.map((t) => `<tr class="click" onclick="location.href='/f/${t.id}'"><td><b>${esc(t.title)}</b></td><td class="r">${t.replies}</td><td class="r">${t.views}</td><td class="r hide dim">${ago(Date.now() / 1000 - t.t)} ago</td></tr>`).join('') : '<tr><td colspan="4" class="empty">no threads yet</td></tr>'}
    </table></div>
  </div>
  <div style="display:flex;flex-direction:column;gap:18px;min-width:0">
    ${mine ? `<div class="box"><div class="bh"><span>edit profile</span></div><div class="bb">
      <input class="input" id="nm" maxlength="20" placeholder="name (3-20 letters, numbers, _)" value="${esc(u.name || '')}" style="width:100%;margin-bottom:10px">
      <textarea class="input" id="bio" maxlength="280" rows="3" placeholder="a line about you" style="width:100%;margin-bottom:10px;resize:vertical">${esc(u.bio || '')}</textarea>
      <button class="btn" id="sv" style="width:100%">save</button></div></div><div id="req"></div>` : '<div id="send"></div>'}
  </div>
</div></div></section>`
  if (mine) requestBox($('#req'), u)
  if (mine) $('#sv').onclick = async () => {
    try {
      if (!signedIn()) await signIn()
      const p = await api('/profile', { name: $('#nm').value.trim(), bio: $('#bio').value.trim() })
      toast('Saved')
      if (p.name && key !== p.name) history.replaceState(null, '', `/u/${p.name}`)
      load()
    } catch (e) { toast(e.message) }
  }
  else sendBox($('#send'), { to: u.wallet, toLabel: u.team ? 'worgl' : u.name || short(u.wallet) })
}

onWallet(() => { if (U) render() })
load()
