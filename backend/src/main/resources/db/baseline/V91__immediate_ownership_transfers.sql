LOCK TABLE service_order, service_order_container, container_period, container_owner_history, outbound_data
    IN ACCESS EXCLUSIVE MODE;

-- A queued or delivered package already exposed outside this system must never be
-- silently withdrawn. Legitimate pending assignments only have an unready package.
DO $$
DECLARE sent_orders text;
BEGIN
    SELECT string_agg(DISTINCT s.number::text, ', ') INTO sent_orders
    FROM service_order s JOIN outbound_data e ON e.root_object_id = s.id
    WHERE s.status IN ('ACCEPTED', 'REJECTED')
      AND e.entity_type = 'SERVICE_ORDER' AND e.message_type = 'SERVICE_ORDER_CHAIN_PACKAGE'
      AND (e.ready_at IS NOT NULL OR e.success IS NOT NULL OR e.attempts > 0);
    IF sent_orders IS NOT NULL THEN
        RAISE EXCEPTION 'Cannot retire pending or rejected assignments with dispatched packages: %', sent_orders
            USING ERRCODE = '23514';
    END IF;
END $$;

-- Keep the complete V90 records outside operating tables, including original IDs,
-- the original confirmation time and unsent packages. The archive is independent of
-- operational foreign keys and cannot become a candidate, active period or message.
CREATE SCHEMA IF NOT EXISTS ownership_archive;
CREATE TABLE ownership_archive.v90_service_order (
    order_id uuid PRIMARY KEY,
    header jsonb NOT NULL,
    containers jsonb NOT NULL,
    history jsonb NOT NULL,
    periods jsonb NOT NULL,
    outbound jsonb NOT NULL
);
INSERT INTO ownership_archive.v90_service_order(order_id, header, containers, history, periods, outbound)
SELECT s.id, to_jsonb(s),
       coalesce((SELECT jsonb_agg(to_jsonb(sc) ORDER BY sc.id)
                 FROM service_order_container sc WHERE sc.service_order_id = s.id), '[]'::jsonb),
       coalesce((SELECT jsonb_agg(to_jsonb(h) ORDER BY h.id)
                 FROM container_owner_history h WHERE h.order_type = 'SERVICE_ORDER' AND h.order_id = s.id), '[]'::jsonb),
       coalesce((SELECT jsonb_agg(to_jsonb(p) ORDER BY p.id)
                 FROM container_period p WHERE p.service_order_id = s.id), '[]'::jsonb),
       coalesce((SELECT jsonb_agg(to_jsonb(e) ORDER BY e.id) FROM outbound_data e
                 WHERE e.entity_type = 'SERVICE_ORDER' AND e.message_type = 'SERVICE_ORDER_CHAIN_PACKAGE'
                   AND e.root_object_id = s.id), '[]'::jsonb)
FROM service_order s WHERE s.status IN ('ACCEPTED', 'REJECTED') OR s.is_deferred OR s.execution_error IS NOT NULL;

DROP TRIGGER protect_final_ownership_order ON service_order;
ALTER TABLE container_period DISABLE TRIGGER ownership_period_origin_immutable;

DELETE FROM container_period p USING service_order s
WHERE p.service_order_id = s.id AND s.status IN ('ACCEPTED', 'REJECTED');
DELETE FROM container_owner_history h USING service_order s
WHERE h.order_id = s.id AND h.order_type = 'SERVICE_ORDER' AND s.status IN ('ACCEPTED', 'REJECTED');
DELETE FROM outbound_data e USING service_order s
WHERE e.root_object_id = s.id AND e.entity_type = 'SERVICE_ORDER' AND e.message_type = 'SERVICE_ORDER_CHAIN_PACKAGE'
  AND s.status IN ('ACCEPTED', 'REJECTED');
DELETE FROM service_order_container sc USING service_order s WHERE sc.service_order_id = s.id AND s.status = 'REJECTED';
DELETE FROM service_order WHERE status = 'REJECTED';
UPDATE service_order SET status = 'DRAFT', completion_at = NULL WHERE status = 'ACCEPTED';

SET CONSTRAINTS ALL IMMEDIATE;
SET CONSTRAINTS ALL DEFERRED;
ALTER TABLE container_period ENABLE TRIGGER ownership_period_origin_immutable;

DROP FUNCTION apply_ownership_order(uuid);
DROP FUNCTION record_ownership_order(uuid);
DROP FUNCTION cancel_ownership_order(uuid, text);
DROP FUNCTION revoke_future_ownership(uuid, text);
DROP VIEW ownership_transfer_dependency;
DROP VIEW service_order_current;
DROP INDEX ix_service_order_due;
DROP INDEX service_order_one_pending_per_container;
ALTER TABLE service_order_container
    DROP CONSTRAINT service_order_container_header_status_fk, DROP COLUMN order_status;
ALTER TABLE service_order
    DROP CONSTRAINT service_order_id_status_key, DROP CONSTRAINT service_order_status_check,
    DROP COLUMN is_deferred, DROP COLUMN execution_error,
    ADD CONSTRAINT service_order_status_check CHECK (status IN ('DRAFT', 'DONE'));

CREATE VIEW service_order_current AS
SELECT id, number, new_client_owner_id, service, comment, status::varchar(20) AS status,
       completion_at, created_at, created_by, updated_at, updated_by, transferred_at, old_client_owner_id
FROM service_order;

CREATE OR REPLACE VIEW active_container_period AS
SELECT id, container_visit_id, client_id, start_container_owner_history_id, service_order_id FROM container_period;

COMMENT ON COLUMN service_order.status IS 'DRAFT — черновик; DONE — выполнена.';
COMMENT ON COLUMN outbound_data.ready_at IS 'Момент готовности пакета к отправке после проведения заявки.';
ALTER TABLE outbound_data ADD CONSTRAINT outbound_ownership_package_ready
    CHECK (entity_type <> 'SERVICE_ORDER' OR message_type <> 'SERVICE_ORDER_CHAIN_PACKAGE' OR ready_at IS NOT NULL);

CREATE OR REPLACE VIEW service_order_container_current AS
SELECT sc.id, sc.service_order_id, sc.container_id,
       coalesce(e.container_visit_id, draft.container_visit_id) AS container_visit_id,
       e.previous_client_id AS expected_client_id,
       (CASE WHEN e.history_id IS NOT NULL THEN 'ON_TERMINAL' END)::varchar(20) AS expected_status,
       (CASE WHEN s.status = 'DONE' THEN 'APPLIED' ELSE s.status END)::varchar(20) AS result_status,
       NULL::text AS result_reason, e.container_period_id
FROM service_order_container sc JOIN service_order s ON s.id = sc.service_order_id
LEFT JOIN ownership_transfer_event e ON e.service_order_id = sc.service_order_id AND e.container_id = sc.container_id
LEFT JOIN container_owner_current draft ON s.status = 'DRAFT' AND draft.container_id = sc.container_id AND draft.status = 'ON_TERMINAL';

CREATE OR REPLACE FUNCTION protect_final_ownership_order() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    IF TG_OP = 'DELETE' THEN
        IF OLD.status = 'DRAFT' THEN RETURN OLD; END IF;
    ELSIF NEW.status = OLD.status THEN
        RETURN NEW;
    ELSIF OLD.status = 'DRAFT' AND NEW.status = 'DONE'
          AND NEW.transferred_at IS NOT NULL AND NEW.transferred_at <= billing_today() THEN
        RETURN NEW;
    END IF;
    RAISE EXCEPTION 'Недопустимое изменение состояния заявки %', OLD.id USING ERRCODE = '23514';
END $$;

CREATE TRIGGER protect_final_ownership_order BEFORE UPDATE OF status OR DELETE ON service_order
FOR EACH ROW EXECUTE FUNCTION protect_final_ownership_order();

-- Do not validate unrelated updates to older drafts. Their dates are preserved during
-- the migration and can be corrected without replacing the document or its selection.
CREATE FUNCTION check_ownership_order_date() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    IF NEW.transferred_at > billing_today() THEN
        RAISE EXCEPTION 'Дата передачи не может быть позже рабочей даты' USING ERRCODE = '23514';
    END IF;
    RETURN NEW;
END $$;
CREATE TRIGGER ownership_order_date BEFORE INSERT OR UPDATE OF transferred_at ON service_order
FOR EACH ROW EXECUTE FUNCTION check_ownership_order_date();

CREATE OR REPLACE FUNCTION check_actual_transfer_date() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM service_order s JOIN service_order_container sc ON sc.service_order_id = s.id
        WHERE s.id = NEW.order_id AND s.status = 'DONE' AND sc.container_id = NEW.container_id
          AND s.transferred_at = (NEW.occurred_at AT TIME ZONE 'Europe/Moscow')::date
          AND s.transferred_at <= billing_today() AND s.new_client_owner_id = NEW.new_client_id
    ) THEN RAISE EXCEPTION 'Ownership event does not match its completed document and container' USING ERRCODE='23514'; END IF;
    RETURN NEW;
END $$;

CREATE OR REPLACE FUNCTION check_ownership_order_row(row_id uuid) RETURNS void LANGUAGE plpgsql AS $$
DECLARE r record;
BEGIN
    SELECT s.status, s.new_client_owner_id, s.transferred_at, e.new_client_id, e.occurred_at, e.container_period_id
    INTO r FROM service_order_container sc JOIN service_order s ON s.id = sc.service_order_id
    LEFT JOIN ownership_transfer_event e ON e.service_order_id = sc.service_order_id AND e.container_id = sc.container_id
    WHERE sc.id = row_id;
    IF NOT FOUND THEN RETURN; END IF;
    IF (r.status = 'DONE' AND r.container_period_id IS NULL)
       OR (r.container_period_id IS NOT NULL AND (r.status = 'DRAFT' OR r.new_client_owner_id IS DISTINCT FROM r.new_client_id
           OR r.transferred_at IS DISTINCT FROM (r.occurred_at AT TIME ZONE 'Europe/Moscow')::date))
    THEN RAISE EXCEPTION 'Ownership row % does not match its order or event',row_id USING ERRCODE='23514'; END IF;
    IF r.container_period_id IS NOT NULL THEN PERFORM check_period_origin(r.container_period_id); END IF;
END $$;

CREATE OR REPLACE FUNCTION ownership_transfer_candidates(transfer_date date, target_client uuid, own_order uuid)
RETURNS TABLE(owner_id uuid, container_id uuid, container_visit_id uuid, previous_client_id uuid,
              transfer_at timestamptz, selection_client_id uuid)
LANGUAGE sql STABLE AS $$
    SELECT o.id, o.container_id, v.id, p.client_id,
           greatest(transfer_date::timestamp AT TIME ZONE 'Europe/Moscow',
                    CASE WHEN p.effective_date = transfer_date THEN p.action_at + interval '1 microsecond' END,
                    CASE WHEN transfer_date = billing_today() THEN billing_now() END),
           p.client_id
    FROM container_owner o
    JOIN container_visit_facts v ON v.receiving_order_id = o.receiving_order_id AND v.container_id = o.container_id
    LEFT JOIN service_order own ON own.id = own_order
    JOIN LATERAL (
        SELECT op.client_id, op.effective_date, op.action_at
        FROM ownership_assignment_timeline op
        WHERE op.container_visit_id = v.id AND op.effective_date <= transfer_date
        ORDER BY op.effective_date DESC, op.action_at DESC, op.recorded_at DESC, op.ordering_id DESC
        LIMIT 1
    ) p ON true
    WHERE EXISTS (
        SELECT 1 FROM visit_receiving_tasks t WHERE t.receiving_order_id = v.receiving_order_id
            AND t.container_id = v.container_id AND t.status = 'FINISHED'
    )
      AND o.status = 'ON_TERMINAL' AND NOT v.is_cancelled AND v.shipping_date IS NULL
      AND v.receiving_date <= transfer_date AND transfer_date <= billing_today()
      AND p.client_id <> target_client
      AND (own.old_client_owner_id IS NULL OR own.old_client_owner_id = p.client_id)
      AND NOT EXISTS (
          SELECT 1 FROM service_order_container sc JOIN service_order s ON s.id = sc.service_order_id
          WHERE sc.container_id = o.container_id
            AND s.status = 'DRAFT' AND s.id IS DISTINCT FROM own_order
      );
$$;

CREATE FUNCTION complete_ownership_order(doc uuid) RETURNS void LANGUAGE plpgsql AS $$
DECLARE
    header service_order%ROWTYPE;
    containers uuid[];
    item record;
    stock_status container_owner_history.new_status%TYPE;
    event_id uuid;
    finished_at timestamp;
BEGIN
    SELECT * INTO STRICT header FROM service_order WHERE id = doc FOR UPDATE;
    IF header.status = 'DONE' THEN RETURN; END IF;
    IF header.transferred_at IS NULL OR header.transferred_at > billing_today() THEN
        RAISE EXCEPTION 'Дата передачи должна быть указана и не может быть позже рабочей даты'
            USING ERRCODE = '23514';
    END IF;
    SELECT array_agg(locked.id) INTO containers FROM (
        SELECT c.id FROM container c JOIN service_order_container sc ON sc.container_id = c.id
        WHERE sc.service_order_id = doc ORDER BY c.id FOR UPDATE OF c
    ) locked;
    IF containers IS NULL THEN RAISE EXCEPTION 'В заявке нет КТК для передачи' USING ERRCODE = '23514'; END IF;

    finished_at := billing_now() AT TIME ZONE 'UTC';
    UPDATE service_order SET status = 'DONE', completion_at = finished_at, updated_at = finished_at, updated_by = 'local'
    WHERE id = doc;

    FOR item IN
        SELECT sc.container_id, candidate.container_visit_id, candidate.previous_client_id, candidate.transfer_at
        FROM service_order_container sc
        LEFT JOIN ownership_transfer_candidates(header.transferred_at, header.new_client_owner_id, doc) candidate
            ON candidate.container_id = sc.container_id
        WHERE sc.service_order_id = doc ORDER BY sc.container_id
    LOOP
        IF item.container_visit_id IS NULL THEN
            RAISE EXCEPTION 'КТК % недоступен для передачи', item.container_id USING ERRCODE = '23514';
        END IF;
        SELECT h.new_status INTO STRICT stock_status FROM container_owner_history h
        WHERE h.container_id = item.container_id AND h.order_type <> 'SERVICE_ORDER' AND h.occurred_at <= item.transfer_at
        ORDER BY h.occurred_at DESC, h.created_at DESC, h.id DESC LIMIT 1;
        INSERT INTO container_owner_history(id, container_id, old_client_id, new_client_id, old_status, new_status,
                                            order_id, order_type, occurred_at)
        VALUES (gen_random_uuid(), item.container_id, item.previous_client_id, header.new_client_owner_id,
                stock_status, stock_status, doc, 'SERVICE_ORDER', item.transfer_at)
        RETURNING id INTO event_id;
        INSERT INTO container_period(id, container_visit_id, client_id, start_container_owner_history_id)
        VALUES (gen_random_uuid(), item.container_visit_id, header.new_client_owner_id, event_id);
    END LOOP;

    -- For a backdated insertion the latest effective assignment may belong to a
    -- different, already completed transfer. Resolve the stock on the working day.
    PERFORM refresh_owner_snapshot(containers);
    INSERT INTO outbound_data(entity_type, message_type, root_object_id, ready_at)
    VALUES ('SERVICE_ORDER', 'SERVICE_ORDER_CHAIN_PACKAGE', doc, clock_timestamp());
END $$;

CREATE OR REPLACE FUNCTION public.apply_container_history(history_id uuid)
 RETURNS void
 LANGUAGE plpgsql
AS $function$
DECLARE h container_owner_history_view%ROWTYPE; v container_visit_facts%ROWTYPE; p container_period%ROWTYPE;
 previous_receiving uuid; latest timestamptz;
BEGIN
 SELECT * INTO STRICT h FROM container_owner_history_view WHERE id=history_id;
 SELECT cv.* INTO v FROM container_owner o JOIN container_visit_facts cv ON cv.receiving_order_id=o.receiving_order_id AND cv.container_id=o.container_id AND NOT cv.is_cancelled WHERE o.container_id=h.container_id;
 IF h.operation_type IN ('OWNER_CHANGE','DEPARTURE') THEN
  SELECT op.* INTO p FROM active_container_period op JOIN container_owner_history sh ON sh.id=op.start_container_owner_history_id
  WHERE op.container_visit_id=v.id AND sh.occurred_at<=h.occurred_at
  ORDER BY sh.occurred_at DESC,sh.created_at DESC,sh.id DESC LIMIT 1;
 END IF;
 IF h.operation_type IN ('DEPARTURE','CANCEL_ARRIVAL','CANCEL_DEPARTURE') THEN
  SELECT max(occurred_at) INTO latest FROM container_owner_history_view e WHERE e.container_id=h.container_id AND e.id<>h.id AND (e.order_type<>'SERVICE_ORDER' OR EXISTS (SELECT 1 FROM service_order s WHERE s.id=e.order_id AND s.status='DONE'));
  IF latest>h.occurred_at THEN RAISE EXCEPTION 'Операция не может быть раньше предыдущих событий КТК' USING ERRCODE='23514'; END IF;
 END IF;
 IF h.operation_type='RESERVE_RECEIVING' THEN
  UPDATE container_owner SET receiving_order_id=h.order_id WHERE container_id=h.container_id;
 ELSIF h.operation_type='ARRIVAL' THEN
  IF NOT EXISTS(SELECT 1 FROM container_owner WHERE container_id=h.container_id AND receiving_order_id=h.order_id) OR v.id IS NOT NULL
   OR h.old_status<>'EXPECTED' THEN RAISE EXCEPTION 'Receiving cycle is not expected' USING ERRCODE='23514'; END IF;
  PERFORM check_visit_receiving_task(h.order_id,h.container_id);
  v.id:=gen_random_uuid();
  INSERT INTO container_visit(id,container_id,receiving_container_owner_history_id)
   VALUES(v.id,h.container_id,h.id);
  INSERT INTO container_period(id,container_visit_id,client_id,start_container_owner_history_id)
   VALUES(gen_random_uuid(),v.id,h.new_client_id,h.id);
 ELSIF h.operation_type='OWNER_CHANGE' THEN
  IF h.new_status NOT IN ('ON_TERMINAL','RESERVED_OUT') OR v.receiving_date IS NULL OR v.is_cancelled OR v.shipping_date IS NOT NULL
   OR v.receiving_date>(h.occurred_at AT TIME ZONE 'Europe/Moscow')::date OR v.receiving_date>billing_today() THEN
   RAISE EXCEPTION 'КТК должен находиться в остатках, дата передачи не раньше receiving текущего визита' USING ERRCODE='23514';
  END IF;
  IF p.client_id IS DISTINCT FROM h.old_client_id THEN RAISE EXCEPTION 'Прежний собственник не соответствует дате передачи' USING ERRCODE='23514'; END IF;
  IF p.id IS NULL THEN RAISE EXCEPTION 'Open ownership period is missing' USING ERRCODE='23514'; END IF;
  INSERT INTO container_period(id,container_visit_id,client_id,start_container_owner_history_id)
   VALUES(gen_random_uuid(),v.id,h.new_client_id,h.id);
 ELSIF h.operation_type='DEPARTURE' THEN
  IF p.id IS NULL THEN RAISE EXCEPTION 'Open storage is missing for shipping' USING ERRCODE='23514'; END IF;
  IF NOT EXISTS (SELECT 1 FROM shipping_order_container WHERE shipping_order_id=h.order_id
                 AND container_id=h.container_id AND status='FINISHED') THEN
   RAISE EXCEPTION 'Shipping requires a finished container row' USING ERRCODE='23514';
  END IF;
  UPDATE container_visit SET shipping_container_owner_history_id=h.id WHERE id=v.id;
 ELSIF h.operation_type IN ('CANCEL_ARRIVAL','CANCEL_RECEIVING_RESERVATION') THEN
  IF h.operation_type='CANCEL_ARRIVAL' THEN
   IF v.id IS NULL OR v.receiving_order_id<>h.order_id THEN RAISE EXCEPTION 'Wrong receiving cancellation cycle' USING ERRCODE='23514'; END IF;
  ELSE
   IF NOT EXISTS(SELECT 1 FROM container_owner WHERE container_id=h.container_id AND receiving_order_id=h.order_id) OR v.id IS NOT NULL
    THEN RAISE EXCEPTION 'Wrong receiving reservation cancellation' USING ERRCODE='23514'; END IF;
  END IF;
  UPDATE container_visit SET cancellation_container_owner_history_id=h.id WHERE id=v.id;
  previous_receiving:=previous_stock_order(h.container_id,h.order_id,'RECEIVING_ORDER');
  UPDATE container_owner SET receiving_order_id=previous_receiving
   WHERE container_id=h.container_id;
  -- Cancellation restores the owner through its audit event; it is not a new storage assignment.
 ELSIF h.operation_type='CANCEL_DEPARTURE' THEN
  SELECT op.* INTO p FROM container_period op JOIN container_storage_period sp ON sp.id=op.id JOIN container_owner_history e ON e.id=sp.end_history_id
   WHERE op.container_visit_id=v.id AND e.order_type='SHIPPING_ORDER' AND e.order_id=h.order_id;
  IF p.id IS NULL OR v.is_cancelled OR v.shipping_date IS NULL THEN RAISE EXCEPTION 'Shipping cancellation cycle is not closed' USING ERRCODE='23514'; END IF;
  IF EXISTS(SELECT 1 FROM container_owner_history_view e JOIN container_owner_history shipping ON shipping.id=v.shipping_container_owner_history_id
   WHERE e.container_id=h.container_id AND e.operation_type='OWNER_CHANGE' AND e.new_status='DEPARTED' AND e.created_at>shipping.created_at AND (e.occurred_at AT TIME ZONE 'Europe/Moscow')::date<=billing_today()) THEN
   RAISE EXCEPTION 'Нельзя отменить shipping после смены собственника вне площадки' USING ERRCODE='23514';
  END IF;
  UPDATE container_visit SET shipping_container_owner_history_id=NULL WHERE id=v.id;
 END IF;
END $function$;
