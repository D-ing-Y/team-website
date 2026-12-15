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
- 新增脚本如 `database/migrations/002_add_index.sql`。使用 UTF-8 和 LF，编号从 001 连续递增。脚本内只写可放在事务里的 SQL。变更后重建 migrate 镜像，部署步骤见 [Docker 手册](DOCKER.md)。
- 已合并或已在共享环境执行的迁移保持原样，修复用新迁移。若并行开发导致编号重复，只给本分支未合并且未在共享环境执行的新脚本顺延编号，检查执行顺序后用新的隔离卷复测。保留原卷和迁移历史。
- `SEED_DEMO=true` 时，种子脚本只在 /admissions 路径不存在时创建虚构管理员、页面、草稿，调用 `content.publish_revision` 发布。重复运行会保留已有页面，包括被下架的页面。改为 false 会停止后续填充，已写入的数据仍保留。
- 公开连接池使用 `website_reader`，只读 `web.servable_page` 和 `web.servable_media`。通用页面接口只输出纯文本段落。首页专用接口按字段白名单返回，图片请求重新验证当前版本与有效授权。
- 配置编辑连接后，迁移程序复用或创建 `website_editor`，登记 `site:editor`。该角色可新建页面、稿件与素材引用，更新发布字段和撤回时间。仅主管理员可通过后台邀请新成员，插入 `core.member` 的身份标识与显示名。为支持行锁保留显示名列的更新权限。后台无法改写成员的 `active` 标志，也没有建表或删除业务记录的授权。
- 登录密码的加盐散列值、邀请摘要和停用状态在单实例的 `site_accounts` 私有卷中。登录和写入均核对成员的 `active`。数据库禁用优先于后台邀请。备份和恢复时须保留账号、图片、数据库三者的对应关系。
- 首页标题存园名，正文的 `blocks` 包含站点设置、主图与园徽位置、问答。实际照片用顶层 `source_id` 与 `content.revision_source` 对应，复用素材只记录一次。简章仍用纯文本段落。草稿与发布都核对最新版本和上线版本，发布调用 `content.publish_revision`，不改写旧稿。图片文件保存在独立卷，参阅[管理端交接](admin.md)。

## 检查迁移和数据

在 Compose 项目目录运行。服务器按权限在 docker 前加 sudo。

```bash
docker compose exec database psql -U postgres -d kindergarten -c 'TABLE public.schema_migrations;'
docker compose exec database psql -U postgres -d kindergarten -c 'SELECT path, title, published_at FROM web.servable_page;'
docker compose exec database psql -U postgres -d kindergarten -c "SELECT has_table_privilege('website_reader','web.servable_page','SELECT'), has_table_privilege('website_reader','content.revision','SELECT');"
```

最后两列应为 t 和 f。空库安装后，每个迁移脚本应有一条历史记录，启用演示时应有一条公开招生简章。变更数据库后在隔离环境复测空库安装、已有卷升级、二次执行、已下架页面和权限边界。备份与恢复步骤见 Docker 手册。
