# 官网工作台和 GEO 检测数据库

两套服务各自使用 PostgreSQL 17，通过各自的 `migrate` 服务执行递增迁移。两边都不对主机开放数据库端口。

## 官网工作台

工作台 Compose 内的 `database:5432/kindergarten` 由官方 PostgreSQL 镜像初始化，数据写入项目专属的 `postgres_data` 卷。测试站与各个人开发环境使用独立数据库。

| 表 | 用途 |
| --- | --- |
| core.member | 外部登录身份与本站管理员身份的对应关系 |
| web.page | 站内路径、层级和当前上线版本指针 |
| content.revision | 标题、正文 JSON、编辑者和首次发布时间 |
| evidence.source | 素材对象键、授权有效期、撤回记录 |
| content.revision_source | 一版内容与引用素材的对应关系 |

官网公开内容沿用上述五表。业务表以外还有 `public.schema_migrations`，记录脚本名、SHA-256 与执行时间。

## 运行与升级

- `database` 通过 TCP 健康检查后，`migrate` 用管理员连接，在同一个事务中获取 advisory lock、核对历史、按文件名执行新迁移并配置只读角色。事务失败会回滚，排除错误后重跑。启动日志只记录迁移文件名和结果。
- 新增脚本如 `apps/website/database/migrations/005_add_index.sql`。使用 UTF-8 和 LF，编号从 001 连续递增。脚本内只写可放在事务里的 SQL。变更后重建 migrate 镜像，部署步骤见 [Docker 手册](DOCKER.md)。
- 已合并或已在共享环境执行的迁移保持原样，修复用新迁移。若并行开发导致编号重复，只给本分支未合并且未在共享环境执行的新脚本顺延编号，检查执行顺序后用新的隔离卷复测。保留原卷和迁移历史。
- `SEED_DEMO=true` 时，种子脚本只在 /admissions 路径不存在时创建虚构管理员、页面、草稿，调用 `content.publish_revision` 发布。重复运行会保留已有页面，包括被下架的页面。改为 false 会停止后续填充，已写入的数据仍保留。
- `backend` 以 `website_reader` 登录，只获得 web 模式的 USAGE 和 `web.servable_page` 的 SELECT。公开读取范围取决于当前发布指针。API 进一步限制为纯文本段落。将来提供素材时需使用 `web.servable_media` 的有效授权检查，并隔离私有对象。
- 只读 API 不提供人员登录、编辑、上传、审核或发布操作。涉及写入的管理端功能需要单独的授权角色与会话校验。

## 工作台 GEO 数据

| 迁移 | 数据与用途 |
| --- | --- |
| `002_geo_answers.sql` | 保留 `geo.answer` 的演示及历史样本。两类样本均不进入正常客户统计。 |
| `003_geo_runs.sql` | `geo.run` 保存请求编号、上游实例、问题与平台顺序、品牌快照和进度。`geo.result` 按本地批次、题号、平台保存结果。 |
| `004_geo_settings.sql` | 新增 `geo.settings` 记录共享设置、版本号和更新时间。`geo.run` 增加接收确认时间和索引，使待确认批次占用本园的在途名额。 |
| `005_geo_platforms.sql` | 放宽 `geo.settings`、`geo.run` 和 `geo.result` 的约束以支持 Kimi、百度文心及 10 题 × 6 平台。旧四平台设置、历史及演示数据保持原样。 |

工作台按服务端 `GEO_CUSTOMER_ID` 构造 `customer:<UUID>` 作为归属，同一客户的员工共享设置和数据。旧个人批次保留原归属，迁移不合并历史。没有保存过设置时，GET 返回空数组、版本 0 和空时间。PUT 以当前版本为条件更新，他人已先保存时返回 409。

- `website_reader` 无 `geo` 模式权限。`geo_reader` 只能读取 `geo.settings`、`geo.samples`、`geo.history` 和 `geo.history_item`，查询始终按客户过滤。该角色密码由 `APP_DB_PASSWORD` 以 HMAC-SHA256 和固定消息 `geo-reader/v1` 派生。轮换业务密码时需同步更新该角色。
- 配置 `GEO_DB_PASSWORD` 后，迁移程序创建或复用 `geo_collector`，允许其读取、插入和更新设置与任务，读取、插入和删除检测结果。同步事务只删除暂停占位，保留已完成结果。
- `geo.samples` 仅将完成、正文非空且联网已验证的新回答纳入统计。其他结果保存在批次详情中。重复问题按序号区分。完整批次入库后 collector 向独立站确认接收，成功后在 `geo.run.acknowledged_at` 记录时间。

## 独立 GEO 检测数据库

独立站使用 `storage:5432/detector` 和具名卷 `detector_data`。从 `apps/geo-server/database/migrations/001_detection.sql` 建表，`002_windows_platforms.sql` 扩展到六个平台。独立站 `migrate` 校验历史摘要并在事务中升级，创建受限角色，核对客户 ID 与凭证摘要，保留已有客户和计次记录。

| 表 | 持久化内容 |
| --- | --- |
| `customers` | 客户 UUID、名称、启用状态 |
| `service_credentials` | 客户绑定的服务凭证摘要、创建及撤销时间 |
| `detection_runs` | 客户与请求编号、请求指纹、平台、进度和接收确认状态 |
| `detection_items` | 每道题在各平台上的完成情况、有效性、异常类别 |
| `usage_records` | 有效检测次数，按客户、请求编号、题号、平台唯一 |
| `result_payloads` | 临时问题和回答原文，含引用及候选来源 |

`detection_reader` 只查询上述六张表。`detection_writer` 维护任务和结果，只可读取或插入计次记录，只有临时原文表允许删除。有效结果与计次记录在同一事务内保存。客户 ID 变化会改变归属，服务凭证轮换应保留客户 ID。独立站迁移发现新摘要时撤销该客户的旧凭证，拒绝复用已撤销或属于另一客户的摘要。

工作台确认入库后，独立站删除对应的 `result_payloads`，其余任务和计次数据长期保留。未确认原文自任务结束起保留 7 天。平台密钥保存在独立加密卷，浏览器登录态保存在各自的登录卷。数据库备份不包含这些卷。详见[操作说明](geo-dashboard.md)。

## 检查迁移和数据

在 Compose 项目目录运行。服务器按权限在 docker 前加 sudo。

```bash
docker compose --project-directory apps/website --env-file apps/website/.env exec database psql -U postgres -d kindergarten -c 'TABLE public.schema_migrations;'
docker compose --project-directory apps/website --env-file apps/website/.env exec database psql -U postgres -d kindergarten -c 'SELECT path, title, published_at FROM web.servable_page;'
docker compose --project-directory apps/website --env-file apps/website/.env exec database psql -U postgres -d kindergarten -c "SELECT has_table_privilege('website_reader','web.servable_page','SELECT'), has_table_privilege('website_reader','content.revision','SELECT');"
```

最后两列应为 t 和 f。空库安装后，每个迁移脚本应有一条历史记录，启用演示时应有一条公开招生简章。变更数据库后在隔离环境复测空库安装、已有卷升级、二次执行、已下架页面和权限边界。备份与恢复步骤见 Docker 手册。

以下只读检查适用于完成 GEO 联调初始化后的本机环境。授权检查的结果依次为 `t` 和 `f`。

```bash
docker compose --project-directory apps/website --env-file apps/website/.env -f apps/website/compose.yaml -f apps/website/compose.geo.yaml exec -T database psql -U postgres -d kindergarten \
  -c "SELECT has_table_privilege('geo_reader','geo.settings','SELECT'), has_table_privilege('geo_reader','geo.settings','UPDATE');"
(cd apps/geo-server && docker compose -p yqt-lianwen -f compose.yaml -f compose.integration.yaml exec -T storage \
  psql -U postgres -d detector -c 'TABLE public.schema_migrations;' \
  -c "SELECT has_table_privilege('detection_reader','usage_records','SELECT'), has_table_privilege('detection_reader','usage_records','INSERT');")
```

升级验收使用独立项目和虚构数据。分别验证工作台空库、从 003、004 升级到 005、独立站空库安装与两套迁移重跑。检查旧历史保留、演示隔离、重复请求幂等、有效次数、确认后原文清理和角色边界。禁止在现有业务卷上重放测试。
