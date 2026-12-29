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

### 课堂记录使用独立的私有表

| 表 | 用途 |
| --- | --- |
| education.teacher、education.child | 教师和幼儿的姓名、班级，幼儿另有可选称呼。同名人员按编号区分 |
| education.teaching | 教师与幼儿的多对多带班关系。解除时保留原关联并停用 |
| education.lesson | 课堂主题、日期、教师、片段文本、归档状态、版本号及独立的展示副本 |
| education.observation | 每堂课每名幼儿一篇观察。两组外键要求课堂教师和带班教师一致 |

成长档案按幼儿查询已归档且核对过的观察，不再复制一份档案表。后端会核验当前带班关系、片段确认情况和版本号。一次修改在同一事务内替换该课的观察明细。旧课修改保存后仅保留最新内部内容，公开展示沿用原有版本历史。园方应将含有课稿的备份按私有资料保管。

## 第一阶段需要加什么

**新增 6 个可维护的页面路径，扩展已有招生简章。新增表、列、外键和迁移均为 0。** 第一次保存栏目时才写入页面记录和第一版内容。每个栏目独立发布，班级、照片和作息只作图文展示。当前无需查询某一名教师的排课、扣减名额或保存家庭资料。

```mermaid
flowchart LR
  member["core.member<br/>编辑或发布人员"] -->|撰写或发布多版| rev["content.revision<br/>一版完整图文"]
  page["web.page<br/>每个路径一条"] -->|拥有多版| rev
  page -.->|只指向本页一版，也可为空| rev
  rev -->|每版多项| ref["content.revision_source<br/>版本与素材编号去重"]
  media["evidence.source<br/>图片、授权期限及撤回状态"] -->|一图可供多版使用| ref
```

| 一处维护 | 页面与保存内容 | 复用范围 |
| --- | --- | --- |
| 首页 | `/` 保留园名、园徽、主图、导航、问答和页脚 | 全站共用页头和页脚 |
| 园所介绍、班级与课程 | `/about` 保存园所档案与教育理念，`/programs` 保存班型、年龄、课程和教学方法 | 首页读取简介、主色、班型及领域举例 |
| 师资、环境和一日生活 | `/team`、`/campus`、`/day` 各存一份公开介绍 | 首页引用各栏简介和作息，详情显示相应图文 |
| 招生简章 | `/admissions` 保留原段落，同版可附当年条件、材料、步骤、费用和报名渠道 | 有原文取前两段，无原文取前两项招生安排。班型的日常适龄说明与当年报名条件分别核实 |
| 联系与参观 | `/visit` 按校区排列地址、招生电话及预约途径 | 第一条校区记录提供全站地址和电话。录入多个地址不改变单园权限 |

### 版本、素材和读取边界

- `content.revision.body` 是数据库内的结构化文本。原有 `paragraph` 段落继续可读。`guide` 保存展示和演示开关，`entry` 按顺序保存分组、字段、图片说明及顶层 `source_id`。有图时沿用图片外键关联，同一版引用同图多次只写一条关联。网页和工作台共用[字段定义](../apps/website/backend/src/guide.ts)，增添展示字段时优先增加可选项，保留旧键和旧稿读取测试。
- 先锁定目标页，再核对用户打开时的最新版本和上线版本，任一变化都返回 409。新版本及图片关联在同一事务内写入，发布仍走 `content.publish_revision`。首次发布后版本不可改，恢复旧稿会生成新版本。旧工作台省略已保存的招生分组时拒绝覆盖。资料栏目有未知稿件格式时，暂停该栏编辑，保留原数据。
- **隐藏是官网展示设置。** 发布关闭展示的版本后，官网、`/api/guide`、通用页面接口和仅被该栏引用的图片均不可见。内部 `web.servable_page` 仍包含当前发布的隐藏版本。面向公众的助手只读[公开接口](openapi.yaml)，不要授予数据库连接或工作台账号。图片还需通过当次授权校验。退出展示的资料如需停止全站用图，应撤回图片授权。
- 演示环境可为尚无公开版本的六个栏目提供内置样例，原始演示简章会补充示例分组。示例不自动写入版本表。准备正式发布时关闭 `SEED_DEMO`，逐页换掉已保存的示例，复核页头标记、页脚、问答和授权。助手使用资料前需排除演示页、未核实及过期信息，保留栏目链接、适用学年和更新时间。

### 后续何时拆表

下面都是出现相应业务后再实施的建议。本次没有创建这些表。

| 出现的实际需求 | 最小追加与约束 |
| --- | --- |
| 增加园所新闻、课程文章或新展示字段 | 继续用页面、版本和素材。用原有 `parent_id`、`nav_order`、`listing` 和 `article` 组织栏目页与文章。列表可按需分页，优先解决读取量 |
| 同一校区、班型频繁跨页引用，改一次要同时更新或需要筛选 | 先提取校区表，班型需要跨页复用时再建班型表，班型关联校区。使用稳定编号和校区内唯一编码。正式发布保留当时的文案快照，改基础资料不改历史简章 |
| 教师与班级需要按学年查分工 | 教师表独立保存获准公开的资料。每位教师可带多个班时，加任教关系表，关联教师、班级、学期和岗位，组合唯一。后台登录成员与教师档案分开 |
| 需要按批次统计招生、真正预约或限制名额 | 先有招生批次或参观场次，再按需建申请或预约表并引用对应批次或场次。限制时间顺序和非负容量，事务内锁定场次、核对余量并防重复提交。联系方式单独限权并设置保留期限，严禁写入公开页面和图片库 |
| 助手开始自动起草、人工审核或向多个平台推送 | 先走现有草稿流程。确需异步执行与重试时，任务表引用明确的版本编号，以版本、渠道和操作唯一标识一次推送。执行前再次核对当前发布版本、可见性和授权，记录审核人和结果，避免重复发文 |

拆表前先确定同一数据的唯一维护位置。先用新增迁移建结构，在隔离副本按稳定编号映射和补录，人工核对重名、缺失关系、历史版本及授权。核对通过后切换写入入口，再切换读取，保留回退路径。禁止长期同时维护两份可独立修改的班级或联系资料。

## 运行与升级

- `database` 通过 TCP 健康检查后，`migrate` 用管理员连接，在同一个事务中获取 advisory lock、核对历史、按文件名执行新迁移并配置只读角色。事务失败会回滚，排除错误后重跑。启动日志只记录迁移文件名和结果。
- 新增脚本如 `apps/website/database/migrations/006_add_index.sql`。使用 UTF-8 和 LF，编号从 001 连续递增。脚本内只写可放在事务里的 SQL。变更后重建 migrate 镜像，部署步骤见 [Docker 手册](DOCKER.md)。
- 已合并或已在共享环境执行的迁移保持原样，修复用新迁移。若并行开发导致编号重复，只给本分支未合并且未在共享环境执行的新脚本顺延编号，检查执行顺序后用新的隔离卷复测。保留原卷和迁移历史。
- `SEED_DEMO=true` 时，种子脚本只在 /admissions 路径不存在时创建虚构管理员、页面、草稿，调用 `content.publish_revision` 发布。重复运行会保留已有页面，包括被下架的页面。改为 false 会停止后续填充，已写入的数据仍保留。
- 官网演示不会写入 `geo.answer`。仅隔离验收用的 `scripts/geo-check.compose.yaml` 向 site-migrate 传入 `GEO_SEED_DEMO=true` 以测试旧样本兼容性。客户部署不传此参数。
- 公开连接池使用 `website_reader`，只读 `web.servable_page` 和 `web.servable_media`。通用页面接口只输出纯文本段落。首页专用接口按字段白名单返回，图片请求重新验证当前版本与有效授权。
- 配置编辑连接后，迁移程序复用或创建 `website_editor`，登记 `site:editor`。该角色可新建页面、稿件与素材引用，更新发布字段和撤回时间。两个工作台均只接受 `site:editor` 对应的主管理员。保留历史编辑在 `core.member` 中的身份及稿件关联，已关闭创建和重邀编辑账号的入口。为支持行锁保留显示名列的更新权限。后台无法改写成员的 `active` 标志，也没有建表权限。只有该编辑角色获得课堂表的读写权，删除权限仅授予 `education.observation` 以便替换该课明细。官网读者、GEO 查询和同步角色均无课堂表访问权。
- 登录密码的加盐散列值、邀请摘要和停用状态在单实例的 `site_accounts` 私有卷中。登录和写入均核对成员的 `active`。数据库停用的成员无法登录。备份和恢复时须保留账号、图片、数据库三者的对应关系。
- 图片文件保存在独立卷，参阅[管理端交接](admin.md)。工作台按页载入最近 20 版，更早的稿件仍保留在数据库。

## 工作台 GEO 数据

| 迁移 | 数据与用途 |
| --- | --- |
| `002_geo_answers.sql` | 保留 `geo.answer` 的演示及历史样本。两类样本均不进入正常客户统计。 |
| `003_geo_runs.sql` | `geo.run` 保存请求编号、上游实例、问题与平台顺序、品牌快照和进度。`geo.result` 按本地批次、题号、平台保存结果。 |
| `004_geo_settings.sql` | 新增 `geo.settings` 记录共享设置、版本号和更新时间。`geo.run` 增加接收确认时间和索引，使待确认批次占用本园的在途名额。 |
| `005_geo_platforms.sql` | 放宽 `geo.settings`、`geo.run` 和 `geo.result` 的约束以支持 Kimi、百度文心及 10 题 × 6 平台。旧四平台设置、历史及演示数据保持原样。 |
| `006_brand_settings.sql` | 新增 `geo.brand_settings`，按客户保存最多 10 个对比品牌及独立版本。有效样本视图增加原批次名单，用于判断是否需要按当前名单重新识别，原文及原始标注保持不变。 |
| `007_brand_profiles.sql` | `geo.brand_settings.profiles` 按顺序保存本园与对比品牌的名称、别名。批次记录提交时的快照。旧批次缺少别名快照时依据当前配置重读原文。 |
| `008_classroom.sql` | 在园方库新增师生名册、带班关系、课堂与观察明细，旧页面和检测数据不变。 |

工作台按服务端 `GEO_CUSTOMER_ID` 构造 `customer:<UUID>` 作为归属，同一客户的员工共享设置和数据。旧个人批次保留原归属，迁移不合并历史。没有保存过设置时，GET 返回空数组、版本 0 和空时间。PUT 以当前版本为条件更新，他人已先保存时返回 409。

- `website_reader` 无 `geo` 模式权限。`geo_reader` 只能读取 `geo.settings`、`geo.brand_settings`、`geo.samples`、`geo.history` 和 `geo.history_item`，查询始终按客户过滤。该角色密码由 `APP_DB_PASSWORD` 以 HMAC-SHA256 和固定消息 `geo-reader/v1` 派生。轮换业务密码时需同步更新该角色。
- 配置 `GEO_DB_PASSWORD` 后，迁移程序创建或复用 `geo_collector`，允许其读取、插入和更新设置与任务，读取、插入和删除检测结果。同步事务只删除暂停占位，保留已完成结果。
- `geo.samples` 仅将完成、正文非空且联网已验证的新回答纳入统计。其他结果保存在批次详情中。重复问题按序号区分。完整批次入库后 collector 向独立站确认接收，成功后在 `geo.run.acknowledged_at` 记录时间。

## 独立 GEO 检测数据库

独立站使用 `storage:5432/detector` 和具名卷 `detector_data`。从 `apps/geo-server/database/migrations/001_detection.sql` 建表，`002_windows_platforms.sql` 扩展到六个平台。独立站 `migrate` 校验历史摘要并在事务中升级，创建受限角色，核对客户 ID 与凭证摘要，保留已有客户和计次记录。

| 表 | 持久化内容 |
| --- | --- |
| `customers` | 客户 UUID、名称、类型、启用和暂停状态、来源 IPv4 列表与乐观锁版本 |
| `service_credentials` | 客户绑定的服务凭证摘要、创建及撤销时间 |
| `detection_runs` | 客户与请求编号、请求指纹、平台、进度和接收确认状态 |
| `detection_items` | 每道题在各平台上的完成情况、有效性、异常类别 |
| `usage_records` | 有效检测次数，按客户、请求编号、题号、平台唯一 |
| `result_payloads` | 临时问题和回答原文，含引用及候选来源 |

`detection_reader` 只读。`detection_writer` 可在指定列创建、编辑客户、签发和撤销凭证，不能删除客户、变更客户类型或读取和改写凭证摘要。计次记录仅允许查询和插入，只有临时原文表允许删除。有效结果与计次记录在同一事务内保存。

GEO 迁移 004 将已有客户归入 `production`。新客户选择 `production` 或 `development`，按客户 ID 统计。首次初始化只为不存在的客户 UUID 写入名称和凭证，此后通过维护站管理。数据库只保留 SHA-256 摘要，按客户使用部分唯一索引限制未撤销的凭证至多一份。编辑和换发都以当前版本更新客户行，旧版本请求返回 409。提交检测时在入库事务中再次核对版本和启用状态，避免平台就绪检查期间授权已变化。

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
