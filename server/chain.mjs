// Solana access for the worgl server: one RPC (server-side only), tx packing, sending, status.
import { Connection, PublicKey, VersionedTransaction, TransactionMessage, VersionedMessage, ComputeBudgetProgram } from '@solana/web3.js'
import bs58 from 'bs58'
import { C } from './config.mjs'

export const conn = new Connection(C.rpc, { commitment: 'confirmed', fetch: (u, o = {}) => fetch(u, { ...o, signal: AbortSignal.timeout(30_000) }) })
export const pk = (x) => (x instanceof PublicKey ? x : new PublicKey(String(x)))
export const TX_MAX = 1232
export const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
export const cu = (units, price = C.priority) => [ComputeBudgetProgram.setComputeUnitLimit({ units }), ComputeBudgetProgram.setComputeUnitPrice({ microLamports: price })]

/** Build a v0 transaction; `signers` (server-held keypairs like a new mint) sign now, the wallet signs later. */
export function pack(feePayer, blockhash, ixs, signers = []) {
  let t, raw
  try {
    t = new VersionedTransaction(new TransactionMessage({ payerKey: pk(feePayer), recentBlockhash: blockhash, instructions: ixs }).compileToV0Message())
    if (signers.length) t.sign(signers)
    raw = t.serialize()
  } catch (e) {
    const m = String(e.message).match(/(\d+) > 1232/)
    return { t, raw: null, size: m ? Number(m[1]) : 1e9 }
  }
  return { t, raw, size: raw.length }
}
export const b64 = (u8) => Buffer.from(u8).toString('base64')

export function simError(v) {
  const l = (v.logs || []).filter((x) => /Error|error|failed|insufficient/i.test(x)).slice(-2).join(' | ')
  return (l || JSON.stringify(v.err)).slice(0, 240)
}
export async function mustSim(t, what) {
  const sim = await conn.simulateTransaction(t, { sigVerify: false, replaceRecentBlockhash: true }).catch((e) => ({ value: { err: e.message, logs: [] } }))
  if (sim.value.err) throw new Error(`${what} would fail: ${simError(sim.value)}`)
  return sim.value
}

async function statusOf(sig) {
  try { return (await conn.getSignatureStatuses([sig], { searchTransactionHistory: true })).value[0] } catch { return undefined }
}
export async function sigState(sig, lvbh) {
  const s = await statusOf(sig)
  if (s === undefined) return 'pending'
  if (s?.err) return 'failed'
  if (s && /confirmed|finalized/.test(s.confirmationStatus)) return 'landed'
  if (s) return 'pending'
  const h = await conn.getBlockHeight('confirmed').catch(() => 0)
  if (!lvbh || h <= lvbh + 150) return 'pending'
  const again = await statusOf(sig)
  if (again) return again.err ? 'failed' : 'landed'
  return again === undefined ? 'pending' : 'expired'
}
/** Re-send until the tx lands, fails or its blockhash expires. */
export async function sendUntilDone(raw, lvbh) {
  const sig = bs58.encode(VersionedTransaction.deserialize(raw).signatures[0])
  for (let i = 0; i < 120; i++) {
    if (i % 4 === 0) conn.sendRawTransaction(raw, { skipPreflight: true, maxRetries: 0 }).catch(() => {})
    await sleep(1500)
    const st = await sigState(sig, lvbh).catch(() => 'pending')
    if (st !== 'pending') return { sig, state: st }
  }
  return { sig, state: await sigState(sig, lvbh) }
}
export const sigOf = (raw) => bs58.encode(VersionedTransaction.deserialize(raw).signatures[0])

// Wallets (Phantom) may add their own guard / fee instructions to a tx they sign alone. Accept the
// signed tx if: same fee payer, every instruction we built is present unchanged and in order, and
// anything added comes only from the compute-budget or Lighthouse (wallet guard) programs.
const WALLET_ADDED_OK = new Set(['ComputeBudget111111111111111111111111111111', 'L2TExMFKdjpN9kozasaurPirfHy9P8sbXoAN1qA3S95'])
const ixKey = (ix) => `${ix.programId.toBase58()}|${ix.keys.map((k) => k.pubkey.toBase58() + (k.isSigner ? 's' : '') + (k.isWritable ? 'w' : '')).join(',')}|${Buffer.from(ix.data).toString('hex')}`
export function sameIntent(origMsgB64, tx) {
  const a = TransactionMessage.decompile(VersionedMessage.deserialize(Buffer.from(origMsgB64, 'base64')))
  if (tx.message.addressTableLookups?.length) return false
  const b = TransactionMessage.decompile(tx.message)
  if (!a.payerKey.equals(b.payerKey)) return false
  const want = a.instructions.filter((ix) => !WALLET_ADDED_OK.has(ix.programId.toBase58())).map(ixKey)
  let i = 0
  for (const ix of b.instructions) {
    const k = ixKey(ix)
    if (i < want.length && k === want[i]) { i++; continue }
    if (!WALLET_ADDED_OK.has(ix.programId.toBase58())) return false
  }
  return i === want.length
}
