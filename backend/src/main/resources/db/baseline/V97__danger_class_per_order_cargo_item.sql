-- An existing container-level choice applied to every physical cargo row.
-- 391498 is an empty-container marker, not cargo.
ALTER TABLE receiving_order_container_item
    ADD COLUMN danger_class_id uuid REFERENCES danger_class(id) ON DELETE RESTRICT,
    ADD CONSTRAINT ck_receiving_item_empty_class CHECK (wight_net > 0 OR danger_class_id IS NULL);
ALTER TABLE shipping_order_container_item
    ADD COLUMN danger_class_id uuid REFERENCES danger_class(id) ON DELETE RESTRICT,
    ADD CONSTRAINT ck_shipping_item_empty_class CHECK (wight_net > 0 OR danger_class_id IS NULL);

UPDATE receiving_order_container_item i SET danger_class_id = c.danger_class_id
FROM receiving_order_container c
WHERE c.id = i.receiving_order_container_id AND c.danger_class_id IS NOT NULL
  AND i.etsng_code_id <> empty_container_etsng_id();
UPDATE shipping_order_container_item i SET danger_class_id = c.danger_class_id
FROM shipping_order_container c
WHERE c.id = i.shipping_order_container_id AND c.danger_class_id IS NOT NULL
  AND i.etsng_code_id <> empty_container_etsng_id();

ALTER TABLE receiving_order_container DROP COLUMN danger_class_id;
ALTER TABLE shipping_order_container DROP COLUMN danger_class_id;
CREATE INDEX ix_receiving_item_danger_class ON receiving_order_container_item(danger_class_id);
CREATE INDEX ix_shipping_item_danger_class ON shipping_order_container_item(danger_class_id);
