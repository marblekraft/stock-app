CREATE OR REPLACE FUNCTION activity_log_block_change() RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION 'The activity log can only be added to' USING ERRCODE = 'P0001';
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS activity_log_no_change ON activity_log;
CREATE TRIGGER activity_log_no_change
  BEFORE UPDATE OR DELETE ON activity_log
  FOR EACH ROW EXECUTE FUNCTION activity_log_block_change();

CREATE OR REPLACE FUNCTION pieces_check_made_to_order() RETURNS trigger AS $$
BEGIN
  IF NEW.made_to_order AND (SELECT material FROM models WHERE id = NEW.model_id) IS DISTINCT FROM 'Natural Marble' THEN
    RAISE EXCEPTION 'Only Natural Marble pieces can be made to order' USING ERRCODE = 'P0001';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS pieces_made_to_order_rule ON pieces;
CREATE TRIGGER pieces_made_to_order_rule
  BEFORE INSERT OR UPDATE ON pieces
  FOR EACH ROW EXECUTE FUNCTION pieces_check_made_to_order();

ALTER TABLE pieces DROP CONSTRAINT IF EXISTS pieces_sold_needs_price;
ALTER TABLE pieces ADD CONSTRAINT pieces_sold_needs_price CHECK (status <> 'sold' OR COALESCE(sold_price, 0) > 0) NOT VALID;

CREATE UNIQUE INDEX IF NOT EXISTS users_username_lower_idx ON users (lower(username));

