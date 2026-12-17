// Drives worgl-mcp over stdio like an AI agent would, against the local validator.
import { spawn } from 'child_process'
import { writeFileSync } from 'fs'
import { Keypair, Connection, LAMPORTS_PER_SOL } from '@solana/web3.js'
const RPC = 'http://127.0.0.1:7999', c = new Connection(RPC, 'confirmed')
const kp = Keypair.generate(), f = `/tmp/claude-0/s/984363318353/scratchpad/agent-${Date.now()}.json`
writeFileSync(f, JSON.stringify([...kp.secretKey]), { mode: 0o600 })
await c.confirmTransaction(await c.requestAirdrop(kp.publicKey, 5 * LAMPORTS_PER_SOL), 'confirmed')
const p = spawn('node', ['mcp/worgl-mcp.mjs'], { env: { ...process.env, WORGL_KEYPAIR: f, WORGL_RPC: RPC } })
let buf = '', id = 0; const waits = new Map()
p.stdout.on('data', (d) => { buf += d; let i; while ((i = buf.indexOf('\n')) >= 0) { const m = JSON.parse(buf.slice(0, i)); buf = buf.slice(i + 1); waits.get(m.id)?.(m) } })
p.stderr.on('data', (d) => process.stderr.write(d))
const rpc = (method, params) => new Promise((r) => { const n = ++id; waits.set(n, r); p.stdin.write(JSON.stringify({ jsonrpc: '2.0', id: n, method, params }) + '\n') })
const call = async (name, args = {}) => { const m = await rpc('tools/call', { name, arguments: args }); const t = m.result?.content?.[0]?.text; if (m.result?.isError) throw new Error(t); return JSON.parse(t) }
let pass = 0, fail = 0; const ok = (n, x, e = '') => { x ? pass++ : fail++; console.log(x ? '  ok  ' : '  FAIL', n, e) }
const init = await rpc('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 't', version: '1' } })
ok('initialize', init.result?.serverInfo?.name === 'worgl')
const tl = await rpc('tools/list', {})
ok('tools listed', tl.result.tools.length === 9, tl.result.tools.map((t) => t.name).join(','))
ok('wallet', (await call('worgl_wallet')).sol === 5)
const cr = await call('worgl_create_currency', { name: 'Agent Budget', symbol: 'ABUD', meltPctPerMonth: 2, backing: 'SOL' })
ok('create currency', !!cr.currency, cr.currency)
const d = await call('worgl_currency', { currency: cr.currency })
ok('currency details', d.backing === 'SOL' && Math.abs(d.monthlyMeltPct - 2) < 0.01, JSON.stringify(d))
await call('worgl_deposit', { currency: cr.currency, amount: 1 })
const b1 = await call('worgl_balance', { currency: cr.currency })
ok('deposit 1 SOL', b1.value > 0.9999 && b1.value <= 1, String(b1.value))
const friend = Keypair.generate().publicKey.toBase58()
await call('worgl_pay', { currency: cr.currency, to: friend, amount: 0.3 })
const bf = await call('worgl_balance', { currency: cr.currency, owner: friend })
ok('pay 0.3 to a friend', Math.abs(bf.value - 0.3) < 0.00001, String(bf.value))
await call('worgl_cash_out', { currency: cr.currency, amount: 'all' })
ok('cash out all', (await call('worgl_balance', { currency: cr.currency })).value === 0)
ok('collect', !!(await call('worgl_collect', { currency: cr.currency })).signature)
ok('list currencies', (await call('worgl_list_currencies')).some((x) => x.currency === cr.currency))
let threw = false; try { await call('worgl_currency', { currency: 'nope' }) } catch { threw = true }
ok('bad input -> tool error, server survives', threw && (await call('worgl_wallet')).address === kp.publicKey.toBase58())
console.log(`\n${pass} passed, ${fail} failed`); p.kill(); process.exit(fail ? 1 : 0)
