// Post an update to X (@worgldev) AND the forum, in one go.
//   node x/post.mjs --title "Forum title" --text tweet.txt [--body forum-body.txt] [--image graphic.png] [--no-x] [--no-forum]
// The tweet text comes from --text; the forum body defaults to the same text.
import { readFileSync } from 'fs'
import { tweet, hasKeys } from './xlib.mjs'
import { forumPost } from './forum.mjs'

const arg = (k) => { const i = process.argv.indexOf(k); return i > 0 ? process.argv[i + 1] : undefined }
const has = (k) => process.argv.includes(k)
const text = readFileSync(arg('--text'), 'utf8').trim()
const body = arg('--body') ? readFileSync(arg('--body'), 'utf8').trim() : text
const title = arg('--title') || text.split('\n')[0].slice(0, 110)
const image = arg('--image')

if (!has('--no-x')) {
  if (!hasKeys()) console.log('X: no keys in .env, skipped')
  else { const t = await tweet(text, { image }); console.log('X:', t.url) }
}
if (!has('--no-forum')) { const [id] = await forumPost([{ title, body }]); console.log('forum: https://worgl.fun/f/' + id) }
