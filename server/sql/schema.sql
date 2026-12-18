CREATE TABLE IF NOT EXISTS customers (
  id text PRIMARY KEY,
  name text NOT NULL,
  prior_refunds integer NOT NULL CHECK (prior_refunds >= 0)
);

CREATE TABLE IF NOT EXISTS orders (
  id text PRIMARY KEY,
  customer_id text NOT NULL REFERENCES customers,
  status text NOT NULL CHECK (status IN ('DELIVERED', 'OUT_FOR_DELIVERY')),
  promised_at timestamptz NOT NULL,
  delivered_at timestamptz,
  delivery_fee integer NOT NULL CHECK (delivery_fee >= 0),
  CHECK ((status = 'DELIVERED') = (delivered_at IS NOT NULL))
);
CREATE INDEX IF NOT EXISTS orders_customer ON orders (customer_id, promised_at DESC);

CREATE TABLE IF NOT EXISTS items (
  order_id text NOT NULL REFERENCES orders,
  id text NOT NULL,
  name text NOT NULL,
  price integer NOT NULL CHECK (price > 0),
  PRIMARY KEY (order_id, id)
);

-- One event = one refund or human case. Money is stored once, on its lines.
CREATE TABLE IF NOT EXISTS claims (
  id integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  order_id text NOT NULL REFERENCES orders,
  outcome text NOT NULL CHECK (outcome IN ('REFUNDED', 'REVIEW')),
  review_reason text CHECK (review_reason IN ('ORDER_LIMIT', 'FREQUENCY')),
  created_at timestamptz NOT NULL,
  CHECK ((outcome = 'REVIEW') = (review_reason IS NOT NULL)),
  UNIQUE (id, order_id)
);
CREATE INDEX IF NOT EXISTS claims_history ON claims (order_id, created_at) WHERE outcome = 'REFUNDED';

CREATE TABLE IF NOT EXISTS claim_lines (
  claim_id integer NOT NULL,
  order_id text NOT NULL,
  item_id text,
  reason text NOT NULL CHECK (reason IN ('MISSING', 'WRONG', 'LATE')),
  amount integer NOT NULL CHECK (amount > 0),
  CHECK ((reason = 'LATE') = (item_id IS NULL)),
  FOREIGN KEY (claim_id, order_id) REFERENCES claims (id, order_id),
  FOREIGN KEY (order_id, item_id) REFERENCES items (order_id, id)
);
-- A pending case reserves the target too. NULL represents the delivery fee.
CREATE UNIQUE INDEX IF NOT EXISTS one_item_claim ON claim_lines (order_id, item_id) WHERE item_id IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS one_fee_claim ON claim_lines (order_id) WHERE item_id IS NULL;
CREATE INDEX IF NOT EXISTS lines_by_claim ON claim_lines (claim_id);
