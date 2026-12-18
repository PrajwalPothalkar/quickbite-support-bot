import express, { type ErrorRequestHandler } from 'express'
import { randomUUID } from 'node:crypto'
import type { Pool } from 'pg'
import { z } from 'zod'
import { repository } from './repository.ts'
import { decide, notFound, type Claim, type Quote } from './refunds.ts'
import { intentSchema, type Interpret, type Turn } from './intent.ts'

type Session = {
  customer: string; history: Turn[]; busy: boolean; expires: number
  pending?: { id: string; claim: Claim; quote: Quote }
}
const prompts = {
  ASK_ORDER: 'Which order is this about? Please send one order number at a time.',
  ASK_ITEM: 'Which item was missing or incorrect? Please include the item name and order number.',
  ASK_REASON: 'What went wrong? I can check missing items, incorrect items and late deliveries.',
  HELP: 'I can look up your orders or help with a missing item, a wrong item or a late delivery. What happened?'
}

export function createApp(pool: Pool, interpret: Interpret, provider: 'Groq' | 'OpenAI' | 'Offline demo' = 'OpenAI') {
  const app = express()
  const repo = repository(pool)
  const sessions = new Map<string, Session>()
  app.use(express.json({ limit: '8kb' }))
  app.use((_req, res, next) => { res.set('Cache-Control', 'no-store'); next() })

  // These are the interviewer's demo controls, not capabilities available to the LLM.
  app.get('/api/customers', async (_req, res) => { res.json(await repo.customers()) })
  app.get('/api/operator/activity', async (_req, res) => { res.json(await repo.activity()) })
  app.post('/api/sessions', async (req, res) => {
    const { customerId } = z.strictObject({ customerId: z.string() }).parse(req.body)
    if (!(await repo.customers()).some(c => c.id === customerId)) {
      res.status(404).json({ error: 'Unknown customer.' })
      return
    }
    for (const [key, value] of sessions) if (value.expires < Date.now()) sessions.delete(key)
    const token = randomUUID()
    sessions.set(token, { customer: customerId, history: [], busy: false, expires: Date.now() + 3600_000 })
    res.status(201).json({ token, provider, offline: provider === 'Offline demo' })
  })

  async function chat(session: Session, message: string) {
    if (/^cancel( this request)?[.!]?$/i.test(message))
      return { status: 'CHAT', message: 'No new refund issued. How else can I help?' }
    const orders = await repo.orders(session.customer)
    const mentioned = [...message.toUpperCase().matchAll(/\bO\d+\b/g)].map(m => m[0])
    if (mentioned.some(id => !orders.some(o => o.id === id))) return { status: 'REJECTED', message: notFound }
    let intent
    try {
      intent = intentSchema.parse(await interpret(orders, session.history, message))
    } catch (err) {
      const { status, code } = err as { status?: number; code?: string }
      console.warn(provider + ' interpretation failed:', status ?? 'invalid or unavailable response', code ?? '')
      if (code === 'credit_balance_exhausted' || code === 'insufficient_quota')
        return { status: 'UNAVAILABLE', message: provider + ' API credits are exhausted. No action was taken.' }
      if (status === 429)
        return { status: 'UNAVAILABLE', message: provider + ' request limit reached. No action was taken. Please try again shortly.' }
      return { status: 'UNAVAILABLE', message: 'Chat is temporarily unavailable. No action was taken. Please try again.' }
    }
    const { action, orderId, targets } = intent
    if (orderId !== null && !orders.some(o => o.id === orderId)) return { status: 'REJECTED', message: notFound }
    if (action === 'ORDERS') {
      const selected = orders.filter(o => !orderId || o.id === orderId)
      return { status: 'ORDERS', message: orderId ? 'Here’s your order.' : 'Here are your orders, newest first.', orders: selected }
    }
    if (action !== 'CLAIM') return { status: 'CHAT', message: prompts[action] }
    if (!orderId || mentioned.some(id => id !== orderId)) return { status: 'CHAT', message: prompts.ASK_ORDER }
    const claim = { orderId, targets }
    const result = await decide(pool, session.customer, claim)
    if (result.status !== 'PREVIEW') return result
    const id = randomUUID()
    session.pending = { id, claim, quote: result.quote }
    return { ...result, confirmationId: id }
  }

  app.post(['/api/chat', '/api/confirm'], async (req, res) => {
    const token = req.get('Authorization')?.match(/^Bearer (.+)$/)?.[1]
    const session = token && sessions.get(token)
    if (!session || session.expires <= Date.now()) {
      res.status(401).json({ error: 'Session expired. Select the customer again.' })
      return
    }
    if (session.busy) {
      res.status(409).json({ error: 'Please wait for your previous request.' })
      return
    }
    session.busy = true
    try {
      if (req.path === '/api/confirm') {
        const { confirmationId } = z.strictObject({ confirmationId: z.uuid() }).parse(req.body)
        const p = session.pending
        if (!p || p.id !== confirmationId) {
          res.status(409).json({ error: 'This confirmation is no longer active. Check activity before starting again.' })
          return
        }
        const result = await decide(pool, session.customer, p.claim, p.quote)
        delete session.pending
        session.history.push({ role: 'assistant', content: result.message })
        res.json(result)
      } else {
        const { message } = z.strictObject({ message: z.string().trim().min(1).max(1200) }).parse(req.body)
        delete session.pending
        const result = await chat(session, message)
        if (result.status === 'UNAVAILABLE') {
          res.status(503).json({ error: result.message })
          return
        }
        const context = 'orders' in result ? result.orders.map(o => o.id).join(', ') : ''
        session.history.push({ role: 'user', content: message }, { role: 'assistant', content: result.message + ' ' + context })
        session.history = session.history.slice(-10)
        res.json(result)
      }
    } finally { session.busy = false }
  })
  app.use((_req, res) => { res.status(404).json({ error: 'Not found.' }) })
  const errors: ErrorRequestHandler = (err, _req, res, _next) => {
    if (err instanceof z.ZodError || err.status === 400 || err.status === 413) {
      res.status(400).json({ error: 'Invalid request. Please check your input.' })
    } else if (err.code === '23505' && ['one_item_claim','one_fee_claim'].includes(err.constraint)) {
      res.status(409).json({ error: 'This claim was already processed. Check activity.' })
    } else {
      console.error('Request failed:', err.code ?? err.name)
      res.status(500).json({ error: 'Unable to complete this request. Check activity before retrying.' })
    }
  }
  app.use(errors)
  return app
}
