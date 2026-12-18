import { connect, install } from './database.ts'
const script = process.argv[2]
if (script !== 'schema' && script !== 'seed') throw new Error('Expected schema or seed')
const pool = connect()
try {
  await install(pool, script)
  console.log('QuickBite: ' + script + ' applied')
} finally {
  await pool.end()
}
