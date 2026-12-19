# 官网与工作台

`/admin/` 沿用官网后台。数据总览 `/admin/dashboard`、[提及率](../../docs/geo-dashboard.md#提及率) `/admin/mentions`、[品牌对比](../../docs/geo-dashboard.md#品牌对比) `/admin/brands` 和 GEO管理 `/admin/geo` 仅供主管理员登录后使用。首次设置见[账号交接](../../docs/admin.md)。

这里包含园方服务、数据库迁移和网关。只有工作台后台的 collector 进程连接 GEO 检测站。园方用户只需使用网站。

[内容优化](../../docs/geo-writer.md)在 `/admin/geo?tab=writer`。仅在需要生成时叠加 `compose.writer.yaml`，由园方后端单独调用模型。未启用也可维护已保存的稿件。

- 新副本在仓库根目录运行 `bash scripts/init-env.sh`。已有配置先读[升级说明](../../docs/geo-repository.md#从旧目录升级本地副本)。
- 在本目录的 `.env` 填入自己的 `GEO_CUSTOMER_ID` 和 `GEO_API_KEY` 即可[连接云端 GEO](../../docs/DOCKER.md#连接云端-geo)。两项留空时只启动官网和内容后台。两种方式都在本目录运行 `docker compose up -d --build`。
- 交付园方时，在仓库根目录执行 `node scripts/pack-services.mjs customer ../release/customer v1`。部署人员按[客户包说明](../../docs/geo-release.md)配置客户凭证和连接地址。
- `frontend/`、`admin/`、`backend/` 分别通过 `npm ci` 安装。工作台接口见 [OpenAPI](../../docs/openapi.yaml)。本地两套系统的联调使用[根目录脚本](../../README.md)。
