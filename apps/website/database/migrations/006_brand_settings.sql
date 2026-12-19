-- 独立于问题与平台草稿。无记录时才读取部署初始值，空数组表示明确只监控本园。
CREATE TABLE geo.brand_settings (
    owner text PRIMARY KEY CHECK (owner ~ '^customer:[A-Za-z0-9_-]{1,96}$'),
    competitors text[] NOT NULL CHECK (cardinality(competitors) <= 10
        AND array_position(competitors, NULL) IS NULL),
    version integer NOT NULL DEFAULT 1 CHECK (version > 0),
    updated_at timestamptz NOT NULL DEFAULT now()
);

-- 在 003 的有效样本视图末尾追加批次名单。名单相同时查询直接复用入库标注。
CREATE OR REPLACE VIEW geo.samples AS
SELECT CASE WHEN demo THEN 'demo' ELSE 'legacy' END AS owner,
       brand, day, platform, question, answer, mentions, citations, NULL::uuid AS run_id,
       0 AS question_index, '[]'::jsonb AS sources, NULL::text[] AS monitored_names
FROM geo.answer
UNION ALL
SELECT r.owner, r.names[1], (r.created_at AT TIME ZONE 'Asia/Shanghai')::date,
       s.platform, r.questions[s.question_index+1], s.payload->>'answer', s.mentions,
       ARRAY(SELECT link->>'url' FROM jsonb_array_elements(s.payload->'citations') link),
       r.id, s.question_index, s.payload->'sources', r.names
FROM geo.result s JOIN geo.run r ON s.run_id=r.id
WHERE s.payload->>'answer_status'='completed' AND s.payload->>'search_status'='verified'
      AND btrim(s.payload->>'answer')<>'';
