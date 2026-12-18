-- Keep existing accounts, payloads and metering. One item per question and platform.
ALTER TABLE detection_runs
  DROP CONSTRAINT detection_runs_total_check,
  ADD CONSTRAINT detection_runs_total_check CHECK (total BETWEEN 1 AND 60);

ALTER TABLE detection_items
  DROP CONSTRAINT detection_items_platform_check,
  ADD CONSTRAINT detection_items_platform_check
    CHECK (platform IN ('deepseek','doubao','qwen','yuanbao','kimi','wenxin'));
