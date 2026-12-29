# 开发交接与架构导读

**一个仓库维护三个独立发布单元。** 园方在网站后台编辑内容，也可以提交一组问题，查看各 AI 平台的回答、提及情况和引用来源。Linux GEO 服务负责分派任务和计次。Windows 采集端负责需要网页登录的平台。园方和 GEO 服务各有一套 PostgreSQL 17，双方通过接口协作。

## 先看全貌

```mermaid
flowchart TB
  Visitor["访客、园方人员"] --> Gateway["园方 Nginx 网关"]
  subgraph Site["园方服务器 · apps/website"]
    Gateway -->|"/ 与栏目页"| Public["Next.js 官网"]
    Gateway -->|"/admin/"| Admin["内容后台与 GEO 工作台"]
    Public -->|"服务端读取"| Backend["NestJS 后端"]
    Admin -->|"同源 /api/* 经网关"| Backend
    Backend -->|"公开查询、授权编辑、本园 GEO 查询"| LocalDB[("园方 PostgreSQL")]
    Backend -->|"设置与品牌名单保存、平台查询、批次提交"| Collector["collector 写入与同步进程"]
    Collector --> LocalDB
  end
  Collector -->|"HTTPS /v2/* · 客户凭证"| Server
  Ops["团队运维人员"] -->|"/ops/* · 管理员会话"| Server
  subgraph Cloud["Linux 检测站 · apps/geo-server"]
    Server["GEO 服务与维护站"] --> GeoDB[("GEO PostgreSQL")]
  end
  Server --> DeepSeek["DeepSeek 官方 API"]
  Backend -->|"可选，活动写作独立凭据"| DeepSeek
  subgraph Windows["Windows 采集机 · apps/geo-worker"]
    Link["连接程序"] --> Browser["专用 Chrome、夸克"]
  end
  Link -->|"主动建立 WSS /device/v1 · 回传结果"| Server
  Server -. 同一连接派题 .-> Link
```

**服务边界**

- `collector` 随园方工作台部署，复用后端镜像，负责写入和同步。需要操作浏览器的是 `apps/geo-worker/`。园方浏览器只请求同源 API，两套数据库各自迁移，分别使用独立账号和卷。
- [官网工作台与 GEO 工作台](workbench-map.md)共用本园唯一的信息科主管理员账号和会话。两个入口左上角均可切换工作台。旧编辑账号和邀请均已停止使用。团队运维站有单独的管理员会话。园方用客户服务凭证访问检测接口，每台 Windows 用自己的设备凭证建立连接。
- 在[客户接入](geo-dashboard.md#客户接入)为每位开发者、每家园所分别建立客户。仅首次签发和换发时提供工作台专用配置。共用校园网出口的开发者仍各自使用独立客户 ID，用量可按客户和类型查看。
- 上图对应独立部署。开发机还支持 Docker 托管浏览器、noVNC 接管和 Mac 夸克扩展。本机启动两个站点后，仍需单独核验设备连接和平台可用性。

| 要回答的问题 | 建议阅读顺序 |
| --- | --- |
| 三端代码在哪里，改一个字段会影响谁？ | [docs/geo-repository.md](geo-repository.md) 的「一道问题经过哪些代码」和「修改代码时需要联动的部分」 |
| 三个包交给谁，连接由哪端发起，断线怎么恢复？ | [docs/geo-release.md](geo-release.md) 的开头架构图和末尾「通信与恢复」 |
| 网站如何鉴权，发布和检测结果如何入库？ | [docs/architecture.md](architecture.md) 的本机拓扑与业务流程，配合 [docs/database.md](database.md) |
| 开工前遵守哪些约定？ | [AGENTS.md](../AGENTS.md)、[docs/development.md](development.md)、[TECH_STACK.md](../TECH_STACK.md) 和目标目录的 `AGENTS.md`。启动方式见 [README.md](../README.md) |

## 按任务找代码

以下代码路径从仓库根目录算起。分派任务时按[分工与验收](development.md)写清负责人、联调对象和验收场景。

| 任务 | 从这里开始 | 改完重点检查 |
| --- | --- | --- |
| 官网展示、招生与栏目 | [apps/website/frontend/app/](../apps/website/frontend/app/) 下的 `page.tsx`、`home.ts`、`bulletin.tsx` | 首页摘要与详情版本一致，隐藏、未发布、加载失败能区分 |
| 内容后台、预览与发布 | [apps/website/admin/src/](../apps/website/admin/src/) 下的 `entry.ts`、`WorkspaceSwitch.tsx`、`main.tsx`、`preview.tsx`，配合 [docs/admin.md](admin.md) | 双向切换与统一退出有效，草稿不可公开读取，图片授权有效 |
| 园方 GEO 页面 | [apps/website/admin/src/geo/](../apps/website/admin/src/geo/) 下的 `Management.tsx`、`History.tsx`、`Dashboard.tsx`、`Mentions.tsx`、`Brands.tsx` | 设置冲突、任务进度、历史明细、有效样本和空状态 |
| [内容优化](geo-writer.md)与园所动态 | `apps/website/` 下的 `admin/src/geo/Writer.tsx`、`backend/src/geo/writer.controller.ts` 和 `frontend/app/activities/` | 双稿生成、选稿存档、人工发布、图片授权和下架 |
| [课堂记录与成长档案](geo-writer.md) | `admin/src/geo/Classroom.tsx`、`backend/src/geo/classroom.controller.ts`、`shared/classroom.d.ts` 和 `frontend/app/guide.tsx` | 录音试听、转写校对、师生关联、内部观察及一日生活展示 |
| 园方 API 与同步 | [apps/website/backend/src/](../apps/website/backend/src/) 下的 `public.controller.ts`、`admin.controller.ts`、`geo/controller.ts`、`geo/collect.ts`、`geo/provider.ts`、`geo/sync.ts` | 身份和园所隔离、提交去重、先落库后确认 |
| GEO 调度与维护站 | [apps/geo-server/backend/](../apps/geo-server/backend/) 下的 `managed.ts`、`runs.ts`、`device.ts`、`ledger.ts`，以及 [frontend/ops/](../apps/geo-server/frontend/ops/) | 客户隔离、设备选择、离线恢复与用量，见 [docs/geo-dashboard.md](geo-dashboard.md) |
| Windows 桌面与平台接入 | [apps/geo-worker/](../apps/geo-worker/) 下的 `desktop/`、`windows/agent.mjs`、`connection/link.mjs`、`platforms/`、`quark/` | 断线续读、原窗口接管、专用浏览器资料隔离。见 [运行手册](geo-windows.md) 和 [安装包说明](geo-installer.md) |
| 迁移和数据权限 | [园方迁移](../apps/website/database/migrations/) 与 [GEO 迁移](../apps/geo-server/database/migrations/) | 分库递增迁移，各自通过 `migrate` 执行，在隔离卷检查空库、升级和重复执行 |

## 核心业务流程

### 官网从草稿到上线

信息科主管理员在 `/admin/` 保存草稿，经同源消息送到 `/preview` 预览。发布时服务端校验版本、权限和素材，更新当前发布版本。

官网服务端并行获取 `/api/home` 和 `/api/guide`，招生简章还读 `/api/pages?path=%2Fadmissions`。排查“后台已改、首页没变”时，先核对对应栏目是否发布、是否隐藏，再看公开响应、图片授权和页面取值。公开查询使用只读角色，编辑使用独立的授权连接。

### 活动素材到官网动态

主管理员在 GEO 工作台选「内容优化」。仅生成时由园方后端调用模型。保存选中的文章时复用园方页面和版本，发布后才供官网读取。该流程独立于检测批次和设备任务。

### 一次 GEO 检测从提交到总览

启用[定时检测](DOCKER.md#定时检测)后，园方 `collector` 每天北京时间 09:00 和 21:00 按本客户保存的问题和所选可用平台创建批次，随后从第 2 步开始同步。手动检测从第 1 步开始。

1. 主管理员在 `/admin/geo` 发起检测。园方后端校验会话、角色、园所和写请求来源，把 `POST /api/geo/runs` 转给 `collector`。返回的本地批次号表示已受理。
2. `collector` 用提交时的 `requestId` 作为上游请求编号调用 `POST /v2/runs`。GEO 服务按客户和请求编号去重，直调 DeepSeek 或选取可用的 Windows 设备。发送状态不明时只在原设备按原编号续读，禁止自动换机重发。
3. `collector` 轮询 `GET /v2/runs/{id}`，把结果写回园方库。完整批次事务提交后才调用 `POST /v2/runs/{id}/ack`。确认回执丢失时只重试确认。见 [sync.ts](../apps/website/backend/src/geo/sync.ts)。
4. 工作台从园方库读取历史、总览、[提及率](geo-dashboard.md#提及率)、[品牌对比](geo-dashboard.md#品牌对比)、[情感分析](geo-dashboard.md#情感分析)和[引用分析](geo-dashboard.md#引用分析)。筛选、查看原话和导出不会发起检测，GEO 服务离线时仍可查已同步结果。若详情有回答而分析为空，检查园所、日期、平台筛选和 `geo.samples`。只有完成、正文非空且联网已验证的有效回答进入分析。

## 修改前确定接口和影响范围

- **浏览器与园方后端**使用 [docs/openapi.yaml](openapi.yaml)。**园方与 GEO 服务**使用 [apps/geo-server/openapi.v2.json](../apps/geo-server/openapi.v2.json)。跨接口修改先对齐契约，再同步实现、调用方和测试。
- **设备通信**同时检查 [device.ts](../apps/geo-server/backend/device.ts) 和 [link.mjs](../apps/geo-worker/connection/link.mjs)。改 [packages/contracts/](../packages/contracts/) 或 [packages/shared/](../packages/shared/) 时复验服务和采集端，说明不同版本能否共存。新增采集依赖还要核对 [Windows 打包清单](../scripts/windows-files.mjs)。
- **V2 接口**的 OpenAPI 定义见 [managed-contract.ts](../apps/geo-server/backend/managed-contract.ts)，[managed.test.ts](../apps/geo-server/test/managed.test.ts) 核对其与静态契约是否一致。提交请求由 [site-contract.ts](../apps/geo-server/backend/site-contract.ts) 中的 `detectionRequest` 校验。[BACKEND_PLAN.md](../apps/geo-server/BACKEND_PLAN.md) 和 [INTEGRATION.md](../apps/geo-server/INTEGRATION.md) 下方的旧版章节仅供追溯。

## 选择开发环境

| 目标 | 从哪里开始 | 验收时注意 |
| --- | --- | --- |
| 只改官网或内容后台 | [README 的单站启动步骤](../README.md#单独启动官网和内容管理后台)，三个应用分别有自己的锁文件 | 新副本用 `--demo` 初始化可体验完整官网，对应验收参数为 `--homepage-demo`。这不会生成 GEO 样本 |
| 在本地工作台使用云端 GEO | 在 `apps/website/.env` 填入个人 `GEO_CUSTOMER_ID` 和 `GEO_API_KEY`，沿用[工作台启动方式](DOCKER.md#连接云端-geo) | 用本地主管理员查看平台状态。云端仅验证授权的真实公开问题，按个人开发客户计次 |
| 改 GEO 服务、采集端或共享包 | 在仓库根目录用 Node.js 24 执行 `npm ci`，两个 GEO 应用共用根锁文件 | 按[改动范围](development.md#按改动范围验收)选用浏览器回归、Windows 模拟测试或实机检查 |
| 在本机同时运行工作台与检测站 | [本机联调](DOCKER.md#本机-geo-联调)说明两套 Compose 的关系。自动化回归用 [scripts/check-geo.sh](../scripts/check-geo.sh) | 脚本使用隔离库、虚构平台与模拟设备。已有部署先看[升级步骤](geo-repository.md#从旧目录升级本地副本)，保留原卷和凭证 |

园方只接收客户包。Linux 服务和 Windows 采集端由 GEO 团队分别发布。源码开发、测试与[打包交付](geo-release.md)使用不同步骤。虚构样本仅限本地隔离环境，云端联调使用已核实的真实配置和公开问题。遵守[仓库约定](../AGENTS.md)，密钥、登录资料和真实数据留在受控环境。

## 复制给接手 Agent

```text
任务目标和验收场景为【填写】。负责范围为【填写】，跨模块对接人为【填写】。
先用 git status -sb 和 git rev-parse HEAD 核对工作区与版本，保留已有改动。
阅读根 AGENTS.md、docs/ONBOARDING.md、docs/development.md、TECH_STACK.md
以及目标目录的 AGENTS.md。按任务查阅对应接口契约、迁移和部署说明。
动手前说明请求经过哪些进程，谁读写哪套数据，影响哪些调用方，怎样验收。
按本次授权实施，虚构数据仅用于本地隔离回归，云端只使用核实后的公开问题。保护密钥和卷。交付时列出改动、命令、结果和未验证项，
区分类型检查、配置解析、镜像构建、容器启动、业务请求和实机验证。
```
