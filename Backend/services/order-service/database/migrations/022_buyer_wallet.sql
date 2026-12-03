ALTER TABLE order_service.orders DROP CONSTRAINT orders_payment_method_check;
ALTER TABLE order_service.orders ADD CONSTRAINT orders_payment_method_check CHECK(payment_method IN ('COD','MOMO','VIETQR','WALLET'));
ALTER TABLE order_service.order_groups ADD COLUMN wallet_claimed_at timestamptz;
CREATE INDEX wallet_payment_claims ON order_service.order_groups(wallet_claimed_at,id) WHERE status='WALLET_PROCESSING';
