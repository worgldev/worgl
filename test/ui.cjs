// Browser e2e: a mock Phantom (backed by a local keypair) launches a currency on the site, deposits and cashes out.
const { chromium } = require('/root/Downloads/_grab/node_modules/playwright')
const { Keypair, Connection, VersionedTransaction, LAMPORTS_PER_SOL } = require('/root/Downloads/due-sol/node_modules/@solana/web3.js')
const URL = process.env.URL || 'http://127.0.0.1:3630', RPC = process.env.RPC || 'http://127.0.0.1:7999'
const shots = __dirname + '/shots/'
let pass = 0, fail = 0
const ok = (n, c, x = '') => { c ? pass++ : fail++; console.log(c ? '  ok  ' : '  FAIL', n, x) }
;(async () => {
  const kp = Keypair.generate(), c = new Connection(RPC, 'confirmed')
  await c.confirmTransaction(await c.requestAirdrop(kp.publicKey, 20 * LAMPORTS_PER_SOL), 'confirmed')
  const b = await chromium.launch()
  const ctx = await b.newContext({ viewport: { width: 1360, height: 900 } })
  await ctx.exposeFunction('__sign', (b64) => { const t = VersionedTransaction.deserialize(Buffer.from(b64, 'base64')); t.sign([kp]); return Buffer.from(t.serialize()).toString('base64') })
  await ctx.addInitScript((pk) => {
    const key = { toString: () => pk, toBase58: () => pk }
    window.phantom = { solana: { isPhantom: true, publicKey: key, on() {}, connect: async () => ({ publicKey: key }),
      signTransaction: async (tx) => { const s = await window.__sign(btoa(String.fromCharCode(...tx.serialize()))); const u = Uint8Array.from(atob(s), (ch) => ch.charCodeAt(0)); return { serialize: () => u } } } }
  }, kp.publicKey.toBase58())
  const p = await ctx.newPage()
  const errs = []; p.on('pageerror', (e) => errs.push(e.message))
  await p.goto(URL); await p.waitForTimeout(1200)
  ok('home renders', (await p.textContent('h1')).includes('melting'))
  await p.screenshot({ path: shots + 'home.png', fullPage: true })
  await p.click('#ff'); await p.waitForTimeout(4600)
  ok('fast-forward ends at $886.38', (await p.textContent('#amt')).startsWith('$886.3'), await p.textContent('#amt'))
  await p.goto(URL + '/create'); await p.waitForTimeout(800)
  await p.fill('#name', 'Wörgl Dollar'); await p.fill('#symbol', 'worgl')
  await p.click('#backing button[data-v=SOL]')
  await p.fill('#desc', 'The town currency of worgl. Melts 1% a month.')
  await p.screenshot({ path: shots + 'create.png', fullPage: true })
  if (!(await p.textContent('#go')).toLowerCase().startsWith('launch')) { await p.click('#go'); await p.waitForTimeout(800) } // connect
  ok('wallet connected', (await p.textContent('#walletBtn')).includes('…'))
  await p.click('#go')
  await p.waitForURL(/\/c\//, { timeout: 90_000 }).catch(() => {})
  ok('launch redirects to the currency page', /\/c\//.test(p.url()), (await p.textContent('#err').catch(() => '')) || '')
  await p.waitForTimeout(2500)
  ok('currency page shows it', (await p.textContent('h1')).includes('Wörgl Dollar'))
  await p.click('#dep'); await p.fill('#amt', '2'); await p.click('#ok')
  await p.waitForFunction(() => /Your WORGL, melting live/.test(document.querySelector('#mineSub')?.textContent || ''), null, { timeout: 60_000 }).catch(() => {})
  const mine = await p.textContent('#mine')
  ok('deposit 2 SOL shows ~2 melting', /^1\.99999|^2\.0000/.test(mine), mine)
  await p.screenshot({ path: shots + 'currency.png', fullPage: true })
  await p.waitForTimeout(3000)
  await p.click('#collect'); await p.waitForTimeout(6000)
  await p.click('#red'); await p.click('#ok')
  await p.waitForFunction(() => /don't hold any/.test(document.querySelector('#mineSub')?.textContent || ''), null, { timeout: 60_000 }).catch(() => {})
  ok('cash out empties the balance', /don't hold any/.test(await p.textContent('#mineSub')))
  await p.goto(URL + '/docs'); await p.waitForTimeout(600); await p.screenshot({ path: shots + 'docs.png' })
  await p.goto(URL + '/town'); await p.waitForTimeout(800); await p.screenshot({ path: shots + 'town.png' })
  const m = await b.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2 })
  const mp = await m.newPage(); await mp.goto(URL); await mp.waitForTimeout(1000); await mp.screenshot({ path: shots + 'home-mobile.png', fullPage: true })
  ok('no page errors', errs.length === 0, errs.join(' | '))
  await b.close()
  console.log(`\n${pass} passed, ${fail} failed`); process.exit(fail ? 1 : 0)
})()
