# 三端开发分工与验收

第一次接手先读[架构导读](ONBOARDING.md)。按任务分工，同一人可负责多个模块。开工时写清任务目标、主要负责人、联调对象、改动范围和可观察的验收结果。Agent 遵循[仓库约定](../AGENTS.md)及目标目录的 `AGENTS.md`。

## 按模块交接

| 职责 | 主要范围 | 交接与联调 |
| --- | --- | --- |
| 项目负责人和部署维护 | 技术选型、网关、Compose、`scripts/` 和各端发布包 | DingYi 确认技术选型。部署负责人核对交付内容、配置、兼容顺序与回退方式 |
| 官网和工作台前端 | [官网](../apps/website/frontend/AGENTS.md)、[内容后台与 GEO 工作台](../apps/website/admin/AGENTS.md)、`apps/website/shared/` | 和园方后端核对页面字段、会话权限、预览发布、空状态与错误提示 |
| 园方后端与同步 | [apps/website/backend/](../apps/website/backend/AGENTS.md)、[园方 OpenAPI](openapi.yaml) | 对接前端与园方库。涉及 `collector` 时与 GEO 服务核对平台状态、提交、轮询和入库确认 |
| 数据库 | [园方库](../apps/website/database/AGENTS.md)、[检测库](../apps/geo-server/database/) | 各库分别与使用它的服务核对迁移顺序、角色权限、历史数据兼容性和隔离验证 |
| Linux GEO 服务和维护站 | [apps/geo-server/](../apps/geo-server/)、[检测服务 V2](../apps/geo-server/openapi.v2.json) | 与园方后端核对客户授权和用量，与采集端核对设备状态、调度和掉线恢复 |
| Windows 采集端 | [apps/geo-worker/](../apps/geo-worker/)、[打包清单](../scripts/windows-files.mjs) | 与 GEO 服务核对设备协议、平台适配、接管和续读。桌面程序、安装器另验 Windows 实机 |
| GEO 共享模块与跨端回归 | [packages/contracts/](../packages/contracts/)、[packages/shared/](../packages/shared/)、[tests/geo/](../tests/geo/) | 服务与采集端共同复验。变更任务格式时核对新旧版本兼容性，涉及园方时同步两份 OpenAPI |

例如，给检测结果新增一个展示字段，先查该值由哪端产生。若仅从园方已有数据计算，核对园方 API、查询和页面即可。若字段来自浏览器，还需沿[派题与回传路径](geo-repository.md#一道问题经过哪些代码)核对采集、设备协议、GEO 存储与 V2 响应、园方同步和旧批次展示。

## 从开工到合并

1. **开分支。** 用 `git status -sb` 核对工作区，确认已有改动已妥善保留。切到 `main`，执行 `git pull --ff-only`，每个任务从最新版本建一条短分支。
2. **协调改动。** 接口变更先和调用方对齐请求、响应、权限与错误码。更新受影响的契约、实现、调用方和测试。设备通信用 [device.ts](../apps/geo-server/backend/device.ts) 和 [link.mjs](../apps/geo-worker/connection/link.mjs) 双向核对。
3. **独立开发。** 并行任务各用独立副本或 worktree。按 [README](../README.md) 选择单站或本机联调。同一台 Docker 主机上，各副本使用独立的 `COMPOSE_PROJECT_NAME`、`WEB_PORT`、密钥和卷。并行联调还要区分 `GEO_QA_PROJECT`、`GEO_ADMIN_PORT` 和 `GEO_NETWORK`。同一副本内两套 Compose 的私有网络名须一致。已有环境先按[迁移说明](geo-repository.md#从旧目录升级本地副本)核对原有配置和卷。
4. **提交并推送。** 按下方范围自测，按文件暂存，检查 `git diff --cached --check` 和 `git diff --cached`。按授权提交并推送任务分支，向 `main` 发起 PR，写明改动、验证结果和未验证项。有接口或迁移影响时说明兼容性和回退方式。
5. **复验并合并。** 涉及接口或数据库的 PR，合并前将最新 `main` 同步到任务分支。迁移编号冲突按[数据库说明](database.md)处理。复验受影响的功能，推送更新，相关模块负责人检查通过后合并。
6. **更新环境。** PR 合并后，成员切回 `main` 执行 `git pull --ff-only`。仅部署负责人按 [Docker 手册](DOCKER.md) 更新共享服务器并复验。

## 按改动范围验收

- **只改说明文档**，核对链接、命令和描述即可，无需启动 Docker。
- **只改脚本**，验证涉及的正常和失败场景。
- **官网与工作台**，各应用独立使用 `npm ci` 和各自的锁文件。在受影响的开发容器执行 `npm run typecheck`，按[对应 Compose 模式](DOCKER.md)构建运行镜像并经网关验证。镜像构建已执行应用构建，无需在开发容器重复构建。公开页面用 [verify.mjs](../scripts/verify.mjs) 和浏览器核对。会写入数据的[编辑测试](admin.md)仅在独立演示副本执行。
- **GEO 服务与采集端**，用 Node.js 24 在仓库根目录执行 `npm ci`、`npm run typecheck`、`npm run build`。浏览器测试需要匹配的 Chromium，缺少时先执行 `npx playwright install --only-shell chromium`。`npm run test:geo` 运行两个应用和共享回归测试。
- **Windows 端**，另在仓库根目录执行 `npm run test:windows` 验证采集端逻辑和模拟连接。涉及 WPF、安装器或实际浏览器行为时按[安装验收](geo-installer.md)与[运行手册](geo-windows.md)在 Windows 验证，单列实机结果。
- **跨站检测和设备通信**，在具备 Bash、Node.js 24、OpenSSL 和 Docker Compose 的环境从仓库根目录运行 `bash scripts/check-geo.sh`。该脚本使用两套隔离测试库、虚构平台与模拟设备，覆盖鉴权、同步、计次和故障恢复。
- **数据库变更**，另按[数据库说明](database.md)在隔离卷验证空库安装、已有库升级和重复迁移。
- **工作台内容优化**，按[写作说明](geo-writer.md)在新建演示副本运行 `scripts/verify-writer.mjs`，覆盖主管理员访问、旧编辑登录拒绝、版本冲突、图片撤回与官网展示。实际调用模型需另外指定 `--with-model`。
- **课堂记录**，开发者用 Node 24 在 `apps/website/admin` 运行 `node --test test/*.test.mjs`，在 `backend` 构建后运行同一命令。开发者在有测试管理员的隔离站按[写作说明](geo-writer.md)执行 `scripts/verify-classroom.mjs`，验证师生归属、草稿和档案隔离、独立展示与撤回。

交接时记录分支、提交、涉及的应用、运行模式、命令和可复查结果。区分配置解析、构建、容器启动、业务请求和实机验证。虚构数据限本地隔离回归。云端按授权使用真实、可公开的园所信息和问题，核实客户、地域和计次范围。欠缺的配置与负责人确认。日志和 PR 中不得出现密钥、登录资料或真实用户数据。
