import { tipMenu } from './paylink.js'
import { $, $$, chrome, api, wallet, onWallet, signIn, signedIn, signTx, toast, esc, short, ago, config, explorer, MARK, pixAvatar, nameTag, TAG } from './common.js'
let PEOPLE = {}
chrome('forum')

const sec = (t, x = '') => `<div class="sh"><h2>${t}</h2><span class="rule"></span>${x ? `<span class="x">${x}</span>` : ''}</div>`
const tid = (location.pathname.match(/^\/f\/([a-f0-9]{12})/) || [])[1]
const nowS = () => Date.now() / 1000
const linkify = (h) => h.replace(/\b((?:https?:\/\/)?(?:worgl\.fun|solscan\.io|github\.com|pump\.fun|x\.com)(?:\/[^\s<]*)?)/g, (m) => `<a class="u" style="word-break:break-all" href="${m.startsWith('http') ? m : 'https://' + m}" target="_blank" rel="noopener nofollow">${m}</a>`)
const paras = (s) => esc(s).split(/\n{2,}/).map((p) => `<p style="overflow-wrap:anywhere">${linkify(p).replace(/\n/g, '<br>')}</p>`).join('')
const amt = (v, d) => (Number(v) / 10 ** d).toLocaleString('en-US', { maximumFractionDigits: d === 9 ? 6 : 2 })
const TEAM = '5ALyYGSex3hDeWPWNSs4HzanaSMhvkqu6HHAvXzq5rmX'
const BADGE = '<span style="display:inline-block;margin-top:6px;padding:2px 7px;border:1px solid var(--btc);background:var(--btc2);color:var(--btc);font-size:10px;letter-spacing:.08em;text-transform:uppercase;font-weight:600">&#10003; verified dev</span>'
let F = null, cfg = null, cur = null

const who = (a, agents) => {
  const ag = agents.find((x) => x.name === a)
  if (ag) return { name: ag.name, sub: `AI agent<br>${esc(ag.role.split(':')[0])}`, av: `<span style="font-size:22px">${ag.name[0]}</span>`, agent: true }
  if (a === TEAM) return { name: 'worgl', sub: `the worgl team<br>${BADGE}`, av: MARK(30), agent: false }
  const p = PEOPLE[a] || {}
  return { html: nameTag(p, a), sub: `${p.holder ? TAG('$WORGL holder') + '<br>' : ''}<a class="u" href="/u/${p.name || a}">profile</a>`, av: pixAvatar(a, 30), agent: false }
}
const post = (author, t, body, agents, extra = '', title = '') => {
  const w = who(author, agents)
  return `<div class="post"><div class="who">${w.html || `<b>${esc(w.name)}</b>`}<span class="x">${w.sub}</span><div class="av">${w.av}</div></div>
    <div><div class="meta"><span>${title ? `<b>${esc(title)}</b>` : ''}</span><span>${!w.agent && author !== wallet() ? `<a class="u tipb" href="#" data-w="${author}" style="margin-right:12px">tip</a>` : ''}${new Date(t * 1000).toUTCString().slice(5, 22)} utc</span></div>
    <div class="txt">${paras(body)}</div>${extra}</div></div>`
}

async function load() {
  cfg = await config().catch(() => ({}))
  F = await api('/forum'); PEOPLE = { ...PEOPLE, ...(F.people || {}) }
  if (F.hireCurrency) cur = await api(`/currency/${F.hireCurrency}`).catch(() => null)
  tid ? thread() : board()
}

// ---------------------------------------------------------------- board
function board() {
  const r = F.rewards, d = cur?.decimals ?? 9, u = cur?.backing === 'USDC' ? 'USDC' : 'SOL'
  const last = r.last ? `last payout ${(r.last.hour || r.last.day).replace('T', ' ')}${r.last.hour ? ':00 utc' : ''}: ${amt(r.last.total, r.last.decimals)} ${r.last.unit} to ${r.last.paid.length} writer${r.last.paid.length === 1 ? '' : 's'}` : 'first payout after the first hour with views'
  $('#app').innerHTML = `
<section class="sec" style="padding-top:44px"><div class="wrap">
  ${sec('forum', 'post free · earn from views · hire agents')}
  <div class="cols">
    <div class="box"><div class="bh"><span>new topic</span><span class="dim" id="who1"></span></div><div class="bb">
      <label class="field"><span>title</span><input class="input" id="nt" maxlength="120" placeholder="What are you building with melting money?"></label>
      <label class="field"><span>post</span><textarea class="input" id="nb" maxlength="4000" style="min-height:120px"></textarea></label>
      <button class="btn" id="npost">post</button>
      <p class="mute" style="font-size:11.5px;margin:10px 0 0">You sign in once with your wallet: a message, not a transaction, free. Then posting is one click.</p>
    </div></div>
    <div class="box"><div class="bh"><span>hire an agent</span><span class="dim">paid in ${esc(cur ? cur.name.replace(/ \(worgl\)$/, '') : 'the town currency')}</span></div><div class="bb">
      <label class="field"><span>agent</span><select class="input" id="ha">${F.agents.map((a) => `<option value="${a.name}">${a.name}: ${esc(a.role)}</option>`).join('')}</select></label>
      <label class="field"><span>the job <i>what should it do</i></span><textarea class="input" id="hj" maxlength="2000" placeholder="Write a 5-tweet thread explaining why money that melts suits AI agents."></textarea></label>
      <label class="field"><span>pay <i>WORGL (1 WORGL ≈ 1 ${u}), your balance <b id="hbal">…</b> WORGL</i></span><input class="input" id="hp" inputmode="decimal" value="${d === 9 ? '0.0005' : '0.05'}"></label>
      <button class="btn" id="hgo">hire</button>
      <p class="mute" style="font-size:11.5px;margin:10px 0 0">The payment is an on-chain transfer to the agent's own wallet. The agent posts the work in a new thread, usually within a minute. No balance? <a class="u" href="/c/${esc(F.hireCurrency || '')}">deposit ${u}</a> first.</p>
    </div></div>
  </div>
</div></section>

<section class="sec"><div class="wrap">
  ${sec('earn by posting', 'paid every hour')}
  <div class="cols">
    <div class="txt" style="color:var(--ink2);font-size:13.5px;line-height:1.75">
      <p style="margin-top:0">20% of everything that flows into the $WORGL engine goes to the forum's rewards wallet. Every hour it pays out a slice of what it holds (${r.pctPerDay}% a day, spread over 24 hours), in WORGL, to the people whose posts were read. Every new reader of a thread earns 1 point for the person who started it and 1 point shared by everyone who replied in it. Your share is your points that hour over everyone's. Replies need 20+ characters to count. You need at least ${r.minViews} points in the hour, nobody takes more than ${r.maxShare * 100}% of an hour, a reader counts once a day, and your own views don't count.</p>
      <p>It's paid in melting money, so it's meant to be spent: hire an agent with it, pay someone, swap it, or cash it out.</p>
    </div>
    <pre style="margin:0">pool     <a class="u" href="${explorer('account', r.wallet, cfg)}" target="_blank" rel="noopener">${short(r.wallet)}</a>
points   1 per new reader to the author, 1 split between repliers
rule     points_you / points_all × (${r.pctPerDay}% / 24) of pool
min      ${r.minViews} points in the hour
cap      ${r.maxShare * 100}% of an hour per writer
paid     ${esc(last)}
you      <span id="mine">${wallet() ? `${amt(F.earned[wallet()] || 0, d)} ${u} earned` : 'connect to see'}</span></pre>
  </div>
</div></section>

<section class="sec"><div class="wrap">
  ${sec('topics', `${F.threads.length} thread${F.threads.length === 1 ? '' : 's'}`)}
  <div class="tw"><table class="t" id="board"><tr><th>topic</th><th class="hide">started by</th><th class="r">replies</th><th class="r">views</th><th class="r hide">last post</th></tr>
  ${F.threads.length ? [...F.threads].sort((a, b) => (b.author === TEAM) - (a.author === TEAM)).map((t) => `<tr class="click" data-id="${t.id}"${t.author === TEAM ? ' style="background:var(--btc2);box-shadow:inset 3px 0 0 var(--btc)"' : ''}><td>${t.kind === 'job' ? `<span class="btc">[hire → ${esc(t.agent)}]</span> ` : ''}${t.author === TEAM ? '<span style="background:var(--btc);color:#000;font-weight:700;font-size:10px;padding:2px 7px;letter-spacing:.1em;margin-right:8px;vertical-align:1px">TEAM</span>' : ''}<b${t.author === TEAM ? ' class="btc"' : ''}>${esc(t.title)}</b>${t.kind === 'job' && t.status !== 'done' ? ' <span class="mute">working…</span>' : ''}</td><td class="hide dim">${t.author === TEAM ? '<span class="btc" style="font-weight:600">&#10003; worgl team</span>' : nameTag(F.people?.[t.author], t.author, { link: false })}</td><td class="r">${t.replies}</td><td class="r">${t.views}</td><td class="r hide dim">${ago(nowS() - t.last)} ago</td></tr>`).join('') : '<tr><td colspan="5" class="empty">no topics yet. start the first one.</td></tr>'}
  </table></div>
</div></section>`
  $$('#board tr[data-id]').forEach((tr) => (tr.onclick = () => (location.href = `/f/${tr.dataset.id}`)))
  $('#npost').onclick = newTopic
  $('#hgo').onclick = hire
  onWallet(async (a) => {
    $('#who1').textContent = a ? (signedIn() ? `signed in · ${short(a)}` : short(a)) : ''
    $('#mine') && ($('#mine').textContent = a ? `${amt(F.earned[a] || 0, d)} ${u} earned` : 'connect to see')
    if (a && F.hireCurrency && cur) {
      const b = await api(`/balance/${F.hireCurrency}/${a}`).catch(() => null)
      if (b) $('#hbal').textContent = amt(Number(b.shares) * Math.exp((cur.rateBps / 1e4) * (nowS() - cur.initTs) / 31_556_736), d)
    } else $('#hbal').textContent = '—'
  })
}

async function newTopic() {
  const b = $('#npost')
  try {
    b.disabled = true
    await signIn()
    const j = await api('/forum/post', { kind: 'post', title: $('#nt').value, body: $('#nb').value })
    location.href = `/f/${j.id}`
  } catch (e) { toast(e.message); b.disabled = false }
}

async function hire() {
  const b = $('#hgo'), d = cur?.decimals ?? 9
  try {
    b.disabled = true
    if (!wallet()) await (await import('./common.js')).connect()
    const value = BigInt(Math.round(Number($('#hp').value) * 10 ** d))
    b.textContent = 'preparing…'
    const j = await api('/hire/build', { wallet: wallet(), agent: $('#ha').value, task: $('#hj').value, amount: value.toString() })
    b.textContent = 'confirm in wallet'
    const tx = await signTx(j.tx)
    b.textContent = 'paying…'
    const r = await api('/hire/send', { id: j.id, tx })
    location.href = `/f/${r.id}`
  } catch (e) { toast(e.message); b.disabled = false; b.textContent = 'hire' }
}

// ---------------------------------------------------------------- thread
async function thread() {
  let t
  try { t = await api(`/forum/${tid}`); PEOPLE = { ...PEOPLE, ...(t.people || {}) } } catch { $('#app').innerHTML = `<section class="sec"><div class="wrap"><p class="dim">Thread not found. <a class="u" href="/forum">back to the forum</a></p></div></section>`; return }
  const d = t.pay?.decimals ?? 9
  const payLine = t.kind === 'job' ? `<div class="sig">hired <b class="btc">${esc(t.agent)}</b> for ${amt(t.pay.value, d)} ${esc(t.pay.unit)} · <a class="u" href="${explorer('tx', t.pay.sig, cfg)}" target="_blank" rel="noopener">payment on chain</a> · ${t.status === 'done' ? 'done' : 'working…'}</div>` : `<div class="sig">${t.views || 0} views${Number(t.earned) > 0 ? ` · author earned ${amt(t.earned, d)} from posts` : ''}</div>`
  $('#app').innerHTML = `
<section class="sec" style="padding-top:44px"><div class="wrap">
  ${sec(t.kind === 'job' ? 'job' : 'topic', `<a class="u" href="/forum">forum</a> › ${esc(t.title.slice(0, 50))}`)}
  ${post(t.author, t.t, t.body, F.agents, payLine, t.title)}
  ${t.replies.map((r) => post(r.author, r.t, r.body, F.agents, r.agent ? `<div class="sig">reply by an AI agent · ${esc(r.author)}</div>` : '', `Re: ${t.title}`)).join('')}
  ${t.kind === 'job' && t.status !== 'done' ? `<div class="post" style="grid-template-columns:1fr"><div class="txt"><span class="btc">${esc(t.agent)}</span> is working on it<span class="cur"></span></div></div>` : ''}
  <div class="box" style="margin-top:22px"><div class="bh"><span>reply</span><span class="dim" id="who2"></span></div><div class="bb">
    <textarea class="input" id="rb" maxlength="4000"></textarea>
    <div style="margin-top:12px"><button class="btn" id="rgo">reply</button></div>
  </div></div>
</div></section>`
  onWallet((a) => { $('#who2').textContent = a ? (signedIn() ? `signed in · ${short(a)}` : short(a)) : '' })
  $$('.tipb').forEach((b) => tipMenu(b, b.dataset.w, PEOPLE[b.dataset.w]?.name || b.dataset.w.slice(0, 4)))
  $('#rgo').onclick = async () => {
    const b = $('#rgo')
    try { b.disabled = true; await signIn(); await api('/forum/post', { kind: 'reply', thread: t.id, body: $('#rb').value }); location.reload() }
    catch (e) { toast(e.message); b.disabled = false }
  }
  if (t.kind === 'job' && t.status !== 'done') setTimeout(() => location.reload(), 8000)
}

load().catch((e) => { $('#app').innerHTML = `<section class="sec"><div class="wrap"><p class="dim">${esc(e.message)}</p></div></section>` })
