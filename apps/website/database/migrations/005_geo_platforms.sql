-- 扩展客户设置和批次约束。旧的 geo.answer 仅用于历史及演示，保留原约束。
ALTER TABLE geo.settings
    DROP CONSTRAINT settings_platforms_check,
    ADD CONSTRAINT settings_platforms_check CHECK (
        cardinality(platforms) <= 6 AND
        platforms <@ ARRAY['deepseek', 'doubao', 'qwen', 'yuanbao', 'kimi', 'wenxin']::text[]
    );

ALTER TABLE geo.run
    DROP CONSTRAINT run_platforms_check,
    ADD CONSTRAINT run_platforms_check CHECK (cardinality(platforms) BETWEEN 1 AND 6);

ALTER TABLE geo.result
    DROP CONSTRAINT result_platform_check,
    ADD CONSTRAINT result_platform_check CHECK (
        platform IN ('deepseek', 'doubao', 'qwen', 'yuanbao', 'kimi', 'wenxin')
    );
