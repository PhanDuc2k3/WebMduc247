ALTER TABLE payment_service.buyer_topups ADD COLUMN provider text NOT NULL DEFAULT 'BANK' CHECK(provider IN ('BANK','MOMO_SANDBOX'));
ALTER TABLE payment_service.buyer_topups ADD COLUMN checkout_url text;
ALTER TABLE payment_service.buyer_topups ALTER COLUMN bank_code DROP NOT NULL;
ALTER TABLE payment_service.buyer_topups ALTER COLUMN account_number DROP NOT NULL;
ALTER TABLE payment_service.buyer_topups ALTER COLUMN account_name DROP NOT NULL;
ALTER TABLE payment_service.buyer_topups ADD CONSTRAINT buyer_topup_bank_details CHECK(provider<>'BANK' OR (bank_code IS NOT NULL AND account_number IS NOT NULL AND account_name IS NOT NULL));
ALTER TABLE payment_service.buyer_topups DROP CONSTRAINT buyer_topups_status_check;
ALTER TABLE payment_service.buyer_topups ADD CONSTRAINT buyer_topups_status_check CHECK(status IN ('INITIATED','PENDING','SUCCEEDED','FAILED'));
CREATE TABLE payment_service.momo_wallet_requests (
  topup_id uuid PRIMARY KEY REFERENCES payment_service.buyer_topups(id),
  provider_order_ref text NOT NULL UNIQUE,provider_request_id text NOT NULL UNIQUE,
  attempts integer NOT NULL DEFAULT 0,next_check_at timestamptz NOT NULL DEFAULT now()+interval '30 seconds',
  last_checked_at timestamptz,last_result_code integer,created_at timestamptz NOT NULL DEFAULT now()
);
