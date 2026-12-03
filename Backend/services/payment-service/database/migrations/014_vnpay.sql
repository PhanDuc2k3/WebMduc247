-- Historical provider records retain their original identity for audit purposes.
ALTER TABLE payment_service.payment_intents DROP CONSTRAINT payment_intents_method_check;
ALTER TABLE payment_service.payment_intents ADD CONSTRAINT payment_intents_method_check CHECK(method IN ('COD','MOMO','VNPAY','VIETQR','WALLET'));
ALTER TABLE payment_service.buyer_topups DROP CONSTRAINT buyer_topups_provider_check;
ALTER TABLE payment_service.buyer_topups ADD CONSTRAINT buyer_topups_provider_check CHECK(provider IN ('BANK','MOMO_SANDBOX','VNPAY_SANDBOX'));
CREATE TABLE payment_service.vnpay_wallet_requests (
  topup_id uuid PRIMARY KEY REFERENCES payment_service.buyer_topups(id),
  provider_order_ref text NOT NULL UNIQUE,provider_request_id text NOT NULL UNIQUE,
  attempts integer NOT NULL DEFAULT 0,next_check_at timestamptz NOT NULL DEFAULT now()+interval '30 seconds',
  last_checked_at timestamptz,last_result_code integer,created_at timestamptz NOT NULL DEFAULT now()
);
