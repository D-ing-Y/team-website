CREATE TABLE collectors (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  digest text NOT NULL UNIQUE CHECK (digest ~ '^[0-9a-f]{64}$'),
  name text NOT NULL,
  enabled boolean NOT NULL DEFAULT true,
  paused boolean NOT NULL DEFAULT false,
  priority smallint NOT NULL DEFAULT 5 CHECK (priority BETWEEN 1 AND 10),
  capacity smallint NOT NULL DEFAULT 2 CHECK (capacity BETWEEN 1 AND 5),
  disabled text[] NOT NULL DEFAULT '{}',
  created_at timestamptz NOT NULL DEFAULT now()
);

-- No questions, account information, answers or device secrets in the operational log.
CREATE TABLE collector_attempts (
  id uuid PRIMARY KEY,
  device_id uuid NOT NULL REFERENCES collectors(id),
  customer_id uuid REFERENCES customers(id),
  run_id uuid NOT NULL,
  question_index smallint NOT NULL,
  platform text NOT NULL,
  resumed boolean NOT NULL,
  started_at timestamptz NOT NULL DEFAULT now(),
  ended_at timestamptz,
  outcome text,
  reason text
);
CREATE INDEX collector_attempts_time ON collector_attempts(started_at DESC);
CREATE INDEX collector_attempts_run ON collector_attempts(customer_id,run_id);

-- The scheduler now reserves capacity per collector and platform. The existing
-- (customer_id, request_id) primary key still protects client idempotency.
DROP INDEX one_active_task;
