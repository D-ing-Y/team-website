# 官网与工作台

官网工作台 `/admin/` 和 GEO 工作台 `/admin/dashboard` 共用本园唯一的信息科主管理员账号和登录会话。登录页和工作台左上角均可切换，绿色园舍代表官网，蓝色雷达代表 GEO。原编辑账号已无权访问两个工作台。见[页面结构与编辑入口](../../docs/workbench-map.md)。

GEO 菜单包括数据总览 `/admin/dashboard`、[提及率](../../docs/geo-dashboard.md#提及率) `/admin/mentions`、[品牌对比](../../docs/geo-dashboard.md#品牌对比) `/admin/brands`、[情感分析](../../docs/geo-dashboard.md#情感分析) `/admin/sentiment`、[引用分析](../../docs/geo-dashboard.md#引用分析) `/admin/citations`、GEO 管理 `/admin/geo` 和发布检查 `/admin/publication`。首次设置见[账号交接](../../docs/admin.md)。

这里包含园方服务、数据库迁移和网关。只有工作台后台的 collector 进程连接 GEO 检测站。园方用户只需使用网站。

[定时检测](../../docs/DOCKER.md#定时检测)默认关闭。仅在负责采集的园方服务器启用 `GEO_DAILY_DETECTION=true`。启用后，`collector` 每天北京时间 09:00 和 21:00 自动读取「GEO 管理」中已保存的问题和所选可用平台。无需保持工作台页面打开。

[内容优化](../../docs/geo-writer.md)在 `/admin/geo?tab=writer`。仅在需要生成时叠加 `compose.writer.yaml`，由园方后端单独调用模型。未启用也可维护已保存的稿件。

- 新副本在仓库根目录运行 `bash scripts/init-env.sh`。已有配置先读[升级说明](../../docs/geo-repository.md#从旧目录升级本地副本)。
- 在本目录的 `.env` 填入自己的 `GEO_CUSTOMER_ID` 和 `GEO_API_KEY` 即可[连接云端 GEO](../../docs/DOCKER.md#连接云端-geo)。两项留空时只启动官网和内容后台。两种方式都在本目录运行 `docker compose up -d --build`。
- 交付园方时，在仓库根目录执行 `node scripts/pack-services.mjs customer ../release/customer v1`。部署人员按[客户包说明](../../docs/geo-release.md)配置客户凭证和连接地址。
- `frontend/`、`admin/`、`backend/` 分别通过 `npm ci` 安装。工作台接口见 [OpenAPI](../../docs/openapi.yaml)。本地两套系统的联调使用[根目录脚本](../../README.md)。
