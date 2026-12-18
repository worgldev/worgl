// Prints a one-time X login link (OAuth 2.0 PKCE) asking for posting + image permission.
//   node x/auth.mjs [redirect]   (redirect must match a Callback URL set in the X app; default https://worgl.fun)
import { randomBytes, createHash } from 'crypto'
import { writeFileSync } from 'fs'
import { C, E } from '../server/config.mjs'
const redirect = process.argv[2] || 'https://worgl.fun'
const verifier = randomBytes(48).toString('base64url'), state = randomBytes(16).toString('hex')
const challenge = createHash('sha256').update(verifier).digest('base64url')
writeFileSync(`${C.data}/x-pkce.json`, JSON.stringify({ verifier, state, redirect, t: Date.now() }), { mode: 0o600 })
const u = new URL('https://x.com/i/oauth2/authorize')
Object.entries({ response_type: 'code', client_id: E.X_CLIENT_ID, redirect_uri: redirect, scope: 'tweet.read tweet.write users.read offline.access media.write', state, code_challenge: challenge, code_challenge_method: 'S256' }).forEach(([k, v]) => u.searchParams.set(k, v))
console.log(u.toString())
