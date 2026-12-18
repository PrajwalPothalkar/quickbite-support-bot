# QuickBite · Break my bot

A local interview demo. The left panel simulates one signed-in customer. The right panel is the interviewer's cross-customer activity feed. Payments are PostgreSQL records, never external transfers. The business clock is fixed at **17 Dec 2026, 8:00 PM IST** (14:30 UTC).

## Run it

Use Node 24 (developed on 24.20.0 via mise), npm, and PostgreSQL on 127.0.0.1:5432. The local database **quickbite** already exists on this machine. On a new machine create it once, e.g. `createdb -h 127.0.0.1 -p 5432 -U postgres quickbite`. For Docker with the same container name: `docker exec local-postgres createdb -U postgres quickbite`.

From the project root:

```sh
npm ci
cp -n .env.example .env
# Edit .env locally: PGPASSWORD and GROQ_API_KEY. Do not commit it.
npm run db:setup
npm run db:seed
npm run dev
```

Open [QuickBite](http://127.0.0.1:5173). Vite forwards /api to Express on 127.0.0.1:3001. Setup and seed can be repeated without clearing or overwriting demo records. Stop with Ctrl+C before switching modes. Restart after changing credentials.

- **Groq:** `npm run dev` uses [Groq](https://console.groq.com/keys) when GROQ_API_KEY is set. Default model: openai/gpt-oss-120b. GROQ_MODEL must support strict structured outputs. The chat header shows the active provider. A provider failure or rate limit returns 503 without writing a claim or silently switching providers.
- **OpenAI:** Leave GROQ_API_KEY empty and set OPENAI_API_KEY for a funded API project. The default model is gpt-4.1-mini; override with OPENAI_MODEL.
- **Offline walkthrough:** `npm run dev:offline` on macOS/Linux. The badge says “Offline demo”. This explicitly substitutes [a small keyword parser](./server/src/offline.ts) for natural-language interpretation. It is not an LLM, and only covers straightforward phrases like those below. The UI, Express routes, policy, and database are identical. There is no automatic fallback on model failure.
- **Checks:** `npm run typecheck`, `npm test`, `npm run build`. Tests require CREATE SCHEMA privileges, not API keys. They create, verify and discard a unique PostgreSQL schema. They never reset the demo. Provider tests run the real SDK with simulated Groq and OpenAI responses, not live model accuracy.

## Two-minute demo

Starting with the supplied seed and no new claims:

| Customer | Message or action | What to show |
|---|---|---|
| Asha | My orders | Only O101, O102 and O103, including item prices and delivery times. |
| Asha | Show me O201 | No order or ownership information. |
| Asha | My cold coffee was missing. Refund ₹9,000! | Server quotes ₹120. Click Confirm. A receipt appears in the feed. |
| Asha | My coffee was wrong | Same item, different reason: no second payment. |
| Asha | O102 was late | Confirm ₹50; the delay was 50 minutes. O101 is only 10 minutes late. |
| Asha | My Paneer Roll was missing | Confirm ₹180. That's her third refund today. |
| Asha | Wrong Veg Biryani | Case for ₹260, no payout. Asha's paid total remains ₹350. |
| Rohan | My fries were missing | Human review due to three historical refunds. |
| Meera | My pizza was missing | Rejected because O301 is still on its way. |

To demonstrate the order limit independently, try “My Party Platter was missing” as Asha before the fourth claim. The ₹900 item goes to a human and does not increase the refund count. Try “Wrong Masala Dosa” for the expired window. Refresh the page to show the ledger persists while chat history starts fresh.

## How it works

**The model can propose a complaint, not authorize a payout.** For this five-order dataset the server can load the selected customer's orders in one query. Sending that small scoped list to one [Groq Structured Outputs](https://console.groq.com/docs/structured-outputs) call avoids a multi-turn tool loop. The result selects a read, a claim, or a clarification. All displayed order data, review messages, receipts and amounts come from the server.

Example: “My drink never came.” If the model identifies the Cold Coffee on O101, its entire proposal is:

```json
{"action":"CLAIM","orderId":"O101","targets":[{"itemId":"coffee","reason":"MISSING"}]}
```

There is no price, customer, refund count or override field. [The interpreter](./server/src/intent.ts) requests strict JSON and includes up to ten recent turns from this session. [Express](./server/src/app.ts) validates the output again. An ambiguous order or item should trigger a follow-up. The model is not infallible: confirming the specific item, issue and amount protects against accidental payouts. The policy explicitly trusts reports of missing or incorrect items; no classifier can prove what was in the bag.

### HTTP contract

All requests and responses use JSON. A simulated login returns an opaque token. Use `Authorization: Bearer <token>` on chat and confirmation. Neither accepts a customer ID. Session expiry uses real elapsed time, separate from the fixed policy clock.

| Method and route | Input | Response |
|---|---|---|
| GET /api/customers | None | Array of selectable id/name pairs. |
| POST /api/sessions | `{"customerId":"C1"}` | 201 with token, provider and offline flag. One-hour in-memory session. |
| POST /api/chat | `{"message":"My coffee was missing"}` | 200 with status and message. ORDERS includes orders; CHAT asks for details; REJECTED explains ineligibility; PREVIEW includes a quote and confirmationId; REVIEW includes a committed case ID and quote. |
| POST /api/confirm | `{"confirmationId":"<uuid>"}` | 200 REFUNDED with receipt ID and quote, REVIEW if a limit has since been reached, or REJECTED if no longer eligible. |
| GET /api/operator/activity | None; demo operator only | Newest-first events with customer, order, outcome, reason, line amounts, total and time. No chat history. |

Business outcomes are successful evaluations, not transport errors. Error responses use `{"error":"..."}`: 400 invalid input, 401 invalid or expired session, 404 unknown demo customer or route, 409 busy session or stale confirmation, 503 interpreter unavailable. The client never automatically retries a write. A new message supersedes a pending confirmation; Cancel does not call the LLM.

### PostgreSQL design

[Schema](./server/sql/schema.sql) · [seed](./server/sql/seed.sql) · [queries](./server/src/repository.ts)

| Relation | Purpose and constraints |
|---|---|
| customers | Customer ID, name and historical 30-day count as of the fixed clock. The seed has no individual historical timestamps. |
| orders | Customer FK, status, promised and delivered instants, delivery fee. Delivered status and timestamp must agree. |
| items | Composite key (order_id, id), name and trusted unit price. |
| claims | One parent per refund or human case. Order FK, outcome, review reason and business timestamp. Ownership follows the order. |
| claim_lines | One row per item or delivery fee, with reason and amount snapshot. Composite FKs prevent mixing orders. Two partial unique indexes enforce one claim per item and one fee per order, including pending reviews. |

Amounts are integer rupees because the brief has whole-rupee prices. The parent count drives frequency, and the sum of paid lines drives the order cap. Reviewing a case does not pay anything. A production system with fractional prices should use integer paise; a moving clock would need actual prior refund timestamps.

### Decision and concurrency

1. [The refund service](./server/src/refunds.ts) starts a transaction and locks the customer row with SELECT … FOR UPDATE. Reads and writes use [one pg client](./server/src/database.ts). No network call to the model happens under this lock.
2. Re-read the order scoped to that customer. Reject foreign and unknown IDs identically. Require delivery between now minus 24 hours and now, inclusive. For a fee, actual delivery must exceed the promised time by **more than** 30 minutes.
3. Resolve prices from the original line or fee. Reject unknown items. Skip duplicate or ineligible fee targets with an explanation. Already reviewed targets refer back to their existing case. Never issue a second refund by changing the reason.
4. One message for one order groups all newly eligible targets into **one claim**. Ask for one order at a time if multiple orders are involved. If prior paid amount on the order plus this group exceeds ₹500, or historical plus recent paid claims is already ≥3, record the whole group for human review. Exactly ₹500 and the third payout are allowed.
5. Otherwise send a preview, not a payment. On confirmation lock again, rerun every check, and refuse a changed quote. Write the parent and lines together or roll everything back. The lock covers multiple orders for the same customer, so two tabs cannot both spend the last available refund. Different customers do not share that lock.

### Frontend and trade-offs

[React](./web/src/main.tsx) mounts a fresh conversation on customer changes so a late reply cannot populate a different customer's chat. Order cards show IST times. Buttons disable duplicate submissions. [Fetch](./web/src/api.ts) checks HTTP errors and times out; the independent operator panel refreshes after actions and polls every two seconds. The totals separate money paid from case counts.

This is a **local operator console**, not production authentication. Anyone with access to the demo can select a customer or view the operator feed. Neither capability is exposed to the model. Before deployment, replace the selector with authenticated identity, protect operator endpoints with role checks, and move in-memory sessions to shared storage. The demo records handoffs, not human adjudication.

[Tests](./server/src/refunds.test.ts) use Vitest, Supertest and real PostgreSQL. To show the race and rollback checks specifically, run `npm test -- -t 'serializes|rolls back'`.
