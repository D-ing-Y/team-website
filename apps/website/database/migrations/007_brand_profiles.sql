-- 旧设置沿用原站点名称和竞品名单。首次编辑后同时保存本园与竞品的名称及别名。
ALTER TABLE geo.brand_settings ADD COLUMN profiles jsonb
    CHECK (jsonb_typeof(profiles) = 'array' AND jsonb_array_length(profiles) = cardinality(competitors) + 1);

-- 批次保留提交时的名称与别名。旧批次没有快照，读取报表时用当前规则重新识别。
ALTER TABLE geo.run ADD COLUMN profiles jsonb
    CHECK (jsonb_typeof(profiles) = 'array' AND jsonb_array_length(profiles) = cardinality(names));

CREATE OR REPLACE VIEW geo.samples AS
SELECT CASE WHEN demo THEN 'demo' ELSE 'legacy' END AS owner,
       brand, day, platform, question, answer, mentions, citations, NULL::uuid AS run_id,
       0 AS question_index, '[]'::jsonb AS sources, NULL::text[] AS monitored_names,
       NULL::jsonb AS monitored_profiles
FROM geo.answer
UNION ALL
SELECT r.owner, r.names[1], (r.created_at AT TIME ZONE 'Asia/Shanghai')::date,
       s.platform, r.questions[s.question_index+1], s.payload->>'answer', s.mentions,
       ARRAY(SELECT link->>'url' FROM jsonb_array_elements(s.payload->'citations') link),
       r.id, s.question_index, s.payload->'sources', r.names, r.profiles
FROM geo.result s JOIN geo.run r ON s.run_id=r.id
WHERE s.payload->>'answer_status'='completed' AND s.payload->>'search_status'='verified'
      AND btrim(s.payload->>'answer')<>'';
