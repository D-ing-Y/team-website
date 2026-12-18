CREATE TABLE customers (
  id uuid PRIMARY KEY, name text NOT NULL CHECK (length(name) BETWEEN 1 AND 100),
  enabled boolean NOT NULL DEFAULT true, created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE service_credentials (
  digest text PRIMARY KEY CHECK (digest ~ '^[a-f0-9]{64}$'),
  customer_id uuid NOT NULL REFERENCES customers,
  created_at timestamptz NOT NULL DEFAULT now(), revoked_at timestamptz
);
CREATE TABLE detection_runs (
  customer_id uuid NOT NULL REFERENCES customers, request_id uuid NOT NULL,
  fingerprint text NOT NULL, platforms text[] NOT NULL,
  total int NOT NULL CHECK (total BETWEEN 1 AND 40), finished int NOT NULL DEFAULT 0 CHECK (finished BETWEEN 0 AND total),
  status text NOT NULL DEFAULT 'running' CHECK (status IN ('running','completed','interrupted')),
  created_at timestamptz NOT NULL DEFAULT now(), ended_at timestamptz, acknowledged_at timestamptz,
  PRIMARY KEY (customer_id,request_id)
);
CREATE INDEX detection_recent ON detection_runs (created_at DESC);
CREATE UNIQUE INDEX one_active_task ON detection_runs (status) WHERE status='running';
CREATE TABLE detection_items (
  customer_id uuid NOT NULL, request_id uuid NOT NULL,
  question_index int NOT NULL CHECK (question_index BETWEEN 0 AND 9),
  platform text NOT NULL CHECK (platform IN ('deepseek','doubao','qwen','yuanbao')),
  state text NOT NULL CHECK (state IN ('waiting','paused','done')),
  valid boolean NOT NULL DEFAULT false, reason text, finished_at timestamptz,
  PRIMARY KEY (customer_id,request_id,question_index,platform),
  FOREIGN KEY (customer_id,request_id) REFERENCES detection_runs,
  CHECK ((state='done') = (finished_at IS NOT NULL))
);
CREATE INDEX item_period ON detection_items(finished_at,customer_id,platform);
CREATE TABLE usage_records (
  customer_id uuid NOT NULL, request_id uuid NOT NULL, question_index int NOT NULL, platform text NOT NULL,
  units int NOT NULL DEFAULT 1 CHECK (units=1), recorded_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (customer_id,request_id,question_index,platform),
  FOREIGN KEY (customer_id,request_id,question_index,platform) REFERENCES detection_items
);
-- Only this table contains questions and raw responses. Keep accounting after deletion.
CREATE TABLE result_payloads (
  customer_id uuid NOT NULL, request_id uuid NOT NULL, question_index int NOT NULL, platform text NOT NULL,
  question text NOT NULL, result jsonb,
  PRIMARY KEY (customer_id,request_id,question_index,platform),
  FOREIGN KEY (customer_id,request_id,question_index,platform) REFERENCES detection_items
);
