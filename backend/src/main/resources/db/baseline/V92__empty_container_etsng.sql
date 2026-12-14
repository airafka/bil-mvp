-- ETSNG in this catalogue stores the numeric code and its caption in one column.
INSERT INTO etsng_code (id, code)
SELECT gen_random_uuid(), '391498 Контейн ун прив'
WHERE NOT EXISTS (SELECT FROM etsng_code WHERE split_part(code, ' ', 1) = '391498');

CREATE UNIQUE INDEX ux_etsng_empty_container_code
    ON etsng_code (split_part(code, ' ', 1)) WHERE split_part(code, ' ', 1) = '391498';

CREATE FUNCTION empty_container_etsng_id() RETURNS uuid
LANGUAGE sql STABLE AS $$
    SELECT id FROM public.etsng_code WHERE split_part(code, ' ', 1) = '391498';
$$;

ALTER TABLE receiving_order_container_item
    DROP CONSTRAINT ck_receiving_order_item_weight_positive,
    ADD CONSTRAINT ck_receiving_order_item_weight CHECK (
        CASE WHEN etsng_code_id = empty_container_etsng_id() THEN wight_net = 0 ELSE wight_net > 0 END);
ALTER TABLE shipping_order_container_item
    DROP CONSTRAINT ck_shipping_order_item_weight_positive,
    ADD CONSTRAINT ck_shipping_order_item_weight CHECK (
        CASE WHEN etsng_code_id = empty_container_etsng_id() THEN wight_net = 0 ELSE wight_net > 0 END);

CREATE UNIQUE INDEX ux_receiving_empty_item ON receiving_order_container_item (receiving_order_container_id)
    WHERE wight_net = 0;
CREATE UNIQUE INDEX ux_shipping_empty_item ON shipping_order_container_item (shipping_order_container_id)
    WHERE wight_net = 0;

-- Both document types use their own item table and foreign key, supplied by the triggers below.
CREATE FUNCTION sync_empty_container_item() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
    item_table text := TG_ARGV[0];
    container_key text := TG_ARGV[1];
    marker uuid := empty_container_etsng_id();
BEGIN
    IF NEW.empty THEN
        IF TG_OP = 'UPDATE' AND NOT OLD.empty THEN
            EXECUTE format('DELETE FROM %I WHERE %I = $1 AND etsng_code_id <> $2', item_table, container_key)
                USING NEW.id, marker;
        END IF;
        EXECUTE format('INSERT INTO %I (id, %I, etsng_code_id, wight_net)
                        VALUES (gen_random_uuid(), $1, $2, 0)
                        ON CONFLICT (%I) WHERE wight_net = 0 DO NOTHING', item_table, container_key, container_key)
            USING NEW.id, marker;
    ELSIF TG_OP = 'UPDATE' AND OLD.empty THEN
        EXECUTE format('DELETE FROM %I WHERE %I = $1 AND etsng_code_id = $2', item_table, container_key)
            USING NEW.id, marker;
    END IF;
    RETURN NEW;
END;
$$;

CREATE TRIGGER sync_receiving_empty_item
    AFTER INSERT OR UPDATE OF empty ON receiving_order_container
    FOR EACH ROW EXECUTE FUNCTION sync_empty_container_item('receiving_order_container_item', 'receiving_order_container_id');
CREATE TRIGGER sync_shipping_empty_item
    AFTER INSERT OR UPDATE OF empty ON shipping_order_container
    FOR EACH ROW EXECUTE FUNCTION sync_empty_container_item('shipping_order_container_item', 'shipping_order_container_id');

CREATE OR REPLACE VIEW container_storage_period_view AS
SELECT p.id,
    p.container_id,
    origin.receiving_order_id,
    p.start_history_id,
    p.end_history_id,
    p.status,
    p.created_at,
    p.updated_at,
    receiving_row.id AS receiving_order_container_id,
    shipping_row.id AS shipping_order_container_id,
    wc.id AS waybill_container_id,
    ah.occurred_at AS receiving_at,
    dh.occurred_at AS shipping_at,
    ah.new_client_id AS receiving_owner_id,
    r.client_id AS receiving_client_id,
        CASE
            WHEN receiving_row.id IS NOT NULL THEN receiving_row.empty
            ELSE wc.net_weight = 0::numeric
        END AS is_empty,
    s.id AS shipping_order_id,
    c.code AS container_name,
    cl.name AS client_name,
    ow.name AS owner_name,
    r.number::bigint AS receiving_number,
    s.number::bigint AS shipping_number,
    r.transport_type AS arrival_transport,
    s.transport_type AS departure_transport,
    ic.name AS arrival_carrier,
    oc.name AS departure_carrier,
    shipper.name AS consignor,
    cons.name AS consignee,
    shipping_client.name AS shipping_client_name,
    shipping_owner.name AS shipping_owner_name,
    ah.operation_type AS arrival_operation_type,
    dh.operation_type AS departure_operation_type,
    ah.order_id AS start_order_id,
    ah.order_type AS start_order_type,
        CASE
            WHEN ah.operation_type::text = 'ARRIVAL'::text THEN r.number::bigint
            ELSE start_owner.number
        END AS start_order_number,
    dh.order_id AS end_order_id,
    dh.order_type AS end_order_type,
        CASE
            WHEN dh.operation_type::text = 'DEPARTURE'::text THEN s.number::bigint
            ELSE end_owner.number
        END AS end_order_number,
    start_owner.id AS receiving_owner_change_order_id,
    start_owner.number AS receiving_owner_change_order_number,
    end_owner.id AS shipping_owner_change_order_id,
    end_owner.number AS shipping_owner_change_order_number,
    cargo.cargo_name,
    origin.arrival_history_id
   FROM container_storage_period_at(billing_today()) p(id, container_id, start_history_id, end_history_id, status, created_at, updated_at)
     JOIN container_storage_period_origin origin ON origin.id = p.id
     JOIN container_owner_history_view ah ON ah.id = p.start_history_id
     LEFT JOIN container_owner_history_view dh ON dh.id = p.end_history_id
     JOIN container c ON c.id = p.container_id
     JOIN receiving_order r ON r.id = origin.receiving_order_id
     LEFT JOIN client_related_entity shipper ON shipper.id = r.shipper_id
     LEFT JOIN client cl ON cl.id = r.client_id
     LEFT JOIN client ow ON ow.id = ah.new_client_id
     LEFT JOIN receiving_order_container receiving_row ON receiving_row.receiving_order_id = origin.receiving_order_id AND receiving_row.container_id = p.container_id AND r.transport_type::text = 'VEHICLE'::text
     LEFT JOIN ( SELECT wc_1.id,
            wc_1.waybill_railway_carriage_id,
            wc_1.container_id,
            wc_1.weight,
            wc_1.net_weight,
            wc_1.owner,
            wc_1.owner_container_id,
            wc_1.status,
            w.receiving_order_id
           FROM waybill w
             JOIN waybill_railway_carriage wr ON wr.waybill_id = w.id
             JOIN waybill_container wc_1 ON wc_1.waybill_railway_carriage_id = wr.id) wc ON wc.receiving_order_id = origin.receiving_order_id AND wc.container_id = p.container_id AND r.transport_type::text = 'RAILWAY'::text
     LEFT JOIN shipping_order_container shipping_row ON shipping_row.shipping_order_id = dh.order_id AND shipping_row.container_id = p.container_id AND dh.order_type::text = 'SHIPPING_ORDER'::text AND dh.operation_type::text = 'DEPARTURE'::text
     LEFT JOIN shipping_order s ON s.id = shipping_row.shipping_order_id
     LEFT JOIN service_order start_owner ON start_owner.id = ah.order_id AND ah.order_type::text = 'SERVICE_ORDER'::text AND ah.operation_type::text = 'OWNER_CHANGE'::text
     LEFT JOIN service_order end_owner ON end_owner.id = dh.order_id AND dh.order_type::text = 'SERVICE_ORDER'::text AND dh.operation_type::text = 'OWNER_CHANGE'::text
     LEFT JOIN route ir ON ir.id = r.route_id AND r.transport_type::text = 'VEHICLE'::text
     LEFT JOIN client_related_entity ic ON ic.id = ir.client_related_entity_id
     LEFT JOIN route outr ON outr.id = s.route_id AND s.transport_type::text = 'VEHICLE'::text
     LEFT JOIN client_related_entity oc ON oc.id = outr.client_related_entity_id
     LEFT JOIN client_related_entity cons ON cons.id = s.consignee_id
     LEFT JOIN client shipping_client ON shipping_client.id = s.client_id
     LEFT JOIN client shipping_owner ON shipping_owner.id = shipping_row.container_owner_id
     LEFT JOIN LATERAL ( SELECT string_agg(DISTINCT ec.code::text, '; '::text ORDER BY (ec.code::text)) AS cargo_name
           FROM ( SELECT i.etsng_code_id
                   FROM receiving_order_container_item i
                  WHERE i.receiving_order_container_id = receiving_row.id AND NOT receiving_row.empty
                UNION
                 SELECT wp.etsng_code_id
                   FROM waybill_railway_carriage wr
                     JOIN waybill_product wp ON wp.waybill_id = wr.waybill_id
                  WHERE wr.id = wc.waybill_railway_carriage_id AND wc.net_weight > 0) products
             JOIN etsng_code ec ON ec.id = products.etsng_code_id AND ec.id <> empty_container_etsng_id()) cargo ON true
  WHERE p.status::text = ANY (ARRAY['OPEN'::character varying::text, 'CLOSED'::character varying::text]);
