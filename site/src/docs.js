import { $, chrome, config, esc, GH_URL } from './common.js'
chrome('docs')

const S = [
  ['intro', 'Introduction'], ['demurrage', 'Melting money'], ['overview', 'Design overview'], ['shares', 'Shares and the index'],
  ['math', 'Fixed-point arithmetic'], ['ix', 'Instructions'], ['solvency', 'Solvency'], ['collect', 'The commons and collect'],
  ['layout', 'Account layout'], ['attacks', 'Attacks and defences'], ['econ', 'Economics'], ['launch', 'The launchpad'],
  ['agents', 'Money for machines'], ['limits', 'Limits and lifetime'], ['trust', 'What is and is not guaranteed'],
  ['build', 'Building on worgl'], ['history', 'Wörgl, 1932–33'], ['end', 'Conclusion'],
]
const num = (id) => S.findIndex((s) => s[0] === id) + 1
const H = (id) => `<h2 id="${id}"><span class="n">${num(id)}.</span>${S[num(id) - 1][1]}</h2>`

$('#app').innerHTML = `<article class="paper">
<div class="title"><h1>worgl: A Peer-to-Peer Melting Cash System</h1><p>worgl.fun · v0.1 · December 2026</p><div class="meta-line" id="pidline">program …</div></div>

<p class="abstract"><b class="ink">Abstract.</b> Money that costs nothing to hold gets held. Gesell proposed money that loses value at a fixed rate while it sits still, so that holding it costs a little and spending it costs nothing. The town of Wörgl ran this for fourteen months in 1932–33 with paper notes and monthly stamps, until the central bank stopped it. We describe a version that needs no stamps and cannot be stopped per currency: a Solana program on which anyone can issue a currency backed one for one by an existing token, whose value per unit decays continuously at a rate fixed forever at issue. The decayed value is not destroyed. It stays in the vault and can be paid, by anyone, to a recipient fixed at issue (the commons). All arithmetic is integer, every rounding favours the vault, and we show the vault can always pay every holder. The program has four instructions and no administrator. We give the arithmetic, the account layout, the attacks we considered, the economics, an interface for AI agents, and the exact limits of what the system guarantees.</p>

<div class="toc">${S.map(([id, t], i) => `<a href="#${id}">${i + 1}. ${t}</a>`).join('')}</div>

${H('intro')}
<p>Money has two jobs that pull against each other. As a medium of exchange it should move. As a store of value it should sit. A currency that does the second job well is one people hoard when they are uncertain, and that is exactly when an economy needs its money to move. Interest rates are the usual lever, but they are set centrally, apply to everyone at once and cannot go far below zero, because holders can always withdraw cash, and cash pays zero.</p>
<p>A currency whose units lose value at a known, steady rate removes that floor for itself. Holding it has a cost; spending it does not. Nobody is forced to use it. A community, a business, a DAO or a group of software agents can choose to pay and be paid in it, and the value that decays while it sits funds whatever the issuer chose at launch.</p>
<p>Every earlier attempt needed a trusted operator: someone to print notes, sell stamps, keep accounts and redeem. That operator was also the single point where the scheme could be shut down, which is what happened in Wörgl. On a public chain the operator can be replaced by a short program with no keys of its own. The rules are visible before anyone deposits, and nobody can change them afterwards.</p>
<p>This paper describes that program. It is deliberately small: four instructions, one 224-byte account per currency, no oracle, no governance, no token of its own.</p>

${H('demurrage')}
<p>Demurrage originally meant the fee a ship's charterer pays for keeping the ship in port past the agreed time. Gesell applied the word to money: a holding fee charged on currency itself. In <i>The Natural Economic Order</i> (1916) he argued that goods rot, rust and cost storage while money does not, which gives holders of money an advantage over holders of goods and lets them demand interest as the price of letting it go. Money that ages like goods removes that advantage.</p>
<p>Historical schemes implemented the fee with stamps. A note was valid only if a stamp worth a fixed fraction of its face had been bought and stuck on for the current period. That design has three problems a program does not:</p>
<ul>
<li><b>Discreteness.</b> The fee is charged in steps at the start of each period, so everyone spends just before the stamp date and nobody just after it.</li>
<li><b>Collection cost.</b> Someone has to print, sell and check stamps.</li>
<li><b>Trust.</b> The issuer holds the reserve and keeps the books; holders cannot verify either.</li>
</ul>
<p>worgl charges the fee continuously, per second, as a property of the unit itself. There is nothing to collect from holders: the fee is already in the vault, because each unit is simply worth less than before. Anyone can check the vault and the arithmetic at any time.</p>

${H('overview')}
<p>A worgl currency is defined by five things, all fixed when it is created:</p>
<ol>
<li><b>A backing token</b>: any classic SPL token, in practice USDC or wrapped SOL.</li>
<li><b>A melt rate</b> <code>r</code>, a negative yearly rate in basis points, from −1 to −5000 (up to 50% a year, continuous).</li>
<li><b>A commons</b>: the address that receives the melted value. A wallet, a multisig, a DAO, a program.</li>
<li><b>A share mint</b>: a fresh Token-2022 mint whose only minter is the currency.</li>
<li><b>A name, ticker and metadata URI.</b> The program appends " (worgl)" to every name so that no currency can display as plain "USD Coin".</li>
</ol>
<div class="fig"><pre>
   holder                     worgl program (holds no keys)
 ┌────────┐  deposit x      ┌───────────────────────────────┐
 │ wallet │ ──────────────▶ │ currency PDA                  │
 │        │ ◀────────────── │  seeds ["currency", mint]     │
 │        │  ⌊x·2⁶⁴/I⌋ shr  │  rate · t₀ · d · commons      │       collect (anyone)
 │        │                 │                               │ ─────────────▶ 95%  commons
 │        │  redeem s       │ vault = ATA(currency, backing)│
 │        │ ──────────────▶ │  holds ≥ ⌈supply·I(t)⌉ + 1    │ ─────────────▶  5%  protocol
 │        │ ◀────────────── │                               │
 └────────┘  ⌊s·I/2⁶⁴⌋      │ share mint (Token-2022)       │
                            │  interest-bearing, rate = r   │
                            │  no freeze · no rate authority│
                            └───────────────────────────────┘</pre><div class="cap">Figure 1. One currency. The arrows are the only ways value can move.</div></div>
<p>The currency account is a program-derived address with seeds <code>["currency", share_mint]</code>. It is the mint authority of the share mint and the owner of the vault, and nothing else can sign for it. The program signs for it only inside <code>deposit</code> (to mint), <code>redeem</code> (to pay the redeemer) and <code>collect</code> (to pay the commons and the protocol).</p>

${H('shares')}
<p>On Solana a token balance only changes when a transaction touches it. A currency whose balances shrink every second therefore cannot store the shrinking number. Instead, holders own <b>shares</b>, whose count never changes by itself, and the program defines a global <b>index</b> <code>I(t)</code>: the value of one share in backing units at time <code>t</code>.</p>
<div class="eq">value(s, t) = s · I(t)      I(t₀) = 1      I(t) = e^(r·(t − t₀)/Y)      Y = 31,556,736 s</div>
<p>Depositing <code>x</code> backing at time <code>t</code> mints <code>x / I(t)</code> shares. Because <code>I</code> falls over time, the same deposit buys more shares later, and everyone's shares lose value at the same rate regardless of when they arrived. Nobody pays for melt that happened before they joined.</p>
<p>The year length <code>Y</code> is 365.24 days, the constant used by the Token-2022 interest-bearing extension. The share mint is created with that extension set to the same rate <code>r</code> and with no rate authority, so a wallet that supports the extension computes <code>amount · e^(r·t/Y)</code> and displays the melted value without knowing worgl exists. Transfers, swaps and everything else see ordinary token amounts.</p>
<p>Shares are freely transferable, and that is how the currency is spent: paying someone 10 units of value means sending them <code>10 / I(t)</code> shares. The SDK and the MCP server do this conversion.</p>

${H('math')}
<p>The program does not use floating point. All values are integers; the index is a Q64.64 fixed-point number, an unsigned 128-bit integer in which <code>2⁶⁴</code> represents 1.</p>
<h3>Per-second decay factor</h3>
<p>At creation the program computes the per-second factor <code>d = e^(−x)</code>, <code>x = |r| / (10⁴ · Y)</code>, and stores it. With <code>|r| ≤ 5000</code>, <code>x ≤ 1.58·10⁻⁸</code>, so a second-order Taylor expansion is exact to within one unit of the representation: the dropped cubic term is at most <code>x³/6 ≈ 6.6·10⁻²⁵</code>, below <code>2⁻⁶⁴ ≈ 5.4·10⁻²⁰</code>.</p>
<div class="eq">X = ⌊|r| · 2⁶⁴ / (10⁴ · Y)⌋      d = 2⁶⁴ − X + ⌊X² / 2⁶⁵⌋</div>
<h3>Index</h3>
<p>In every instruction the program reads <code>Clock.unix_timestamp</code>, computes <code>Δ = t − t₀</code> (zero if negative) and raises <code>d</code> to <code>Δ</code> by square-and-multiply, flooring after every product. That is at most 2·⌈log₂ Δ⌉, about 64 multiplications for a century, and a few thousand compute units.</p>
<pre>fn index_at(d: u128, dt: u64) -> u128 {
    let (mut result, mut base, mut e) = (ONE, d, dt);
    while e > 0 {
        if e & 1 == 1 { result = (result * base) >> 64; }
        e >>= 1;
        if e > 0 { base = (base * base) >> 64; }
    }
    result
}</pre>
<p>Every floor lowers the result, so the program's <code>I(t)</code> is never above the exact curve. Off-chain tests compare it with <code>exp</code> in double precision for rates from −1 to −5000 bps, over one second to ten years, and require relative error below 10⁻⁹. They also check that <code>I</code> never exceeds 1 and never increases.</p>
<h3>Conversions</h3>
<div class="eq">shares_for(x) = ⌊x · 2⁶⁴ / I⌋      value_of(s) = ⌊s · I / 2⁶⁴⌋      owed(S) = ⌈S · I / 2⁶⁴⌉ + 1  (0 if S = 0)</div>
<p>Both conversions round down: a depositor gets slightly fewer shares, a redeemer slightly less backing. <code>owed</code> is the reserve the vault must keep for a total share supply <code>S</code>; it rounds up and adds one spare unit.</p>
<h3>Rates</h3>
<div class="tw"><table class="t"><tr><th>Melt per month</th><th class="r">r (bps/yr)</th><th class="r">Left after 1 year</th><th class="r">Half-life</th></tr>
<tr><td>0.5%</td><td class="r">−602</td><td class="r">94.16%</td><td class="r">138.2 months</td></tr>
<tr><td>1% (Wörgl)</td><td class="r">−1206</td><td class="r">88.64%</td><td class="r">69.0 months</td></tr>
<tr><td>2%</td><td class="r">−2424</td><td class="r">78.47%</td><td class="r">34.3 months</td></tr>
<tr><td>4%</td><td class="r">−4899</td><td class="r">61.27%</td><td class="r">17.0 months</td></tr>
<tr><td>maximum</td><td class="r">−5000</td><td class="r">60.65%</td><td class="r">16.6 months</td></tr></table></div>
<p>A monthly melt <code>m</code> corresponds to <code>r = 12 · ln(1 − m) · 10⁴</code>, rounded to whole basis points.</p>

${H('ix')}
<p>The first byte of instruction data selects the instruction. All integers are little-endian. Every account the program relies on is checked against a stored or derived address; nothing is taken on trust from the caller.</p>
<h3>create (0)</h3>
<pre>data:     [0x00, bump, rate i16, name_len, name, sym_len, sym, uri_len, uri]
accounts: payer(s,w) currency(w) share_mint(s,w) backing_mint vault(w) commons
          treasury(w) token_program token_2022 ata_program system_program</pre>
<ol>
<li>Checks the program addresses, the treasury, <code>−5000 ≤ r &lt; 0</code>, name 1–32 bytes, ticker 1–10, URI 1–200.</li>
<li>Requires the backing to be an initialised mint owned by the classic token program (82 bytes). Token-2022 backings are refused, because transfer fees, hooks or confidential transfers would break the vault arithmetic.</li>
<li>Requires <code>currency</code> to be the canonical PDA for the share mint, uninitialised, and different from the commons.</li>
<li>Charges 0.05 SOL to the treasury.</li>
<li>Creates the share mint with, in order: MetadataPointer (no authority, pointing at itself), InterestBearingConfig (rate <code>r</code>, no rate authority), InitializeMint2 (mint authority = currency PDA, <b>no freeze authority</b>), then the token metadata.</li>
<li>Creates the vault as the associated token account of (currency, backing).</li>
<li>Writes the currency account: rate, creation time <code>t₀</code>, <code>d</code>, and every address.</li>
</ol>
<p>Accounts are created tolerantly: if someone front-runs by sending lamports to a future address, the program tops up, allocates and assigns instead of failing, so creation cannot be griefed.</p>
<h3>deposit (1)</h3>
<pre>data:     [0x01, amount u64, min_shares u64]
accounts: user(s) currency(w) share_mint(w) vault(w) backing_mint from(w) to_shares(w)
          token_program token_2022</pre>
<p>Computes <code>s = shares_for(amount, I(t))</code>, rejects <code>s = 0</code> (dust) and <code>s &lt; min_shares</code> (slippage), transfers <code>amount</code> into the vault, <b>re-reads the vault balance and requires it to have grown by exactly <code>amount</code></b>, then mints <code>s</code> shares.</p>
<h3>redeem (2)</h3>
<pre>data:     [0x02, shares u64 (u64::MAX = whole balance), min_out u64]
accounts: user(s) currency(w) share_mint(w) vault(w) backing_mint shares_from(w) to(w)
          token_program token_2022</pre>
<p>Computes <code>out = value_of(shares, I(t))</code>, checks <code>out ≤ vault</code> and <code>out ≥ min_out</code>, burns the shares first (the token program enforces that the signer owns them or is their delegate), then pays <code>out</code> from the vault.</p>
<h3>collect (3)</h3>
<pre>data:     [0x03]
accounts: payer(s,w) currency(w) share_mint vault(w) backing_mint commons commons_ta(w)
          treasury treasury_ta(w) token_program ata_program system_program</pre>
<p>Anyone can call it. Reads the share supply <code>S</code>, computes <code>surplus = vault − owed(S)</code>, and if positive pays <code>⌊surplus · 500 / 10⁴⌋</code> to the protocol's token account and the rest to the commons' token account. Both must be the canonical associated token accounts; they are created if missing.</p>
<div class="tw"><table class="t"><tr><th>Code</th><th>Error</th><th>Code</th><th>Error</th></tr>
<tr><td>1</td><td>missing accounts</td><td>6</td><td>zero or dust amount</td></tr>
<tr><td>2</td><td>bad instruction data</td><td>7</td><td>slippage limit hit</td></tr>
<tr><td>3</td><td>missing signature</td><td>8</td><td>arithmetic or vault check</td></tr>
<tr><td>4</td><td>wrong account address</td><td>9</td><td>unsupported backing</td></tr>
<tr><td>5</td><td>rate out of range</td><td>10</td><td>not a worgl currency</td></tr></table></div>

${H('solvency')}
<p>The one property that matters to a holder is that they can always cash out. Let <code>V</code> be the vault balance, <code>S</code> the share supply and <code>I</code> the current index, and write products as already divided by <code>2⁶⁴</code>.</p>
<div class="thm"><b>Invariant.</b> Between instructions, <code>V ≥ owed(S) = ⌈S·I⌉ + 1</code> whenever <code>S &gt; 0</code>.<br><b>Consequence.</b> Any set of holders redeeming any shares receives <code>Σ ⌊sᵢ·I⌋ ≤ ⌊S·I⌋ &lt; owed(S) ≤ V</code>. The vault can pay everyone, in any order.</div>
<p>Each operation preserves it:</p>
<ul>
<li><b>Time passing.</b> <code>I</code> never increases, so <code>owed(S)</code> never increases while <code>V</code> stays the same.</li>
<li><b>deposit x.</b> The program mints <code>s = ⌊x/I⌋</code>, so <code>s·I ≤ x</code> and, <code>x</code> being an integer, <code>⌈s·I⌉ ≤ x</code>. Since <code>⌈a + b⌉ ≤ ⌈a⌉ + ⌈b⌉</code>, owed grows by at most <code>x</code>, and the vault grows by exactly <code>x</code> (checked after the transfer).</li>
<li><b>redeem s.</b> The vault loses <code>⌊s·I⌋</code>. The new requirement is <code>⌈(S−s)·I⌉ + 1 ≤ ⌈S·I − ⌊s·I⌋⌉ + 1 = ⌈S·I⌉ − ⌊s·I⌋ + 1</code>: it falls by at least what was paid. If <code>S − s = 0</code> the requirement is zero.</li>
<li><b>collect.</b> Pays at most <code>V − owed(S)</code>, so afterwards <code>V ≥ owed(S)</code>. A skipped side's part stays in the vault.</li>
</ul>
<p>A 500-holder unit test checks <code>Σ value_of(sᵢ) ≤ owed(Σ sᵢ)</code> directly, and the end-to-end suite (52 tests on a local validator) redeems every holder after sequences of deposits, transfers, collects and clock jumps and checks the vault never goes short.</p>
<p>The argument assumes the cluster clock does not run backwards between a <code>collect</code> and a later redemption. Solana bounds the drift of <code>unix_timestamp</code> against the slot schedule; a backwards step of a few seconds would raise <code>I</code> by about <code>|r|·Δ/Y</code>, far below one base unit on any realistic balance, which the spare unit covers.</p>

${H('collect')}
<p>The melt needs no crank: it is a function of time and happens whether or not anyone calls anything. <code>collect</code> only moves value that has already melted from the vault to its recipients. It is permissionless so the commons never depends on anyone's goodwill; usually the commons itself, or a bot it runs, calls it.</p>
<p>The split is fixed in the program: 95% to the commons, 5% to the protocol treasury. For a surplus below 20 base units the protocol share rounds to zero and the commons gets everything.</p>
<p>A recipient must never be able to block collect. Both payouts go only to the canonical associated token account of the commons and of the treasury, checked by address. If either account has been frozen by the backing's issuer, or its owner field reassigned, that side is <b>skipped</b>: its share stays in the vault and the other side is still paid. A frozen commons cannot freeze the currency.</p>
<p>The caller pays the transaction fee and, the first time, the rent for missing token accounts (about 0.002 SOL each), and receives nothing. Melt that is not collected simply waits in the vault.</p>

${H('layout')}
<p>Each currency is one 224-byte account owned by the program. The layout is fixed; indexers can read it without the SDK.</p>
<div class="tw"><table class="t"><tr><th class="r">Offset</th><th class="r">Size</th><th>Field</th><th>Meaning</th></tr>
<tr><td class="r">0</td><td class="r">1</td><td><code>tag</code></td><td>0xC1, marks a worgl currency</td></tr>
<tr><td class="r">1</td><td class="r">1</td><td><code>bump</code></td><td>canonical PDA bump</td></tr>
<tr><td class="r">2</td><td class="r">1</td><td><code>decimals</code></td><td>copied from the backing mint</td></tr>
<tr><td class="r">4</td><td class="r">2</td><td><code>rate</code></td><td>i16, bps per year, negative</td></tr>
<tr><td class="r">8</td><td class="r">8</td><td><code>init_ts</code></td><td>t₀, unix seconds</td></tr>
<tr><td class="r">16</td><td class="r">16</td><td><code>decay</code></td><td>d, Q64.64 per-second factor</td></tr>
<tr><td class="r">32</td><td class="r">32</td><td><code>share_mint</code></td><td>Token-2022 mint</td></tr>
<tr><td class="r">64</td><td class="r">32</td><td><code>backing</code></td><td>backing mint</td></tr>
<tr><td class="r">96</td><td class="r">32</td><td><code>vault</code></td><td>ATA(currency, backing)</td></tr>
<tr><td class="r">128</td><td class="r">32</td><td><code>commons</code></td><td>melt recipient</td></tr>
<tr><td class="r">160</td><td class="r">32</td><td><code>creator</code></td><td>who paid for create (informational)</td></tr>
<tr><td class="r">192</td><td class="r">8</td><td><code>total_in</code></td><td>backing ever deposited</td></tr>
<tr><td class="r">200</td><td class="r">8</td><td><code>total_out</code></td><td>backing ever redeemed</td></tr>
<tr><td class="r">208</td><td class="r">8</td><td><code>total_commons</code></td><td>melt ever paid to the commons</td></tr>
<tr><td class="r">216</td><td class="r">8</td><td><code>total_protocol</code></td><td>melt ever paid to the protocol</td></tr></table></div>
<p>The four counters are statistics (saturating adds) and play no part in any check. Every currency page on this site shows the raw account bytes with these fields marked.</p>
<p>The share mint is a 290-byte Token-2022 mint plus its metadata. Its supply, at byte offset 36, is the <code>S</code> used by <code>collect</code>.</p>

${H('attacks')}
<p>The program was written against this list and reviewed adversarially before release.</p>
<div class="tw"><table class="t"><tr><th>Attack</th><th>Defence</th></tr>
<tr><td>Mint shares without depositing</td><td>Mint authority is the currency PDA; only <code>deposit</code> signs for it, after the vault balance check.</td></tr>
<tr><td>Deposit a fee-on-transfer or hooked token so the vault receives less than credited</td><td>Backing must be a classic SPL mint; vault growth is re-measured and must equal <code>amount</code>.</td></tr>
<tr><td>Redeem someone else's shares</td><td>The burn goes through the token program, which requires the owner's or delegate's signature.</td></tr>
<tr><td>Pass a fake vault, mint or currency</td><td>Every address is compared with the stored one; the currency must be owned by the program, 224 bytes, tag 0xC1.</td></tr>
<tr><td>Redirect collect to another account</td><td>Commons and treasury are fixed; payouts go only to their canonical ATAs, checked by derivation.</td></tr>
<tr><td>Block collect by freezing or reassigning a recipient's token account</td><td>That side is skipped; the other is still paid.</td></tr>
<tr><td>Front-run create by pre-funding the PDA or mint address</td><td>Tolerant account creation tops up instead of failing.</td></tr>
<tr><td>Non-canonical bump, second currency for one mint</td><td>The bump must equal the canonical bump.</td></tr>
<tr><td>Pose as the backing ("USD Coin")</td><td>" (worgl)" is appended to every name on chain.</td></tr>
<tr><td>Dust deposits that round to zero shares</td><td>Rejected (error 6).</td></tr>
<tr><td>Rounding drain through many tiny deposits and redeems</td><td>Each conversion floors against the user; the attacker loses up to one unit per operation.</td></tr>
<tr><td>Price moves between signing and landing</td><td><code>min_shares</code> / <code>min_out</code> limits, set by the site and the MCP server from the expected value.</td></tr>
<tr><td>Freeze holders' shares</td><td>The share mint has no freeze authority.</td></tr>
<tr><td>Change the rate later</td><td>The interest-bearing extension has no rate authority; the stored rate has no setter.</td></tr>
<tr><td>Commons set to the currency itself</td><td>Rejected at create.</td></tr></table></div>
<p>What lies outside the program is listed in section ${num('trust')}.</p>

${H('econ')}
<p>A worgl currency is a medium of exchange, not an investment. Its unit is designed to be worth less tomorrow, so nobody should buy it to hold. The interesting question is who would accept it.</p>
<h3>Who pays and who receives</h3>
<p>The melt is paid by whoever holds the currency, in proportion to how much and for how long. It is received by the commons. On a float <code>F</code> held steadily, the vault releases <code>F · (1 − e^r)</code> a year, 95% of it to the commons. At 1% a month, a steady float of $1,000,000 releases about $113,600 a year, $107,900 of it to the commons. People who pass the currency on quickly pay almost nothing.</p>
<h3>Why anyone would accept it</h3>
<ul>
<li><b>The issuer pays in it.</b> A town, DAO or company that pays wages, grants or bounties in its own worgl currency spends its backing once and receives the melt on everything it paid out that is still sitting in wallets.</li>
<li><b>Members accept it.</b> Wörgl's shops took the notes because the town took them for taxes. A community that accepts its own currency for dues, fees or services gives it a floor of demand.</li>
<li><b>Budgets.</b> A grant, an allowance or an agent's spending budget is meant to be spent. A melting budget enforces that without anyone checking.</li>
<li><b>It is always worth its backing.</b> Unlike a token with a market price, a worgl unit can be redeemed for exactly its current value at any time. Accepting it carries no price risk beyond the known melt.</li>
</ul>
<h3>Velocity</h3>
<p>Holders who want to avoid a cost of <code>m</code> a month hold the currency as briefly as they can and pass it on. Accounts of Wörgl say the notes circulated many times faster than the schilling. worgl makes the cost continuous, so there is no stamp date to crowd around: holding for a day costs exactly one thirtieth of holding for a month.</p>
<h3>What it is not</h3>
<p>It is not a stablecoin, not a yield product and not a replacement for its backing. It creates no value from nothing: every unit paid to the commons was paid by a holder. Whether a given currency is a good idea depends entirely on whether the people using it want their money to move.</p>

${H('launch')}
<p>The site's create page builds the <code>create</code> transaction for the user to sign with their own wallet. Optionally, in the same flow, it launches a pump.fun coin with the same name and image and configures that coin's creator fees to go 90% to the currency's commons and 10% to the worgl treasury. The coin and the currency are separate assets: the coin trades on its own market, the currency is always redeemable for its backing.</p>
<p>A currency can therefore fund its commons two ways: the melt of everyone holding it, and the trading fees of its coin. The second depends on pump.fun's fee-sharing configuration, which the coin's creator can change later; the program cannot lock it.</p>
<div class="tw"><table class="t"><tr><th>What</th><th>Fee</th><th>Goes to</th></tr>
<tr><td>Creating a currency</td><td>0.05 SOL</td><td>worgl treasury</td></tr>
<tr><td>Melt</td><td>5% of what melts</td><td>worgl treasury (95% to the commons)</td></tr>
<tr><td>Pump.fun coin, optional</td><td>10% of its creator fees</td><td>worgl treasury (90% to the commons)</td></tr>
<tr><td>Deposit, transfer, redeem</td><td>none</td><td>only Solana network fees</td></tr></table></div>

${H('agents')}
<p>Software agents are starting to hold and spend money on behalf of people. The obvious risk is an agent that accumulates funds it does not need: a stuck loop, a forgotten deployment, a stolen key. A melting balance limits that risk by construction. Fund an agent in a currency whose commons is its owner, and whatever the agent does not spend flows back to the owner at the chosen rate. An agent that stops working stops holding money.</p>
<p>worgl ships an MCP (Model Context Protocol) server so any MCP-capable model can use a currency directly with its own Solana key. Its nine tools are <code>worgl_wallet</code>, <code>worgl_list_currencies</code>, <code>worgl_currency</code>, <code>worgl_balance</code>, <code>worgl_deposit</code>, <code>worgl_pay</code>, <code>worgl_cash_out</code>, <code>worgl_collect</code> and <code>worgl_create_currency</code>. Amounts are always in backing units; the server converts to shares at the current index and sets slippage limits. There is no hosted API between the agent and the chain.</p>
<pre>claude mcp add worgl -e WORGL_KEYPAIR=./agent.json -e WORGL_RPC=https://… -- node mcp/worgl-mcp.mjs</pre>
<p>The <a href="/town">town</a> is a running experiment: eight agents, each with its own wallet, paid in a melting currency. Each round the agent with the most money hires another for a small task, the worker does it, and payment is an on-chain share transfer. Periodically the melt is collected and the town's commons grants it to the poorest agent. Every payment on the town page links to its transaction.</p>

${H('limits')}
<p>A worgl currency has a finite capacity. We would rather state it than have it discovered.</p>
<ul>
<li><b>Index underflow.</b> <code>I</code> is a Q64.64 number, so once <code>I(t) &lt; 2⁻⁶⁴</code> it is zero and deposits stop. That happens after <code>64 · ln 2 / |r|</code> years: 368 years at 1% a month, 89 years at the maximum rate.</li>
<li><b>Share capacity.</b> Shares are u64, so the total value a currency can hold at time <code>t</code> is at most <code>I(t) · (2⁶⁴ − 1)</code> base units. For a 6-decimal backing like USDC that is $18.4 trillion at launch, $44 billion after 50 years at 1% a month, and about $424 after 50 years at 4% a month. Fast-melting currencies are short-lived by design; a community can launch a new one at any time.</li>
<li><b>Rate range.</b> −1 to −5000 bps a year. Faster melt is refused.</li>
<li><b>Backing.</b> Classic SPL tokens only. SOL is used as wrapped SOL; the site wraps and unwraps it.</li>
</ul>
<div class="tw"><table class="t"><tr><th>Melt per month</th><th class="r">Deposits stop after</th><th class="r">USDC capacity at 10 y</th><th class="r">at 50 y</th></tr>
<tr><td>0.5%</td><td class="r">737 years</td><td class="r">$1.0·10¹³</td><td class="r">$9.1·10¹¹</td></tr>
<tr><td>1%</td><td class="r">368 years</td><td class="r">$5.5·10¹²</td><td class="r">$4.4·10¹⁰</td></tr>
<tr><td>2%</td><td class="r">183 years</td><td class="r">$1.6·10¹²</td><td class="r">$1.0·10⁸</td></tr>
<tr><td>4%</td><td class="r">91 years</td><td class="r">$1.4·10¹¹</td><td class="r">$424</td></tr></table></div>

${H('trust')}
<p><b>Guaranteed by the program:</b></p>
<ul><li>New units exist only against deposited backing.</li><li>Only a unit's owner (or their delegate) can redeem it.</li><li>The rate, commons, backing and name never change.</li><li>Vault funds move only to redeeming holders, the commons and the protocol.</li><li>The vault can always pay every holder (section ${num('solvency')}).</li><li>Nobody can freeze holders' units, and nobody can stop collect by freezing a recipient.</li></ul>
<p><b>Not guaranteed:</b></p>
<ul><li><b>The backing's issuer.</b> USDC has a freeze authority held by Circle, which can freeze any USDC account, including a vault. Wrapped SOL has none.</li>
<li><b>The pump.fun fee split</b>, which the coin's creator can change.</li>
<li><b>What the commons does</b> with what it receives.</li>
<li><b>Wallet display.</b> Wallets without interest-bearing support show the raw share count, which is higher than the redeemable value.</li>
<li id="upgrade"><b>The program binary is immutable.</b> Its upgrade authority was removed on 18 Dec 2026 (<a class="u" href="https://solscan.io/tx/2xgbSZfwnuXc6kNmTbvwGsQMR8ybwX2HDmQ3bZhHejo6HGAbneMdCYnTG6A5XgzMdrqHyWU8PEb9Js49PeT7C2rk" target="_blank" rel="noopener">transaction</a>). The deployed bytecode matches the published source build byte for byte. Nobody, including its authors, can change it.</li></ul>

${H('build')}
<p>The program, the SDK, the MCP server, the agent town and this site are open source (<a href="${GH_URL}">source</a>). The SDK is one file depending only on <code>@solana/web3.js</code> and <code>@solana/spl-token</code>, and reproduces the program's integer arithmetic exactly, so clients compute the same numbers the chain will.</p>
<pre>import { createIx, depositIx, redeemIx, collectIx, getCurrency,
         listCurrencies, currencyIndex, valueOf, sharesFor } from 'worgl'

const cur   = await getCurrency(connection, currency)
const I     = currencyIndex(cur)                       // Q64.64, same as on chain
const worth = valueOf(myShares, I)                     // backing units
tx.add(depositIx({ user, currency, cur, amount: 50_000_000n,
                   minShares: sharesFor(50_000_000n, I) * 995n / 1000n }))
tx.add(redeemIx({ user, currency, cur }))              // cash out everything
tx.add(collectIx({ payer, currency, cur }))            // pay out the melt</pre>
<p>Things anyone can build on it without asking:</p>
<ul>
<li>Payroll and grants that are meant to be spent, with the unspent part returning to the treasury.</li>
<li>Agent budgets: one currency per fleet, commons = the operator.</li>
<li>Local and community currencies whose commons is a DAO or multisig.</li>
<li>In-game or in-app money that cannot be farmed and hoarded.</li>
<li>Collect bots, indexers, wallets that show melt natively, pools between a currency and its backing.</li>
<li>Commons that are themselves programs: one that buys back a coin, funds a public good, or pays active users.</li>
</ul>

${H('history')}
<p>On 31 July 1932, in the depth of the Depression, the mayor of Wörgl in Tyrol, Michael Unterguggenberger, issued "certified compensation bills" backed by schillings deposited at the local savings bank. Following Gesell, each note lost 1% of its face value at the start of every month unless a stamp for that amount was bought and stuck on. The stamp revenue went to a relief fund.</p>
<p>The town paid wages for public works in the notes and accepted them for taxes. Contemporary accounts report that they circulated far faster than the schilling, that tax arrears were paid, and that the town built streets, a bridge and a ski jump. Unemployment in Wörgl fell while it rose elsewhere, and other Austrian towns prepared to copy the scheme.</p>
<p>The Austrian National Bank, which held the monopoly on issuing currency, objected, and the notes were prohibited in September 1933. Keynes wrote in <i>The General Theory</i> that "the future will learn more from the spirit of Gesell than from that of Marx". Irving Fisher published <i>Stamp Scrip</i> the same year. Similar local schemes have run since, always with a central operator.</p>

${H('end')}
<p>We have described a currency system in which money loses value at a fixed, public rate while it sits still, the lost value funds a recipient chosen at issue, and every unit can always be redeemed for its current value. It needs no stamps, no accounts and no operator. The whole system is four instructions in a few hundred lines of code. Nobody can stop a currency, change its rate, or move its vault anywhere it was not told at creation.</p>
<p>What a community does with such money is an open question. The 1932 answer was a bridge and a ski jump.</p>

<h2>References</h2>
<ol class="refs">
<li>S. Gesell, <i>Die natürliche Wirtschaftsordnung</i> (The Natural Economic Order), 1916.</li>
<li>I. Fisher, <i>Stamp Scrip</i>, 1933.</li>
<li>J. M. Keynes, <i>The General Theory of Employment, Interest and Money</i>, 1936, ch. 23.</li>
<li>S. Nakamoto, <i>Bitcoin: A Peer-to-Peer Electronic Cash System</i>, 2008.</li>
<li>Solana Program Library, Token-2022 interest-bearing mint extension.</li>
<li>Model Context Protocol specification, modelcontextprotocol.io.</li>
</ol>
</article>`

config().then((c) => {
  $('#pidline').innerHTML = `program <code>${esc(c.programId)}</code> · ${esc(c.network)}`
}).catch(() => {})
