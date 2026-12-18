# 三端代码与交付边界

同一个 Git 仓库维护三个部署单元。园方只接收官网与工作台的客户包。GEO 团队分别维护 Linux 检测服务和 Windows 采集机。下文路径均从仓库根目录算起，构建与启动步骤见[三端独立部署](geo-release.md)。

## 一道问题经过哪些代码

| 环节 | 代码入口 | 职责 |
| --- | --- | --- |
| 官网与工作台 | [frontend/app/](../frontend/app/)、[admin/src/geo/](../admin/src/geo/)、[deploy/nginx.conf](../deploy/nginx.conf) | 官网展示公开内容。工作台的 `Management.tsx`、`History.tsx`、`Dashboard.tsx` 负责问题与平台、检测详情、统计分析。浏览器只调用同源 [`/api/geo/*`](openapi.yaml)。 |
| 工作台后台 | [backend/src/geo/](../backend/src/geo/)、[database/migrations/](../database/migrations/) | `controller.ts` 读取本园数据。单独的 `collector` 进程以 `collect.ts` 启动，用 `provider.ts` 和 `sync.ts` 查询可用性、提交任务、同步结果、写入园方数据库并确认收妥。 |
| Linux GEO 系统 | [geo-qa/src/main.ts](../geo-qa/src/main.ts)、[geo-qa/public/ops/](../geo-qa/public/ops/)、[geo-qa/database/](../geo-qa/database/) | `managed.ts` 分离管理接口和[客户服务接口](../geo-qa/openapi.v2.json)。`site.ts` 调度任务，`ledger.ts` 记录任务与用量，`vault.ts` 管理加密密钥。DeepSeek 由 `src/official/` 直接调用。 |
| 设备通信 | [geo-qa/src/device.ts](../geo-qa/src/device.ts) ↔ [geo-qa/windows/link.mjs](../geo-qa/windows/link.mjs) | Windows 主动建立 WSS 连接，云端通过同一连接查询状态、下发问题和接收结果。工作台后台另走 HTTPS。两者分别使用设备凭证和客户凭证。 |
| Windows 浏览器 | [geo-qa/windows/start.mjs](../geo-qa/windows/start.mjs)、[geo-qa/src/native/](../geo-qa/src/native/)、[geo-qa/quark/](../geo-qa/quark/) | `windows/chrome.mjs` 连接专用 Chrome。豆包、元宝共用 `native/classic.ts`，Kimi、文心分别使用 `native/kimi.ts` 与 `native/wenxin.ts`。千问使用夸克专用页、`quark/page.js` 扩展脚本和 `src/quark/bridge.ts`。 |

**工作台的 `collector` 需要随客户包部署。** 它复用 `backend` 镜像，持有园方写入账号和客户服务凭证。实际登录 AI 平台、操控浏览器和维护登录资料的程序只运行在采集机。两套数据库各用自己的 `migrate` 服务，分别保存园方业务数据和 GEO 服务数据。

## 从源码到发布包

| 发布对象 | 构建入口与依赖 | 交付范围 |
| --- | --- | --- |
| 园方服务器 | [scripts/pack-services.mjs](../scripts/pack-services.mjs) 的 `customer` 模式读取根目录 `compose.yaml` 和 `compose.geo.yaml` | 官网、工作台、网关、后台和迁移共五个应用镜像，配套 Compose、配置模板及可选的证书信任配置。数据库使用 PostgreSQL 17。 |
| GEO 服务器 | 同一脚本的 `geo` 模式读取 `geo-qa/` 下两份 Compose，选用 [Dockerfile](../geo-qa/Dockerfile) 的 `managed-api` 和 `migration` 目标 | 检测 API、运维站、迁移及独立 PostgreSQL 17。对外通信入口配置在 [geo-qa/deploy/](../geo-qa/deploy/)。云端无需安装浏览器。 |
| Windows 采集机 | [scripts/pack-windows.mjs](../scripts/pack-windows.mjs) 按清单编译所需模块，校验生产依赖与锁文件 | 原生采集程序、夸克扩展和连接程序。运行环境为 Node.js 24 和所选平台对应的浏览器。无需本地 Docker 或数据库。 |

客户服务器无需签出仓库。发布包中排除 `geo-qa/` 源码、运维镜像、设备程序、平台登录资料、数据库备份、真实配置和私钥。运维人员在各自的主机上配置服务地址、证书与凭证。园方用户无需填写连接信息。临时免登录仅限受控本机联调，公网工作台需先接入身份与权限控制。

运维发行时，[Linux 离线打包脚本](../scripts/pack-geo-offline.mjs)将两个 GEO 镜像与 PostgreSQL 17、Nginx 和[迁移工具](../geo-qa/deploy/MIGRATE.md)合并。Windows 构建机通过 [EXE 构建脚本](../scripts/pack-windows-exe.mjs)和 [Setup.cs](../geo-qa/windows/installer/Setup.cs)生成安装器。[安装后](geo-installer.md)运行 `GEO-Start.cmd`，由 `windows/desktop.mjs` 同时管理本机进程和出站连接。

## 修改代码时需要联动的部分

- **共享模块**　`geo-qa/src/types.ts`、`config.ts` 同时被服务与采集端使用。调整任务格式时同步检查 `device.ts` 和 `windows/link.mjs`，涉及客户接口时核对两份 OpenAPI 和工作台的 `provider.ts`。新增采集依赖时同步更新 Windows 打包清单。
- **Mac 与本地 Docker**　保留 [本机联调](DOCKER.md#本机-geo-联调)和[千问夸克扩展](DOCKER.md#千问夸克扩展)。`geo-qa/quark/start.mjs` 在 Mac 上连接 Docker，在 Windows 上启动进程内桥接。`src/web/` 的部分逻辑由本地 Docker 浏览器与 Windows Chrome 共用。
- **开发与验收**　`scripts/check-geo*`、`geo-qa/test/` 和 `geo-qa/windows/*.test.mjs` 用于测试。旧版独立试问的 `api` 构建目标与云端使用的 `managed-api` 分开。测试脚本和旧版站点均无需交付园方。
