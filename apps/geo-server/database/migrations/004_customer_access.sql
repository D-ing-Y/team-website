-- Keep the existing enabled flag, customer IDs, keys, tasks and billing history.
ALTER TABLE customers
  ADD COLUMN kind text NOT NULL DEFAULT 'production' CHECK (kind IN ('production','development')),
  ADD COLUMN paused boolean NOT NULL DEFAULT false,
  ADD CONSTRAINT customer_paused_only_when_enabled CHECK (enabled OR NOT paused),
  ADD COLUMN allowed_ips text[] NOT NULL DEFAULT '{}' CHECK (cardinality(allowed_ips) <= 32),
  ADD COLUMN version integer NOT NULL DEFAULT 1 CHECK (version > 0);

-- The previous bootstrap already revoked the old credential whenever it rotated one.
CREATE UNIQUE INDEX one_active_service_credential ON service_credentials(customer_id)
  WHERE revoked_at IS NULL;
