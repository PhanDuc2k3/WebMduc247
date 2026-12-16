CREATE INDEX IF NOT EXISTS order_items_order_id_id ON order_service.order_items(order_id,id);
CREATE INDEX IF NOT EXISTS orders_group_created ON order_service.orders(group_id,created_at,id);
