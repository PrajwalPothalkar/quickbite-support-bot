export type Customer = { id: string; name: string }
export type Session = { token: string; provider: 'Groq' | 'OpenAI' | 'Offline demo' }
type Order = {
  id: string; delivered: string | null; promised: string; fee: number
  items: { id: string; name: string; price: number }[]
}
export type Answer = {
  message: string; status: 'ORDERS' | 'REJECTED' | 'PREVIEW' | 'REFUNDED' | 'REVIEW' | 'CHAT'
  confirmationId?: string; orders?: Order[]; quote?: { amount: number }
}
export type Activity = {
  id: number; orderId: string; customer: string; createdAt: string; outcome: 'REFUNDED' | 'REVIEW'
  amount: number; reviewReason: 'ORDER_LIMIT' | 'FREQUENCY' | null
  lines: { name: string; amount: number; reason: 'LATE' | 'MISSING' | 'WRONG' }[]
}
export async function api<T>(path: string, body?: object, token?: string): Promise<T> {
  const response = await fetch('/api/' + path, {
    method: body ? 'POST' : 'GET',
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: 'Bearer ' + token } : {}) },
    ...(body ? { body: JSON.stringify(body) } : {}),
    signal: AbortSignal.timeout(22000)
  })
  const text = await response.text()
  const data = text && JSON.parse(text)
  if (!response.ok) throw new Error(data?.error || 'Unable to reach QuickBite.')
  if (!data) throw new Error('Empty response from QuickBite.')
  return data
}
export function time(date: string, day = false) {
  return new Date(date).toLocaleString('en-IN', {
    timeZone: 'Asia/Kolkata', hour: 'numeric', minute: '2-digit', hour12: true,
    ...(day ? { day: 'numeric', month: 'short' } : {})
  })
}
