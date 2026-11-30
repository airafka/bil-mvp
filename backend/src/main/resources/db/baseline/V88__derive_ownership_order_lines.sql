-- The line identifies membership. The order owns its lifecycle and the dated
-- event and its period identify the visit, both parties and the effective time.
CREATE VIEW ownership_transfer_event AS
SELECT p.service_order_id, h.container_id, p.container_visit_id, p.id AS container_period_id,
       h.id AS history_id, h.old_client_id AS previous_client_id, h.new_client_id,
       h.occurred_at, h.created_at
FROM container_period p JOIN container_owner_history h ON h.id = p.start_container_owner_history_id
WHERE p.service_order_id IS NOT NULL AND h.order_type = 'SERVICE_ORDER' AND h.order_id = p.service_order_id;

-- Abort before any destructive change if a live line cannot be reconstructed.
DO $$
DECLARE bad uuid;
BEGIN
    SELECT sc.id INTO bad
    FROM service_order_container sc JOIN service_order s ON s.id = sc.service_order_id
    LEFT JOIN ownership_transfer_event e ON e.container_period_id = sc.container_period_id
    WHERE (sc.container_period_id IS NOT NULL AND
          ((e.service_order_id,e.container_id,e.container_visit_id,e.new_client_id,e.occurred_at)
           IS DISTINCT FROM (sc.service_order_id,sc.container_id,sc.container_visit_id,sc.plan_client_id,sc.plan_at)
           OR (sc.expected_client_id IS NOT NULL AND sc.expected_client_id IS DISTINCT FROM e.previous_client_id)))
       OR (sc.result_status <> 'WITHDRAWN' AND
           CASE s.status WHEN 'SCHEDULED' THEN sc.result_status <> 'PLANNED' OR e.history_id IS NULL
                         WHEN 'DONE' THEN sc.result_status <> 'APPLIED' OR e.history_id IS NULL
                         WHEN 'DRAFT' THEN sc.result_status <> 'DRAFT' OR e.history_id IS NOT NULL
                         WHEN 'CANCELLED' THEN sc.result_status NOT IN ('CANCELLED','SKIPPED')
                         ELSE true END)
       OR (sc.result_status = 'WITHDRAWN' AND sc.container_period_id IS NOT NULL)
    LIMIT 1;
    IF FOUND THEN RAISE EXCEPTION 'V88: reconcile ownership line % with its document, event and period', bad; END IF;

    SELECT h.id INTO bad FROM container_owner_history h
    LEFT JOIN ownership_transfer_event e ON e.history_id = h.id
    LEFT JOIN service_order_container sc ON sc.container_period_id = e.container_period_id
    WHERE h.order_type = 'SERVICE_ORDER' AND (e.history_id IS NULL OR sc.id IS NULL)
    LIMIT 1;
    IF FOUND THEN RAISE EXCEPTION 'V88: missing ownership period or line for event %', bad; END IF;
END $$;

-- These earlier attempts have no fact and did not belong to the active composition.
DELETE FROM service_order_container WHERE result_status = 'WITHDRAWN';
SET CONSTRAINTS ALL IMMEDIATE;
SET CONSTRAINTS ALL DEFERRED;

CREATE OR REPLACE VIEW service_order_container_current AS
SELECT sc.id, sc.service_order_id, sc.container_id,
       coalesce(e.container_visit_id, draft.container_visit_id) AS container_visit_id,
       e.previous_client_id AS expected_client_id,
       (CASE WHEN e.history_id IS NOT NULL THEN 'ON_TERMINAL' END)::varchar(20) AS expected_status,
       (CASE s.status WHEN 'SCHEDULED' THEN 'PLANNED' WHEN 'DONE' THEN 'APPLIED' ELSE s.status END)::varchar(20) AS result_status,
       NULL::text AS result_reason, e.container_period_id
FROM service_order_container sc JOIN service_order s ON s.id = sc.service_order_id
LEFT JOIN ownership_transfer_event e ON e.service_order_id = sc.service_order_id AND e.container_id = sc.container_id
LEFT JOIN container_owner_current draft ON s.status = 'DRAFT' AND draft.container_id = sc.container_id AND draft.status = 'ON_TERMINAL';

ALTER TABLE service_order_container
    DROP COLUMN container_visit_id, DROP COLUMN expected_client_id, DROP COLUMN expected_status,
    DROP COLUMN result_status, DROP COLUMN result_reason, DROP COLUMN container_period_id,
    DROP COLUMN plan_at, DROP COLUMN plan_client_id, DROP COLUMN withdrawn_at,
    ADD CONSTRAINT service_order_container_membership UNIQUE (service_order_id, container_id);

CREATE UNIQUE INDEX ownership_event_per_order_container ON container_owner_history(order_id, container_id)
    WHERE order_type = 'SERVICE_ORDER';

CREATE OR REPLACE FUNCTION check_actual_transfer_date() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM service_order s JOIN service_order_container sc ON sc.service_order_id = s.id
        WHERE s.id = NEW.order_id AND s.status = 'SCHEDULED' AND sc.container_id = NEW.container_id
          AND s.transferred_at = (NEW.occurred_at AT TIME ZONE 'Europe/Moscow')::date
          AND s.new_client_owner_id = NEW.new_client_id
    ) THEN RAISE EXCEPTION 'Ownership event does not match its confirmed document and container' USING ERRCODE='23514'; END IF;
    RETURN NEW;
END $$;

CREATE OR REPLACE FUNCTION check_period_origin(period_id uuid) RETURNS void LANGUAGE plpgsql AS $$
DECLARE fact record;
BEGIN
    SELECT p.client_id, p.service_order_id, v.container_id, v.receiving_container_owner_history_id,
           h.id AS history_id, h.order_id, h.operation_type, h.container_id AS event_container, h.new_client_id
    INTO STRICT fact FROM container_period p JOIN container_visit v ON v.id = p.container_visit_id
    JOIN container_owner_history_view h ON h.id = p.start_container_owner_history_id WHERE p.id = period_id;
    IF (fact.client_id,fact.container_id) IS DISTINCT FROM (fact.new_client_id,fact.event_container)
       OR fact.operation_type NOT IN ('ARRIVAL','OWNER_CHANGE')
       OR (fact.operation_type = 'ARRIVAL' AND (fact.history_id <> fact.receiving_container_owner_history_id OR fact.service_order_id IS NOT NULL))
       OR (fact.operation_type = 'OWNER_CHANGE' AND (fact.service_order_id IS DISTINCT FROM fact.order_id OR NOT EXISTS (
           SELECT 1 FROM service_order_container sc JOIN service_order s ON s.id = sc.service_order_id
           WHERE sc.container_id = fact.container_id AND s.id = fact.order_id AND s.new_client_owner_id = fact.client_id)))
    THEN RAISE EXCEPTION 'Invalid event, owner, visit or document row for period %',period_id USING ERRCODE='23514'; END IF;
END $$;

CREATE OR REPLACE FUNCTION check_ownership_order_row(row_id uuid) RETURNS void LANGUAGE plpgsql AS $$
DECLARE r record;
BEGIN
    SELECT s.status, s.new_client_owner_id, s.transferred_at, e.new_client_id, e.occurred_at, e.container_period_id
    INTO r FROM service_order_container sc JOIN service_order s ON s.id = sc.service_order_id
    LEFT JOIN ownership_transfer_event e ON e.service_order_id = sc.service_order_id AND e.container_id = sc.container_id
    WHERE sc.id = row_id;
    IF NOT FOUND THEN RETURN; END IF;
    IF (r.status IN ('SCHEDULED','DONE') AND r.container_period_id IS NULL)
       OR (r.container_period_id IS NOT NULL AND (r.status = 'DRAFT' OR r.new_client_owner_id IS DISTINCT FROM r.new_client_id
           OR r.transferred_at IS DISTINCT FROM (r.occurred_at AT TIME ZONE 'Europe/Moscow')::date))
    THEN RAISE EXCEPTION 'Ownership row % does not match its order or event',row_id USING ERRCODE='23514'; END IF;
    IF r.container_period_id IS NOT NULL THEN PERFORM check_period_origin(r.container_period_id); END IF;
END $$;

CREATE OR REPLACE FUNCTION validate_ownership_document() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    IF TG_TABLE_NAME = 'service_order' THEN
        PERFORM check_ownership_order_row(sc.id) FROM service_order_container sc WHERE sc.service_order_id = NEW.id;
    ELSE
        IF TG_OP <> 'INSERT' THEN
            PERFORM check_period_origin(e.container_period_id) FROM ownership_transfer_event e
            WHERE e.service_order_id = OLD.service_order_id AND e.container_id = OLD.container_id;
        END IF;
        IF TG_OP <> 'DELETE' THEN PERFORM check_ownership_order_row(NEW.id); END IF;
    END IF;
    RETURN NULL;
END $$;

-- A scheduled period can disappear only as part of deleting its pending assignment.
CREATE OR REPLACE FUNCTION protect_ownership_period_start() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    IF TG_OP = 'DELETE' THEN
        IF EXISTS (SELECT 1 FROM service_order WHERE id = OLD.service_order_id AND status = 'SCHEDULED') THEN RETURN OLD; END IF;
    ELSIF NEW IS NOT DISTINCT FROM OLD THEN RETURN NEW;
    END IF;
    RAISE EXCEPTION 'A factual storage period is immutable: %',OLD.id USING ERRCODE='23514';
END $$;
CREATE FUNCTION check_removed_ownership_period() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    IF EXISTS (SELECT 1 FROM container_owner_history WHERE id = OLD.start_container_owner_history_id)
       OR EXISTS (SELECT 1 FROM service_order WHERE id = OLD.service_order_id)
    THEN RAISE EXCEPTION 'Deletion of a planned period requires cancellation of the whole document %',OLD.service_order_id USING ERRCODE='23514'; END IF;
    RETURN NULL;
END $$;
CREATE CONSTRAINT TRIGGER removed_ownership_period_integrity AFTER DELETE ON container_period
    DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION check_removed_ownership_period();
CREATE OR REPLACE FUNCTION ownership_transfer_candidates(transfer_date date, target_client uuid, own_order uuid)
RETURNS TABLE(owner_id uuid, container_id uuid, container_visit_id uuid, previous_client_id uuid,
              transfer_at timestamptz, selection_client_id uuid)
LANGUAGE sql STABLE AS $$
    SELECT o.id, o.container_id, v.id, p.client_id,
           greatest(transfer_date::timestamp AT TIME ZONE 'Europe/Moscow',
                    CASE WHEN p.effective_date = transfer_date THEN p.action_at + interval '1 microsecond' END,
                    CASE WHEN transfer_date = billing_today() THEN billing_now() END),
           source.client_id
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
    CROSS JOIN LATERAL (
        SELECT CASE WHEN transfer_date > billing_today() THEN o.client_id ELSE p.client_id END AS client_id
    ) source
    WHERE EXISTS (
        SELECT 1 FROM visit_receiving_tasks t WHERE t.receiving_order_id = v.receiving_order_id
            AND t.container_id = v.container_id AND t.status = 'FINISHED'
    )
      AND o.status = 'ON_TERMINAL' AND NOT v.is_cancelled AND v.shipping_date IS NULL
      AND v.receiving_date <= transfer_date AND v.receiving_date <= billing_today()
      AND p.client_id <> target_client AND source.client_id <> target_client
      AND (own.old_client_owner_id IS NULL OR own.old_client_owner_id = source.client_id)
      AND NOT EXISTS (
          SELECT 1 FROM service_order_container sc JOIN service_order s ON s.id = sc.service_order_id
          WHERE sc.container_id = o.container_id
            AND s.status = 'DRAFT' AND s.id IS DISTINCT FROM own_order
      );
$$;

CREATE OR REPLACE FUNCTION public.ownership_export_payload(doc uuid)
 RETURNS jsonb
 LANGUAGE sql
 STABLE
AS $function$
    SELECT jsonb_build_object(
        'ServiceOrder',jsonb_build_object('id',s.id,'number',s.number,'clientId',s.new_client_owner_id,
            'typeEquipment','CONTAINER','quantity',jsonb_array_length(items.links),'comment',s.comment,
            'status','DONE','completionAt',to_char(s.updated_at,'YYYY-MM-DD"T"HH24:MI:SS.US"Z"')),
        'ServiceOrderContainer',items.links,'Container',items.containers,
        'Client',jsonb_build_array(jsonb_build_object('id',cl.id,'name',cl.name)),
        'ServiceOrderRailwayCarriage','[]'::jsonb,'RailwayCarriage','[]'::jsonb,
        'RailwayCarriageType','[]'::jsonb,'ContainerTypeIso','[]'::jsonb)
    FROM service_order s JOIN client cl ON cl.id=s.new_client_owner_id
    CROSS JOIN LATERAL (
        SELECT jsonb_agg(jsonb_build_object('id',sc.id,'serviceOrderId',s.id,'containerId',c.id) ORDER BY c.id) AS links,
               jsonb_agg(jsonb_build_object('id',c.id,'code',c.code,'weight',c.weight,'containerType',c.container_type,
                   'liftingCapacity',c.lifting_capacity,'active',true,'refrigerator',c.container_type IN ('REFRIGERATOR_20','REFRIGERATOR_40')) ORDER BY c.id) AS containers
        FROM service_order_container sc JOIN container c ON c.id=sc.container_id
        WHERE sc.service_order_id=s.id AND s.status='DONE'
    ) items WHERE s.id=doc
$function$;



CREATE OR REPLACE FUNCTION record_ownership_order(doc uuid) RETURNS void LANGUAGE plpgsql AS $$
DECLARE header service_order%ROWTYPE; item record; stock_status text; event_id uuid;
BEGIN
    SELECT * INTO STRICT header FROM service_order WHERE id = doc AND status = 'SCHEDULED' FOR UPDATE;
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

-- Edges stay within the same physical visit. Cancelled legacy orders never block a plan.
CREATE VIEW ownership_transfer_dependency AS
SELECT earlier.service_order_id AS earlier_order_id, later.service_order_id AS later_order_id
FROM ownership_transfer_event earlier JOIN ownership_transfer_event later
  ON later.container_visit_id = earlier.container_visit_id
 AND (later.occurred_at,later.created_at,later.history_id) > (earlier.occurred_at,earlier.created_at,earlier.history_id)
JOIN service_order a ON a.id = earlier.service_order_id AND a.status = 'SCHEDULED'
JOIN service_order b ON b.id = later.service_order_id AND b.status IN ('SCHEDULED','DONE');

CREATE OR REPLACE FUNCTION apply_ownership_order(doc uuid) RETURNS text LANGUAGE plpgsql AS $$
DECLARE ids uuid[]; reason text;
BEGIN
    PERFORM 1 FROM service_order WHERE id = doc AND status = 'SCHEDULED' AND transferred_at <= billing_today() FOR UPDATE;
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

CREATE OR REPLACE FUNCTION cancel_ownership_order(doc uuid,reason text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
    PERFORM 1 FROM service_order WHERE id = doc AND status = 'SCHEDULED' FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'Отменить можно только ожидающую заявку' USING ERRCODE='23514'; END IF;
    PERFORM c.id FROM container c JOIN service_order_container sc ON sc.container_id = c.id
    WHERE sc.service_order_id = doc ORDER BY c.id FOR UPDATE OF c;
    IF EXISTS (SELECT 1 FROM ownership_transfer_dependency WHERE earlier_order_id = doc) THEN
        RAISE EXCEPTION 'Сначала отмените последующую передачу КТК' USING ERRCODE='P8801';
    END IF;
    IF EXISTS (SELECT 1 FROM outbound_data WHERE root_object_id = doc AND entity_type = 'SERVICE_ORDER'
        AND message_type = 'SERVICE_ORDER_CHAIN_PACKAGE' AND (ready_at IS NOT NULL OR success IS NOT NULL OR attempts > 0)) THEN
        RAISE EXCEPTION 'Нельзя отменить заявку с проведённым или отправленным сообщением %',doc USING ERRCODE='23514';
    END IF;

    DELETE FROM container_period WHERE service_order_id = doc;
    DELETE FROM container_owner_history WHERE order_id = doc AND order_type = 'SERVICE_ORDER';
    DELETE FROM outbound_data WHERE root_object_id = doc AND entity_type = 'SERVICE_ORDER' AND message_type = 'SERVICE_ORDER_CHAIN_PACKAGE';
    DELETE FROM service_order_container WHERE service_order_id = doc;
    DELETE FROM service_order WHERE id = doc;
END $$;

CREATE OR REPLACE FUNCTION revoke_future_ownership(physical_container uuid,reason text) RETURNS void LANGUAGE plpgsql AS $$
DECLARE affected uuid[]; next_doc uuid;
BEGIN
    -- Losing one visit invalidates every item on that order and transitive later plans.
    WITH RECURSIVE affected_orders(id) AS (
        SELECT e.service_order_id FROM ownership_transfer_event e JOIN service_order s ON s.id = e.service_order_id
        WHERE e.container_id = physical_container AND s.status = 'SCHEDULED'
        UNION
        SELECT d.later_order_id FROM affected_orders a JOIN ownership_transfer_dependency d ON d.earlier_order_id = a.id
    )
    SELECT array_agg(id) INTO affected FROM affected_orders;
    IF affected IS NULL THEN RETURN; END IF;
    -- The receiving/shipping transaction already holds its container lock. Another
    -- transaction may own a document and be waiting for that same container.
    PERFORM 1 FROM service_order WHERE id = ANY(affected) ORDER BY id FOR UPDATE NOWAIT;
    PERFORM c.id FROM container c WHERE EXISTS (
        SELECT 1 FROM service_order_container sc WHERE sc.container_id = c.id AND sc.service_order_id = ANY(affected))
    ORDER BY c.id FOR UPDATE NOWAIT;
    IF EXISTS (SELECT 1 FROM service_order WHERE id = ANY(affected) AND (status <> 'SCHEDULED' OR transferred_at <= billing_today())) THEN
        RAISE EXCEPTION 'По КТК ожидает выполнения передача с наступившей датой или есть проведённая последующая передача' USING ERRCODE='23514';
    END IF;
    WHILE cardinality(affected) > 0 LOOP
        SELECT item INTO next_doc FROM unnest(affected) item WHERE NOT EXISTS (
            SELECT 1 FROM ownership_transfer_dependency d WHERE d.earlier_order_id = item)
        ORDER BY item LIMIT 1;
        IF NOT FOUND THEN RAISE EXCEPTION 'Не удалось отменить зависимую цепочку передач' USING ERRCODE='23514'; END IF;
        PERFORM cancel_ownership_order(next_doc,reason);
        affected := array_remove(affected,next_doc);
    END LOOP;
END $$;

CREATE FUNCTION protect_final_ownership_order() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    -- Finalized and historically cancelled documents keep their facts even after calendar rollback.
    IF TG_OP = 'DELETE' THEN
        IF OLD.status IN ('DRAFT','SCHEDULED') THEN RETURN OLD; END IF;
    ELSIF NEW.status = OLD.status OR (OLD.status = 'DRAFT' AND NEW.status = 'SCHEDULED')
           OR (OLD.status = 'SCHEDULED' AND NEW.status = 'DONE') THEN RETURN NEW;
    END IF;
    RAISE EXCEPTION 'Недопустимое изменение состояния заявки %',OLD.id USING ERRCODE='23514';
END $$;
CREATE TRIGGER protect_final_ownership_order BEFORE UPDATE OF status OR DELETE ON service_order
FOR EACH ROW EXECUTE FUNCTION protect_final_ownership_order();

DO $$
BEGIN
    PERFORM check_ownership_order_row(sc.id) FROM service_order_container sc;
    PERFORM check_period_origin(p.id) FROM container_period p WHERE p.service_order_id IS NOT NULL;
END $$;
