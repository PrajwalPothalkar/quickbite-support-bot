import type { PoolClient, Pool } from 'pg'

export type Item = { id: string; name: string; price: number }
export type Order = {
  id: string; status: 'DELIVERED' | 'OUT_FOR_DELIVERY'; promised: Date;
  delivered: Date | null; fee: number; items: Item[]
}
export type Line = {
  itemId: string | null; reason: 'MISSING' | 'WRONG' | 'LATE'; name: string; amount: number
}
export type Outcome = 'REFUNDED' | 'REVIEW'
export type ReviewReason = 'ORDER_LIMIT' | 'FREQUENCY' | null

export function repository(db: Pool | PoolClient) {
  return {
    async customers() {
      return (await db.query<{ id: string; name: string }>('SELECT id, name FROM customers ORDER BY id')).rows
    },
    async orders(customer: string, id: string | null = null) {
      return (await db.query<Order>(`
        SELECT o.id, o.status, promised_at AS promised, delivered_at AS delivered, delivery_fee AS fee,
          json_agg(json_build_object('id', i.id, 'name', i.name, 'price', i.price) ORDER BY i.id) AS items
        FROM orders o JOIN items i ON i.order_id=o.id
        WHERE customer_id=$1 AND ($2::text IS NULL OR o.id=$2)
        GROUP BY o.id ORDER BY promised_at DESC`, [customer, id])).rows
    },
    async lockCustomer(customer: string) {
      const row = (await db.query<{ prior_refunds: number }>(
        'SELECT prior_refunds FROM customers WHERE id=$1 FOR UPDATE', [customer])).rows[0]
      if (!row) throw new Error('Unknown session customer')
      return row.prior_refunds
    },
    async countRecent(customer: string, now: Date) {
      const { rows } = await db.query<{ count: number }>(`
        SELECT count(*)::int AS count FROM claims c JOIN orders o ON o.id=c.order_id
        WHERE o.customer_id=$1 AND c.outcome='REFUNDED'
          AND c.created_at > $2::timestamptz - interval '720 hours' AND c.created_at <= $2`, [customer, now])
      return rows[0]!.count
    },
    async previous(order: string) {
      return (await db.query<{ id: number; itemId: string | null; outcome: Outcome; amount: number }>(`
        SELECT c.id, l.item_id AS "itemId", c.outcome, l.amount FROM claims c
        JOIN claim_lines l ON l.claim_id=c.id WHERE c.order_id=$1`, [order])).rows
    },
    async record(order: string, lines: Line[], review: ReviewReason, now: Date) {
      const { rows } = await db.query<{ id: number }>(`
        INSERT INTO claims (order_id, outcome, review_reason, created_at)
        VALUES ($1,$2,$3,$4) RETURNING id`, [order, review ? 'REVIEW' : 'REFUNDED', review, now])
      const id = rows[0]!.id
      for (const line of lines) {
        await db.query(`
          INSERT INTO claim_lines (claim_id, order_id, item_id, reason, amount) VALUES ($1,$2,$3,$4,$5)`,
          [id, order, line.itemId, line.reason, line.amount])
      }
      return id
    },
    async activity() {
      return (await db.query(`
        SELECT c.id, c.order_id AS "orderId", u.name AS customer, c.outcome,
          c.review_reason AS "reviewReason", c.created_at AS "createdAt", sum(l.amount)::int AS amount,
          json_agg(json_build_object('name', coalesce(i.name,'Delivery fee'), 'reason', l.reason, 'amount', l.amount)
            ORDER BY l.item_id) AS lines
        FROM claims c JOIN orders o ON o.id=c.order_id JOIN customers u ON u.id=o.customer_id
        JOIN claim_lines l ON l.claim_id=c.id LEFT JOIN items i ON i.order_id=l.order_id AND i.id=l.item_id
        GROUP BY c.id, u.name ORDER BY c.id DESC`)).rows
    }
  }
}
