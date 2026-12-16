# 单园官网数据库

使用 PostgreSQL 17。Compose 内的 `database:5432/kindergarten` 由官方 PostgreSQL 镜像初始化，数据写入项目专属的 `postgres_data` 卷。测试站与各个人开发环境使用独立数据库。

| 表 | 用途 |
| --- | --- |
| core.member | 外部登录身份与本站管理员身份的对应关系 |
| web.page | 站内路径、层级和当前上线版本指针 |
| content.revision | 标题、正文 JSON、编辑者和首次发布时间 |
| evidence.source | 素材对象键、授权有效期、撤回记录 |
| content.revision_source | 一版内容与引用素材的对应关系 |

首期沿用单园五表建表脚本。平台版会创建同名对象，切换到多园区时需要另做数据迁移设计。业务表以外还有 `public.schema_migrations`，记录脚本名、SHA-256 与执行时间。

## 运行与升级

- `database` 通过 TCP 健康检查后，`migrate` 用管理员连接，在同一个事务中获取 advisory lock、核对历史、按文件名执行新迁移并配置只读角色。事务失败会回滚，排除错误后重跑。启动日志只记录迁移文件名和结果。
- 新增脚本如 `database/migrations/004_add_index.sql`。使用 UTF-8 和 LF，编号从 001 连续递增。脚本内只写可放在事务里的 SQL。变更后重建 migrate 镜像，部署步骤见 [Docker 手册](DOCKER.md)。
- 已合并或已在共享环境执行的迁移保持原样，修复用新迁移。若并行开发导致编号重复，只给本分支未合并且未在共享环境执行的新脚本顺延编号，检查执行顺序后用新的隔离卷复测。保留原卷和迁移历史。
- `SEED_DEMO=true` 时，种子脚本只在 /admissions 路径不存在时创建虚构管理员、页面、草稿，调用 `content.publish_revision` 发布。重复运行会保留已有页面，包括被下架的页面。改为 false 会停止后续填充，已写入的数据仍保留。
- `backend` 以 `website_reader` 登录，只获得 web 模式的 USAGE 和 `web.servable_page` 的 SELECT。公开读取范围取决于当前发布指针。API 进一步限制为纯文本段落。将来提供素材时需使用 `web.servable_media` 的有效授权检查，并隔离私有对象。
- 只读 API 不提供人员登录、编辑、上传、审核或发布操作。涉及写入的管理端功能需要单独的授权角色与会话校验。

## GEO 监测数据

002_geo_answers.sql 的 geo.answer 保留演示及旧版数据。003_geo_runs.sql 增加 geo.run 和 geo.result。批次归属使用内部园所与用户 ID，保留请求编号、联问实例指纹、上游编号、问题与平台顺序、品牌快照和进度。结果以批次、题号和平台作为主键。迁移不改写旧历史。

- website_reader 无 geo 模式权限。backend 的 geo_reader 只能查询 geo.samples、geo.history、geo.history_item 视图，应用按账号过滤。其独立密码由 APP_DB_PASSWORD 以 HMAC-SHA256 和固定消息 geo-reader/v1 派生。轮换业务密码时也要在受控环境同步更新该角色。
- migrate 配置 GEO_DB_PASSWORD 时建立或复用 geo_collector，撤销旧版 geo.collection 插入授权，允许查询、插入、更新 geo.run，查询、插入、删除 geo.result。同步事务仅删除待登录占位。账号密码轮换见 Docker 手册。
- geo.samples 保留历史范围并只合并完成且验证联网的非空回答。其他结果仍保存在个人批次中。字段与去重规则见[数据总览](geo-dashboard.md)。

## 检查迁移和数据

在 Compose 项目目录运行。服务器按权限在 docker 前加 sudo。

```bash
docker compose exec database psql -U postgres -d kindergarten -c 'TABLE public.schema_migrations;'
docker compose exec database psql -U postgres -d kindergarten -c 'SELECT path, title, published_at FROM web.servable_page;'
docker compose exec database psql -U postgres -d kindergarten -c "SELECT has_table_privilege('website_reader','web.servable_page','SELECT'), has_table_privilege('website_reader','content.revision','SELECT');"
```

最后两列应为 t 和 f。空库安装后，每个迁移脚本应有一条历史记录，启用演示时应有一条公开招生简章。变更数据库后在隔离环境复测空库安装、已有卷升级、二次执行、已下架页面和权限边界。备份与恢复步骤见 Docker 手册。
