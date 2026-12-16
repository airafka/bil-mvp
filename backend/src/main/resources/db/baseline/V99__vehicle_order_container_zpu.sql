CREATE TABLE receiving_order_container_zpu (
    id uuid PRIMARY KEY,
    receiving_order_container_id uuid NOT NULL REFERENCES receiving_order_container(id) ON DELETE CASCADE,
    zpu varchar(1000) NOT NULL CHECK (btrim(zpu) <> '')
);

CREATE INDEX ix_receiving_order_container_zpu_container
    ON receiving_order_container_zpu(receiving_order_container_id);

-- The legacy editor accepted commas, semicolons and line breaks. Keep numbers as text.
INSERT INTO receiving_order_container_zpu (id, receiving_order_container_id, zpu)
SELECT gen_random_uuid(), c.id, btrim(s.number)
FROM receiving_order_container c
CROSS JOIN LATERAL regexp_split_to_table(c.seal_numbers, E'[,;\\r\\n]+') s(number)
WHERE btrim(s.number) <> '';

-- Rail shipments already have individual seals (V94). Keep their IDs and types.
INSERT INTO shipping_order_container_zpu (id, shipping_order_container_id, zpu)
SELECT gen_random_uuid(), c.id, btrim(s.number)
FROM shipping_order_container c
JOIN shipping_order o ON o.id = c.shipping_order_id AND o.transport_type = 'VEHICLE'
CROSS JOIN LATERAL regexp_split_to_table(c.seal_numbers, E'[,;\\r\\n]+') s(number)
WHERE btrim(s.number) <> '';

ALTER TABLE receiving_order_container DROP COLUMN seal_numbers;
ALTER TABLE shipping_order_container DROP COLUMN seal_numbers;
