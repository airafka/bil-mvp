-- Vehicle orders keep only seal_numbers. Rail seals belong to their individual rows.
ALTER TABLE receiving_order_container DROP COLUMN seal_type_id;
ALTER TABLE shipping_order_container DROP COLUMN seal_type_id;
