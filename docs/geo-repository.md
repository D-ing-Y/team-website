# 三端代码与交付边界

同一个 Git 仓库维护三个部署单元。园方只接收官网与工作台的客户包。GEO 团队分别维护 Linux 检测服务和 Windows 采集机。下文路径均从仓库根目录算起，构建与启动步骤见[三端独立部署](geo-release.md)。

## 目录与依赖

```text
apps/
  website/     frontend/  admin/  backend/  database/  deploy/  shared/
  geo-server/  frontend/  backend/  database/  deploy/  shared/
  geo-worker/  platforms/  browser/  connection/  installer/  quark/  windows/
packages/
  contracts/   GEO 类型、运行时校验和虚构示例
  shared/      浏览器工具、本地夸克桥、HTTP 与公共配置
scripts/       初始化、打包、离线验证
tests/geo/     同时使用两端适配器的回归测试
docs/          运维手册与客户接口
```

官网各子应用使用自己的依赖锁。两个 GEO 应用在仓库根目录执行 `npm ci`，共用根锁文件。分别执行 `npm run build -w apps/geo-server` 或 `npm run build -w apps/geo-worker`。开发构建目录是中间产物，交付时运行打包脚本。修改共享模块后应同时复验两端，并按接口兼容性决定上线顺序。

## 从旧目录升级本地副本

1. 在原工作目录执行 `docker compose ls -a`，核对两个项目名、现有数据卷并备份。已部署的独立发布包沿用原目录和配置。
2. 旧版根目录 `.env` 对应 `apps/website/.env`，旧 `geo-qa/.env` 对应 `apps/geo-server/.env`。只在受控机器上将原配置复制到尚不存在的新位置，权限设为 600。初始化脚本发现旧文件时会提示迁移。禁止覆盖新配置、重新生成已有数据库密码或密钥。
3. 在 `apps/website/.env` 中设置原 `COMPOSE_PROJECT_NAME`。以前未设置时也要填写实际旧项目名，否则 Compose 可能使用名为 website 的新项目。原检测站项目名通过 `GEO_QA_PROJECT` 传给启动脚本，默认 `yqt-lianwen`。核对原 `GEO_NETWORK` 和端口。
4. 确认官网数据库、图片、账号三个卷仍指向旧项目。仅启用后台可用 `bash scripts/init-env.sh --enable-admin`。[连接云端 GEO](DOCKER.md#连接云端-geo)只需在工作台配置中填入个人客户编号和密钥。仅当旧副本缺少编辑、采集或转发密钥时运行 `bash scripts/init-env.sh --enable-geo`。本机配对在独立副本运行 `bash scripts/init-geo.sh`。已有账号不需要重新激活。
5. 按 [Docker 手册](DOCKER.md)检查配置再启动。Windows 旧版迁移使用安装器的「沿用」选项，保留原 data 目录、浏览器资料与设备身份。不要在两台电脑上共用同一套设备凭证。

## 独立的园方写作功能

[内容优化](geo-writer.md)使用园方 `admin`、`backend` 和 `frontend`。写作与检测各自使用独立凭据，写作不进入 `collector`、`/v2/*`、检测计次或采集机。客户包只增加可选的 `compose.writer.yaml` 和空路径变量，配置文件由部署负责人另行保管。

## 一道问题经过哪些代码

| 环节 | 代码入口 | 职责 |
| --- | --- | --- |
| 官网与工作台 | [apps/website/frontend/app/](../apps/website/frontend/app/)、[apps/website/admin/src/geo/](../apps/website/admin/src/geo/)、[apps/website/deploy/nginx.conf](../apps/website/deploy/nginx.conf) | 官网展示公开内容。工作台的 `Management.tsx`、`History.tsx` 负责检测设置和历史，`Dashboard.tsx`、`Mentions.tsx`、`Brands.tsx`、`Sentiment.tsx`、`Citations.tsx` 展示总览、提及率、品牌对比、情感分析和引用分析。浏览器通过同源 [`/api/geo/*`](openapi.yaml) 访问检测数据。 |
| 工作台后台 | [apps/website/backend/src/geo/](../apps/website/backend/src/geo/)、[apps/website/database/migrations/](../apps/website/database/migrations/) | `controller.ts` 读取本园数据。单独的 `collector` 进程以 `collect.ts` 启动，用 `provider.ts` 和 `sync.ts` 查询可用性、提交任务、同步结果、写入园方数据库并确认收妥。 |
| Linux GEO 系统 | [apps/geo-server/backend/main.ts](../apps/geo-server/backend/main.ts)、[apps/geo-server/frontend/ops/](../apps/geo-server/frontend/ops/)、[apps/geo-server/database/](../apps/geo-server/database/) | `managed.ts` 分离管理接口和[客户服务接口](../apps/geo-server/openapi.v2.json)。`site.ts` 和 `runs.ts` 分派各题，`device.ts` 选择可用采集机，`collectors.ts` 保存设备授权和执行记录，`ledger.ts` 记录任务与用量，`vault.ts` 管理加密密钥。DeepSeek 由 `backend/official/` 直接调用。 |
| 设备通信 | [apps/geo-server/backend/device.ts](../apps/geo-server/backend/device.ts) ↔ [apps/geo-worker/connection/link.mjs](../apps/geo-worker/connection/link.mjs) | Windows 主动建立 WSS 连接，云端通过同一连接查询状态、下发问题和接收结果。工作台后台另走 HTTPS。两者分别使用设备凭证和客户凭证。 |
| Windows 浏览器 | [apps/geo-worker/windows/host.mjs](../apps/geo-worker/windows/host.mjs)、[apps/geo-worker/platforms/](../apps/geo-worker/platforms/)、[apps/geo-worker/quark/](../apps/geo-worker/quark/) | `browser/chrome.mjs` 连接专用 Chrome。豆包、元宝共用 `platforms/classic.ts`，Kimi、文心分别使用 `platforms/kimi.ts` 与 `platforms/wenxin.ts`。千问使用夸克专用页、`quark/page.js` 扩展脚本和 `packages/shared/quark/bridge.ts`。 |

**工作台的 `collector` 需要随客户包部署。** 它复用 `backend` 镜像，持有园方写入账号和客户服务凭证。实际登录 AI 平台、操控浏览器和维护登录资料的程序只运行在采集机。两套数据库各用自己的 `migrate` 服务，分别保存园方业务数据和 GEO 服务数据。

## 从源码到发布包

| 发布对象 | 构建入口与依赖 | 交付范围 |
| --- | --- | --- |
| 园方服务器 | [scripts/pack-services.mjs](../scripts/pack-services.mjs) 的 `customer` 模式读取 `apps/website/` 下的 `compose.yaml` 和 `compose.geo.yaml` | 官网、工作台、网关、后台和迁移共五个应用镜像，配套 Compose、配置模板及可选的证书信任配置。数据库使用 PostgreSQL 17。 |
| GEO 服务器 | 同一脚本的 `geo` 模式读取 `apps/geo-server/` 下两份 Compose，选用 [Dockerfile](../apps/geo-server/Dockerfile) 的 `managed-api` 和 `migration` 目标 | 检测 API、运维站、迁移及独立 PostgreSQL 17。对外通信入口配置在 [apps/geo-server/deploy/](../apps/geo-server/deploy/)。云端无需安装浏览器。 |
| Windows 采集机 | [scripts/pack-windows.mjs](../scripts/pack-windows.mjs) 按清单编译所需模块，校验生产依赖与锁文件 | 桌面版需要 .NET Framework 4.8 和所选平台的浏览器，内含 Node.js 24。无需本地 Docker 或数据库。 |

客户服务器无需签出仓库。发布包中排除 `apps/geo-server/` 和 `apps/geo-worker/` 源码、运维镜像、设备程序、平台登录资料、数据库备份、真实配置和私钥。运维人员在各自的主机上配置服务地址、证书与凭证。园方用户无需填写连接信息。每个站点的[官网工作台与 GEO 工作台](workbench-map.md)仅对该站点的信息科主管理员开放。

运维发行时，[Linux 离线打包脚本](../scripts/pack-geo-offline.mjs)将两个 GEO 镜像与 PostgreSQL 17、Nginx 和[迁移工具](../apps/geo-server/deploy/MIGRATE.md)合并。Windows 构建机通过 [EXE 构建脚本](../scripts/pack-windows-exe.mjs)和 [Setup.cs](../apps/geo-worker/installer/Setup.cs)生成安装器。[安装后](geo-installer.md)双击 `LianwenGEO.exe`。[WPF 窗口](../apps/geo-worker/desktop/)经进程管道调用 `windows/agent.mjs`，由它管理本机浏览器与出站连接。

## 修改代码时需要联动的部分

- **共享模块**　`packages/contracts/types.ts`、`packages/shared/config.ts` 同时被服务与采集端使用。调整任务格式时同步检查 `device.ts` 和 `connection/link.mjs`，涉及客户接口时核对两份 OpenAPI 和工作台的 `provider.ts`。新增采集依赖时同步更新 Windows 打包清单。
- **Mac 与本地 Docker**　保留 [本机联调](DOCKER.md#本机-geo-联调)和[千问夸克扩展](DOCKER.md#千问夸克扩展)。`apps/geo-worker/quark/start.mjs` 在 Mac 上连接 Docker，在 Windows 上启动进程内桥接。`packages/shared/web/` 的部分逻辑由本地 Docker 浏览器与 Windows Chrome 共用。
- **开发与验收**　`scripts/check-geo*`、`apps/geo-server/test/`、`apps/geo-worker/` 下的测试和 `tests/geo/` 用于测试。旧版独立试问的 `api` 构建目标与云端使用的 `managed-api` 分开。测试脚本和旧版站点均无需交付园方。
