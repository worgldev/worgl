// print the latest @worgldev posts (checked before every post so nothing repeats)
import { readFileSync } from 'fs'
import { status } from './xlib.mjs'
import { C } from '../server/config.mjs'
await status() // refreshes the token if needed
const t = JSON.parse(readFileSync(`${C.data}/x-oauth2.json`, 'utf8'))
const r = await fetch(`https://api.x.com/2/users/2133711521028968448/tweets?max_results=${process.argv[2] || 15}`, { headers: { authorization: 'Bearer ' + t.access } })
const d = await r.json()
if (!d.data) console.log(r.status, JSON.stringify(d).slice(0, 300))
for (const x of d.data || []) console.log(x.id, JSON.stringify(x.text.slice(0, 80)))
