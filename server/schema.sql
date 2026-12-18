CREATE TABLE IF NOT EXISTS users (
  id SERIAL PRIMARY KEY,
  username TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  pin_hash TEXT NOT NULL,
  roles TEXT[] NOT NULL DEFAULT ARRAY['sales'],
  active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

ALTER TABLE users ADD COLUMN IF NOT EXISTS active BOOLEAN NOT NULL DEFAULT TRUE;

CREATE TABLE IF NOT EXISTS sessions (
  token TEXT PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  expires_at TIMESTAMPTZ NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS models (
  id SERIAL PRIMARY KEY,
  name TEXT NOT NULL,
  category TEXT NOT NULL,
  size TEXT NOT NULL,
  material TEXT NOT NULL CHECK (material IN ('Natural Marble', 'Marble Dust')),
  price INTEGER CHECK (price IS NULL OR price > 0),
  ratio_w INTEGER NOT NULL DEFAULT 3,
  ratio_h INTEGER NOT NULL DEFAULT 4,
  hidden BOOLEAN NOT NULL DEFAULT FALSE,
  deleted_at TIMESTAMPTZ,
  created_by INTEGER REFERENCES users(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

ALTER TABLE models DROP CONSTRAINT IF EXISTS models_category_check;

ALTER TABLE models ADD COLUMN IF NOT EXISTS hidden BOOLEAN NOT NULL DEFAULT FALSE;
ALTER TABLE models ADD COLUMN IF NOT EXISTS deleted_at TIMESTAMPTZ;
ALTER TABLE models ALTER COLUMN price DROP NOT NULL;
ALTER TABLE models DROP CONSTRAINT IF EXISTS models_price_check;
ALTER TABLE models ADD CONSTRAINT models_price_check CHECK (price IS NULL OR price > 0);

CREATE TABLE IF NOT EXISTS model_photos (
  id SERIAL PRIMARY KEY,
  model_id INTEGER NOT NULL REFERENCES models(id) ON DELETE CASCADE,
  sort_order INTEGER NOT NULL DEFAULT 0,
  w INTEGER NOT NULL,
  h INTEGER NOT NULL,
  mime_type TEXT NOT NULL DEFAULT 'image/jpeg',
  data BYTEA,
  url TEXT,
  preview BYTEA,
  preview_url TEXT,
  deleted_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS pieces (
  id SERIAL PRIMARY KEY,
  model_id INTEGER NOT NULL REFERENCES models(id) ON DELETE CASCADE,
  status TEXT NOT NULL DEFAULT 'in_stock' CHECK (status IN ('in_stock', 'reserved', 'sold')),
  made_to_order BOOLEAN NOT NULL DEFAULT FALSE,
  sold_price INTEGER,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS activity_log (
  id SERIAL PRIMARY KEY,
  user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
  actor_name TEXT NOT NULL,
  action TEXT NOT NULL,
  detail JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_pieces_model_id ON pieces(model_id);
CREATE INDEX IF NOT EXISTS idx_model_photos_model_id ON model_photos(model_id, sort_order, id);
CREATE INDEX IF NOT EXISTS idx_sessions_expires_at ON sessions(expires_at);

-- tracking columns (added by patch-f)
ALTER TABLE pieces ADD COLUMN IF NOT EXISTS added_by INTEGER REFERENCES users(id);
ALTER TABLE pieces ADD COLUMN IF NOT EXISTS sold_at TIMESTAMPTZ;
ALTER TABLE pieces ADD COLUMN IF NOT EXISTS sold_by INTEGER REFERENCES users(id);
ALTER TABLE pieces ADD COLUMN IF NOT EXISTS status_changed_at TIMESTAMPTZ NOT NULL DEFAULT NOW();
ALTER TABLE models ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW();

CREATE OR REPLACE FUNCTION touch_model() RETURNS trigger AS $$
BEGIN
  UPDATE models SET updated_at = NOW() WHERE id = NEW.model_id;
  RETURN NULL;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS pieces_touch_model ON pieces;
CREATE TRIGGER pieces_touch_model AFTER INSERT OR UPDATE ON pieces
  FOR EACH ROW EXECUTE FUNCTION touch_model();
DROP TRIGGER IF EXISTS photos_touch_model ON model_photos;
CREATE TRIGGER photos_touch_model AFTER INSERT OR UPDATE ON model_photos
  FOR EACH ROW EXECUTE FUNCTION touch_model();

-- photo previews (added by patch-i)
ALTER TABLE model_photos ADD COLUMN IF NOT EXISTS preview BYTEA;
ALTER TABLE model_photos ADD COLUMN IF NOT EXISTS url TEXT;
ALTER TABLE model_photos ADD COLUMN IF NOT EXISTS preview_url TEXT;
ALTER TABLE model_photos ADD COLUMN IF NOT EXISTS deleted_at TIMESTAMPTZ;
ALTER TABLE model_photos ALTER COLUMN data DROP NOT NULL;
ALTER TABLE model_photos ALTER COLUMN preview DROP NOT NULL;

CREATE TABLE IF NOT EXISTS model_undo (
  id UUID PRIMARY KEY,
  model_id INTEGER NOT NULL,
  action TEXT NOT NULL CHECK (action IN ('update', 'photo_add', 'photo_remove', 'delete')),
  payload JSONB NOT NULL,
  expires_at TIMESTAMPTZ NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
ALTER TABLE model_undo ADD COLUMN IF NOT EXISTS created_at TIMESTAMPTZ NOT NULL DEFAULT NOW();
CREATE INDEX IF NOT EXISTS idx_model_undo_expires_at ON model_undo(expires_at);
