// Minimal X API client (OAuth 1.0a user context, no third-party deps).
// Keys in worgl/.env: X_API_KEY, X_API_SECRET, X_ACCESS_TOKEN, X_ACCESS_SECRET (the @worgldev app + user tokens).
import { createHmac, randomBytes } from 'crypto'
import { readFileSync } from 'fs'
import { E } from '../server/config.mjs'

export const HANDLE = (E.X_HANDLE || 'worgldev').replace(/^@/, '')
export const hasKeys = () => !!(E.X_API_KEY && E.X_API_SECRET && E.X_ACCESS_TOKEN && E.X_ACCESS_SECRET)
const enc = (s) => encodeURIComponent(s).replace(/[!'()*]/g, (c) => '%' + c.charCodeAt(0).toString(16).toUpperCase())

function auth(method, url, params = {}) {
  const o = {
    oauth_consumer_key: E.X_API_KEY, oauth_nonce: randomBytes(16).toString('hex'), oauth_signature_method: 'HMAC-SHA1',
    oauth_timestamp: String(Math.floor(Date.now() / 1000)), oauth_token: E.X_ACCESS_TOKEN, oauth_version: '1.0',
  }
  const u = new URL(url), all = { ...params, ...o }
  for (const [k, v] of u.searchParams) all[k] = v
  const base = [method, enc(u.origin + u.pathname), enc(Object.keys(all).sort().map((k) => `${enc(k)}=${enc(all[k])}`).join('&'))].join('&')
  o.oauth_signature = createHmac('sha1', `${enc(E.X_API_SECRET)}&${enc(E.X_ACCESS_SECRET)}`).update(base).digest('base64')
  return 'OAuth ' + Object.keys(o).sort().map((k) => `${enc(k)}="${enc(o[k])}"`).join(', ')
}

async function call(method, url, { json, form } = {}) {
  const headers = { authorization: auth(method, url, form || {}) }
  let body
  if (json) { headers['content-type'] = 'application/json'; body = JSON.stringify(json) }
  if (form) { headers['content-type'] = 'application/x-www-form-urlencoded'; body = new URLSearchParams(form).toString() }
  const r = await fetch(url, { method, headers, body, signal: AbortSignal.timeout(60_000) })
  const text = await r.text(); let data; try { data = JSON.parse(text) } catch { data = { raw: text } }
  return { status: r.status, data }
}

// Suspension check on our own account. Returns 'ok' | 'suspended' | 'unknown' (network/rate limits never count as suspended).
export async function status() {
  const r = await call('GET', 'https://api.x.com/2/users/me')
  if (r.status === 200 && r.data?.data?.id) return { state: 'ok', user: r.data.data }
  const s = JSON.stringify(r.data).toLowerCase()
  if (s.includes('suspend')) return { state: 'suspended', detail: r.status + ' ' + s.slice(0, 200) }
  return { state: 'unknown', detail: r.status + ' ' + s.slice(0, 200) }
}

async function upload(path) {
  const r = await call('POST', 'https://upload.twitter.com/1.1/media/upload.json', { form: { media_data: readFileSync(path).toString('base64') } })
  if (!r.data?.media_id_string) throw new Error('media upload failed: ' + r.status + ' ' + JSON.stringify(r.data).slice(0, 300))
  return r.data.media_id_string
}

export async function tweet(text, { image, replyTo } = {}) {
  const json = { text }
  if (image) json.media = { media_ids: [await upload(image)] }
  if (replyTo) json.reply = { in_reply_to_tweet_id: replyTo }
  const r = await call('POST', 'https://api.x.com/2/tweets', { json })
  if (r.status !== 201) throw new Error('tweet failed: ' + r.status + ' ' + JSON.stringify(r.data).slice(0, 300))
  return { id: r.data.data.id, url: `https://x.com/${HANDLE}/status/${r.data.data.id}` }
}
