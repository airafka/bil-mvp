-- Older rail forms allowed free text. Keep every nonblank type, including legacy
-- values longer than the original 255-character catalog limit.
DROP VIEW waybill_container_details;
ALTER TABLE seal_type ALTER COLUMN code TYPE varchar;

INSERT INTO seal_type (id, code)
SELECT gen_random_uuid(), t.code
FROM (
    SELECT btrim(zpu_type) AS code FROM waybill_zpu
    UNION
    SELECT btrim(zpu_type) FROM shipping_order_container_zpu
) t
WHERE t.code <> ''
ON CONFLICT (code) DO NOTHING;

-- Keep the same generator choice if its display name changes.
INSERT INTO seal_type (id, code) VALUES (gen_random_uuid(), 'Иностранное ЗПУ')
ON CONFLICT (code) DO NOTHING;
ALTER TABLE seal_type ADD COLUMN is_generator_default boolean NOT NULL DEFAULT false;
UPDATE seal_type SET is_generator_default = true WHERE code = 'Иностранное ЗПУ';
CREATE UNIQUE INDEX ux_seal_type_generator_default ON seal_type(is_generator_default) WHERE is_generator_default;

ALTER TABLE waybill_zpu ADD COLUMN seal_type_id uuid REFERENCES seal_type(id) ON DELETE RESTRICT;
ALTER TABLE shipping_order_container_zpu ADD COLUMN seal_type_id uuid REFERENCES seal_type(id) ON DELETE RESTRICT;
UPDATE waybill_zpu z SET seal_type_id = st.id FROM seal_type st WHERE st.code = nullif(btrim(z.zpu_type), '');
UPDATE shipping_order_container_zpu z SET seal_type_id = st.id FROM seal_type st WHERE st.code = nullif(btrim(z.zpu_type), '');
CREATE INDEX ix_waybill_zpu_seal_type ON waybill_zpu(seal_type_id);
CREATE INDEX ix_shipping_order_container_zpu_seal_type ON shipping_order_container_zpu(seal_type_id);
ALTER TABLE waybill_zpu DROP COLUMN zpu_type;
ALTER TABLE shipping_order_container_zpu DROP COLUMN zpu_type;

CREATE VIEW waybill_container_details AS
SELECT wc.id, wc.waybill_railway_carriage_id, wc.container_id, wc.weight, wc.net_weight, wc.owner,
       wc.owner_container_id, cl.name::varchar(255) AS owner_container_name,
       z.seal_numbers, common_type.id AS seal_type_id, common_type.code::text AS seal_type_name, z.zpu
FROM waybill_container wc
LEFT JOIN client cl ON cl.id = wc.owner_container_id
LEFT JOIN LATERAL (
    SELECT string_agg(wz.zpu, ', ' ORDER BY wz.zpu, wz.id) AS seal_numbers,
           CASE WHEN count(wz.seal_type_id) = count(*) AND count(DISTINCT wz.seal_type_id) = 1
                THEN (array_agg(wz.seal_type_id))[1] END AS common_type_id,
           coalesce(jsonb_agg(jsonb_build_object('zpu', wz.zpu, 'sealTypeId', wz.seal_type_id, 'zpuType', st.code)
                              ORDER BY wz.zpu, wz.id), '[]'::jsonb) AS zpu
    FROM waybill_zpu wz
    LEFT JOIN seal_type st ON st.id = wz.seal_type_id
    WHERE wz.waybill_container_id = wc.id
) z ON true
LEFT JOIN seal_type common_type ON common_type.id = z.common_type_id;
