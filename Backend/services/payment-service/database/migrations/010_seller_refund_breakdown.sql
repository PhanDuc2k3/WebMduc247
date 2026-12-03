ALTER TABLE payment_service.refunds ADD COLUMN seller_shipping_refund_minor bigint NOT NULL DEFAULT 0
  CHECK(seller_shipping_refund_minor>=0 AND seller_shipping_refund_minor<=amount_minor);
