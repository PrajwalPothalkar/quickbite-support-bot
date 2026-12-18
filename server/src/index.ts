import { existsSync, readFileSync } from 'node:fs'
import { parseEnv } from 'node:util'
import { connect } from './database.ts'
import { groqInterpreter, openAIInterpreter } from './intent.ts'
import { offline } from './offline.ts'
import { createApp } from './app.ts'

// A project API key can override a stale key inherited from the editor.
const env = new URL('../../.env', import.meta.url)
if (existsSync(env)) {
  const local = parseEnv(readFileSync(env, 'utf8'))
  for (const name of ['GROQ_API_KEY', 'OPENAI_API_KEY']) {
    if (local[name]) process.env[name] = local[name]
  }
}
const pool = connect()
await pool.query('SELECT 1 FROM customers LIMIT 1')
const demo = process.env.QUICKBITE_OFFLINE === '1'
const key = process.env.GROQ_API_KEY
const provider = demo ? 'Offline demo' : key ? 'Groq' : 'OpenAI'
const interpret = demo ? offline : key ? groqInterpreter(key) : openAIInterpreter()
createApp(pool, interpret, provider).listen(3001, '127.0.0.1', () => {
  console.log('QuickBite API on http://127.0.0.1:3001 — ' + provider)
})
