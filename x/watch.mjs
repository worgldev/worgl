// Watches @worgldev. If X suspends it (2 checks in a row), turns on the site notice and posts it on the forum.
// If the account comes back, the notice goes off. Run under pm2: pm2 start x/watch.mjs --name worgl-xwatch
import { readFileSync, writeFileSync, existsSync, renameSync } from 'fs'
import { C } from '../server/config.mjs'
import { status, hasKeys, HANDLE } from './xlib.mjs'
import { forumPost } from './forum.mjs'

const NOTICE = `${C.data}/notice.json`, STATE = `${C.data}/x-watch.json`
const EVERY = 10 * 60_000
const log = (...a) => console.log(new Date().toISOString().slice(0, 19), ...a)
const read = (f, d) => { try { return JSON.parse(readFileSync(f, 'utf8')) } catch { return d } }
const write = (f, o) => { writeFileSync(f + '.tmp', JSON.stringify(o, null, 1)); renameSync(f + '.tmp', f) }
const TEXT = `our X account @${HANDLE} has been suspended. We are aware and are setting up a new one. Until then, updates are posted on the forum. Nothing about the protocol or $WORGL is affected.`

async function check() {
  if (!hasKeys()) return log('no X keys in .env yet, skipping')
  const S = read(STATE, { strikes: 0, state: 'ok' })
  const r = await status()
  log('x', HANDLE, r.state, r.detail || '')
  if (r.state === 'unknown') return
  if (r.state === 'suspended') {
    S.strikes++
    if (S.strikes >= 2 && S.state !== 'suspended') {
      write(NOTICE, { on: true, text: TEXT, by: 'x-watch', t: Date.now() })
      try { await forumPost([{ title: `Notice: @${HANDLE} has been suspended`, body: `Our X account @${HANDLE} has been suspended. We are aware of it and are setting up a new account. It will be linked from worgl.fun as soon as it is live.\n\nNothing about the protocol or $WORGL is affected. The program is immutable and keeps running. Holder payouts, forum rewards and agent hiring continue as normal.\n\nUntil then, updates are posted on this board. Be careful with any account claiming to be worgl. The only official links are the ones on worgl.fun.\n\n$WORGL CA: CJFoEkY1hMN4Am8ERgPdTCTuh81SVvn2VkcTgiBDpump` }]) } catch (e) { log('forum post failed', e.message) }
      S.state = 'suspended'; log('SUSPENDED: notice on, forum posted')
    }
  } else {
    S.strikes = 0
    if (S.state === 'suspended') {
      const n = read(NOTICE, {}); if (n.by === 'x-watch') write(NOTICE, { on: false })
      S.state = 'ok'; log('account back: notice off')
    }
  }
  S.last = Date.now(); write(STATE, S)
}

if (process.argv.includes('--once')) { await check(); process.exit(0) }
for (;;) { try { await check() } catch (e) { log('check error', e.message) } await new Promise((r) => setTimeout(r, EVERY)) }
