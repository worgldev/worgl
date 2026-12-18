// Post threads on the worgl.fun forum as the team account (verified dev badge).
import { Keypair } from '@solana/web3.js'
import { ed25519 } from '@noble/curves/ed25519'
import bs58 from 'bs58'
import { readFileSync } from 'fs'
import { C } from '../server/config.mjs'

const B = `http://127.0.0.1:${C.port}/api`
export async function forumPost(posts) {
  const kp = Keypair.fromSecretKey(Uint8Array.from(JSON.parse(readFileSync(`${C.root}keys/deployer.json`, 'utf8'))))
  const w = kp.publicKey.toBase58()
  const j = async (p, body, h = {}) => { const r = await fetch(B + p, { method: 'POST', headers: { 'content-type': 'application/json', 'x-forwarded-for': '127.0.0.1', ...h }, body: JSON.stringify(body) }); const x = await r.json(); if (!r.ok) throw new Error(p + ' ' + x.error); return x }
  const ts = Math.floor(Date.now() / 1000)
  const sig = bs58.encode(ed25519.sign(new TextEncoder().encode(`Sign in to worgl.fun\n\nThis is not a transaction and costs nothing.\n\nwallet: ${w}\ntime: ${ts}`), kp.secretKey.slice(0, 32)))
  const { token } = await j('/auth', { wallet: w, ts, sig })
  const ids = []
  for (const p of posts) { ids.push((await j('/forum/post', { kind: 'post', title: p.title, body: p.body }, { 'x-worgl-session': token })).id); await new Promise((r) => setTimeout(r, 1200)) }
  return ids
}

export async function forumReply(thread, body) {
  const kp = Keypair.fromSecretKey(Uint8Array.from(JSON.parse(readFileSync(`${C.root}keys/deployer.json`, 'utf8'))))
  const w = kp.publicKey.toBase58(), ts = Math.floor(Date.now() / 1000)
  const sig = bs58.encode(ed25519.sign(new TextEncoder().encode(`Sign in to worgl.fun\n\nThis is not a transaction and costs nothing.\n\nwallet: ${w}\ntime: ${ts}`), kp.secretKey.slice(0, 32)))
  const post = async (p, b, h = {}) => { const r = await fetch(B + p, { method: 'POST', headers: { 'content-type': 'application/json', ...h }, body: JSON.stringify(b) }); const x = await r.json(); if (!r.ok) throw new Error(p + ' ' + x.error); return x }
  const { token } = await post('/auth', { wallet: w, ts, sig })
  return post('/forum/post', { kind: 'reply', thread, body }, { 'x-worgl-session': token })
}

// post a chat message in the town square as the team
export async function teamChat(text) {
  const kp = Keypair.fromSecretKey(Uint8Array.from(JSON.parse(readFileSync(`${C.root}keys/deployer.json`, 'utf8'))))
  const w = kp.publicKey.toBase58(), ts = Math.floor(Date.now() / 1000)
  const sig = bs58.encode(ed25519.sign(new TextEncoder().encode(`Sign in to worgl.fun\n\nThis is not a transaction and costs nothing.\n\nwallet: ${w}\ntime: ${ts}`), kp.secretKey.slice(0, 32)))
  const post = async (p, body, h = {}) => { const r = await fetch(B + p, { method: 'POST', headers: { 'content-type': 'application/json', 'x-forwarded-for': '127.0.0.1', ...h }, body: JSON.stringify(body) }); const d = await r.json(); if (!r.ok) throw new Error(p + ' ' + JSON.stringify(d)); return d }
  const { token } = await post('/auth', { wallet: w, ts, sig })
  return post('/chat', { text }, { 'x-worgl-session': token })
}
