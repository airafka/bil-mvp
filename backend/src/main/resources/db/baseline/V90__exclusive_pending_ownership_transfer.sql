-- Existing future transfers remain confirmed. Resolving a legacy chain changes business
-- commitments, so never silently cancel, reorder, or select a winner during an upgrade.
LOCK TABLE service_order, service_order_container IN ACCESS EXCLUSIVE MODE;

DO $$
DECLARE conflicts text;
BEGIN
    SELECT string_agg(format('%s: %s', code, numbers), E'\n' ORDER BY code) INTO conflicts
    FROM (
        SELECT c.code, string_agg(s.number::text, ', ' ORDER BY s.number) AS numbers
        FROM service_order_container sc
        JOIN service_order s ON s.id = sc.service_order_id
        JOIN container c ON c.id = sc.container_id
        WHERE s.status = 'SCHEDULED'
        GROUP BY c.id, c.code HAVING count(*) > 1
    ) overlapping;
    IF conflicts IS NOT NULL THEN
        RAISE EXCEPTION 'Multiple pending ownership orders for the same container'
            USING ERRCODE = '23514', DETAIL = conflicts,
                  HINT = 'Resolve the listed pending orders on the previous version before retrying the upgrade.';
    END IF;
END $$;

DROP TRIGGER protect_final_ownership_order ON service_order;
ALTER TABLE service_order DROP CONSTRAINT service_order_status_check;
ALTER TABLE service_order_container ADD COLUMN order_status varchar(20) NOT NULL DEFAULT 'DRAFT';

CREATE OR REPLACE VIEW active_container_period AS
SELECT p.id, p.container_visit_id, p.client_id, p.start_container_owner_history_id, p.service_order_id
FROM container_period p LEFT JOIN service_order s ON s.id = p.service_order_id
WHERE s.status IS DISTINCT FROM 'REJECTED';

CREATE OR REPLACE VIEW service_order_container_current AS
SELECT sc.id, sc.service_order_id, sc.container_id,
       coalesce(e.container_visit_id, draft.container_visit_id) AS container_visit_id,
       e.previous_client_id AS expected_client_id,
       (CASE WHEN e.history_id IS NOT NULL THEN 'ON_TERMINAL' END)::varchar(20) AS expected_status,
       (CASE s.status WHEN 'ACCEPTED' THEN 'PLANNED' WHEN 'DONE' THEN 'APPLIED' ELSE s.status END)::varchar(20) AS result_status,
       NULL::text AS result_reason, e.container_period_id
FROM service_order_container sc JOIN service_order s ON s.id = sc.service_order_id
LEFT JOIN ownership_transfer_event e ON e.service_order_id = sc.service_order_id AND e.container_id = sc.container_id
LEFT JOIN container_owner_current draft ON s.status = 'DRAFT' AND draft.container_id = sc.container_id AND draft.status = 'ON_TERMINAL';

CREATE OR REPLACE FUNCTION check_actual_transfer_date() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM service_order s JOIN service_order_container sc ON sc.service_order_id = s.id
        WHERE s.id = NEW.order_id AND s.status = 'ACCEPTED' AND sc.container_id = NEW.container_id
          AND s.transferred_at = (NEW.occurred_at AT TIME ZONE 'Europe/Moscow')::date
          AND s.new_client_owner_id = NEW.new_client_id
    ) THEN RAISE EXCEPTION 'Ownership event does not match its confirmed document and container' USING ERRCODE='23514'; END IF;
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
    IF (r.status IN ('ACCEPTED','DONE') AND r.container_period_id IS NULL)
       OR (r.container_period_id IS NOT NULL AND (r.status = 'DRAFT' OR r.new_client_owner_id IS DISTINCT FROM r.new_client_id
           OR r.transferred_at IS DISTINCT FROM (r.occurred_at AT TIME ZONE 'Europe/Moscow')::date))
    THEN RAISE EXCEPTION 'Ownership row % does not match its order or event',row_id USING ERRCODE='23514'; END IF;
    IF r.container_period_id IS NOT NULL THEN PERFORM check_period_origin(r.container_period_id); END IF;
END $$;

CREATE OR REPLACE FUNCTION protect_ownership_period_start() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    IF TG_OP = 'UPDATE' AND NEW IS NOT DISTINCT FROM OLD THEN RETURN NEW; END IF;
    RAISE EXCEPTION 'A factual or confirmed storage period is immutable: %', OLD.id USING ERRCODE = '23514';
END $$;

-- Old cancellation deleted the period and the whole document together. Cancellation
-- now retains both for audit, and the preceding trigger prevents removal of a period.
DROP TRIGGER removed_ownership_period_integrity ON container_period;
DROP FUNCTION check_removed_ownership_period();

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
      AND v.receiving_date <= transfer_date AND v.receiving_date <= billing_today()
      AND p.client_id <> target_client
      AND (own.old_client_owner_id IS NULL OR own.old_client_owner_id = p.client_id)
      AND NOT EXISTS (
          SELECT 1 FROM service_order_container sc JOIN service_order s ON s.id = sc.service_order_id
          WHERE sc.container_id = o.container_id
            AND s.status IN ('DRAFT', 'ACCEPTED') AND s.id IS DISTINCT FROM own_order
      );
$$;

CREATE OR REPLACE FUNCTION record_ownership_order(doc uuid) RETURNS void LANGUAGE plpgsql AS $$
DECLARE header service_order%ROWTYPE; item record; stock_status text; event_id uuid;
BEGIN
    SELECT * INTO STRICT header FROM service_order WHERE id = doc AND status = 'ACCEPTED' FOR UPDATE;
    PERFORM c.id FROM container c JOIN service_order_container sc ON sc.container_id = c.id
    WHERE sc.service_order_id = doc ORDER BY c.id FOR UPDATE OF c;
    IF NOT FOUND THEN RAISE EXCEPTION 'В заявке нет КТК для передачи' USING ERRCODE='23514'; END IF;
    FOR item IN
        SELECT sc.container_id, candidate.container_visit_id, candidate.previous_client_id, candidate.transfer_at
        FROM service_order_container sc
        LEFT JOIN ownership_transfer_candidates(header.transferred_at,header.new_client_owner_id,doc) candidate
            ON candidate.container_id = sc.container_id
        WHERE sc.service_order_id = doc AND NOT EXISTS (
            SELECT 1 FROM ownership_transfer_event e WHERE e.service_order_id = doc AND e.container_id = sc.container_id)
        ORDER BY sc.container_id
    LOOP
        IF item.container_visit_id IS NULL THEN
            RAISE EXCEPTION 'КТК % недоступен для передачи',item.container_id USING ERRCODE='23514';
        END IF;
        SELECT h.new_status INTO STRICT stock_status FROM container_owner_history h
        WHERE h.container_id = item.container_id AND h.order_type <> 'SERVICE_ORDER' AND h.occurred_at <= item.transfer_at
        ORDER BY h.occurred_at DESC,h.created_at DESC,h.id DESC LIMIT 1;
        INSERT INTO container_owner_history(id,container_id,old_client_id,new_client_id,old_status,new_status,order_id,order_type,occurred_at)
        VALUES(gen_random_uuid(),item.container_id,item.previous_client_id,header.new_client_owner_id,
               stock_status,stock_status,doc,'SERVICE_ORDER',item.transfer_at)
        RETURNING id INTO event_id;
        INSERT INTO container_period(id,container_visit_id,client_id,start_container_owner_history_id)
        VALUES(gen_random_uuid(),item.container_visit_id,header.new_client_owner_id,event_id);
    END LOOP;
    INSERT INTO outbound_data(entity_type,message_type,root_object_id)
    VALUES('SERVICE_ORDER','SERVICE_ORDER_CHAIN_PACKAGE',doc)
    ON CONFLICT (root_object_id) WHERE entity_type='SERVICE_ORDER' AND message_type='SERVICE_ORDER_CHAIN_PACKAGE' DO NOTHING;
END $$;

CREATE OR REPLACE VIEW ownership_transfer_dependency AS
SELECT earlier.service_order_id AS earlier_order_id, later.service_order_id AS later_order_id
FROM ownership_transfer_event earlier JOIN ownership_transfer_event later
  ON later.container_visit_id = earlier.container_visit_id
 AND (later.occurred_at,later.created_at,later.history_id) > (earlier.occurred_at,earlier.created_at,earlier.history_id)
JOIN service_order a ON a.id = earlier.service_order_id AND a.status = 'ACCEPTED'
JOIN service_order b ON b.id = later.service_order_id AND b.status IN ('ACCEPTED','DONE');

CREATE OR REPLACE FUNCTION apply_ownership_order(doc uuid) RETURNS text LANGUAGE plpgsql AS $$
DECLARE ids uuid[]; reason text;
BEGIN
    PERFORM 1 FROM service_order WHERE id = doc AND status = 'ACCEPTED' AND transferred_at <= billing_today() FOR UPDATE;
    IF NOT FOUND THEN RETURN NULL; END IF;
    SELECT array_agg(locked.id) INTO ids FROM (
        SELECT c.id FROM container c JOIN service_order_container sc ON c.id = sc.container_id
        WHERE sc.service_order_id = doc ORDER BY c.id FOR UPDATE OF c
    ) locked;
    IF ids IS NULL THEN reason := 'В заявке нет КТК для передачи.';
    ELSE
        SELECT 'КТК '||c.code||' недоступен для передачи.' INTO reason
        FROM service_order_container sc JOIN container c ON c.id = sc.container_id
        LEFT JOIN ownership_transfer_event e ON e.service_order_id = sc.service_order_id AND e.container_id = sc.container_id
        LEFT JOIN container_owner_current o ON o.container_id = sc.container_id
        WHERE sc.service_order_id = doc AND (e.history_id IS NULL OR o.status IS DISTINCT FROM 'ON_TERMINAL'
            OR e.container_visit_id IS DISTINCT FROM o.container_visit_id)
        ORDER BY c.id LIMIT 1;
        IF reason IS NULL AND EXISTS (SELECT 1 FROM ownership_transfer_dependency WHERE later_order_id = doc) THEN
            reason := 'Ожидает выполнения более ранняя передача КТК.';
        END IF;
    END IF;
    IF reason IS NOT NULL THEN
        UPDATE service_order SET execution_error = reason WHERE id = doc AND execution_error IS DISTINCT FROM reason;
        RETURN reason;
    END IF;
    UPDATE service_order SET status = 'DONE',execution_error = NULL,updated_at = billing_now() AT TIME ZONE 'UTC' WHERE id = doc;
    PERFORM refresh_owner_snapshot(ids);
    UPDATE outbound_data SET ready_at = clock_timestamp() WHERE root_object_id = doc AND entity_type = 'SERVICE_ORDER'
        AND message_type = 'SERVICE_ORDER_CHAIN_PACKAGE' AND ready_at IS NULL;
    IF NOT FOUND THEN RAISE EXCEPTION 'Нет ожидающего исходящего сообщения для заявки %',doc; END IF;
    RETURN NULL;
END $$;

CREATE OR REPLACE FUNCTION cancel_ownership_order(doc uuid, reason text) RETURNS void LANGUAGE plpgsql AS $$
DECLARE current_status service_order.status%TYPE;
BEGIN
    SELECT status INTO STRICT current_status FROM service_order WHERE id = doc FOR UPDATE;
    IF current_status NOT IN ('DRAFT', 'ACCEPTED') THEN
        RAISE EXCEPTION 'Отменить можно только черновик или подтверждённую заявку' USING ERRCODE = '23514';
    END IF;

    PERFORM c.id FROM container c JOIN service_order_container sc ON sc.container_id = c.id
    WHERE sc.service_order_id = doc ORDER BY c.id FOR UPDATE OF c;
    IF EXISTS (SELECT 1 FROM outbound_data WHERE root_object_id = doc AND entity_type = 'SERVICE_ORDER'
               AND message_type = 'SERVICE_ORDER_CHAIN_PACKAGE'
               AND (ready_at IS NOT NULL OR success IS NOT NULL OR attempts > 0)) THEN
        RAISE EXCEPTION 'Нельзя отменить заявку с проведённым или отправленным сообщением %', doc USING ERRCODE = '23514';
    END IF;

    DELETE FROM outbound_data WHERE root_object_id = doc
        AND entity_type = 'SERVICE_ORDER' AND message_type = 'SERVICE_ORDER_CHAIN_PACKAGE';
    UPDATE service_order SET status = 'REJECTED', execution_error = NULL,
        updated_at = billing_now() AT TIME ZONE 'UTC', updated_by = 'local' WHERE id = doc;
END $$;

CREATE OR REPLACE FUNCTION revoke_future_ownership(physical_container uuid, reason text) RETURNS void LANGUAGE plpgsql AS $$
DECLARE pending service_order%ROWTYPE;
BEGIN
    -- The caller already holds the physical container. A concurrent confirmation or
    -- cancellation may own the document and be waiting for that container.
    SELECT s.* INTO pending FROM service_order_container sc JOIN service_order s ON s.id = sc.service_order_id
    WHERE sc.container_id = physical_container AND s.status = 'ACCEPTED' FOR UPDATE OF s NOWAIT;
    IF NOT FOUND THEN RETURN; END IF;
    IF pending.transferred_at <= billing_today() THEN
        RAISE EXCEPTION 'По КТК ожидает выполнения передача с наступившей датой (заявка №%)', pending.number
            USING ERRCODE = '23514';
    END IF;
    PERFORM c.id FROM service_order_container sc JOIN container c ON c.id = sc.container_id
    WHERE sc.service_order_id = pending.id ORDER BY c.id FOR UPDATE OF c NOWAIT;
    PERFORM cancel_ownership_order(pending.id, reason);
END $$;

CREATE OR REPLACE FUNCTION protect_final_ownership_order() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    IF TG_OP = 'DELETE' THEN
        IF OLD.status = 'DRAFT' THEN RETURN OLD; END IF;
    ELSIF NEW.status = OLD.status
        OR (OLD.status = 'DRAFT' AND NEW.status IN ('ACCEPTED', 'REJECTED'))
        OR (OLD.status = 'ACCEPTED' AND NEW.status IN ('DONE', 'REJECTED')) THEN
        RETURN NEW;
    END IF;
    RAISE EXCEPTION 'Недопустимое изменение состояния заявки %', OLD.id USING ERRCODE = '23514';
END $$;

UPDATE service_order SET status = CASE status WHEN 'SCHEDULED' THEN 'ACCEPTED' ELSE 'REJECTED' END
WHERE status IN ('SCHEDULED', 'CANCELLED');
UPDATE service_order_container sc SET order_status = s.status FROM service_order s
WHERE s.id = sc.service_order_id AND sc.order_status <> s.status;

-- Finish all deferred integrity checks before issuing further DDL on these tables.
SET CONSTRAINTS ALL IMMEDIATE;
SET CONSTRAINTS ALL DEFERRED;

ALTER TABLE service_order
    ADD CONSTRAINT service_order_status_check CHECK (status IN ('DRAFT', 'ACCEPTED', 'DONE', 'REJECTED')),
    ADD CONSTRAINT service_order_id_status_key UNIQUE (id, status);

-- The FK propagates the authoritative header status to its rows. This enables a
-- database-enforced unique reservation across orders, including simultaneous confirmations.
ALTER TABLE service_order_container ADD CONSTRAINT service_order_container_header_status_fk
    FOREIGN KEY (service_order_id, order_status) REFERENCES service_order(id, status) ON UPDATE CASCADE;
CREATE UNIQUE INDEX service_order_one_pending_per_container
    ON service_order_container(container_id) WHERE order_status = 'ACCEPTED';
DROP INDEX ix_service_order_due;
CREATE INDEX ix_service_order_due ON service_order(transferred_at, id) WHERE status = 'ACCEPTED';
COMMENT ON COLUMN service_order.status IS 'DRAFT — черновик; ACCEPTED — подтверждена; DONE — выполнена; REJECTED — отменена.';
COMMENT ON COLUMN service_order_container.order_status IS 'Статус шапки, синхронизированный внешним ключом для проверки единственной ожидающей передачи КТК.';

CREATE TRIGGER protect_final_ownership_order BEFORE UPDATE OF status OR DELETE ON service_order
FOR EACH ROW EXECUTE FUNCTION protect_final_ownership_order();
