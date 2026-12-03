-- Each voucher has one debit and an equal credit in VND.
CREATE TABLE payment_service.seller_receivables (
  shop_order_id uuid PRIMARY KEY, store_id uuid NOT NULL,
  intent_id uuid NOT NULL REFERENCES payment_service.payment_intents(id),
  principal_minor bigint NOT NULL CHECK(principal_minor BETWEEN 0 AND 9007199254740991),
  refunded_minor bigint NOT NULL DEFAULT 0 CHECK(refunded_minor >= 0 AND refunded_minor <= principal_minor),
  released boolean NOT NULL DEFAULT false, eligible_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(), checked_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX seller_receivables_store ON payment_service.seller_receivables(store_id,created_at);
CREATE TABLE payment_service.seller_payouts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), store_id uuid NOT NULL, requested_by uuid NOT NULL,
  request_id uuid NOT NULL, request_hash text NOT NULL,
  amount_minor bigint NOT NULL CHECK(amount_minor BETWEEN 1 AND 9007199254740991),
  currency text NOT NULL DEFAULT 'VND' CHECK(currency='VND'),
  bank_ciphertext text NOT NULL, bank_code text NOT NULL, account_mask text NOT NULL,
  status text NOT NULL DEFAULT 'REQUESTED' CHECK(status IN ('REQUESTED','PROCESSING','PAID','REJECTED','CANCELLED')),
  bank_reference text UNIQUE, reason text,
  created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE(store_id,request_id), CHECK ((status='PAID')=(bank_reference IS NOT NULL))
);
CREATE INDEX seller_payouts_store ON payment_service.seller_payouts(store_id,created_at DESC,id);
CREATE TABLE payment_service.seller_journal (
  id bigserial PRIMARY KEY, store_id uuid NOT NULL, event_key text NOT NULL,
  kind text NOT NULL CHECK(kind IN ('CAPTURE','REFUND','RELEASE','PAYOUT_REQUEST','PAYOUT_CANCEL','PAYOUT_REJECT','PAYOUT_PAID')),
  shop_order_id uuid REFERENCES payment_service.seller_receivables(shop_order_id),
  payout_id uuid REFERENCES payment_service.seller_payouts(id),
  debit_account text NOT NULL CHECK(debit_account IN ('CLEARING','PENDING','AVAILABLE','PAYOUT','PAID')),
  credit_account text NOT NULL CHECK(credit_account IN ('CLEARING','PENDING','AVAILABLE','PAYOUT','PAID')),
  amount_minor bigint NOT NULL CHECK(amount_minor BETWEEN 1 AND 9007199254740991),
  currency text NOT NULL DEFAULT 'VND' CHECK(currency='VND'), created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE(store_id,event_key), CHECK(debit_account<>credit_account),
  CHECK((shop_order_id IS NOT NULL)<>(payout_id IS NOT NULL))
);
CREATE INDEX seller_journal_store ON payment_service.seller_journal(store_id,id DESC);
CREATE VIEW payment_service.seller_postings AS
  SELECT id,store_id,debit_account AS account,-amount_minor AS amount_minor FROM payment_service.seller_journal
  UNION ALL SELECT id,store_id,credit_account,amount_minor FROM payment_service.seller_journal;
CREATE FUNCTION payment_service.immutable_seller_journal() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN RAISE EXCEPTION 'Seller journal is append only'; END $$;
CREATE TRIGGER immutable_seller_journal BEFORE UPDATE OR DELETE ON payment_service.seller_journal
  FOR EACH ROW EXECUTE FUNCTION payment_service.immutable_seller_journal();
CREATE TABLE payment_service.seller_notification_outbox (
  id bigserial PRIMARY KEY, event_type text NOT NULL, store_id uuid NOT NULL,
  payout_id uuid NOT NULL REFERENCES payment_service.seller_payouts(id),
  attempts integer NOT NULL DEFAULT 0, next_attempt_at timestamptz NOT NULL DEFAULT now(),
  sent_at timestamptz, created_at timestamptz NOT NULL DEFAULT now(), UNIQUE(payout_id,event_type)
);
ALTER TABLE payment_service.payment_intents ADD COLUMN seller_checked_at timestamptz;
