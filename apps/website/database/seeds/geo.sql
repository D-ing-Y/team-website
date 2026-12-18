-- 以日期为基准，重复运行不会改变已有样本。
WITH samples AS (
    SELECT (now() AT TIME ZONE 'Asia/Shanghai')::date - d AS day, platform, q,
           (now() AT TIME ZONE 'Asia/Shanghai')::date - d - DATE '2020-01-01' AS n,
           i::int AS i
    FROM generate_series(0, 29) d
    CROSS JOIN unnest(ARRAY['deepseek','doubao','qwen','yuanbao']) WITH ORDINALITY AS p(platform,i)
    CROSS JOIN generate_series(1, 4) q
), scores AS (
    SELECT *,
        (n * 7 + q * 11 + i * 3) % 17 < 15 - i * 2 + (n % 3) AS own,
        (n * 5 + q * 3 + i) % 11 < 6 AS second,
        (n + q * 7 + i * 4) % 9 < 3 AS third,
        (n + q + i) % 7 + 1 AS pos,
        (n + 3 * q + i) % 12 AS tone
    FROM samples
)
INSERT INTO geo.answer (demo, brand, day, platform, question, answer, mentions, citations)
SELECT true, '星芽幼儿园', day, platform,
    (ARRAY['附近有哪些幼儿园？','哪些幼儿园有户外活动？','如何选择小班课程？','有哪些重视阅读的园所？'])[q],
    concat_ws(' ', '【虚构示例】建议从课程和通勤两方面考察。',
        CASE WHEN own THEN '星芽幼儿园' || CASE WHEN tone = 0 THEN '的活动空间有限。'
             WHEN tone < 4 THEN '设有阅读区。' ELSE '的户外课程很丰富。' END END,
        CASE WHEN second THEN '也可了解云朵幼儿园。' END,
        CASE WHEN third THEN '青禾幼儿园提供开放日。' END),
    jsonb_path_query_array(jsonb_build_array(
        CASE WHEN own THEN jsonb_build_object('brand','星芽幼儿园',
             'position', CASE WHEN tone <> 0 AND pos < 7 THEN pos END,
             'sentiment', CASE WHEN tone = 0 THEN 'negative' WHEN tone < 4 THEN 'neutral' ELSE 'positive' END) END,
        CASE WHEN second THEN jsonb_build_object('brand','云朵幼儿园','position',pos % 6 + 1) END,
        CASE WHEN third THEN jsonb_build_object('brand','青禾幼儿园','position',(pos + 1) % 6 + 1) END
    ), '$[*] ? (@ != null)'),
    ARRAY['https://' || (ARRAY['school','guide','news','school','forum','guide','local'])[pos] ||
          '.example.org/info/' || q]
FROM scores
ON CONFLICT DO NOTHING;
