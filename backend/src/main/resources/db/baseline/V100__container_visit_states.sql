-- A state is the complete contents of one physical visit, independent of its ownership periods.
CREATE TABLE container_visit_state (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    container_visit_id uuid NOT NULL REFERENCES container_visit(id),
    version_no integer NOT NULL CHECK (version_no > 0),
    operation_type varchar(20) NOT NULL CHECK (operation_type IN ('ARRIVAL','STUFFING','UNSTUFFING')),
    occurred_at timestamptz NOT NULL,
    created_at timestamptz NOT NULL DEFAULT billing_now(),
    UNIQUE (container_visit_id, version_no),
    CHECK ((version_no = 1) = (operation_type = 'ARRIVAL'))
);

CREATE TABLE container_visit_state_item (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    container_visit_state_id uuid NOT NULL REFERENCES container_visit_state(id) ON DELETE CASCADE,
    etsng_code_id uuid NOT NULL REFERENCES etsng_code(id),
    wight_gross numeric(16,3) NOT NULL CHECK (wight_gross >= 0),
    wight_net numeric(15,3),
    danger_class_id uuid REFERENCES danger_class(id),
    CHECK (etsng_code_id <> empty_container_etsng_id() OR
           (wight_gross = 0 AND wight_net IS NULL AND danger_class_id IS NULL))
);
CREATE INDEX visit_state_item_state_idx ON container_visit_state_item(container_visit_state_id);

CREATE TABLE container_visit_state_zpu (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    container_visit_state_id uuid NOT NULL REFERENCES container_visit_state(id) ON DELETE CASCADE,
    zpu varchar(1000) NOT NULL CHECK (btrim(zpu) <> ''),
    seal_type_id uuid REFERENCES seal_type(id)
);
CREATE INDEX visit_state_zpu_state_idx ON container_visit_state_zpu(container_visit_state_id);

ALTER TABLE shipping_order_container ADD COLUMN container_visit_state_id uuid REFERENCES container_visit_state(id);
CREATE INDEX shipping_container_state_idx ON shipping_order_container(container_visit_state_id)
    WHERE container_visit_state_id IS NOT NULL;

-- Select by physical arrival, never by container code alone. Both sources are already
-- saved when apply_container_history opens the visit, even during a partial receipt.
CREATE FUNCTION capture_arrival_state(visit_id uuid) RETURNS boolean LANGUAGE plpgsql AS $$
DECLARE
    src record;
    state_id uuid;
BEGIN
    SELECT t.task_id, h.occurred_at, r.transport_type, rc.empty, wc.net_weight, wr.waybill_id
      INTO src
      FROM container_visit v
      JOIN container_owner_history h ON h.id = v.receiving_container_owner_history_id
      JOIN receiving_order r ON r.id = h.order_id
      JOIN visit_receiving_tasks t ON t.receiving_order_id = r.id AND t.container_id = v.container_id
      LEFT JOIN receiving_order_container rc ON rc.id = t.task_id AND r.transport_type = 'VEHICLE'
      LEFT JOIN waybill_container wc ON wc.id = t.task_id AND r.transport_type = 'RAILWAY'
      LEFT JOIN waybill_railway_carriage wr ON wr.id = wc.waybill_railway_carriage_id
     WHERE v.id = visit_id;
    IF NOT FOUND THEN RETURN false; END IF;

    INSERT INTO container_visit_state(container_visit_id, version_no, operation_type, occurred_at)
    VALUES (visit_id, 1, 'ARRIVAL', src.occurred_at)
    ON CONFLICT (container_visit_id, version_no) DO NOTHING
    RETURNING id INTO state_id;
    IF NOT FOUND THEN RETURN true; END IF;

    IF src.empty OR src.net_weight = 0 THEN
        INSERT INTO container_visit_state_item(container_visit_state_id, etsng_code_id, wight_gross)
        VALUES (state_id, empty_container_etsng_id(), 0);
    ELSIF src.transport_type = 'VEHICLE' THEN
        INSERT INTO container_visit_state_item(container_visit_state_id, etsng_code_id, wight_gross, wight_net, danger_class_id)
        SELECT state_id, etsng_code_id, wight_gross, wight_net, danger_class_id
          FROM receiving_order_container_item
         WHERE receiving_order_container_id = src.task_id AND etsng_code_id <> empty_container_etsng_id();
    ELSE
        -- A multi-product waybill has a single container. Exclude the empty marker
        -- before counting products on mixed empty / loaded waybills.
        INSERT INTO container_visit_state_item(container_visit_state_id, etsng_code_id, wight_gross, danger_class_id)
        SELECT state_id, etsng_code_id, CASE WHEN count(*) OVER () = 1 THEN src.net_weight ELSE weight END,
               danger_class_id
          FROM waybill_product_details
         WHERE waybill_id = src.waybill_id AND etsng_code_id <> empty_container_etsng_id();
    END IF;
    IF NOT FOUND THEN
        DELETE FROM container_visit_state WHERE id = state_id;
        RETURN false;
    END IF;

    INSERT INTO container_visit_state_zpu(container_visit_state_id, zpu, seal_type_id)
    SELECT state_id, zpu, NULL::uuid FROM receiving_order_container_zpu
     WHERE src.transport_type = 'VEHICLE' AND receiving_order_container_id = src.task_id
    UNION ALL
    SELECT state_id, zpu, seal_type_id FROM waybill_zpu
     WHERE src.transport_type = 'RAILWAY' AND waybill_container_id = src.task_id;
    RETURN true;
END $$;

-- Legacy visits without a recoverable source must not be labelled empty.
DO $$
DECLARE v record;
BEGIN
    FOR v IN SELECT id FROM container_visit WHERE cancellation_container_owner_history_id IS NULL LOOP
        IF NOT capture_arrival_state(v.id) THEN
            RAISE WARNING 'Cannot recover arrival cargo for visit %', v.id;
        END IF;
    END LOOP;
END $$;

CREATE FUNCTION capture_new_visit() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    IF NOT capture_arrival_state(NEW.id) THEN
        RAISE EXCEPTION 'Missing receiving cargo for visit %', NEW.id;
    END IF;
    RETURN NEW;
END $$;
CREATE TRIGGER container_visit_capture_arrival AFTER INSERT ON container_visit
    FOR EACH ROW EXECUTE FUNCTION capture_new_visit();

-- Closing or cancelling a visit hides it. Cancelling a departure exposes the same
-- version again. A change of owner has no effect on the contents.
CREATE VIEW container_visit_state_current AS
SELECT v.container_id, v.id AS container_visit_id, s.id AS container_visit_state_id,
       s.version_no, s.operation_type, s.occurred_at,
       EXISTS (SELECT FROM container_visit_state_item i
                WHERE i.container_visit_state_id = s.id AND i.etsng_code_id = empty_container_etsng_id()) AS empty
  FROM container_visit v
  CROSS JOIN LATERAL (
      SELECT * FROM container_visit_state WHERE container_visit_id = v.id
       ORDER BY version_no DESC LIMIT 1
  ) s
 WHERE v.shipping_container_owner_history_id IS NULL AND v.cancellation_container_owner_history_id IS NULL;
