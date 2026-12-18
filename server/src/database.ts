import pg from 'pg'
import { readFile } from 'node:fs/promises'

export function connect(options?: string) {
  return new pg.Pool({
    host: process.env.PGHOST ?? '127.0.0.1',
    port: Number(process.env.PGPORT ?? 5432),
    user: process.env.PGUSER ?? 'postgres',
    database: process.env.PGDATABASE ?? 'quickbite',
    connectionTimeoutMillis: 4000,
    ...(options ? { options } : {})
  })
}

export async function transaction<T>(pool: pg.Pool, work: (db: pg.PoolClient) => Promise<T>) {
  const db = await pool.connect()
  let broken = false
  try {
    await db.query('BEGIN')
    const result = await work(db)
    await db.query('COMMIT')
    return result
  } catch (error) {
    try { await db.query('ROLLBACK') } catch { broken = true }
    throw error
  } finally {
    db.release(broken)
  }
}

export async function install(pool: pg.Pool, script: 'schema' | 'seed') {
  const sql = await readFile(new URL('../sql/' + script + '.sql', import.meta.url), 'utf8')
  await transaction(pool, db => db.query(sql))
}
