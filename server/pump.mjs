// pump.fun side of the worgl launchpad: a coin for each new currency, its creator fees split
// between the currency's commons (90%) and the worgl treasury (10%).
// Note: pump.fun no longer lets a split be locked forever; the coin's creator keeps control of it.
import { createRequire } from 'module'
import { PublicKey } from '@solana/web3.js'
import { conn, pk } from './chain.mjs'
const require = createRequire(import.meta.url)
const P = require('@pump-fun/pump-sdk')
const BN = require('bn.js')
const { PUMP_SDK, OnlinePumpSdk, bondingCurvePda, feeSharingConfigPda, getBuyTokenAmountFromSolAmount } = P
const online = new OnlinePumpSdk(conn)

/** Instructions that create the coin, plus the creator's first buy if any. */
export async function createCoinIxs({ user, mint, name, symbol, uri, buyLamports = 0n }) {
  user = pk(user)
  const create = await PUMP_SDK.createV2Instruction({ mint, name, symbol, uri, creator: user, user, mayhemMode: false })
  if (!(buyLamports > 0n)) return { create, buy: [] }
  const global = await online.fetchGlobal(), feeConfig = await online.fetchFeeConfig().catch(() => null)
  const sol = new BN(buyLamports.toString())
  const amount = getBuyTokenAmountFromSolAmount({ global, feeConfig, mintSupply: null, bondingCurve: null, amount: sol })
  const buy = (await PUMP_SDK.createV2AndBuyInstructions({ global, mint, name, symbol, uri, creator: user, user, amount, solAmount: sol, mayhemMode: false })).slice(1)
  return { create, buy }
}

/** Route the coin's creator fees: `holders` = [{ address, shareBps }] summing to 10_000. */
export async function splitIxs({ user, mint, holders }) {
  user = pk(user); mint = pk(mint)
  const merged = new Map()
  for (const h of holders) merged.set(String(h.address), (merged.get(String(h.address)) || 0) + h.shareBps)
  const newShareholders = [...merged].map(([a, s]) => ({ address: new PublicKey(a), shareBps: s }))
  // creator fees left on the curve by the first trades must be swept (to the creator) before the
  // sharing config can be created or changed, or pump.fun refuses with 6095 CreatorFeesNotSwept
  const WSOL = new PublicKey('So11111111111111111111111111111111111111112')
  return [
    await PUMP_SDK.sweepCreatorFeeInstruction({ payer: user, mint, creator: user, quoteMint: WSOL }),
    await PUMP_SDK.createFeeSharingConfig({ creator: user, mint, pool: null }),
    await PUMP_SDK.sweepCreatorFeeInstruction({ payer: user, mint, creator: feeSharingConfigPda(mint), quoteMint: WSOL }),
    await PUMP_SDK.updateFeeShares({ authority: user, mint, currentShareholders: [user], newShareholders, bondingCurveComplete: false }),
  ]
}

export const curveExists = async (mint) => !!(await conn.getAccountInfo(bondingCurvePda(pk(mint)), 'confirmed'))
export async function splitState(mint) {
  const a = await conn.getAccountInfo(feeSharingConfigPda(pk(mint)), 'confirmed')
  if (!a) return null
  const cfg = PUMP_SDK.decodeSharingConfig(a)
  return { admin: cfg.admin.toBase58(), shareholders: cfg.shareholders.map((s) => ({ address: s.address.toBase58(), shareBps: Number(s.shareBps) })) }
}
