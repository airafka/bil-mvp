CREATE TABLE shipping_order_container_zpu (
    id uuid PRIMARY KEY,
    shipping_order_container_id uuid NOT NULL REFERENCES shipping_order_container(id) ON DELETE CASCADE,
    zpu varchar(1000) NOT NULL CHECK (btrim(zpu) <> ''),
    zpu_type varchar
);

CREATE INDEX ix_shipping_order_container_zpu_container
    ON shipping_order_container_zpu(shipping_order_container_id);

-- Only rail shipments switch to individual seals. A reference code becomes a text snapshot.
WITH migrated AS (
    INSERT INTO shipping_order_container_zpu(id, shipping_order_container_id, zpu, zpu_type)
    SELECT gen_random_uuid(), oc.id, btrim(s.number), st.code
    FROM shipping_order_container oc
    JOIN shipping_order so ON so.id = oc.shipping_order_id AND so.transport_type = 'RAILWAY'
    LEFT JOIN seal_type st ON st.id = oc.seal_type_id
    CROSS JOIN LATERAL regexp_split_to_table(oc.seal_numbers, E'[,;\\r\\n]+') s(number)
    WHERE btrim(s.number) <> ''
    RETURNING shipping_order_container_id
)
UPDATE shipping_order_container
SET seal_numbers = NULL, seal_type_id = NULL
WHERE id IN (SELECT shipping_order_container_id FROM migrated);
