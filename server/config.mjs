// worgl server settings, from worgl/.env (never commit .env).
import { readFileSync, mkdirSync } from 'fs'
import { fileURLToPath } from 'url'
const ROOT = fileURLToPath(new URL('..', import.meta.url))
const E = { ...process.env }
try {
  for (const l of readFileSync(`${ROOT}.env`, 'utf8').split('\n')) {
    const m = l.match(/^([A-Z0-9_]+)=(.*)$/)
    if (m && E[m[1]] === undefined) E[m[1]] = m[2].trim()
  }
} catch {}
export const C = {
  root: ROOT,
  port: Number(E.PORT || 3630),
  host: E.HOST || '127.0.0.1',
  data: E.DATA_DIR || `${ROOT}data`,
  rpc: E.RPC_URL || 'http://127.0.0.1:7999',
  network: E.NETWORK || 'localnet',
  publicUrl: (E.PUBLIC_URL || 'http://127.0.0.1:3630').replace(/\/$/, ''),
  priority: Number(E.PRIORITY_MICROLAMPORTS || 100_000),
  pump: E.PUMP !== 'off', // launch pump.fun coins (mainnet only)
  launchFeeShareBps: 1000, // the launchpad's share of each launched coin's creator fees
}
mkdirSync(`${C.data}/media`, { recursive: true })
export { E }
