//! worgl: melting money on Solana.
//!
//! Anyone can create a currency backed 1:1 by an SPL token (USDC, wrapped SOL, ...). Balances
//! melt at a fixed yearly rate, like the stamp scrip of Wörgl, Austria (1932-33). The value that
//! melts away is not destroyed: it is paid out of the vault to the currency's commons (95%) and
//! to the protocol (5%). Holding is taxed, spending is free.
//!
//! How it works
//!   * Holders own SHARES: a Token-2022 mint with the interest-bearing extension set to the
//!     currency's negative rate. Wallets that support the extension show the melted value.
//!   * One share is worth I(t) backing units, I(t) ~ exp(rate * t / year), t = seconds since
//!     creation. The program computes its own I(t) with integer math (within ~1e-12 a year of the
//!     exact curve wallets display). Every amount is rounded against the holder relative to that
//!     index and collect keeps one unit spare, so the vault covers every holder's redemption.
//!   * The backing mint's own authorities are outside the program: a backing with a freeze
//!     authority (USDC has one, held by Circle) can freeze the vault and stop redemptions.
//!   * deposit: backing in, floor(amount / I) shares out.
//!   * redeem:  shares burned, floor(shares * I) backing out.
//!   * collect: anyone can call it. What the vault holds above what holders are owed (plus one
//!     unit) is paid to the commons ATA (95%) and the treasury ATA (5%). If either ATA is frozen or
//!     no longer owned by its owner, that side is skipped and its share stays in the vault.
//!   * Every currency's token name ends in " (worgl)" so a currency cannot pose as its backing.
//!
//! There is no admin and no pause, and no way to change a currency after it is created. Once the
//! program's upgrade authority is removed, nobody can change the program either. The share mint has no freeze authority, no rate authority and no other minter.
//!
//! Instructions (first data byte):
//!   0 create  [bump (canonical), rate i16, name_len, name, symbol_len, symbol, uri_len, uri]
//!             payer(s,w) currency(w) share_mint(s,w) backing_mint vault(w) commons treasury(w)
//!             token_program token_2022 ata_program system_program
//!   1 deposit [amount u64, min_shares u64]
//!             user(s) currency(w) share_mint(w) vault(w) backing_mint from(w) to_shares(w)
//!             token_program token_2022
//!   2 redeem  [shares u64 (u64::MAX = all), min_out u64]
//!             user(s) currency(w) share_mint(w) vault(w) backing_mint shares_from(w) to(w)
//!             token_program token_2022
//!   3 collect []
//!             payer(s,w) currency(w) share_mint vault(w) backing_mint commons commons_ta(w)
//!             treasury treasury_ta(w) token_program ata_program system_program
#![no_std]

use pinocchio::{
    account_info::AccountInfo,
    cpi::invoke_signed,
    instruction::{AccountMeta, Instruction, Seed, Signer},
    program_entrypoint,
    program_error::ProgramError,
    pubkey::{find_program_address, Pubkey},
    sysvars::{clock::Clock, rent::Rent, Sysvar},
    ProgramResult,
};
use pinocchio_system::instructions::{Allocate, Assign, CreateAccount, Transfer};

program_entrypoint!(process);
pinocchio::no_allocator!();
// Same as pinocchio's nostd_panic_handler!() minus #[no_mangle], which current rustc rejects on
// the panic_handler lang item (needed to build SBPF v3, the only format mainnet still deploys).
#[cfg(target_os = "solana")]
#[panic_handler]
fn panic_handler(info: &core::panic::PanicInfo<'_>) -> ! {
    if let Some(location) = info.location() {
        unsafe {
            pinocchio::syscalls::sol_panic_(location.file().as_ptr(), location.file().len() as u64, location.line() as u64, location.column() as u64)
        }
    } else {
        pinocchio::log::sol_log("** PANICKED **");
        unsafe { pinocchio::syscalls::abort() }
    }
}
#[cfg(not(target_os = "solana"))]
mod __private_panic_handler {
    extern crate std as __std;
}

pub const TOKEN_PROGRAM: Pubkey = five8_const::decode_32_const("TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA");
pub const TOKEN_2022_PROGRAM: Pubkey = five8_const::decode_32_const("TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb");
pub const ATA_PROGRAM: Pubkey = five8_const::decode_32_const("ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL");
pub const SYSTEM_PROGRAM: Pubkey = [0u8; 32];
/// Receives the creation fee and the protocol share of every melt.
pub const TREASURY: Pubkey = five8_const::decode_32_const("2SKjtSksnXk28nKYFnSNVuhdM7yzUtJZAvVyG6h5ZwG4");

pub const CREATE_FEE: u64 = 50_000_000; // 0.05 SOL
pub const PROTOCOL_BPS: u128 = 500; // 5% of melted value
pub const MAX_MELT_BPS: i16 = 5_000; // at most 50% a year (continuous rate)
/// Token-2022 interest-bearing extension year: 365.24 days.
pub const SECONDS_PER_YEAR: u128 = 31_556_736;
pub const ONE: u128 = 1 << 64; // Q64.64 fixed point

pub const CURRENCY_SEED: &[u8] = b"currency";
pub const CURRENCY_TAG: u8 = 0xC1;
pub const CURRENCY_LEN: usize = 224;
/// Token-2022 mint with InterestBearingConfig + MetadataPointer (spl-token getMintLen).
pub const SHARE_MINT_BASE_LEN: usize = 290;
/// Appended to every currency's token name.
pub const NAME_TAG: &[u8] = b" (worgl)";

// errors
const E_ACCOUNTS: u32 = 1;
const E_DATA: u32 = 2;
const E_SIGNER: u32 = 3;
const E_KEY: u32 = 4;
const E_RATE: u32 = 5;
const E_AMOUNT: u32 = 6;
const E_SLIPPAGE: u32 = 7;
const E_MATH: u32 = 8;
const E_BACKING: u32 = 9;
const E_CURRENCY: u32 = 10;

#[inline(always)]
fn err(c: u32) -> ProgramError {
    ProgramError::Custom(c)
}

pub fn process(program_id: &Pubkey, accounts: &[AccountInfo], data: &[u8]) -> ProgramResult {
    let (&tag, rest) = data.split_first().ok_or(err(E_DATA))?;
    match tag {
        0 => create(program_id, accounts, rest),
        1 => deposit(program_id, accounts, rest),
        2 => redeem(program_id, accounts, rest),
        3 => collect(program_id, accounts),
        _ => Err(err(E_DATA)),
    }
}

// ---------- math (pure, tested off-chain) ----------

/// Per-second decay factor in Q64.64 for a negative yearly rate in basis points:
/// d = exp(-x), x = |rate| / 10_000 / SECONDS_PER_YEAR, using 1 - x + x^2/2 (x < 2e-8, the
/// cubic term is below one Q64 unit).
pub fn decay_per_second(rate_bps: i16) -> u128 {
    let r = (-(rate_bps as i32)) as u128;
    let x = r * ONE / (10_000 * SECONDS_PER_YEAR);
    ONE - x + x * x / (2 * ONE)
}

/// I(dt) = d^dt in Q64.64, each multiplication rounded down. This index is the program's
/// definition of value; it stays within ~1e-12 a year of exp(rate * t).
pub fn index_at(d: u128, dt: u64) -> u128 {
    let mut result = ONE;
    let mut base = d;
    let mut e = dt;
    while e > 0 {
        if e & 1 == 1 {
            result = (result * base) >> 64;
        }
        e >>= 1;
        if e > 0 {
            base = (base * base) >> 64;
        }
    }
    result
}

/// Backing value of `shares`, rounded down.
pub fn value_of(shares: u64, index: u128) -> u64 {
    ((shares as u128 * index) >> 64) as u64
}

/// Shares for `amount` backing, rounded down. None if the index is zero or the result overflows.
pub fn shares_for(amount: u64, index: u128) -> Option<u64> {
    if index == 0 {
        return None;
    }
    let s = ((amount as u128) << 64) / index;
    if s > u64::MAX as u128 {
        None
    } else {
        Some(s as u64)
    }
}

/// What the vault must keep for `supply` shares: the exact value rounded up, plus one unit.
pub fn owed_for(supply: u64, index: u128) -> u128 {
    if supply == 0 {
        return 0;
    }
    let p = supply as u128 * index;
    (p >> 64) + if p & (ONE - 1) != 0 { 1 } else { 0 } + 1
}

/// Split a melt surplus into (commons, protocol).
pub fn split_surplus(surplus: u64) -> (u64, u64) {
    let protocol = (surplus as u128 * PROTOCOL_BPS / 10_000) as u64;
    (surplus - protocol, protocol)
}

// ---------- currency account ----------

struct Currency {
    bump: u8,
    decimals: u8,
    init_ts: i64,
    decay: u128,
    share_mint: Pubkey,
    backing_mint: Pubkey,
    vault: Pubkey,
    commons: Pubkey,
}

fn rd_u64(d: &[u8], o: usize) -> u64 {
    let mut x = [0u8; 8];
    x.copy_from_slice(&d[o..o + 8]);
    u64::from_le_bytes(x)
}

fn rd_key(d: &[u8], o: usize) -> Pubkey {
    let mut k = [0u8; 32];
    k.copy_from_slice(&d[o..o + 32]);
    k
}

fn load(program_id: &Pubkey, currency: &AccountInfo) -> Result<Currency, ProgramError> {
    if !currency.is_owned_by(program_id) || currency.data_len() != CURRENCY_LEN {
        return Err(err(E_CURRENCY));
    }
    let d = currency.try_borrow_data()?;
    if d[0] != CURRENCY_TAG {
        return Err(err(E_CURRENCY));
    }
    let mut dec = [0u8; 16];
    dec.copy_from_slice(&d[16..32]);
    Ok(Currency {
        bump: d[1],
        decimals: d[2],
        init_ts: rd_u64(&d, 8) as i64,
        decay: u128::from_le_bytes(dec),
        share_mint: rd_key(&d, 32),
        backing_mint: rd_key(&d, 64),
        vault: rd_key(&d, 96),
        commons: rd_key(&d, 128),
    })
}

/// Add `v` to the u64 counter at offset `o` (saturating: statistics only).
fn bump_stat(currency: &AccountInfo, o: usize, v: u64) -> ProgramResult {
    let mut d = currency.try_borrow_mut_data()?;
    let n = rd_u64(&d, o).saturating_add(v);
    d[o..o + 8].copy_from_slice(&n.to_le_bytes());
    Ok(())
}
const STAT_IN: usize = 192;
const STAT_OUT: usize = 200;
const STAT_COMMONS: usize = 208;
const STAT_PROTOCOL: usize = 216;

fn now_index(c: &Currency) -> Result<u128, ProgramError> {
    let now = Clock::get()?.unix_timestamp;
    let dt = if now > c.init_ts { (now - c.init_ts) as u64 } else { 0 };
    Ok(index_at(c.decay, dt))
}

/// Token amount of a token account (base layout, both token programs).
fn ta_amount(ta: &AccountInfo, tp: &Pubkey, mint: &Pubkey) -> Result<u64, ProgramError> {
    if !ta.is_owned_by(tp) || ta.data_len() < 165 {
        return Err(err(E_KEY));
    }
    let d = ta.try_borrow_data()?;
    if &d[0..32] != mint {
        return Err(err(E_KEY));
    }
    Ok(rd_u64(&d, 64))
}

// ---------- create ----------

fn create(program_id: &Pubkey, accounts: &[AccountInfo], d: &[u8]) -> ProgramResult {
    let [payer, currency, share_mint, backing_mint, vault, commons, treasury, token_program, token_2022, ata_program, system_program, ..] =
        accounts
    else {
        return Err(err(E_ACCOUNTS));
    };
    if !payer.is_signer() || !share_mint.is_signer() {
        return Err(err(E_SIGNER));
    }
    if token_program.key() != &TOKEN_PROGRAM
        || token_2022.key() != &TOKEN_2022_PROGRAM
        || ata_program.key() != &ATA_PROGRAM
        || system_program.key() != &SYSTEM_PROGRAM
        || treasury.key() != &TREASURY
    {
        return Err(err(E_KEY));
    }
    if commons.key() == &[0u8; 32] {
        return Err(err(E_KEY));
    }
    // data
    if d.len() < 4 {
        return Err(err(E_DATA));
    }
    let bump = d[0];
    let rate = i16::from_le_bytes([d[1], d[2]]);
    if rate >= 0 || rate < -MAX_MELT_BPS {
        return Err(err(E_RATE));
    }
    let mut o = 3;
    let mut field = |max: usize| -> Result<&[u8], ProgramError> {
        let n = *d.get(o).ok_or(err(E_DATA))? as usize;
        if n == 0 || n > max {
            return Err(err(E_DATA));
        }
        let s = d.get(o + 1..o + 1 + n).ok_or(err(E_DATA))?;
        o += 1 + n;
        Ok(s)
    };
    let name = field(32)?;
    let symbol = field(10)?;
    let uri = field(200)?;
    // backing: an initialized classic SPL mint
    if !backing_mint.is_owned_by(&TOKEN_PROGRAM) || backing_mint.data_len() != 82 {
        return Err(err(E_BACKING));
    }
    let decimals = {
        let md = backing_mint.try_borrow_data()?;
        if md[45] != 1 {
            return Err(err(E_BACKING));
        }
        md[44]
    };
    // currency PDA
    let b = [bump];
    let seeds = [Seed::from(CURRENCY_SEED), Seed::from(share_mint.key().as_ref()), Seed::from(&b)];
    let (expect, canonical) = find_program_address(&[CURRENCY_SEED, share_mint.key().as_ref()], program_id);
    if currency.key() != &expect || bump != canonical || currency.data_len() != 0 || currency.is_owned_by(program_id) {
        return Err(err(E_KEY));
    }
    if commons.key() == currency.key() {
        return Err(err(E_KEY));
    }
    let signer = [Signer::from(&seeds)];

    // creation fee
    Transfer { from: payer, to: treasury, lamports: CREATE_FEE }.invoke()?;

    // share mint: Token-2022 + metadata pointer + interest-bearing (negative rate, no authority)
    let meta_len = 4 + 32 + 32 + 4 + name.len() + NAME_TAG.len() + 4 + symbol.len() + 4 + uri.len() + 4;
    let rent = Rent::get()?;
    create_tolerant(payer, share_mint, rent.minimum_balance(SHARE_MINT_BASE_LEN + meta_len), SHARE_MINT_BASE_LEN, &TOKEN_2022_PROGRAM, &[])?;
    let mut mp = [0u8; 66];
    mp[0] = 39; // MetadataPointerExtension
    mp[1] = 0; // Initialize
    // authority: none (zeros); metadata address: the mint itself
    mp[34..66].copy_from_slice(share_mint.key());
    t22(token_2022, share_mint, &mp, &signer)?;
    let mut ib = [0u8; 36];
    ib[0] = 33; // InterestBearingMintExtension
    ib[1] = 0; // Initialize
    // rate authority: none (zeros)
    ib[34..36].copy_from_slice(&rate.to_le_bytes());
    t22(token_2022, share_mint, &ib, &signer)?;
    let mut m2 = [0u8; 35];
    m2[0] = 20; // InitializeMint2
    m2[1] = decimals;
    m2[2..34].copy_from_slice(currency.key());
    m2[34] = 0; // no freeze authority
    t22(token_2022, share_mint, &m2, &signer)?;
    // token metadata (name/symbol/uri), update authority = currency PDA (no instruction ever uses it)
    let mut md = [0u8; 8 + 4 + 32 + 8 + 4 + 10 + 4 + 200];
    md[0..8].copy_from_slice(&[210, 225, 30, 162, 88, 184, 77, 141]);
    let mut p = 8;
    md[p..p + 4].copy_from_slice(&((name.len() + NAME_TAG.len()) as u32).to_le_bytes());
    md[p + 4..p + 4 + name.len()].copy_from_slice(name);
    md[p + 4 + name.len()..p + 4 + name.len() + NAME_TAG.len()].copy_from_slice(NAME_TAG);
    p += 4 + name.len() + NAME_TAG.len();
    for s in [symbol, uri] {
        md[p..p + 4].copy_from_slice(&(s.len() as u32).to_le_bytes());
        md[p + 4..p + 4 + s.len()].copy_from_slice(s);
        p += 4 + s.len();
    }
    let ix = Instruction {
        program_id: &TOKEN_2022_PROGRAM,
        accounts: &[
            AccountMeta::writable(share_mint.key()),
            AccountMeta::readonly(currency.key()),
            AccountMeta::readonly(share_mint.key()),
            AccountMeta::readonly_signer(currency.key()),
        ],
        data: &md[..p],
    };
    invoke_signed(&ix, &[share_mint, currency, share_mint, currency], &signer)?;

    // vault = ATA(currency, backing_mint); the ATA program checks the address
    ata_create(payer, vault, currency, backing_mint, system_program, token_program)?;

    // currency account
    let clock = Clock::get()?;
    create_tolerant(payer, currency, rent.minimum_balance(CURRENCY_LEN), CURRENCY_LEN, program_id, &signer)?;
    let mut cd = currency.try_borrow_mut_data()?;
    cd[0] = CURRENCY_TAG;
    cd[1] = bump;
    cd[2] = decimals;
    cd[4..6].copy_from_slice(&rate.to_le_bytes());
    cd[8..16].copy_from_slice(&clock.unix_timestamp.to_le_bytes());
    cd[16..32].copy_from_slice(&decay_per_second(rate).to_le_bytes());
    cd[32..64].copy_from_slice(share_mint.key());
    cd[64..96].copy_from_slice(backing_mint.key());
    cd[96..128].copy_from_slice(vault.key());
    cd[128..160].copy_from_slice(commons.key());
    cd[160..192].copy_from_slice(payer.key());
    Ok(())
}

/// Create an account even if someone sent lamports to its address first (anti front-running).
fn create_tolerant(payer: &AccountInfo, acct: &AccountInfo, need: u64, space: usize, owner: &Pubkey, signer: &[Signer]) -> ProgramResult {
    let have = acct.lamports();
    if have == 0 {
        return CreateAccount { from: payer, to: acct, lamports: need, space: space as u64, owner }.invoke_signed(signer);
    }
    if acct.data_len() != 0 || !acct.is_owned_by(&SYSTEM_PROGRAM) {
        return Err(err(E_KEY));
    }
    if have < need {
        Transfer { from: payer, to: acct, lamports: need - have }.invoke()?;
    }
    Allocate { account: acct, space: space as u64 }.invoke_signed(signer)?;
    Assign { account: acct, owner }.invoke_signed(signer)
}

/// Token-2022 instruction on the share mint alone (extension/mint initializers).
fn t22(token_2022: &AccountInfo, mint: &AccountInfo, data: &[u8], _signer: &[Signer]) -> ProgramResult {
    let _ = token_2022;
    let ix = Instruction { program_id: &TOKEN_2022_PROGRAM, accounts: &[AccountMeta::writable(mint.key())], data };
    invoke_signed(&ix, &[mint], &[])
}

fn ata_create(
    payer: &AccountInfo,
    ata: &AccountInfo,
    owner: &AccountInfo,
    mint: &AccountInfo,
    system_program: &AccountInfo,
    token_program: &AccountInfo,
) -> ProgramResult {
    let ix = Instruction {
        program_id: &ATA_PROGRAM,
        accounts: &[
            AccountMeta::writable_signer(payer.key()),
            AccountMeta::writable(ata.key()),
            AccountMeta::readonly(owner.key()),
            AccountMeta::readonly(mint.key()),
            AccountMeta::readonly(system_program.key()),
            AccountMeta::readonly(token_program.key()),
        ],
        data: &[1], // CreateIdempotent
    };
    invoke_signed(&ix, &[payer, ata, owner, mint, system_program, token_program], &[])
}

// ---------- deposit / redeem ----------

fn check_common(
    c: &Currency,
    share_mint: &AccountInfo,
    vault: &AccountInfo,
    backing_mint: &AccountInfo,
    token_program: &AccountInfo,
    token_2022: &AccountInfo,
) -> ProgramResult {
    if share_mint.key() != &c.share_mint
        || vault.key() != &c.vault
        || backing_mint.key() != &c.backing_mint
        || token_program.key() != &TOKEN_PROGRAM
        || token_2022.key() != &TOKEN_2022_PROGRAM
    {
        return Err(err(E_KEY));
    }
    Ok(())
}

fn deposit(program_id: &Pubkey, accounts: &[AccountInfo], d: &[u8]) -> ProgramResult {
    let [user, currency, share_mint, vault, backing_mint, from, to_shares, token_program, token_2022, ..] = accounts else {
        return Err(err(E_ACCOUNTS));
    };
    if !user.is_signer() {
        return Err(err(E_SIGNER));
    }
    if d.len() < 16 {
        return Err(err(E_DATA));
    }
    let amount = rd_u64(d, 0);
    let min_shares = rd_u64(d, 8);
    let c = load(program_id, currency)?;
    check_common(&c, share_mint, vault, backing_mint, token_program, token_2022)?;
    if amount == 0 {
        return Err(err(E_AMOUNT));
    }
    let index = now_index(&c)?;
    let shares = shares_for(amount, index).ok_or(err(E_MATH))?;
    if shares == 0 {
        return Err(err(E_AMOUNT));
    }
    if shares < min_shares {
        return Err(err(E_SLIPPAGE));
    }
    let before = ta_amount(vault, &TOKEN_PROGRAM, &c.backing_mint)?;
    transfer_checked(&TOKEN_PROGRAM, from, backing_mint, vault, user, amount, c.decimals, &[])?;
    let after = ta_amount(vault, &TOKEN_PROGRAM, &c.backing_mint)?;
    if after.checked_sub(before) != Some(amount) {
        return Err(err(E_MATH));
    }
    let b = [c.bump];
    let seeds = [Seed::from(CURRENCY_SEED), Seed::from(c.share_mint.as_ref()), Seed::from(&b)];
    mint_to_checked(share_mint, to_shares, currency, shares, c.decimals, &[Signer::from(&seeds)])?;
    bump_stat(currency, STAT_IN, amount)
}

fn redeem(program_id: &Pubkey, accounts: &[AccountInfo], d: &[u8]) -> ProgramResult {
    let [user, currency, share_mint, vault, backing_mint, shares_from, to, token_program, token_2022, ..] = accounts else {
        return Err(err(E_ACCOUNTS));
    };
    if !user.is_signer() {
        return Err(err(E_SIGNER));
    }
    if d.len() < 16 {
        return Err(err(E_DATA));
    }
    let mut shares = rd_u64(d, 0);
    let min_out = rd_u64(d, 8);
    let c = load(program_id, currency)?;
    check_common(&c, share_mint, vault, backing_mint, token_program, token_2022)?;
    if shares == u64::MAX {
        shares = ta_amount(shares_from, &TOKEN_2022_PROGRAM, &c.share_mint)?;
    }
    if shares == 0 {
        return Err(err(E_AMOUNT));
    }
    let index = now_index(&c)?;
    let vault_bal = ta_amount(vault, &TOKEN_PROGRAM, &c.backing_mint)?;
    let out = value_of(shares, index);
    if out > vault_bal {
        return Err(err(E_MATH));
    }
    if out < min_out {
        return Err(err(E_SLIPPAGE));
    }
    // burn first: the token program checks that `user` owns (or is delegate for) the shares
    burn_checked(shares_from, share_mint, user, shares, c.decimals)?;
    if out > 0 {
        let b = [c.bump];
        let seeds = [Seed::from(CURRENCY_SEED), Seed::from(c.share_mint.as_ref()), Seed::from(&b)];
        transfer_checked(&TOKEN_PROGRAM, vault, backing_mint, to, currency, out, c.decimals, &[Signer::from(&seeds)])?;
    }
    bump_stat(currency, STAT_OUT, out)
}

// ---------- collect ----------

fn collect(program_id: &Pubkey, accounts: &[AccountInfo]) -> ProgramResult {
    let [payer, currency, share_mint, vault, backing_mint, commons, commons_ta, treasury, treasury_ta, token_program, ata_program, system_program, ..] =
        accounts
    else {
        return Err(err(E_ACCOUNTS));
    };
    if !payer.is_signer() {
        return Err(err(E_SIGNER));
    }
    let c = load(program_id, currency)?;
    if share_mint.key() != &c.share_mint
        || vault.key() != &c.vault
        || backing_mint.key() != &c.backing_mint
        || commons.key() != &c.commons
        || treasury.key() != &TREASURY
        || token_program.key() != &TOKEN_PROGRAM
        || ata_program.key() != &ATA_PROGRAM
        || system_program.key() != &SYSTEM_PROGRAM
    {
        return Err(err(E_KEY));
    }
    // payouts go only to the canonical ATAs (the ATA program checks the addresses when it creates
    // them); a side whose ATA is frozen or was handed to another owner is skipped
    let commons_ok = payable_ata(payer, commons_ta, commons, backing_mint, system_program, token_program)?;
    let treasury_ok = payable_ata(payer, treasury_ta, treasury, backing_mint, system_program, token_program)?;

    let supply = {
        if !share_mint.is_owned_by(&TOKEN_2022_PROGRAM) {
            return Err(err(E_KEY));
        }
        let md = share_mint.try_borrow_data()?;
        rd_u64(&md, 36)
    };
    let index = now_index(&c)?;
    let owed = owed_for(supply, index);
    let bal = ta_amount(vault, &TOKEN_PROGRAM, &c.backing_mint)? as u128;
    if bal <= owed {
        return Ok(());
    }
    let surplus = (bal - owed) as u64;
    let (mut to_commons, mut to_protocol) = split_surplus(surplus);
    if !commons_ok {
        to_commons = 0;
    }
    if !treasury_ok {
        to_protocol = 0;
    }
    let b = [c.bump];
    let seeds = [Seed::from(CURRENCY_SEED), Seed::from(c.share_mint.as_ref()), Seed::from(&b)];
    let signer = [Signer::from(&seeds)];
    if to_commons > 0 {
        transfer_checked(&TOKEN_PROGRAM, vault, backing_mint, commons_ta, currency, to_commons, c.decimals, &signer)?;
    }
    if to_protocol > 0 {
        transfer_checked(&TOKEN_PROGRAM, vault, backing_mint, treasury_ta, currency, to_protocol, c.decimals, &signer)?;
    }
    bump_stat(currency, STAT_COMMONS, to_commons)?;
    bump_stat(currency, STAT_PROTOCOL, to_protocol)
}

/// Make sure `ata` = ATA(owner, mint) exists. Ok(false) if it exists but can't receive (frozen,
/// or its owner field was changed away from `owner`).
fn payable_ata(payer: &AccountInfo, ata: &AccountInfo, owner: &AccountInfo, mint: &AccountInfo, system_program: &AccountInfo, token_program: &AccountInfo) -> Result<bool, ProgramError> {
    if ata.data_len() == 0 {
        // fresh: the ATA program derives and checks the address while creating it
        ata_create(payer, ata, owner, mint, system_program, token_program)?;
        return Ok(true);
    }
    // existing: must be ATA(owner, mint) by address, then readable state decides
    let (expect, _) = find_program_address(&[owner.key().as_ref(), TOKEN_PROGRAM.as_ref(), mint.key().as_ref()], &ATA_PROGRAM);
    if ata.key() != &expect || !ata.is_owned_by(&TOKEN_PROGRAM) || ata.data_len() < 165 {
        return Err(err(E_KEY));
    }
    let d = ata.try_borrow_data()?;
    Ok(&d[0..32] == mint.key() && &d[32..64] == owner.key() && d[108] == 1)
}

// ---------- token CPI ----------

#[allow(clippy::too_many_arguments)]
fn transfer_checked(
    tp: &Pubkey,
    from: &AccountInfo,
    mint: &AccountInfo,
    to: &AccountInfo,
    auth: &AccountInfo,
    amount: u64,
    decimals: u8,
    signer: &[Signer],
) -> ProgramResult {
    let mut data = [0u8; 10];
    data[0] = 12;
    data[1..9].copy_from_slice(&amount.to_le_bytes());
    data[9] = decimals;
    let ix = Instruction {
        program_id: tp,
        accounts: &[
            AccountMeta::writable(from.key()),
            AccountMeta::readonly(mint.key()),
            AccountMeta::writable(to.key()),
            AccountMeta::readonly_signer(auth.key()),
        ],
        data: &data,
    };
    invoke_signed(&ix, &[from, mint, to, auth], signer)
}

fn mint_to_checked(mint: &AccountInfo, to: &AccountInfo, auth: &AccountInfo, amount: u64, decimals: u8, signer: &[Signer]) -> ProgramResult {
    let mut data = [0u8; 10];
    data[0] = 14;
    data[1..9].copy_from_slice(&amount.to_le_bytes());
    data[9] = decimals;
    let ix = Instruction {
        program_id: &TOKEN_2022_PROGRAM,
        accounts: &[AccountMeta::writable(mint.key()), AccountMeta::writable(to.key()), AccountMeta::readonly_signer(auth.key())],
        data: &data,
    };
    invoke_signed(&ix, &[mint, to, auth], signer)
}

fn burn_checked(from: &AccountInfo, mint: &AccountInfo, auth: &AccountInfo, amount: u64, decimals: u8) -> ProgramResult {
    let mut data = [0u8; 10];
    data[0] = 15;
    data[1..9].copy_from_slice(&amount.to_le_bytes());
    data[9] = decimals;
    let ix = Instruction {
        program_id: &TOKEN_2022_PROGRAM,
        accounts: &[AccountMeta::writable(from.key()), AccountMeta::writable(mint.key()), AccountMeta::readonly_signer(auth.key())],
        data: &data,
    };
    invoke_signed(&ix, &[from, mint, auth], &[])
}

// ---------- off-chain tests of the math ----------

#[cfg(test)]
mod tests {
    extern crate std;
    use super::*;

    fn f(i: u128) -> f64 {
        i as f64 / ONE as f64
    }

    #[test]
    fn decay_matches_exp() {
        for rate in [-1i16, -100, -1206, -5000] {
            let d = decay_per_second(rate);
            for secs in [1u64, 60, 86_400, 2_629_800, 31_556_736, 10 * 31_556_736] {
                let got = f(index_at(d, secs));
                let want = (rate as f64 / 10_000.0 * secs as f64 / SECONDS_PER_YEAR as f64).exp();
                assert!((got - want).abs() / want < 1e-9, "rate {rate} secs {secs} got {got} want {want}");
            }
        }
        // Wörgl: 1% a month ~ -1206 bps/yr continuous
        let m = f(index_at(decay_per_second(-1206), 2_629_728));
        assert!((m - 0.99).abs() < 0.0001, "month {m}");
    }

    #[test]
    fn index_never_above_one_and_monotonic() {
        let d = decay_per_second(-1206);
        let mut last = ONE;
        for t in (0..200_000u64).step_by(997) {
            let i = index_at(d, t);
            assert!(i <= ONE);
            assert!(i <= last + 1, "non-monotonic at {t}");
            last = i;
        }
    }

    #[test]
    fn rounding_favours_vault() {
        let d = decay_per_second(-5000);
        for t in [0u64, 1, 1000, 31_556_736, 20 * 31_556_736] {
            let i = index_at(d, t);
            for amount in [1u64, 7, 999_999, 1_000_000_000_000, u32::MAX as u64] {
                if let Some(s) = shares_for(amount, i) {
                    assert!(value_of(s, i) <= amount);
                    assert!(owed_for(s, i) as u128 >= value_of(s, i) as u128);
                }
            }
        }
    }

    #[test]
    fn many_holders_never_exceed_owed() {
        let d = decay_per_second(-1206);
        let i = index_at(d, 12_345_678);
        let holders: std::vec::Vec<u64> = (1..500u64).map(|k| k * 1_234_567 + 3).collect();
        let supply: u64 = holders.iter().sum();
        let sum_values: u128 = holders.iter().map(|&s| value_of(s, i) as u128).sum();
        assert!(sum_values <= owed_for(supply, i));
    }

    #[test]
    fn split() {
        assert_eq!(split_surplus(10_000), (9_500, 500));
        assert_eq!(split_surplus(19), (19, 0));
        assert_eq!(split_surplus(0), (0, 0));
    }
}
