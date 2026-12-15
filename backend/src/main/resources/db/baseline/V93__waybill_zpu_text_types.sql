-- The type belongs to the individual seal as it appeared on the waybill.
ALTER TABLE waybill_zpu RENAME COLUMN zpu_type TO old_type_id;
ALTER TABLE waybill_zpu ADD COLUMN zpu_type varchar;
UPDATE waybill_zpu z SET zpu_type = st.code FROM seal_type st WHERE st.id = z.old_type_id;

CREATE OR REPLACE VIEW waybill_container_details AS
SELECT wc.id, wc.waybill_railway_carriage_id, wc.container_id, wc.weight, wc.net_weight, wc.owner,
       wc.owner_container_id, cl.name::varchar(255) AS owner_container_name,
       z.seal_numbers, st.id AS seal_type_id, z.seal_type_name, z.zpu
FROM waybill_container wc
LEFT JOIN client cl ON cl.id = wc.owner_container_id
LEFT JOIN LATERAL (
    SELECT string_agg(wz.zpu, ', ' ORDER BY wz.zpu, wz.id) AS seal_numbers,
           -- A legacy common type is valid only when every seal has the same non-null type.
           CASE WHEN count(wz.zpu_type) = count(*) AND min(wz.zpu_type) = max(wz.zpu_type)
                THEN min(wz.zpu_type)::text END AS seal_type_name,
           coalesce(jsonb_agg(jsonb_build_object('zpu', wz.zpu, 'zpuType', wz.zpu_type)
                              ORDER BY wz.zpu, wz.id), '[]'::jsonb) AS zpu
    FROM waybill_zpu wz WHERE wz.waybill_container_id = wc.id
) z ON true
LEFT JOIN seal_type st ON st.code = z.seal_type_name;

ALTER TABLE waybill_zpu DROP COLUMN old_type_id;
