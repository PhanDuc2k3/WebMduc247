ALTER TABLE payment_service.payment_intents DROP CONSTRAINT payment_intents_method_check;
ALTER TABLE payment_service.payment_intents ADD CONSTRAINT payment_intents_method_check CHECK(method IN ('COD','MOMO','VIETQR','WALLET'));
CREATE TABLE payment_service.buyer_topups (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),buyer_id uuid NOT NULL,request_id uuid NOT NULL,
  amount_minor bigint NOT NULL CHECK(amount_minor BETWEEN 1000 AND 50000000),currency text NOT NULL DEFAULT 'VND' CHECK(currency='VND'),
  reference text NOT NULL UNIQUE,bank_code text NOT NULL,account_number text NOT NULL,account_name text NOT NULL,
  status text NOT NULL DEFAULT 'PENDING' CHECK(status IN ('PENDING','SUCCEEDED')),
  bank_reference text UNIQUE,created_at timestamptz NOT NULL DEFAULT now(),verified_at timestamptz,
  UNIQUE(buyer_id,request_id),CHECK((status='SUCCEEDED')=(bank_reference IS NOT NULL))
);
CREATE TABLE payment_service.buyer_withdrawals (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),buyer_id uuid NOT NULL,request_id uuid NOT NULL,request_hash text NOT NULL,
  amount_minor bigint NOT NULL CHECK(amount_minor BETWEEN 1000 AND 50000000),currency text NOT NULL DEFAULT 'VND' CHECK(currency='VND'),
  bank_ciphertext text NOT NULL,bank_code text NOT NULL,account_mask text NOT NULL,
  status text NOT NULL DEFAULT 'REQUESTED' CHECK(status IN ('REQUESTED','PROCESSING','SUCCEEDED','FAILED','CANCELLED','REJECTED')),
  bank_reference text UNIQUE,reason text,created_at timestamptz NOT NULL DEFAULT now(),updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE(buyer_id,request_id),CHECK((status IN ('SUCCEEDED','FAILED'))=(bank_reference IS NOT NULL))
);
CREATE TABLE payment_service.buyer_journal (
  id bigserial PRIMARY KEY,buyer_id uuid NOT NULL,event_key text NOT NULL,
  kind text NOT NULL CHECK(kind IN ('TOPUP','PAYMENT','REFUND','WITHDRAW_REQUEST','WITHDRAW_CANCEL','WITHDRAW_PAID','WITHDRAW_FAILED')),
  topup_id uuid REFERENCES payment_service.buyer_topups(id),withdrawal_id uuid REFERENCES payment_service.buyer_withdrawals(id),
  intent_id uuid REFERENCES payment_service.payment_intents(id),refund_id uuid REFERENCES payment_service.refunds(id),
  debit_account text NOT NULL CHECK(debit_account IN ('CLEARING','AVAILABLE','PAYMENTS','WITHDRAWALS','PAID_OUT')),
  credit_account text NOT NULL CHECK(credit_account IN ('CLEARING','AVAILABLE','PAYMENTS','WITHDRAWALS','PAID_OUT')),
  amount_minor bigint NOT NULL CHECK(amount_minor BETWEEN 1 AND 9007199254740991),currency text NOT NULL DEFAULT 'VND' CHECK(currency='VND'),
  created_at timestamptz NOT NULL DEFAULT now(),UNIQUE(buyer_id,event_key),
  CHECK(debit_account<>credit_account),CHECK(num_nonnulls(topup_id,withdrawal_id,intent_id,refund_id)=1)
);
CREATE INDEX buyer_journal_history ON payment_service.buyer_journal(buyer_id,id DESC);
CREATE INDEX buyer_topup_history ON payment_service.buyer_topups(buyer_id,created_at DESC,id);
CREATE INDEX buyer_withdrawal_history ON payment_service.buyer_withdrawals(buyer_id,created_at DESC,id);
CREATE VIEW payment_service.buyer_postings AS
  SELECT id,buyer_id,debit_account AS account,-amount_minor AS amount_minor FROM payment_service.buyer_journal
  UNION ALL SELECT id,buyer_id,credit_account,amount_minor FROM payment_service.buyer_journal;
CREATE TRIGGER immutable_buyer_journal BEFORE UPDATE OR DELETE ON payment_service.buyer_journal
  FOR EACH ROW EXECUTE FUNCTION payment_service.immutable_seller_journal();
CREATE TABLE payment_service.buyer_wallet_outbox (
  id bigserial PRIMARY KEY,buyer_id uuid NOT NULL,event_key text NOT NULL UNIQUE,reference_id uuid NOT NULL,
  attempts integer NOT NULL DEFAULT 0,next_attempt_at timestamptz NOT NULL DEFAULT now(),sent_at timestamptz,created_at timestamptz NOT NULL DEFAULT now()
);
