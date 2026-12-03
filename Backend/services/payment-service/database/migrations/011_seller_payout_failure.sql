ALTER TABLE payment_service.seller_payouts DROP CONSTRAINT seller_payouts_status_check;
ALTER TABLE payment_service.seller_payouts ADD CONSTRAINT seller_payouts_status_check
  CHECK(status IN ('REQUESTED','PROCESSING','PAID','FAILED','REJECTED','CANCELLED'));
ALTER TABLE payment_service.seller_payouts DROP CONSTRAINT seller_payouts_check;
ALTER TABLE payment_service.seller_payouts ADD CONSTRAINT seller_payouts_bank_result
  CHECK((status IN ('PAID','FAILED'))=(bank_reference IS NOT NULL));
ALTER TABLE payment_service.seller_journal DROP CONSTRAINT seller_journal_kind_check;
ALTER TABLE payment_service.seller_journal ADD CONSTRAINT seller_journal_kind_check
  CHECK(kind IN ('CAPTURE','REFUND','RELEASE','PAYOUT_REQUEST','PAYOUT_CANCEL','PAYOUT_REJECT','PAYOUT_PAID','PAYOUT_FAIL'));
