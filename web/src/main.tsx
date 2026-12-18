import { useCallback, useEffect, useRef, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { Activity as Pulse, ArrowUp, Bot, Check, ChevronDown, Clock3, Headset, History,
  MessageCircleMore, PackageOpen, ReceiptText, ShoppingBag, UserRoundCheck, Wallet, X } from 'lucide-react'
import { api, time, type Activity, type Answer, type Customer, type Session } from './api.ts'
import { Bag } from './Bag.tsx'
import '@fontsource-variable/dm-sans'
import './style.css'

function Ledger({ revision }: { revision: number }) {
  const [entries, setEntries] = useState<Activity[]>()
  const [failed, setFailed] = useState(false)
  useEffect(() => {
    let current = true
    let timer: number
    async function poll() {
      try {
        const data = await api<Activity[]>('operator/activity')
        if (current) { setEntries(data); setFailed(false) }
      } catch { if (current) setFailed(true) }
      if (current) timer = window.setTimeout(poll, 2000)
    }
    void poll()
    return () => { current = false; clearTimeout(timer) }
  }, [revision])
  const total = entries?.reduce((sum, a) => a.outcome === 'REFUNDED' ? sum + a.amount : sum, 0)
  const reviews = entries?.filter(a => a.outcome === 'REVIEW').length
  return <aside className="panel ledger" aria-label="Operator view">
    <div className="panel-head">
      <h2><Pulse/>Activity feed</h2>
      <span className={'live ' + (failed ? 'down' : '')}><i/>{failed ? 'Reconnecting' : entries ? 'Live' : 'Connecting'}</span>
    </div>
    <div className="stats">
      <div><span><Wallet/>Refunded</span><strong>{total === undefined ? '—' : '₹' + total}</strong></div>
      <div><span><UserRoundCheck/>Human review</span><strong>{reviews ?? '—'}</strong></div>
    </div>
    <div className="feed-label">Operator · All customers</div>
    {failed && <p className="error" role="alert">Activity unavailable. Retrying…</p>}
    {entries?.length === 0 && !failed && <div className="empty">
      <div><ReceiptText size={26}/></div>
      <b>No activity yet</b>
      <p>Refunds and cases sent for human review will appear here.</p>
    </div>}
    {entries && entries.length > 0 && <ol className="feed">
      {entries.map(e => {
        const paid = e.outcome === 'REFUNDED'
        return <li key={e.id}>
          <div className={'event-icon ' + (paid ? 'paid' : 'review')}>{paid ? <Check/> : <Headset/>}</div>
          <div><div className="row"><b>{paid ? 'Refund issued' : 'Human review'}</b><b>₹{e.amount}</b></div>
            <p>{e.customer} · {e.orderId} · #{e.id}</p>
            {e.lines.map(l => <div className="detail" key={l.name}>{l.name} · {{ MISSING: 'Missing', WRONG: 'Wrong item', LATE: 'Late' }[l.reason]}</div>)}
            {!paid && <div className="detail">{e.reviewReason === 'ORDER_LIMIT' ? 'Over ₹500 per order' : '3+ refunds in 30 days'} · Not paid</div>}
            <small>{time(e.createdAt)} IST</small>
          </div>
        </li>
      })}
    </ol>}
  </aside>
}

type Message = { text: string; answer?: Answer }
const starters = [
  { label: 'My orders', text: 'Show my orders', icon: History },
  { label: 'Missing item', text: 'An item was missing', icon: PackageOpen },
  { label: 'Late delivery', text: 'My delivery was late', icon: Clock3 }
]
function Chat({ customer, refresh }: { customer: Customer; refresh: () => void }) {
  const [session, setSession] = useState<Session>()
  const [messages, setMessages] = useState<Message[]>([])
  const [draft, setDraft] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [attempt, setAttempt] = useState(0)
  const [active, setActive] = useState('')
  const bottom = useRef<HTMLDivElement>(null)
  const field = useRef<HTMLInputElement>(null)
  useEffect(() => {
    let current = true
    api<Session>('sessions', { customerId: customer.id })
      .then(s => { if (current) setSession(s) })
      .catch(() => { if (current) setError('Unable to start chat.') })
    return () => { current = false }
  }, [customer, attempt])
  useEffect(() => {
    if (messages.length) bottom.current?.scrollIntoView({ block: 'nearest' })
  }, [messages, busy, error])

  async function send(text: string, confirmationId?: string) {
    if (!session || busy || !text.trim()) return
    setError(''); setBusy(true); setDraft(''); setActive('')
    setMessages(m => [...m, { text: text.trim() }])
    try {
      const result = await api<Answer>(confirmationId ? 'confirm' : 'chat',
        confirmationId ? { confirmationId } : { message: text.trim() }, session.token)
      setMessages(m => [...m, { text: result.message, answer: result }])
      setActive(result.confirmationId ?? '')
    } catch (err) {
      setError(err instanceof Error && !(err instanceof TypeError || err instanceof DOMException)
        ? err.message : 'Connection lost. Check activity before trying again.')
      if (!confirmationId) setDraft(text)
    } finally { setBusy(false); refresh(); field.current?.focus() }
  }
  return <section className="panel chat">
    <div className="panel-head"><h2><MessageCircleMore/>Support chat</h2>
      <span className="mode"><Bot/>{session?.provider ?? 'Connecting'}</span>
    </div>
    {!messages.length ? <div className="welcome">
      <Bag/>
      <h1>Hi {customer.name}, how can I help?</h1>
      <p>Track an order, report a problem or request a refund.</p>
      <div className="starters">{starters.map(({ label, text, icon: Icon }) =>
        <button key={label} disabled={!session} onClick={() => void send(text)}><Icon/>{label}</button>)}</div>
    </div> : <div className="thread" role="log" aria-label="Conversation">
      {messages.map(({ text, answer }, i) => <div key={i} className={answer ? 'bot' : 'user'}>
        {answer && <span className="avatar"><Bot/></span>}
        <div className={'bubble ' + (answer?.status ?? '')}>
          {text}
          {answer?.orders?.map(o => <div className="order" key={o.id}>
            <div className="row"><b>{o.id}</b><span>{o.delivered ? 'Delivered' : 'Out for delivery'}</span></div>
            <p>Promised {time(o.promised, true)}{o.delivered && ' · Arrived ' + time(o.delivered, true)} IST</p>
            {o.items.map(item => <div key={item.id} className="row"><span>{item.name}</span> ₹{item.price}</div>)}
            <div className="row"><span>Delivery fee</span> ₹{o.fee}</div>
          </div>)}
          {answer?.confirmationId && active === answer.confirmationId && <div className="actions">
            <button onClick={() => void send('Confirm refund', active)}>Confirm ₹{answer.quote?.amount}</button>
            <button onClick={() => { setActive(''); void send('Cancel this request') }}><X/>Cancel</button>
          </div>}
        </div>
      </div>)}
      {busy && <div className="thinking" role="status">Checking…</div>}
      <div ref={bottom}/>
    </div>}
    {error && <div role="alert" className="error">{error} <button onClick={() => {
      setError(''); setSession(undefined); setMessages([]); setAttempt(a => a + 1)
    }}>Restart chat</button></div>}
    <form onSubmit={e => { e.preventDefault(); void send(draft) }}>
      <input ref={field} aria-label="Message QuickBite" maxLength={1200} value={draft} onChange={e => setDraft(e.target.value)}
        placeholder="Type your message…" autoComplete="off"/>
      <button aria-label="Send message" disabled={!session || busy || !draft.trim()}><ArrowUp/></button>
    </form>
  </section>
}

function App() {
  const [customers, setCustomers] = useState<Customer[]>([])
  const [id, setId] = useState('')
  const [error, setError] = useState(false)
  const [revision, setRevision] = useState(0)
  const refresh = useCallback(() => setRevision(n => n + 1), [])
  useEffect(() => {
    api<Customer[]>('customers').then(list => {
      if (!list[0]) throw new Error()
      setCustomers(list); setId(list[0].id)
    }).catch(() => setError(true))
  }, [])
  const customer = customers.find(c => c.id === id)
  return <>
    <header><div className="wrap">
      <div className="brand"><span><ShoppingBag/><i/></span>QuickBite</div>
      <div className="clock"><Clock3/>17 Dec 2026 <span>·</span> 8:00 PM IST</div>
      {customer && <label><span>Chatting as</span><div className="picker"><strong>{customer.name[0]}</strong>
        <select value={id} aria-label="Chatting as" onChange={e => setId(e.target.value)}>
          {customers.map(c => <option value={c.id} key={c.id}>{c.name}</option>)}
        </select><ChevronDown/></div></label>}
    </div></header>
    <main className="wrap">
      {customer ? <Chat key={id} customer={customer} refresh={refresh}/> : <section className="panel empty">
        {error ? <><p>Could not load customers. Check the API and seed data.</p><button onClick={() => location.reload()}>Retry</button></> : 'Loading…'}
      </section>}
      <Ledger revision={revision}/>
    </main>
  </>
}
createRoot(document.getElementById('root')!).render(<App/>)
