CREATE SCHEMA geo;

-- 一次成功回答是所有比例的基本单位。使用北京时间的业务日期。
CREATE TABLE geo.answer (
    demo boolean NOT NULL DEFAULT false,
    brand text NOT NULL CHECK (length(brand) BETWEEN 1 AND 100),
    day date NOT NULL,
    platform text NOT NULL CHECK (platform IN ('deepseek','doubao','qwen','yuanbao')),
    question text NOT NULL CHECK (length(question) BETWEEN 1 AND 400),
    answer text NOT NULL CHECK (btrim(answer) <> ''),
    mentions jsonb NOT NULL CHECK (jsonb_typeof(mentions) = 'array'),
    citations text[] NOT NULL,
    PRIMARY KEY (demo, brand, day, platform, question)
);

-- 单独授权采集任务。仅允许追加真实样本。
CREATE VIEW geo.collection AS
SELECT brand, day, platform, question, answer, mentions, citations
FROM geo.answer WHERE NOT demo WITH CHECK OPTION;
