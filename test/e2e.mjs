// Full local test for worgl: node test/e2e.mjs  (needs ./validator.sh running on :7999)
import {
  Connection, Keypair, LAMPORTS_PER_SOL, PublicKey, SystemProgram, Transaction, sendAndConfirmTransaction, ComputeBudgetProgram, TransactionInstruction,
} from '@solana/web3.js';
import {
  createMint, mintTo, getAccount, getMint, getOrCreateAssociatedTokenAccount, createAssociatedTokenAccountIdempotentInstruction,
  createTransferCheckedInstruction, createMintToInstruction, createSetAuthorityInstruction, AuthorityType, TOKEN_PROGRAM_ID, TOKEN_2022_PROGRAM_ID, getInterestBearingMintConfigState,
  getMetadataPointerState, getTokenMetadata, amountToUiAmount,
} from '@solana/spl-token';
import * as W from '../sdk/worgl.js';

const RPC = process.env.RPC || 'http://127.0.0.1:7999';
const c = new Connection(RPC, 'confirmed');
const L = LAMPORTS_PER_SOL;
let pass = 0, fail = 0;
const ok = (name, cond, extra = '') => { if (cond) { pass++; console.log('  ok  ', name, extra); } else { fail++; console.log('  FAIL', name, extra); } };
const fund = async (pk, sol) => { const s = await c.requestAirdrop(pk, sol * L); await c.confirmTransaction(s, 'confirmed'); };
const send = (tx, signers) => sendAndConfirmTransaction(c, tx, signers, { commitment: 'confirmed', skipPreflight: true });
const cu = () => ComputeBudgetProgram.setComputeUnitLimit({ units: 400_000 });
async function expectFail(name, fn, code) {
  try { await fn(); ok(name, false, '(went through!)'); }
  catch (e) {
    const msg = String(e.message || e) + JSON.stringify(e.transactionError || '') + JSON.stringify(e.logs || '');
    if (code == null) return ok(name, true);
    const hit = [].concat(code).some((cd) => msg.includes(`"Custom":${cd}}`) || msg.includes(`custom program error: 0x${cd.toString(16)}`));
    ok(name, hit, hit ? '' : msg.slice(0, 200));
  }
}
const tokBal = async (a) => { try { return (await getAccount(c, a, 'confirmed', TOKEN_PROGRAM_ID)).amount; } catch { return 0n; } };
const shareBal = async (a) => { try { return (await getAccount(c, a, 'confirmed', TOKEN_2022_PROGRAM_ID)).amount; } catch { return 0n; } };
const cuOf = async (sig) => (await c.getTransaction(sig, { commitment: 'confirmed', maxSupportedTransactionVersion: 0 })).meta.computeUnitsConsumed;
const chainNow = async () => (await c.getBlockTime(await c.getSlot('confirmed')));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function newCurrency(payer, backing, commons, rateBps, name = 'Test', symbol = 'TST') {
  const shareMint = Keypair.generate();
  const ix = W.createIx({ payer: payer.publicKey, shareMint: shareMint.publicKey, backingMint: backing, commons, rateBps, name, symbol, uri: 'https://worgl.example/m.json' });
  const sig = await send(new Transaction().add(cu(), ix), [payer, shareMint]);
  const [currency] = W.currencyAddress(shareMint.publicKey);
  return { currency, shareMint: shareMint.publicKey, cur: await W.getCurrency(c, currency), sig };
}
async function deposit(user, k, amount, extra = {}) {
  const tx = new Transaction().add(cu(), createAssociatedTokenAccountIdempotentInstruction(user.publicKey, W.sharesAccount(user.publicKey, k.shareMint), user.publicKey, k.shareMint, TOKEN_2022_PROGRAM_ID),
    W.depositIx({ user: user.publicKey, currency: k.currency, cur: k.cur, amount, ...extra }));
  return send(tx, [user]);
}
const redeem = (user, k, extra = {}) => send(new Transaction().add(cu(), W.redeemIx({ user: user.publicKey, currency: k.currency, cur: k.cur, ...extra })), [user]);
const collect = (payer, k) => send(new Transaction().add(cu(), W.collectIx({ payer: payer.publicKey, currency: k.currency, cur: k.cur })), [payer]);

async function main() {
  console.log('worgl e2e on', RPC);
  ok('program deployed', (await c.getAccountInfo(W.PROGRAM_ID))?.executable);
  const admin = Keypair.generate(); await fund(admin.publicKey, 50);
  const alice = Keypair.generate(); await fund(alice.publicKey, 10);
  const bob = Keypair.generate(); await fund(bob.publicKey, 10);
  const atk = Keypair.generate(); await fund(atk.publicKey, 10);
  const commonsKp = Keypair.generate(); const commons = commonsKp.publicKey; await fund(commons, 1);
  // test "USDC": 6 decimals
  const usd = await createMint(c, admin, admin.publicKey, null, 6, undefined, { commitment: 'confirmed' }, TOKEN_PROGRAM_ID);
  for (const u of [alice, bob, atk]) {
    const a = await getOrCreateAssociatedTokenAccount(c, admin, usd, u.publicKey, false, 'confirmed', {}, TOKEN_PROGRAM_ID);
    await mintTo(c, admin, usd, a.address, admin, 1_000_000_000_000n, [], { commitment: 'confirmed' }, TOKEN_PROGRAM_ID);
  }

  // ---- create ----
  const tBefore = await c.getBalance(W.TREASURY);
  const wor = await newCurrency(admin, usd, commons, W.rateForMonthlyMelt(1), 'Wörgl Dollar', 'WRG');
  ok('create: 1%/month = -1206 bps', W.rateForMonthlyMelt(1) === -1206);
  ok('create: currency stored', wor.cur.rateBps === -1206 && wor.cur.decimals === 6 && wor.cur.backingMint.equals(usd) && wor.cur.commons.equals(commons) && wor.cur.creator.equals(admin.publicKey));
  ok('create: decay matches SDK', wor.cur.decay === W.decayPerSecond(-1206));
  ok('create: vault is ATA(currency, backing)', wor.cur.vault.equals(W.vaultAddress(wor.currency, usd)) && !!(await c.getAccountInfo(wor.cur.vault)));
  ok('create: 0.05 SOL fee to treasury', (await c.getBalance(W.TREASURY)) - tBefore === W.CREATE_FEE_LAMPORTS);
  const mint = await getMint(c, wor.shareMint, 'confirmed', TOKEN_2022_PROGRAM_ID);
  const ib = getInterestBearingMintConfigState(mint);
  ok('share mint: interest-bearing at -1206, no rate authority', ib && ib.currentRate === -1206 && ib.rateAuthority.equals(PublicKey.default), JSON.stringify({ r: ib?.currentRate }));
  ok('share mint: init timestamp = currency init', ib && Number(ib.initializationTimestamp) === wor.cur.initTs);
  ok('share mint: authority = currency PDA, no freeze', mint.mintAuthority.equals(wor.currency) && mint.freezeAuthority === null && mint.decimals === 6);
  ok('share mint: metadata pointer to itself', getMetadataPointerState(mint)?.metadataAddress?.equals(wor.shareMint));
  const meta = await getTokenMetadata(c, wor.shareMint, 'confirmed');
  ok('share mint: metadata name/symbol', meta?.name === 'Wörgl Dollar (worgl)' && meta?.symbol === 'WRG', JSON.stringify([meta?.name, meta?.symbol]));
  console.log('        create CU', await cuOf(wor.sig));

  // ---- create: bad inputs ----
  for (const [name, rate] of [['create: rate 0 refused', 0], ['create: positive rate refused', 100], ['create: rate below -5000 refused', -5001]]) {
    const sm = Keypair.generate();
    const ix = W.createIx({ payer: admin.publicKey, shareMint: sm.publicKey, backingMint: usd, commons, rateBps: -10, name: 'x', symbol: 'x', uri: 'x' });
    ix.data.writeInt16LE(rate, 2);
    await expectFail(name, () => send(new Transaction().add(cu(), ix), [admin, sm]), 5);
  }
  {
    const sm = Keypair.generate();
    const ix = W.createIx({ payer: admin.publicKey, shareMint: sm.publicKey, backingMint: usd, commons, rateBps: -10, name: 'x', symbol: 'x', uri: 'x' });
    ix.keys[6].pubkey = atk.publicKey;
    await expectFail('create: fee must go to the real treasury', () => send(new Transaction().add(cu(), ix), [admin, sm]), 4);
  }
  {
    const sm = Keypair.generate();
    const ix = W.createIx({ payer: admin.publicKey, shareMint: sm.publicKey, backingMint: usd, commons, rateBps: -10, name: 'x', symbol: 'x', uri: 'x' });
    ix.data[1] = (ix.data[1] + 1) % 256; // wrong bump
    await expectFail('create: wrong PDA bump refused', () => send(new Transaction().add(cu(), ix), [admin, sm]), 4);
  }
  {
    const sm = Keypair.generate();
    const ix = W.createIx({ payer: admin.publicKey, shareMint: sm.publicKey, backingMint: wor.shareMint, commons, rateBps: -10, name: 'x', symbol: 'x', uri: 'x' });
    await expectFail('create: Token-2022 backing refused', () => send(new Transaction().add(cu(), ix), [admin, sm]), 9);
  }

  {
    const sm = Keypair.generate();
    const [cpda] = W.currencyAddress(sm.publicKey);
    const ix = W.createIx({ payer: admin.publicKey, shareMint: sm.publicKey, backingMint: usd, commons: cpda, rateBps: -10, name: 'x', symbol: 'x', uri: 'x' });
    await expectFail('create: commons cannot be the currency itself', () => send(new Transaction().add(cu(), ix), [admin, sm]), 4);
  }
  {
    // someone front-runs by sending lamports to the currency PDA and the share mint: create still works
    const sm = Keypair.generate();
    const [cpda] = W.currencyAddress(sm.publicKey);
    await send(new Transaction().add(SystemProgram.transfer({ fromPubkey: atk.publicKey, toPubkey: cpda, lamports: 900_000 }), SystemProgram.transfer({ fromPubkey: atk.publicKey, toPubkey: sm.publicKey, lamports: 900_000 })), [atk]);
    const ix = W.createIx({ payer: admin.publicKey, shareMint: sm.publicKey, backingMint: usd, commons, rateBps: -10, name: 'x', symbol: 'x', uri: 'x' });
    await send(new Transaction().add(cu(), ix), [admin, sm]);
    ok('create: pre-funded addresses cannot block a currency', (await W.getCurrency(c, cpda)).rateBps === -10);
  }
  {
    // same share mint twice
    const sm = Keypair.generate();
    const mk = () => W.createIx({ payer: admin.publicKey, shareMint: sm.publicKey, backingMint: usd, commons, rateBps: -10, name: 'x', symbol: 'x', uri: 'x' });
    await send(new Transaction().add(cu(), mk()), [admin, sm]);
    await expectFail('create: same currency twice refused', () => send(new Transaction().add(cu(), mk()), [admin, sm]));
  }

  // ---- deposit / redeem at 1%/month ----
  const aUsd = W.backingAccount(alice.publicKey, usd), bUsd = W.backingAccount(bob.publicKey, usd);
  const aSh = W.sharesAccount(alice.publicKey, wor.shareMint), bSh = W.sharesAccount(bob.publicKey, wor.shareMint);
  const a0 = await tokBal(aUsd);
  const dsig = await deposit(alice, wor, 1_000_000_000n); // 1000 USD
  console.log('        deposit CU', await cuOf(dsig));
  const s = await shareBal(aSh);
  ok('deposit: 1000 in, ~1000 shares', s >= 1_000_000_000n && s < 1_000_020_000n, String(s));
  ok('deposit: backing left alice', a0 - (await tokBal(aUsd)) === 1_000_000_000n);
  ok('deposit: vault holds it', (await tokBal(wor.cur.vault)) === 1_000_000_000n);
  await expectFail('deposit: 0 refused', () => deposit(alice, wor, 0n), 6);
  await expectFail('deposit: min_shares slippage', () => deposit(alice, wor, 1_000_000n, { minShares: 2_000_000n }), 7);
  await expectFail('deposit: wrong vault refused', async () => {
    const ix = W.depositIx({ user: alice.publicKey, currency: wor.currency, cur: wor.cur, amount: 1_000n }); ix.keys[3].pubkey = aUsd; return send(new Transaction().add(ix), [alice]);
  }, 4);
  await expectFail('deposit: from someone else\'s account refused', () => send(new Transaction().add(W.depositIx({ user: atk.publicKey, currency: wor.currency, cur: wor.cur, amount: 1_000n, from: aUsd })), [atk]));
  await expectFail('deposit: fake currency account refused', async () => {
    const ix = W.depositIx({ user: alice.publicKey, currency: wor.currency, cur: wor.cur, amount: 1_000n }); ix.keys[1].pubkey = wor.cur.vault; return send(new Transaction().add(ix), [alice]);
  }, 10);

  // shares are normal tokens: alice gives bob 400 shares
  await send(new Transaction().add(
    createAssociatedTokenAccountIdempotentInstruction(alice.publicKey, bSh, bob.publicKey, wor.shareMint, TOKEN_2022_PROGRAM_ID),
    createTransferCheckedInstruction(aSh, wor.shareMint, bSh, alice.publicKey, 400_000_000n, 6, [], TOKEN_2022_PROGRAM_ID)), [alice]);
  ok('transfer: shares move like any token', (await shareBal(bSh)) === 400_000_000n);

  // attacker cannot burn alice's shares or mint new ones
  await expectFail('redeem: attacker cannot redeem alice\'s shares', () => redeem(atk, wor, { sharesFrom: aSh, shares: 1_000n }));
  await expectFail('mint: nobody but the program can mint shares', () => send(new Transaction().add(createMintToInstruction(wor.shareMint, W.sharesAccount(atk.publicKey, wor.shareMint), atk.publicKey, 1n, [], TOKEN_2022_PROGRAM_ID)), [atk]));
  await expectFail('redeem: min_out slippage', () => redeem(bob, wor, { shares: 1_000_000n, minOut: 2_000_000n }), 7);

  // bob redeems everything he has
  const b0 = await tokBal(bUsd);
  const rsig = await redeem(bob, wor);
  console.log('        redeem CU', await cuOf(rsig));
  const got = (await tokBal(bUsd)) - b0;
  ok('redeem: 400 shares pay just under 400', got <= 400_000_000n && got > 399_990_000n, String(got));
  ok('redeem: shares burned', (await shareBal(bSh)) === 0n);

  // ---- fast melt: 50%/yr, watch it melt in real time ----
  const fast = await newCurrency(admin, usd, commons, -5000, 'Fast', 'FST');
  await deposit(alice, fast, 100_000_000_000n); // 100k USD
  const fSh = W.sharesAccount(alice.publicKey, fast.shareMint);
  const sh = await shareBal(fSh);
  await sleep(25_000);
  const now = await chainNow();
  const idx = W.currencyIndex(fast.cur, now);
  const val = W.valueOf(sh, idx);
  ok('melt: value fell after 25 s', val < 100_000_000_000n && val > 99_990_000_000n, `${Number(100_000_000_000n - val) / 1e6} USD melted`);
  const ui = await amountToUiAmount(c, alice, fast.shareMint, sh, TOKEN_2022_PROGRAM_ID);
  ok('melt: wallets (Token-2022 UI amount) show the same value', Math.abs(Number(ui) - Number(val) / 1e6) < 0.05, `ui ${ui} vs ${Number(val) / 1e6}`);

  // collect pays the melted part: 95% commons, 5% treasury, vault keeps what holders are owed
  const csig = await collect(atk, fast); // anyone can crank
  console.log('        collect CU', await cuOf(csig));
  const cBal = await tokBal(W.backingAccount(commons, usd)), tBal = await tokBal(W.backingAccount(W.TREASURY, usd));
  ok('collect: commons got the melt', cBal > 0n, `${Number(cBal) / 1e6} USD`);
  ok('collect: 5% to protocol', tBal === ((cBal + tBal) * 500n) / 10_000n, `${Number(tBal) / 1e6} USD`);
  const fc = await W.getCurrency(c, fast.currency);
  ok('collect: stats recorded', fc.totalCommons === cBal && fc.totalProtocol === tBal);
  const vAfter = await tokBal(fast.cur.vault);
  const idx2 = W.currencyIndex(fast.cur, await chainNow());
  ok('collect: vault still covers every holder', vAfter >= W.valueOf(sh, idx2), `vault ${vAfter} owed ${W.valueOf(sh, idx2)}`);
  await expectFail('collect: payout to a fake commons account refused', async () => {
    const ix = W.collectIx({ payer: atk.publicKey, currency: fast.currency, cur: fast.cur }); ix.keys[6].pubkey = W.backingAccount(atk.publicKey, usd); return send(new Transaction().add(ix), [atk]);
  });
  await expectFail('collect: different commons owner refused', async () => {
    const ix = W.collectIx({ payer: atk.publicKey, currency: fast.currency, cur: fast.cur }); ix.keys[5].pubkey = atk.publicKey; ix.keys[6].pubkey = W.backingAccount(atk.publicKey, usd); return send(new Transaction().add(ix), [atk]);
  }, 4);
  // second collect right away moves almost nothing
  await collect(atk, fast);
  ok('collect: idempotent (only new melt)', (await tokBal(W.backingAccount(commons, usd))) - cBal < 20_000n);

  // donations to the vault go to the commons
  const c0 = await tokBal(W.backingAccount(commons, usd));
  await send(new Transaction().add(createTransferCheckedInstruction(W.backingAccount(bob.publicKey, usd), usd, fast.cur.vault, bob.publicKey, 1_000_000n, 6, [], TOKEN_PROGRAM_ID)), [bob]);
  await collect(atk, fast);
  const dGain = (await tokBal(W.backingAccount(commons, usd))) - c0;
  ok('collect: a donation to the vault reaches the commons (95%)', dGain >= 950_000n, String(dGain));

  // alice leaves; afterwards the vault drains fully to the commons
  const a1 = await tokBal(aUsd);
  await redeem(alice, fast);
  const out = (await tokBal(aUsd)) - a1;
  ok('redeem: alice gets the melted value', out < 100_000_000_000n && out > 99_980_000_000n, `${Number(out) / 1e6} USD`);
  await collect(atk, fast);
  ok('empty currency: vault drained to commons/protocol', (await tokBal(fast.cur.vault)) === 0n);


  // the commons hands its ATA to someone else: collect skips the commons side, still pays the protocol
  {
    const k = await newCurrency(admin, usd, commons, -5000, 'Skip', 'SKP');
    await deposit(alice, k, 50_000_000_000n);
    await sleep(3000); await collect(admin, k);
    const cta = W.backingAccount(commons, usd);
    await send(new Transaction().add(createSetAuthorityInstruction(cta, commons, AuthorityType.AccountOwner, atk.publicKey, [], TOKEN_PROGRAM_ID)), [commonsKp]);
    const cb = await tokBal(cta), tb = await tokBal(W.backingAccount(W.TREASURY, usd));
    await sleep(4000);
    let went = true; try { await collect(admin, k); } catch { went = false; }
    ok('collect: a reassigned commons ATA does not brick collect', went);
    ok('collect: commons side skipped, protocol still paid', (await tokBal(cta)) === cb && (await tokBal(W.backingAccount(W.TREASURY, usd))) > tb);
    await redeem(alice, k);
    ok('collect: holders still exit normally', (await shareBal(W.sharesAccount(alice.publicKey, k.shareMint))) === 0n);
  }
  // ---- many holders: everyone can always exit ----
  const many = await newCurrency(admin, usd, Keypair.generate().publicKey, -5000, 'Many', 'MNY');
  const users = [alice, bob, atk];
  for (const u of users) for (let k = 0; k < 3; k++) await deposit(u, many, BigInt(1_000_003 * (k + 7)));
  await sleep(4000); await collect(admin, many); await sleep(3000);
  let allOut = true;
  for (const u of users) { try { await redeem(u, many); } catch (e) { allOut = false; console.log(e.message); } }
  ok('solvency: every holder redeems after collects', allOut);
  await collect(admin, many);
  ok('solvency: nothing stuck at the end', (await tokBal(many.cur.vault)) === 0n);

  // ---- listing ----
  const all = await W.listCurrencies(c);
  ok('list: currencies discoverable on chain', all.length >= 4, String(all.length));

  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
}
main().catch((e) => { console.error(e); process.exit(1); });
