ALTER TABLE order_service.orders DROP CONSTRAINT orders_payment_method_check;
ALTER TABLE order_service.orders ADD CONSTRAINT orders_payment_method_check CHECK(payment_method IN ('COD','MOMO','VNPAY','VIETQR','WALLET'));
ALTER TABLE order_service.order_groups DROP CONSTRAINT IF EXISTS order_groups_payment_method_check;
ALTER TABLE order_service.order_groups ADD CONSTRAINT order_groups_payment_method_check CHECK(payment_method IN ('COD','MOMO','VNPAY','VIETQR','WALLET'));
