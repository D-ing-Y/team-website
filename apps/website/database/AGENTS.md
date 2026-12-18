# 数据库开发

- 迁移只新增 `database/migrations/NNN_name.sql`，三位连续编号，名称用小写英文和下划线。已合并或已在共享环境执行的文件保持原样。
- `backend/scripts/migrate.mjs` 统一管理事务。脚本只写可在事务内执行的 SQL，省略 `BEGIN` 和 `COMMIT`。
- 公开页面只读 `web.servable_page`，发布使用 `content.publish_revision`。素材须校验授权和撤回状态。
- 按[数据库说明](../../../docs/database.md)在隔离环境验证升级、重复执行、已下架页面和只读权限。共享环境变更前先验证备份。
