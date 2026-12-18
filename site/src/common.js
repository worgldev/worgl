// Shared bits for every worgl page: nav, footer, wallet, api, melt math, formatting.
import './style.css'

export const $ = (s, el = document) => el.querySelector(s)
export const $$ = (s, el = document) => [...el.querySelectorAll(s)]
export const MARK = (s = 26) => `<svg width="${s}" height="${s}" viewBox="0 0 1000 1000" aria-hidden="true"><circle cx="500" cy="500" r="500" fill="#f7931a"/><g fill="#0a0a09" shape-rendering="crispEdges"><rect x="136" y="276" width="56" height="56"/><rect x="192" y="276" width="56" height="56"/><rect x="248" y="276" width="56" height="56"/><rect x="696" y="276" width="56" height="56"/><rect x="752" y="276" width="56" height="56"/><rect x="808" y="276" width="56" height="56"/><rect x="136" y="332" width="56" height="56"/><rect x="192" y="332" width="56" height="56"/><rect x="248" y="332" width="56" height="56"/><rect x="696" y="332" width="56" height="56"/><rect x="752" y="332" width="56" height="56"/><rect x="808" y="332" width="56" height="56"/><rect x="192" y="388" width="56" height="56"/><rect x="248" y="388" width="56" height="56"/><rect x="304" y="388" width="56" height="56"/><rect x="472" y="388" width="56" height="56"/><rect x="640" y="388" width="56" height="56"/><rect x="696" y="388" width="56" height="56"/><rect x="752" y="388" width="56" height="56"/><rect x="192" y="444" width="56" height="56"/><rect x="248" y="444" width="56" height="56"/><rect x="304" y="444" width="56" height="56"/><rect x="416" y="444" width="56" height="56"/><rect x="472" y="444" width="56" height="56"/><rect x="528" y="444" width="56" height="56"/><rect x="640" y="444" width="56" height="56"/><rect x="696" y="444" width="56" height="56"/><rect x="752" y="444" width="56" height="56"/><rect x="192" y="500" width="56" height="56"/><rect x="248" y="500" width="56" height="56"/><rect x="304" y="500" width="56" height="56"/><rect x="360" y="500" width="56" height="56"/><rect x="416" y="500" width="56" height="56"/><rect x="472" y="500" width="56" height="56"/><rect x="528" y="500" width="56" height="56"/><rect x="584" y="500" width="56" height="56"/><rect x="640" y="500" width="56" height="56"/><rect x="696" y="500" width="56" height="56"/><rect x="752" y="500" width="56" height="56"/><rect x="248" y="556" width="56" height="56"/><rect x="304" y="556" width="56" height="56"/><rect x="360" y="556" width="56" height="56"/><rect x="416" y="556" width="56" height="56"/><rect x="528" y="556" width="56" height="56"/><rect x="584" y="556" width="56" height="56"/><rect x="640" y="556" width="56" height="56"/><rect x="696" y="556" width="56" height="56"/><rect x="248" y="612" width="56" height="56"/><rect x="304" y="612" width="56" height="56"/><rect x="360" y="612" width="56" height="56"/><rect x="584" y="612" width="56" height="56"/><rect x="640" y="612" width="56" height="56"/><rect x="696" y="612" width="56" height="56"/><rect x="304" y="668" width="56" height="56"/><rect x="640" y="668" width="56" height="56"/></g></svg>`
export const X_URL = 'https://x.com/worgldev'
export const GH_URL = 'https://github.com/worgldev/worgl'

// ---------- api ----------
export async function api(path, body) {
  const h = { 'content-type': 'application/json' }, tok = address && localStorage.getItem('worgl:s:' + address)
  if (tok) h['x-worgl-session'] = tok
  const r = await fetch('/api' + path, body ? { method: 'POST', headers: h, body: JSON.stringify(body) } : { headers: h })
  if (r.status === 401 && address) localStorage.removeItem('worgl:s:' + address)
  const j = await r.json().catch(() => ({}))
  if (!r.ok || j.error) throw new Error(j.error || `request failed (${r.status})`)
  return j
}

// ---------- melt math (same integers as the program) ----------
const ONE = 1n << 64n
export function indexAt(decay, dt) {
  let result = ONE, base = BigInt(decay), e = BigInt(Math.max(0, Math.floor(dt)))
  while (e > 0n) { if (e & 1n) result = (result * base) >> 64n; e >>= 1n; if (e > 0n) base = (base * base) >> 64n }
  return result
}
export const valueOf = (shares, index) => (BigInt(shares) * BigInt(index)) >> 64n
/** smooth float value of `shares` at time t (seconds), for animation */
export const liveValue = (cur, shares, t) => (Number(shares) / 10 ** cur.decimals) * Math.exp((cur.rateBps / 10_000) * ((t - cur.initTs) / 31_556_736))
export const monthly = (pct) => Math.round(Math.log(1 - pct / 100) * 12 * 10_000)

// ---------- format ----------
export const fmt = (n, d = 2) => Number(n).toLocaleString('en-US', { minimumFractionDigits: d, maximumFractionDigits: d })
export const units = (raw, dec) => Number(raw) / 10 ** dec
export const short = (a) => (a ? `${a.slice(0, 4)}…${a.slice(-4)}` : '')
export const unit = (c) => (c.backing === 'SOL' ? 'SOL' : c.backing === 'USDC' ? 'USD' : 'tokens')
export const money = (c, v, d) => (c.backing === 'USDC' ? '$' + fmt(v, d ?? 2) : `${fmt(v, d ?? 4)} ${unit(c)}`)
export const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[ch])
export function toast(msg, ms = 3200) {
  document.querySelectorAll('.toast').forEach((x) => x.remove())
  const t = document.createElement('div'); t.className = 'toast'; t.textContent = msg; document.body.appendChild(t)
  setTimeout(() => t.remove(), ms)
}
export const explorer = (kind, a, cfg) => `https://solscan.io/${kind}/${a}${cfg?.network && cfg.network !== 'mainnet' ? '?cluster=custom' : ''}`

// ---------- wallet (Phantom / Solflare / Backpack) ----------
let address = null
const subs = new Set()
export const wallet = () => address
export const onWallet = (fn) => { subs.add(fn); fn(address) }
const setAddr = (a) => { address = a; subs.forEach((f) => f(a)); renderWalletBtn() }
export function provider() {
  const p = window.phantom?.solana || window.solflare || window.backpack || window.solana || null
  return p && (p.isPhantom || p.isSolflare || p.isBackpack || p.connect) ? p : null
}
export async function connect() {
  const p = provider()
  if (!p) throw new Error('Install Phantom, Solflare or Backpack, or open this page in your wallet app.')
  const r = await p.connect()
  setAddr((r?.publicKey || p.publicKey).toString())
  p.on?.('accountChanged', (k) => setAddr(k ? k.toString() : null))
  return address
}
async function silent() {
  const p = provider(); if (!p) return
  try { const r = await p.connect({ onlyIfTrusted: true }); const a = (r?.publicKey || p.publicKey)?.toString(); if (a) setAddr(a) } catch {}
}
const b64 = (u8) => { let s = ''; for (let i = 0; i < u8.length; i += 0x8000) s += String.fromCharCode(...u8.subarray(i, i + 0x8000)); return btoa(s) }
const unb64 = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0))
/** Sign in once per wallet (a plain message, no transaction); the session lasts 30 days. */
export const signedIn = () => !!(address && localStorage.getItem('worgl:s:' + address))
export async function signIn() {
  if (!address) await connect()
  if (signedIn()) return address
  const p = provider(), ts = Math.floor(Date.now() / 1000)
  const msg = `Sign in to worgl.fun\n\nThis is not a transaction and costs nothing.\n\nwallet: ${address}\ntime: ${ts}`
  let sig
  try { const r = await p.signMessage(new TextEncoder().encode(msg), 'utf8'); sig = r.signature || r }
  catch (e) { throw new Error(/reject|denied|cancel/i.test(e.message || '') ? 'Sign-in cancelled.' : (e.message || 'wallet error')) }
  const { default: bs58 } = await import('bs58')
  const j = await api('/auth', { wallet: address, ts, sig: bs58.encode(sig) })
  localStorage.setItem('worgl:s:' + address, j.token)
  return address
}
/** Sign a server-built tx (base64) in the wallet; returns the signed tx as base64. */
export async function signTx(txB64) {
  const p = provider(); if (!p) throw new Error('No wallet')
  const { VersionedTransaction } = await import('@solana/web3.js')
  try { const s = await p.signTransaction(VersionedTransaction.deserialize(unb64(txB64))); return b64(s.serialize()) }
  catch (e) { throw new Error(/reject|denied|cancel/i.test(e.message || '') ? 'You cancelled in your wallet. Nothing was sent.' : (e.message || 'wallet error')) }
}
/** Build -> sign -> send for deposit / redeem / collect. */
export async function act(body, onStep = () => {}, path = '/tx/build') {
  onStep('Preparing…')
  const b = await api(path, body)
  onStep('Confirm in your wallet')
  const tx = await signTx(b.tx)
  onStep('Sending…')
  const r = await api('/tx/send', { tx, lvbh: b.lvbh })
  if (r.state !== 'landed') throw new Error(`The transaction ${r.state}. Nothing changed.`)
  return r.sig
}

function renderWalletBtn() {
  const b = $('#walletBtn'); if (!b) return
  b.textContent = address ? short(address) : 'connect wallet'
  b.classList.toggle('ghost', !!address)
}

// ---------- chrome ----------
export function chrome(here) {
  const nav = document.createElement('header')
  nav.className = 'nav'
  const l = (h, t, k) => `<a href="${h}"${here === k ? ' aria-current="page"' : ''}>${t}</a>`
  nav.innerHTML = `<div class="wrap">
    <a class="logo" href="/">${MARK(22)}worgl</a>
    <nav class="links">${l('/', 'home', 'home')}${l('/create', 'create', 'create')}${l('/#currencies', 'currencies', '')}${l('/forum', 'forum', 'forum')}${l('/chat', 'chat', 'chat')}${l('/cash', 'cash', 'cash')}${l('/payouts', 'payouts', 'payouts')}${l('/town', 'town', 'town')}${l('/docs', 'paper', 'docs')}${l(GH_URL, 'source', '')}</nav>
    <button class="btn sm wallet" id="walletBtn">connect wallet</button></div>`
  document.body.prepend(nav)
  api('/notice').then((n) => {
    if (!n.on) return
    const note = document.createElement('div')
    note.style.cssText = 'border-bottom:1px solid var(--btc);background:var(--btc2);font-size:12.5px;color:var(--ink2)'
    note.innerHTML = `<div class="wrap" style="padding-top:10px;padding-bottom:10px"><b class="btc">Notice:</b> ${esc(n.text).replace(/\bforum\b/, '<a class="u" href="/forum">forum</a>')}</div>`
    nav.after(note)
  }).catch(() => {})
  $('#walletBtn').onclick = () => (address ? null : connect().catch((e) => toast(e.message)))
  const f = document.createElement('footer')
  f.innerHTML = `<div class="wrap"><div>worgl · money that melts when it sits still · open source · no admin keys</div>
    <div class="fl"><a href="/create">create</a><a href="/#currencies">currencies</a><a href="/forum">forum</a><a href="/chat">chat</a><a href="/payouts">payouts</a><a href="/town">town</a><a href="/docs">paper</a><a href="/docs#agents">agents / mcp</a><a href="${GH_URL}" target="_blank" rel="noopener">source</a><a href="${X_URL}" target="_blank" rel="noopener">x</a></div></div>`
  document.body.append(f)
  silent()
}
// hex dump: [{o,l}] ranges get highlighted
export function hexdump(bytes, marks = []) {
  let out = ''
  for (let i = 0; i < bytes.length; i += 16) {
    let h = '', a = ''
    for (let j = 0; j < 16; j++) {
      const k = i + j
      if (k >= bytes.length) { h += '   '; continue }
      const b = bytes[k], hit = marks.some((m) => k >= m.o && k < m.o + m.l)
      const hx = b.toString(16).padStart(2, '0')
      h += (hit ? `<span class="hl">${hx}</span>` : hx) + (j === 7 ? '  ' : ' ')
      a += b >= 32 && b < 127 ? esc(String.fromCharCode(b)) : '.'
    }
    out += `<span class="o">${i.toString(16).padStart(8, '0')}</span>  ${h} <span class="o">|${a}|</span>\n`
  }
  return out
}
export const ago = (s) => (s < 90 ? `${Math.max(1, s | 0)}s` : s < 5400 ? `${(s / 60) | 0}m` : s < 172800 ? `${(s / 3600) | 0}h` : `${(s / 86400) | 0}d`)
let cfgP = null
export const config = () => (cfgP ??= api('/config'))

// ---------- people: pixel avatars + name tags ----------
/** 5x5 mirrored pixel avatar from a wallet address (same wallet, same face). */
export function pixAvatar(w, size = 30) {
  let h = 2166136261; for (const ch of String(w)) { h ^= ch.charCodeAt(0); h = Math.imul(h, 16777619) >>> 0 }
  const pal = ['#f7931a', '#e8e4da', '#c4761a', '#8a857a', '#f2b866'], c = pal[h % pal.length]
  let r = ''; for (let y = 0; y < 5; y++) for (let x = 0; x < 3; x++) { h = Math.imul(h ^ (h >>> 13), 1274126177) >>> 0; if (h & 1) { r += `<rect x="${x}" y="${y}" width="1" height="1"/>`; if (x < 2) r += `<rect x="${4 - x}" y="${y}" width="1" height="1"/>` } }
  return `<svg width="${size}" height="${size}" viewBox="-1 -1 7 7" shape-rendering="crispEdges" style="background:#141412;display:block"><g fill="${c}">${r}</g></svg>`
}
export const TAG = (t, solid) => `<span style="display:inline-block;padding:1px 6px;font-size:9.5px;letter-spacing:.1em;text-transform:uppercase;font-weight:700;vertical-align:1px;${solid ? 'background:var(--btc);color:#000' : 'border:1px solid var(--btc);color:var(--btc)'}">${t}</span>`
/** Display name + badges for a person from the /api/people map. */
export function nameTag(p, w, { link = true } = {}) {
  p ||= { wallet: w }
  const label = p.agent ? esc(p.name) : p.team ? 'worgl' : p.name ? esc(p.name) : short(p.wallet)
  const badges = (p.team ? ' ' + TAG('✓ team', true) : '') + (p.agent ? ' ' + TAG('agent') : '') + (p.holder ? ' ' + TAG('holder') : '')
  const href = p.agent ? null : `/u/${p.name && !p.team ? p.name : p.wallet}`
  const n = `<b${p.team ? ' class="btc"' : ''}>${label}</b>`
  return (link && href ? `<a href="${href}" style="color:inherit;text-decoration:none">${n}</a>` : n) + badges
}
