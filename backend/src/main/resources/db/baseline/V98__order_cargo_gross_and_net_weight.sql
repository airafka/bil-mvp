-- V97 and earlier stored the UI gross mass in wight_net. Renaming preserves
-- the values, V92 partial indexes and V92/V97 checks on the same column.
ALTER TABLE receiving_order_container_item RENAME COLUMN wight_net TO wight_gross;
ALTER TABLE shipping_order_container_item RENAME COLUMN wight_net TO wight_gross;

ALTER TABLE receiving_order_container_item
    ALTER COLUMN wight_gross SET DEFAULT 0,
    ADD COLUMN wight_net numeric(15,3);
ALTER TABLE shipping_order_container_item
    ALTER COLUMN wight_gross SET DEFAULT 0,
    ADD COLUMN wight_net numeric(15,3);

-- Dynamic SQL in the trigger does not follow a column rename.
CREATE OR REPLACE FUNCTION sync_empty_container_item() RETURNS trigger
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
        EXECUTE format('INSERT INTO %I (id, %I, etsng_code_id, wight_gross)
                        VALUES (gen_random_uuid(), $1, $2, 0)
                        ON CONFLICT (%I) WHERE wight_gross = 0 DO NOTHING', item_table, container_key, container_key)
            USING NEW.id, marker;
    ELSIF TG_OP = 'UPDATE' AND OLD.empty THEN
        EXECUTE format('DELETE FROM %I WHERE %I = $1 AND etsng_code_id = $2', item_table, container_key)
            USING NEW.id, marker;
    END IF;
    RETURN NEW;
END;
$$;
