# 官网与工作台数据库开发

- 本目录只维护园方库。表结构只通过官网的 `migrate` 服务变更。独立检测站使用[单独的迁移目录](../../geo-server/database/migrations/)、迁移服务和数据卷。
- 只新增 `apps/website/database/migrations/NNN_name.sql`，三位连续编号，名称限小写英文字母、数字和下划线。已合并或已在共享环境执行的文件保持原样。[迁移程序](../backend/scripts/migrate.mjs)核对历史摘要并统一管理事务，脚本只写事务内可执行的 SQL，省略 `BEGIN` 和 `COMMIT`。
- `website_reader` 只读 `web.servable_page` 和 `web.servable_media`。隐藏版本仍可能出现在视图中，公开接口须过滤隐藏栏目并检查素材授权、过期和撤回状态。编辑使用 `website_editor`，发布调用 `content.publish_revision`。
- GEO 查询用 `geo_reader` 并按客户过滤。仅工作台的 collector 使用 `geo_collector` 写入设置、任务和结果。官网演示数据与 GEO 测试样本分开。
- 007 起 `geo.brand_settings.profiles` 保存客户当前名称和别名，`geo.run.profiles` 保存派发前快照。两列允许旧记录为空，升级时不为历史批次补写当前名单。
- 按[数据库说明](../../../docs/database.md)在隔离卷验证空库安装、已有库升级、重复执行、已下架页面和角色权限。涉及 GEO 时检查历史保留和样本隔离。共享环境变更前先验证备份。
