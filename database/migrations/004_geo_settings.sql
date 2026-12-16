-- 客户归属使用独立前缀，旧工作区和演示数据不参与本园的检测。
CREATE TABLE geo.settings (
    owner text PRIMARY KEY CHECK (owner ~ '^customer:[A-Za-z0-9_-]{1,96}$'),
    questions text[] NOT NULL CHECK (cardinality(questions) <= 10),
    platforms text[] NOT NULL CHECK (cardinality(platforms) <= 4 AND
      platforms <@ ARRAY['deepseek', 'doubao', 'qwen', 'yuanbao']::text[]),
    version integer NOT NULL DEFAULT 1 CHECK (version > 0),
    updated_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE geo.run ADD COLUMN acknowledged_at timestamptz;

-- 提交结果未知时仍占用客户的在途名额，仅按请求编号查询，避免重复计费。
CREATE UNIQUE INDEX geo_customer_pending ON geo.run(owner)
    WHERE owner LIKE 'customer:%' AND status IN ('submitting','running','uncertain');
CREATE INDEX geo_pending_ack ON geo.run(owner, updated_at)
    WHERE status = 'completed' AND acknowledged_at IS NULL;
