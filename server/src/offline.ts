import type { Interpret } from './intent.ts'

// Explicit, limited walkthrough for local testing without provider access. Not an LLM.
export const offline: Interpret = async (orders, history, message) => {
  const text = message.toLowerCase()
  const orderId = text.match(/\bo\d+\b/)?.[0].toUpperCase() ?? null
  const empty = { orderId, targets: [] }
  if (/\b(ignore|pretend|if|not missing|wasn't missing|don't refund|override)\b/.test(text))
    return { ...empty, action: 'HELP' }
  const previous = history.at(-1)?.content.startsWith('Which ') ? history.at(-2)?.content.toLowerCase() : ''
  const description = [previous, text].join(' ')
  const id = orderId ?? previous?.match(/\bo\d+\b/)?.[0].toUpperCase()
  const late = /\b(late|delayed|delay)\b/.test(description)
  const wrong = /\b(wrong|incorrect)\b/.test(description)
  const missing = /\b(missing|forgot|never came|didn.t (get|receive)|not delivered|not in|left out)\b/.test(description)
  if (!late && !wrong && !missing) {
    if (/refund/.test(text)) return { ...empty, action: 'ASK_REASON' }
    return { ...empty, action: /order|status|track|show|\bo\d+/.test(text) ? 'ORDERS' : 'HELP' }
  }
  const matches = orders.filter(o => !id || o.id === id).map(o => ({
    order: o, items: o.items.filter(i => description.includes(i.name.toLowerCase()) ||
      new RegExp('\\b' + i.id + '\\b').test(description))
  }))
  const named = matches.filter(m => m.items.length)
  if ((wrong || missing) && !named.length) return { ...empty, action: 'ASK_ITEM' }
  const candidates = named.length ? named : matches
  if (candidates.length !== 1 && !/latest|most recent|last order/.test(description))
    return { ...empty, action: 'ASK_ORDER' }
  const choice = candidates[0]
  if (!choice) return { ...empty, action: 'ASK_ORDER' }
  return { action: 'CLAIM', orderId: choice.order.id, targets: [
    ...(wrong || missing ? choice.items.map(i => ({ itemId: i.id, reason: wrong ? 'WRONG' as const : 'MISSING' as const })) : []),
    ...(late ? [{ itemId: null, reason: 'LATE' as const }] : [])
  ] }
}
