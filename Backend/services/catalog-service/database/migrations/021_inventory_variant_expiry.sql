CREATE INDEX IF NOT EXISTS inventory_reservations_variant_expiry
  ON catalog.inventory_reservations(variant_id,expires_at) WHERE status='ACTIVE';
