// One-transaction swaps between a SOL-backed worgl currency and its coin, at market price.
//   toCoin:     redeem currency → SOL → buy the coin (Jupiter routes the pump.fun curve or PumpSwap)
//   toCurrency: sell the coin → SOL → deposit into the currency
// The deposit/redeem legs use the same slippage guards as everywhere else; the swap leg uses
// Jupiter's otherAmountThreshold. Everything is simulated before the wallet sees it.
import { PublicKey, TransactionInstruction, TransactionMessage, VersionedTransaction, AddressLookupTableAccount, SystemProgram } from '@solana/web3.js'
import { TOKEN_PROGRAM_ID, TOKEN_2022_PROGRAM_ID, createAssociatedTokenAccountIdempotentInstruction, createSyncNativeInstruction, createCloseAccountInstruction, unpackAccount } from '@solana/spl-token'
import * as W from '../sdk/worgl.js'
import { conn, pk, b64, cu, mustSim } from './chain.mjs'

const J = 'https://lite-api.jup.ag/swap/v1'
const SOL = 'So11111111111111111111111111111111111111112'
const now = () => Math.floor(Date.now() / 1000)
const jget = async (u, o) => { const r = await fetch(u, { ...o, signal: AbortSignal.timeout(15_000) }); const j = await r.json(); if (!r.ok || j.error) throw new Error(`route: ${j.error || r.status}`); return j }
const ix = (i) => new TransactionInstruction({ programId: new PublicKey(i.programId), keys: i.accounts.map((a) => ({ pubkey: new PublicKey(a.pubkey), isSigner: a.isSigner, isWritable: a.isWritable })), data: Buffer.from(i.data, 'base64') })

async function route(inputMint, outputMint, amount, user) {
  const quote = await jget(`${J}/quote?inputMint=${inputMint}&outputMint=${outputMint}&amount=${amount}&slippageBps=150&restrictIntermediateTokens=true&maxAccounts=40`)
  const si = await jget(`${J}/swap-instructions`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ quoteResponse: quote, userPublicKey: user.toBase58(), wrapAndUnwrapSol: true, dynamicComputeUnitLimit: false }) })
  const alts = await Promise.all((si.addressLookupTableAddresses || []).map(async (a) => {
    const info = await conn.getAccountInfo(new PublicKey(a))
    return new AddressLookupTableAccount({ key: new PublicKey(a), state: AddressLookupTableAccount.deserialize(info.data) })
  }))
  const ixs = [...(si.setupInstructions || []).map(ix), ix(si.swapInstruction), ...(si.cleanupInstruction ? [ix(si.cleanupInstruction)] : [])]
  return { quote, ixs, alts, minOut: BigInt(quote.otherAmountThreshold), out: BigInt(quote.outAmount) }
}

/** Build a swap tx. side 'toCoin' spends `shares` (or 'all'); side 'toCurrency' spends `tokens` of the coin (raw). */
export async function buildSwap({ wallet, currency, coin, side, shares, tokens }) {
  const user = pk(wallet), ca = pk(currency), mint = pk(coin)
  const cur = await W.getCurrency(conn, ca)
  if (!cur.backingMint.equals(W.WSOL)) throw new Error('swaps need a SOL-backed currency')
  const bk = W.backingAccount(user, W.WSOL), sh = W.sharesAccount(user, cur.shareMint)
  const I = W.currencyIndex(cur, now() + 120)
  let ixs, alts, quote
  if (side === 'toCoin') {
    let s = shares === 'all' || shares == null ? null : BigInt(shares)
    if (s === null) { const a = await conn.getAccountInfo(sh); s = a ? unpackAccount(sh, a, TOKEN_2022_PROGRAM_ID).amount : 0n }
    if (s <= 0n) throw new Error('nothing to swap')
    const minOut = (W.valueOf(s, I) * 995n) / 1000n
    const r = await route(SOL, mint.toBase58(), minOut, user)
    quote = r.quote; alts = r.alts
    ixs = [createAssociatedTokenAccountIdempotentInstruction(user, bk, user, W.WSOL, TOKEN_PROGRAM_ID),
      W.redeemIx({ user, currency: ca, cur, shares: s, minOut }),
      createCloseAccountInstruction(bk, user, user, [], TOKEN_PROGRAM_ID), // backing → plain SOL for the route
      ...r.ixs]
  } else if (side === 'toCurrency') {
    const t = BigInt(tokens || 0)
    if (t <= 0n) throw new Error('enter an amount')
    const r = await route(mint.toBase58(), SOL, t, user)
    quote = r.quote; alts = r.alts
    const lamports = r.minOut // what the route guarantees, at worst
    const minShares = (W.sharesFor(lamports, I) * 995n) / 1000n
    ixs = [...r.ixs,
      createAssociatedTokenAccountIdempotentInstruction(user, sh, user, cur.shareMint, TOKEN_2022_PROGRAM_ID),
      createAssociatedTokenAccountIdempotentInstruction(user, bk, user, W.WSOL, TOKEN_PROGRAM_ID),
      SystemProgram.transfer({ fromPubkey: user, toPubkey: bk, lamports }), createSyncNativeInstruction(bk),
      W.depositIx({ user, currency: ca, cur, amount: lamports, minShares }),
      createCloseAccountInstruction(bk, user, user, [], TOKEN_PROGRAM_ID)]
  } else throw new Error('unknown side')
  const { blockhash, lastValidBlockHeight } = await conn.getLatestBlockhash('confirmed')
  const msg = new TransactionMessage({ payerKey: user, recentBlockhash: blockhash, instructions: [...cu(700_000), ...ixs] }).compileToV0Message(alts)
  const tx = new VersionedTransaction(msg)
  let raw
  try { raw = tx.serialize() } catch { throw new Error('route too large for one transaction, try a smaller amount') }
  if (raw.length > 1232) throw new Error('route too large for one transaction, try a smaller amount')
  await mustSim(tx, 'swap')
  return { tx: b64(raw), lvbh: lastValidBlockHeight, quote: { in: quote.inAmount, out: quote.outAmount, min: quote.otherAmountThreshold, impactPct: quote.priceImpactPct, via: (quote.routePlan || []).map((p) => p.swapInfo?.label).filter(Boolean) } }
}
