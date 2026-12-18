// Minimal X API client, OAuth 2.0 user context (no third-party deps).
// .env: X_CLIENT_ID, X_CLIENT_SECRET, X_HANDLE. Tokens (they rotate) live in data/x-oauth2.json {access, refresh, exp}, mode 600.
import { readFileSync, writeFileSync, renameSync, existsSync, chmodSync } from 'fs'
import { C, E } from '../server/config.mjs'

export const HANDLE = (E.X_HANDLE || 'worgldev').replace(/^@/, '')
const TOK = `${C.data}/x-oauth2.json`
export const hasKeys = () => existsSync(TOK) && !!E.X_CLIENT_ID
const readTok = () => JSON.parse(readFileSync(TOK, 'utf8'))
const writeTok = (t) => { writeFileSync(TOK + '.tmp', JSON.stringify(t), { mode: 0o600 }); renameSync(TOK + '.tmp', TOK); chmodSync(TOK, 0o600) }

let refreshing = null
async function refresh() {
  refreshing ??= (async () => {
    const t = readTok()
    const r = await fetch('https://api.x.com/2/oauth2/token', {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded', authorization: 'Basic ' + Buffer.from(`${E.X_CLIENT_ID}:${E.X_CLIENT_SECRET}`).toString('base64') },
      body: new URLSearchParams({ grant_type: 'refresh_token', refresh_token: t.refresh, client_id: E.X_CLIENT_ID }).toString(),
      signal: AbortSignal.timeout(30_000),
    })
    const d = await r.json().catch(() => ({}))
    if (!r.ok || !d.access_token) throw new Error('x token refresh failed: ' + r.status + ' ' + JSON.stringify(d).slice(0, 200))
    writeTok({ access: d.access_token, refresh: d.refresh_token || t.refresh, exp: Math.floor(Date.now() / 1000) + (d.expires_in || 7200) - 120, scope: d.scope })
  })().finally(() => { refreshing = null })
  return refreshing
}
async function access() {
  if (readTok().exp < Date.now() / 1000) await refresh()
  return readTok().access
}

async function call(method, url, { json, form } = {}, retry = true) {
  const headers = { authorization: `Bearer ${await access()}` }
  let body
  if (json) { headers['content-type'] = 'application/json'; body = JSON.stringify(json) }
  if (form) { body = form }
  const r = await fetch(url, { method, headers, body, signal: AbortSignal.timeout(60_000) })
  if (r.status === 401 && retry) { await refresh(); return call(method, url, { json, form }, false) }
  const text = await r.text(); let data; try { data = JSON.parse(text) } catch { data = { raw: text } }
  return { status: r.status, data }
}

// Suspension check on our own account. 'ok' | 'suspended' | 'unknown' (network, rate limits, auth trouble never count as suspended).
export async function status() {
  let r
  try { r = await call('GET', 'https://api.x.com/2/users/me') } catch (e) { return { state: 'unknown', detail: e.message } }
  if (r.status === 200 && r.data?.data?.id) return { state: 'ok', user: r.data.data }
  const s = JSON.stringify(r.data).toLowerCase()
  if (s.includes('suspend')) return { state: 'suspended', detail: r.status + ' ' + s.slice(0, 200) }
  return { state: 'unknown', detail: r.status + ' ' + s.slice(0, 200) }
}

// images: v1.1 upload with OAuth 1.0a (X_API_KEY/SECRET + X_ACCESS_TOKEN/SECRET); the OAuth 2 portal token has no media scope
import { createHmac, randomBytes } from 'crypto'
const enc = (s) => encodeURIComponent(s).replace(/[!'()*]/g, (c) => '%' + c.charCodeAt(0).toString(16).toUpperCase())
export const canImage = () => !!(E.X_API_KEY && E.X_API_SECRET && E.X_ACCESS_TOKEN && E.X_ACCESS_SECRET)
function oauth1(method, url, params) {
  const o = { oauth_consumer_key: E.X_API_KEY, oauth_nonce: randomBytes(16).toString('hex'), oauth_signature_method: 'HMAC-SHA1', oauth_timestamp: String(Math.floor(Date.now() / 1000)), oauth_token: E.X_ACCESS_TOKEN, oauth_version: '1.0' }
  const all = { ...params, ...o }
  const base = [method, enc(url), enc(Object.keys(all).sort().map((k) => `${enc(k)}=${enc(all[k])}`).join('&'))].join('&')
  o.oauth_signature = createHmac('sha1', `${enc(E.X_API_SECRET)}&${enc(E.X_ACCESS_SECRET)}`).update(base).digest('base64')
  return 'OAuth ' + Object.keys(o).sort().map((k) => `${enc(k)}="${enc(o[k])}"`).join(', ')
}
async function upload(path) {
  if (canImage()) {
    const url = 'https://upload.twitter.com/1.1/media/upload.json', form = { media_data: readFileSync(path).toString('base64') }
    const r = await fetch(url, { method: 'POST', headers: { authorization: oauth1('POST', url, form), 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams(form).toString(), signal: AbortSignal.timeout(60_000) })
    const d = await r.json().catch(() => ({}))
    if (d.media_id_string) return d.media_id_string
    throw new Error('media upload failed: ' + r.status + ' ' + JSON.stringify(d).slice(0, 200))
  }
  return upload2(path)
}
async function upload2(path) {
  const fd = new FormData()
  fd.append('media', new Blob([readFileSync(path)], { type: path.endsWith('.jpg') ? 'image/jpeg' : 'image/png' }), 'image')
  fd.append('media_category', 'tweet_image')
  const r = await call('POST', 'https://api.x.com/2/media/upload', { form: fd })
  const id = r.data?.data?.id || r.data?.media_id_string
  if (!id) throw new Error('media upload failed: ' + r.status + ' ' + JSON.stringify(r.data).slice(0, 300))
  return id
}

export async function tweet(text, { image, replyTo } = {}) {
  const json = { text }
  if (image) json.media = { media_ids: [await upload(image)] }
  if (replyTo) json.reply = { in_reply_to_tweet_id: replyTo }
  const r = await call('POST', 'https://api.x.com/2/tweets', { json })
  if (r.status !== 201) throw new Error('tweet failed: ' + r.status + ' ' + JSON.stringify(r.data).slice(0, 300))
  return { id: r.data.data.id, url: `https://x.com/${HANDLE}/status/${r.data.data.id}` }
}
