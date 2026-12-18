# 官网与工作台

`/admin/` 沿用官网后台，独立的 `/admin/dashboard` 和 `/admin/geo` 仅供主管理员登录后使用。首次设置见[账号交接](../../docs/admin.md)。

这里包含园方服务、数据库迁移和网关。只有工作台后台的 collector 进程连接 GEO 检测站。园方用户只需使用网站。

[内容优化](../../docs/geo-writer.md)在 `/admin/geo?tab=writer`。仅在需要生成时叠加 `compose.writer.yaml`，由园方后端单独调用模型。未启用也可维护已保存的稿件。

- 开发时从仓库根目录运行 `bash scripts/init-env.sh`，在本目录运行 `docker compose up -d --build` 即可单独启动官网和内容后台。已有配置先读[升级说明](../../docs/geo-repository.md#从旧目录升级本地副本)。
- 连接独立检测站时，在仓库根目录执行 `node scripts/pack-services.mjs customer ../release/customer v1`。部署人员按[客户包说明](../../docs/geo-release.md)配置客户凭证和连接地址。
- `frontend/`、`admin/`、`backend/` 分别通过 `npm ci` 安装。工作台接口见 [OpenAPI](../../docs/openapi.yaml)。本地两套系统的联调使用[根目录脚本](../../README.md)。
