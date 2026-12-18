-- 每个 owner 是后端配置的园所/用户标识，不是访问凭证。
CREATE TABLE geo.run (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    owner text NOT NULL,
    request_id uuid NOT NULL,
    instance text NOT NULL,
    upstream_id uuid,
    names text[] NOT NULL,
    questions text[] NOT NULL CHECK (cardinality(questions) BETWEEN 1 AND 10),
    platforms text[] NOT NULL CHECK (cardinality(platforms) BETWEEN 1 AND 4),
    status text NOT NULL DEFAULT 'submitting'
      CHECK (status IN ('submitting','running','completed','rejected','uncertain','interrupted')),
    total int GENERATED ALWAYS AS (cardinality(questions) * cardinality(platforms)) STORED,
    finished int NOT NULL DEFAULT 0 CHECK (finished BETWEEN 0 AND total),
    paused text[] NOT NULL DEFAULT '{}',
    issue text,
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now(),
    UNIQUE (owner, request_id),
    UNIQUE (owner, instance, upstream_id)
);
CREATE UNIQUE INDEX geo_one_active ON geo.run(owner) WHERE status IN ('submitting','running');
CREATE INDEX geo_history ON geo.run(owner, created_at DESC);

CREATE TABLE geo.result (
    run_id uuid NOT NULL REFERENCES geo.run(id),
    question_index int NOT NULL CHECK (question_index BETWEEN 0 AND 9),
    platform text NOT NULL CHECK (platform IN ('deepseek','doubao','qwen','yuanbao')),
    payload jsonb NOT NULL,
    mentions jsonb NOT NULL,
    PRIMARY KEY (run_id, question_index, platform)
);

-- 保留 002 的历史和演示数据。新批次使用题号去重，重复提问是独立样本。
CREATE VIEW geo.samples AS
SELECT CASE WHEN demo THEN 'demo' ELSE 'legacy' END AS owner,
       brand, day, platform, question, answer, mentions, citations, NULL::uuid AS run_id,
       0 AS question_index, '[]'::jsonb AS sources
FROM geo.answer
UNION ALL
SELECT r.owner, r.names[1], (r.created_at AT TIME ZONE 'Asia/Shanghai')::date,
       s.platform, r.questions[s.question_index+1], s.payload->>'answer', s.mentions,
       ARRAY(SELECT link->>'url' FROM jsonb_array_elements(s.payload->'citations') link),
       r.id, s.question_index, s.payload->'sources'
FROM geo.result s JOIN geo.run r ON s.run_id=r.id
WHERE s.payload->>'answer_status'='completed' AND s.payload->>'search_status'='verified'
      AND btrim(s.payload->>'answer')<>'';

CREATE VIEW geo.history AS
SELECT id, owner, status, created_at, questions, platforms, finished, total, paused, issue
FROM geo.run;

CREATE VIEW geo.history_item AS
SELECT r.owner, s.run_id, s.question_index, s.platform, s.payload
FROM geo.result s JOIN geo.run r ON r.id=s.run_id;
