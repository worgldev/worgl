// worgl SDK: build instructions for the worgl program and read currencies.
// Works in Node and the browser (needs @solana/web3.js and @solana/spl-token).
import { PublicKey, SystemProgram, TransactionInstruction } from '@solana/web3.js';
import {
  TOKEN_PROGRAM_ID, TOKEN_2022_PROGRAM_ID, ASSOCIATED_TOKEN_PROGRAM_ID, getAssociatedTokenAddressSync,
} from '@solana/spl-token';

export const PROGRAM_ID = new PublicKey('P8LLLfq9J8fPPB2Y6Z3wZWbpvp3CtFgmaigmeKcTRf8');
export const TREASURY = new PublicKey('2SKjtSksnXk28nKYFnSNVuhdM7yzUtJZAvVyG6h5ZwG4');
export const USDC = new PublicKey('EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v');
export const WSOL = new PublicKey('So11111111111111111111111111111111111111112');
export const CREATE_FEE_LAMPORTS = 50_000_000;
export const PROTOCOL_BPS = 500n;
export const SECONDS_PER_YEAR = 31_556_736;
export const MAX_MELT_BPS = 5000;
const ONE = 1n << 64n;
const enc = new TextEncoder();

/** Yearly continuous rate (negative bps) for "lose `pct`% per month". 1 -> -1206. */
export function rateForMonthlyMelt(pct) {
  const perYear = Math.log(1 - pct / 100) * 12; // continuous
  return Math.round(perYear * 10_000);
}
/** % of value lost per month for a rate in bps. */
export function monthlyMelt(rateBps) {
  return (1 - Math.exp((rateBps / 10_000) * (2_629_728 / SECONDS_PER_YEAR))) * 100;
}

export function currencyAddress(shareMint, programId = PROGRAM_ID) {
  return PublicKey.findProgramAddressSync([enc.encode('currency'), shareMint.toBytes()], programId);
}
export const vaultAddress = (currency, backingMint) => getAssociatedTokenAddressSync(backingMint, currency, true, TOKEN_PROGRAM_ID);
export const sharesAccount = (owner, shareMint) => getAssociatedTokenAddressSync(shareMint, owner, true, TOKEN_2022_PROGRAM_ID);
export const backingAccount = (owner, backingMint) => getAssociatedTokenAddressSync(backingMint, owner, true, TOKEN_PROGRAM_ID);

// ---------- math (bit-for-bit the same as the program) ----------
export function decayPerSecond(rateBps) {
  const r = BigInt(-rateBps);
  const x = (r * ONE) / (10_000n * BigInt(SECONDS_PER_YEAR));
  return ONE - x + (x * x) / (2n * ONE);
}
export function indexAt(decay, dt) {
  let result = ONE, base = decay, e = BigInt(Math.max(0, Math.floor(Number(dt))));
  while (e > 0n) {
    if (e & 1n) result = (result * base) >> 64n;
    e >>= 1n;
    if (e > 0n) base = (base * base) >> 64n;
  }
  return result;
}
export const valueOf = (shares, index) => (BigInt(shares) * index) >> 64n;
export const sharesFor = (amount, index) => (BigInt(amount) << 64n) / index;
export function owedFor(supply, index) {
  supply = BigInt(supply);
  if (supply === 0n) return 0n;
  const p = supply * index;
  return (p >> 64n) + ((p & (ONE - 1n)) !== 0n ? 1n : 0n) + 1n;
}

// ---------- decode ----------
export function decodeCurrency(data) {
  const b = Buffer.from(data);
  if (b.length !== 224 || b[0] !== 0xc1) throw new Error('not a worgl currency');
  const key = (o) => new PublicKey(b.subarray(o, o + 32));
  const decay = b.readBigUInt64LE(16) + (b.readBigUInt64LE(24) << 64n);
  return {
    bump: b[1], decimals: b[2], rateBps: b.readInt16LE(4), initTs: Number(b.readBigInt64LE(8)), decay,
    shareMint: key(32), backingMint: key(64), vault: key(96), commons: key(128), creator: key(160),
    totalIn: b.readBigUInt64LE(192), totalOut: b.readBigUInt64LE(200),
    totalCommons: b.readBigUInt64LE(208), totalProtocol: b.readBigUInt64LE(216),
  };
}
/** Index of a decoded currency at unix time `now` (seconds). */
export const currencyIndex = (cur, now = Date.now() / 1000) => indexAt(cur.decay, Math.max(0, Math.floor(now) - cur.initTs));

// ---------- instructions ----------
const u64 = (v) => { const b = Buffer.alloc(8); b.writeBigUInt64LE(BigInt(v)); return b; };

export function createIx({ payer, shareMint, backingMint, commons, rateBps, name, symbol, uri, programId = PROGRAM_ID }) {
  if (!(rateBps < 0 && rateBps >= -MAX_MELT_BPS)) throw new Error('rate must be between -1 and -5000 bps');
  const [currency, bump] = currencyAddress(shareMint, programId);
  const f = (s, max) => { const x = Buffer.from(enc.encode(s)); if (!x.length || x.length > max) throw new Error(`"${s}" must be 1-${max} bytes`); return Buffer.concat([Buffer.from([x.length]), x]); };
  const r = Buffer.alloc(2); r.writeInt16LE(rateBps);
  const data = Buffer.concat([Buffer.from([0, bump]), r, f(name, 32), f(symbol, 10), f(uri, 200)]);
  return new TransactionInstruction({
    programId,
    keys: [
      { pubkey: payer, isSigner: true, isWritable: true },
      { pubkey: currency, isSigner: false, isWritable: true },
      { pubkey: shareMint, isSigner: true, isWritable: true },
      { pubkey: backingMint, isSigner: false, isWritable: false },
      { pubkey: vaultAddress(currency, backingMint), isSigner: false, isWritable: true },
      { pubkey: commons, isSigner: false, isWritable: false },
      { pubkey: TREASURY, isSigner: false, isWritable: true },
      { pubkey: TOKEN_PROGRAM_ID, isSigner: false, isWritable: false },
      { pubkey: TOKEN_2022_PROGRAM_ID, isSigner: false, isWritable: false },
      { pubkey: ASSOCIATED_TOKEN_PROGRAM_ID, isSigner: false, isWritable: false },
      { pubkey: SystemProgram.programId, isSigner: false, isWritable: false },
    ],
    data,
  });
}

function moveKeys(user, cur, currency, a, b) {
  return [
    { pubkey: user, isSigner: true, isWritable: false },
    { pubkey: currency, isSigner: false, isWritable: true },
    { pubkey: cur.shareMint, isSigner: false, isWritable: true },
    { pubkey: cur.vault, isSigner: false, isWritable: true },
    { pubkey: cur.backingMint, isSigner: false, isWritable: false },
    { pubkey: a, isSigner: false, isWritable: true },
    { pubkey: b, isSigner: false, isWritable: true },
    { pubkey: TOKEN_PROGRAM_ID, isSigner: false, isWritable: false },
    { pubkey: TOKEN_2022_PROGRAM_ID, isSigner: false, isWritable: false },
  ];
}

/** Deposit `amount` backing from `from` (default: user's ATA) and mint shares to `toShares` (default: user's share ATA). */
export function depositIx({ user, currency, cur, amount, minShares = 0n, from, toShares, programId = PROGRAM_ID }) {
  from ??= backingAccount(user, cur.backingMint);
  toShares ??= sharesAccount(user, cur.shareMint);
  return new TransactionInstruction({ programId, keys: moveKeys(user, cur, currency, from, toShares), data: Buffer.concat([Buffer.from([1]), u64(amount), u64(minShares)]) });
}

/** Burn `shares` (u64 max = all) from `sharesFrom` and pay the backing to `to`. */
export function redeemIx({ user, currency, cur, shares = (1n << 64n) - 1n, minOut = 0n, sharesFrom, to, programId = PROGRAM_ID }) {
  sharesFrom ??= sharesAccount(user, cur.shareMint);
  to ??= backingAccount(user, cur.backingMint);
  return new TransactionInstruction({ programId, keys: moveKeys(user, cur, currency, sharesFrom, to), data: Buffer.concat([Buffer.from([2]), u64(shares), u64(minOut)]) });
}

/** Pay everything melted so far to the commons (95%) and the protocol (5%). Anyone can call it. */
export function collectIx({ payer, currency, cur, programId = PROGRAM_ID }) {
  return new TransactionInstruction({
    programId,
    keys: [
      { pubkey: payer, isSigner: true, isWritable: true },
      { pubkey: currency, isSigner: false, isWritable: true },
      { pubkey: cur.shareMint, isSigner: false, isWritable: false },
      { pubkey: cur.vault, isSigner: false, isWritable: true },
      { pubkey: cur.backingMint, isSigner: false, isWritable: false },
      { pubkey: cur.commons, isSigner: false, isWritable: false },
      { pubkey: backingAccount(cur.commons, cur.backingMint), isSigner: false, isWritable: true },
      { pubkey: TREASURY, isSigner: false, isWritable: false },
      { pubkey: backingAccount(TREASURY, cur.backingMint), isSigner: false, isWritable: true },
      { pubkey: TOKEN_PROGRAM_ID, isSigner: false, isWritable: false },
      { pubkey: ASSOCIATED_TOKEN_PROGRAM_ID, isSigner: false, isWritable: false },
      { pubkey: SystemProgram.programId, isSigner: false, isWritable: false },
    ],
    data: Buffer.from([3]),
  });
}

/** Read and decode a currency. */
export async function getCurrency(connection, currency) {
  const a = await connection.getAccountInfo(currency, 'confirmed');
  if (!a) throw new Error('currency not found');
  return decodeCurrency(a.data);
}

/** All currencies created on the program. */
export async function listCurrencies(connection, programId = PROGRAM_ID) {
  const accs = await connection.getProgramAccounts(programId, { filters: [{ dataSize: 224 }] });
  return accs.map(({ pubkey, account }) => ({ address: pubkey, ...decodeCurrency(account.data) }));
}
