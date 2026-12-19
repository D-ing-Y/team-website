# team-website 协作约定

先用 `git status -sb` 核对工作区，保护已有改动。阅读[开发交接与架构导读](docs/ONBOARDING.md)、[分工与验收](docs/development.md)、[技术选型](TECH_STACK.md)和目标目录的 `AGENTS.md`。提交、推送和合并遵循本次授权。

## 确定改动范围

- 官网与工作台位于 `apps/website/`。浏览器走同源 [园方 API](docs/openapi.yaml)。仅主管理员可访问 GEO。园方的 `collector` 负责写入与同步，客户服务凭证留在该进程。
- Linux GEO 服务位于 `apps/geo-server/`。核对 [V2 契约](apps/geo-server/openapi.v2.json)与 [managed-contract.ts](apps/geo-server/backend/managed-contract.ts)。区分客户接口 `/v2/*` 与运维接口 `/ops/*`，旧版测试站使用单独的接口和环境。
- Windows 采集端位于 `apps/geo-worker/`，主动连接云端。设备协议改动同时检查 [device.ts](apps/geo-server/backend/device.ts) 和 [link.mjs](apps/geo-worker/connection/link.mjs)。已发送或状态不明的题目仅可按原设备、原编号续读。
- 跨模块先查[调用链与交付边界](docs/geo-repository.md)，同步契约、实现、调用方和测试。修改 `packages/contracts/` 或 `packages/shared/` 后复验两个 GEO 应用。Docker 操作参阅[手册](docs/DOCKER.md)。

## 操作边界

- DingYi 决定技术选型。新增框架、基础服务或更换数据库须先确认。官网各应用分别用 `npm ci` 构建，GEO 两端从仓库根目录使用 npm workspaces 和同一锁文件，依赖变更同步更新清单与锁文件。
- 园方库和 GEO 库分开管理，表结构只通过各自的 `migrate` 服务执行递增迁移。公开读取和园方 GEO 查询使用各自的只读角色，内容编辑、园方同步和检测服务写入使用各自的受限账号。保留[数据权限和客户隔离](docs/database.md)。
- 本地隔离回归只用虚构数据，禁止将虚构问题或示例名单发送到云端。云端联调按授权使用已核实的客户配置与公开信息，缺少或不确定的配置先与项目负责人沟通。真实密码、数据库导出和幼儿或家长资料留在受控环境。不得输出 `.env`、含密码的连接串或展开了密钥的 Compose 配置。
- 保护现有卷和其他项目。删除卷、清空数据库、扩大端口开放范围或更改服务器权限须经项目负责人明确授权。

## 交付

- 环境变量、端口或启动步骤变化时，同步更新 `.env.example`、Compose、README 和 Docker 手册的相关条目。
- 模块职责、请求路径或验收方式变化时，同步更新导读、架构说明及相关开发约定。
- 按改动范围验收。说明改动、命令、结果和未验证项，区分配置解析、镜像构建、容器启动和业务请求。
