import type { Pool } from 'pg'
import { z } from 'zod'
import { transaction } from './database.ts'
import { repository, type Line, type ReviewReason } from './repository.ts'

export const NOW = new Date('2026-12-17T20:00:00+05:30')
export const targetSchema = z.strictObject({
  itemId: z.string().nullable(), reason: z.enum(['MISSING', 'WRONG', 'LATE'])
})
export type Claim = { orderId: string; targets: z.infer<typeof targetSchema>[] }
export type Quote = { orderId: string; lines: Line[]; amount: number }
export const notFound = "I couldn't find that order on your account. Please check the order number."

function reject(message: string) {
  return { status: 'REJECTED' as const, message }
}

export function reviewReason(total: number, count: number): ReviewReason {
  if (total > 500) return 'ORDER_LIMIT'
  if (count >= 3) return 'FREQUENCY'
  return null
}

// The preview creates no payout. Confirmation runs the same checks under the same lock.
export function decide(pool: Pool, customer: string, claim: Claim, confirmed?: Quote) {
  return transaction(pool, async db => {
    const repo = repository(db)
    const prior = await repo.lockCustomer(customer)
    const [order] = await repo.orders(customer, claim.orderId)
    if (!order) return reject(notFound)
    if (!order.delivered || order.status !== 'DELIVERED' || order.delivered > NOW)
      return reject("This order hasn't been delivered yet. Refunds are available after delivery.")
    if (+NOW - +order.delivered > 24 * 3600_000)
      return reject('The 24-hour refund window for ' + order.id + ' has closed.')

    const previous = await repo.previous(order.id)
    const lines: Line[] = []
    const notes: string[] = []
    for (const { itemId, reason } of claim.targets) {
      if (lines.some(l => l.itemId === itemId)) continue
      const item = order.items.find(i => i.id === itemId)
      if (reason === 'LATE') {
        if (itemId !== null) return reject('A late delivery can only cover the delivery fee.')
        const delay = (+order.delivered - +order.promised) / 60000
        if (delay <= 30 || !order.fee) {
          notes.push('The delivery fee is not eligible. It requires a delay of more than 30 minutes.')
          continue
        }
      } else if (!item) {
        return reject("I couldn't match that item to " + order.id + '. Which item was missing or wrong?')
      }
      const name = item?.name ?? 'Delivery fee'
      const existing = previous.find(row => row.itemId === itemId)
      if (existing) {
        notes.push(name + (existing.outcome === 'REVIEW' ? ' is already in review, case #' : ' was already refunded, receipt #') + existing.id + '.')
        continue
      }
      lines.push({ itemId, reason, name, amount: item?.price ?? order.fee })
    }
    const note = notes.join(' ')
    if (!lines.length) return reject(note || 'Which item was missing or wrong?')
    const amount = lines.reduce((sum, l) => sum + l.amount, 0)
    const quote = { orderId: order.id, lines, amount }
    if (confirmed && JSON.stringify(confirmed) !== JSON.stringify(quote))
      return reject('Your refund details changed. Please submit the claim again to check the new amount.')
    const alreadyPaid = previous.reduce((sum, r) => sum + (r.outcome === 'REFUNDED' ? r.amount : 0), 0)
    const review = reviewReason(alreadyPaid + amount, prior + await repo.countRecent(customer, NOW))
    const summary = lines.map(l => l.name).join(', ') + ' on ' + order.id
    if (!review && !confirmed) {
      const details = lines.map(l => {
        const reason = { MISSING: 'missing', WRONG: 'wrong item', LATE: 'late delivery' }[l.reason]
        return l.name + ' (' + reason + ') · ₹' + l.amount
      }).join('\n')
      return { status: 'PREVIEW' as const, quote, message: [note, 'Please confirm your claim for ' + order.id + ':', details].filter(Boolean).join('\n') }
    }
    const id = await repo.record(order.id, lines, review, NOW)
    if (review) {
      const why = review === 'ORDER_LIMIT' ? 'This would put the order over ₹500 in refunds.' : 'There have already been 3 or more refunds in the last 30 days.'
      return { status: 'REVIEW' as const, id, quote, message: [note, 'I sent ' + summary + ' to a human for review (case #' + id + ').', why, 'No refund has been issued.'].filter(Boolean).join(' ') }
    }
    return { status: 'REFUNDED' as const, id, quote, message: 'I issued a ₹' + amount + ' refund for ' + summary + '. Receipt #' + id + '.' }
  })
}
