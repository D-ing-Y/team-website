# Docker 开发与联调手册

本手册涵盖单园官网工作台和独立 GEO 检测站。首次接手请先读[开发交接与架构导读](ONBOARDING.md)。团队用 Git 共享源码、锁文件、Dockerfile、Compose 和 SQL，每个环境使用自己的密码与数据库卷。所有命令从仓库根目录运行。升级旧副本先按[目录迁移说明](geo-repository.md#从旧目录升级本地副本)核对项目名、配置和卷。操作前先确认当前 Docker 主机和项目，尤其是远程 SSH 会话。

跨主机部署使用[三端发布手册](geo-release.md)。[GEO 离线包](../apps/geo-server/deploy/MIGRATE.md)包含独立数据库和入口镜像，默认只启动本机服务。先以普通账户准备配置，再通过 `bash geo.sh up --edge` 显式启动受限入口。现有实例迁机必须保留原凭证和卷数据。

## 1. 先判断在哪台机器上工作

| 场景 | 执行位置 | 运行方式 |
| --- | --- | --- |
| 个人日常开发 | 个人电脑、独立工作副本 | 基础 Compose 叠加开发配置，开启 Watch |
| [连接云端 GEO](#连接云端-geo) | 个人电脑、独立工作副本 | 在工作台 `.env` 填两项开发凭证，沿用基础或开发 Compose |
| 干净构建验收 | 个人电脑或隔离环境 | 基础 Compose，构建运行镜像，通过网关验证 |
| 本机 GEO 联调 | 受控个人电脑 | 官网叠加 compose.geo.yaml，独立站叠加 compose.integration.yaml，两个项目分别保留本地配置与卷 |
| 团队共同联调 | 云服务器，由部署负责人操作 | 固定项目名 team-website，基础 Compose，使用受控 .env |
| 访问团队内部测试站 | 各成员自己电脑 | SSH 转发到云服务器回环端口，各用各的 SSH 账号 |
| 访问授权的独立预览站 | 园方与同学的浏览器 | 直接打开 [HTTPS 预览地址](https.md)，只有信息科主管理员可以登录工作台 |

运行下列命令。Docker 需要已启动，命令行需能连接到所选 Docker 引擎。项目使用 Compose v2，建议 2.32 或以上，开发机可用 Docker Desktop 或 Linux 上的 Engine 与 Compose 插件。官网初始化使用 Bash 和 OpenSSL。本机配对检测站时还需 Node.js 24。Windows 上的 Docker 命令建议在 WSL2 文件系统里执行。原生浏览器采集端从 Windows 交互桌面启动。

```bash
git status -sb
docker context show
docker version
docker compose version
docker buildx version
```

服务器账号若受 Docker socket 权限限制，使用 `sudo docker ...`。只需访问联调网页的成员用 SSH 转发即可。密码由账号本人在终端中输入。Agent 遇到权限不足时记录阻塞步骤，避免修改 socket 权限、用户组或 sudo 策略。

## 2. 先跑通一个真实请求

以下步骤适合全新的个人项目副本。首次下载镜像和依赖需要网络，构建时可用 `docker compose --project-directory apps/website --progress plain build` 查看逐项输出。

```bash
bash scripts/init-env.sh --demo
docker compose --project-directory apps/website --env-file apps/website/.env config --quiet
docker compose --project-directory apps/website --env-file apps/website/.env -f apps/website/compose.yaml -f apps/website/compose.dev.yaml config --quiet
docker compose --project-directory apps/website --env-file apps/website/.env up -d --build
docker compose --project-directory apps/website --env-file apps/website/.env ps -a
docker compose --project-directory apps/website --env-file apps/website/.env logs --tail 30 migrate
```

- 脚本只在 .env 缺失时生成密码。`--demo` 开启官网演示，提供插画、入园问答和六个园所栏目，并在招生路径不存在时发布虚构简章。不会写入 GEO 样本。空库自行录入内容时，首次执行使用 `bash scripts/init-env.sh`。
- 已有本地副本再次执行初始化不会改变模式。需要完整预览时，先备份，再在现有部署的 .env 中设置 `SEED_DEMO=true`，沿用原项目名和 Compose 文件，更新镜像后重新运行 migrate 和 backend。保留已有发布内容和招生页状态。正式站保持 `false`，关闭开关不会删除已写入的演示简章，发布前请在后台替换或下架。
- `config --quiet` 成功时通常没有输出。完整 `config` 会展开密码，排查时只取 `--services`、`--images` 或 `--volumes`。
- 等五个常驻服务变成 healthy。填入云端凭证后还有一个 `collector`。迁移服务 `migrate` 状态应为 `Exited (0)`，它按设计完成一次就退出。首次初始化应按顺序执行 [001 至 008 迁移](database.md)。后续正常复跑只需看到完成提示。

浏览器打开 [官网](http://127.0.0.1:8080/)、[招生简章](http://127.0.0.1:8080/admissions) 和 [管理端](http://127.0.0.1:8080/admin/)。登录页的“查看公开版本与服务状态”可检查当前简章。登录后的图文、草稿与发布验收见[工作台手册](admin.md)。若改过 WEB_PORT，相应替换地址中的 8080。

```bash
curl -fsS http://127.0.0.1:8080/api/health
curl -sS -i 'http://127.0.0.1:8080/api/pages?path=%2Fadmissions'
docker compose --project-directory apps/website --env-file apps/website/.env exec -T backend node --input-type=module - http://gateway --published < scripts/verify.mjs
```

健康检查应返回 `{"status":"ok","database":"ok"}`。验收脚本检查网关、错误响应、官网内容和管理端脚本。根据预期状态选择参数，后续服务器命令也适用。

- `--published`（默认，兼容旧参数 `--demo`）要求页面 API 返回 200，首页与招生页标题均与 API 一致。
- `--homepage-demo` 用于核对全新的官网演示副本，额外检查首页插画、七个栏目和三条入园问答。已编辑的站点使用 `--published` 或 `--unpublished`。
- `--unpublished` 用于空库或已下架场景，要求页面 API 返回 404，首页与招生页均显示“暂无公开内容”。

主机已装 Node 24 时也可运行 `node scripts/verify.mjs http://127.0.0.1:8080 --published`。验收参数只检查状态，不会写入或下架内容。

### 连接云端 GEO

1. 新副本在仓库根目录用 `bash scripts/init-env.sh` 初始化。已有 `apps/website/.env` 直接沿用。仅当旧副本缺少 `EDITOR_DB_PASSWORD`、`GEO_DB_PASSWORD` 或 `GEO_RELAY_KEY` 时，先备份配置并执行 `bash scripts/init-env.sh --enable-geo` 补齐。
2. 请维护人员为你签发[内部开发凭证](geo-dashboard.md#客户接入)，确认 Docker 的公网出口已获准访问。把 `geo.env` 中的 `GEO_CUSTOMER_ID` 和 `GEO_API_KEY` 填入 `apps/website/.env` 的对应行。保留其他配置，不要提交或分享密钥。两项都空时不开启云端检测，只填一项会报错。
3. 照常在 `apps/website` 运行 `docker compose up -d --build`，或沿用开发模式和写作配置。用[本地主管理员](admin.md)登录 [GEO管理](http://127.0.0.1:8080/admin/geo)，核对平台状态。自定义端口以 `WEB_PORT` 为准。首次实测用一个获授权的平台和一道真实公开问题，虚构数据仅用于隔离的本地测试。

**从旧联调包迁移或更换凭证**时先等在途批次入库确认，保留原项目名、卷和端口。旧包用户可将 `~/.config/lianwen-dev/geo.env` 中的两项填入工作台配置，改用上述启动方式。只执行 `restart` 无法加载新配置。

基础 Compose 让 `collector` 主动连接 `https://43.143.212.11:18443`，本机无需映射 18443。仅该服务接收客户密钥。`apps/website/backend/Dockerfile` 的 `cloud-collector` 阶段把公开证书 `apps/website/deploy/geo-cloud.crt` 打入云端开发专用镜像，只有该容器通过 `NODE_EXTRA_CA_CERTS` 加载证书。维护人员应在证书到期（2027-03-18 UTC）前核对并更新证书，通知开发人员同步并重建 `collector`。遇到证书错误请保留 TLS 校验。

在仓库根目录运行 `node scripts/check-workbench-cloud.mjs` 可用虚构凭证检查 Compose 配置。该检查不连接云端，也不验证真实凭证和平台可用性。

### 定时检测

仅在负责该客户检测的园方服务器启用。开发副本保持默认关闭。启用前排除同客户的旧排期，核对「GEO 管理」中已保存的问题和平台，确认问题可公开提问。自动批次和手动批次按相同规则计入客户用量。

1. 等在途任务入库确认，按[备份步骤](#6-数据库升级备份和恢复)保留原配置和数据。沿用原项目名、叠加文件、客户凭证和卷。本次只更新 `collector`，无需数据库迁移。
2. 使用包含定时检测的园方镜像和 Compose 清单，在原部署的 `.env` 设置 `GEO_DAILY_DETECTION=true`。沿用原 Compose 命令，先执行 `config --quiet`。源码部署先 `build collector`，客户包先加载相应镜像，然后执行 `up -d --no-deps --no-build --wait collector`。停用时改回 `false`，重新执行该更新命令。
3. 核对原有历史仍可读取。到点后在「GEO 管理」查看新批次的时间、问题和平台。网页平台需有在线且登录有效的采集机，工作台页面可以关闭。

每天北京时间 **09:00、21:00** 各发起至多一批，时间固定。服务读取本客户已保存的非空问题，只在所选平台中当前可用的平台上提问。若有在途批次或所选平台均不可用，服务在整点后的 10 分钟内继续检查。到 09:10 或 21:10 仍未能建批则跳过，过时不补。部分平台可用时，按可用的平台建批，其余平台当次不再补发。

### 可选的活动推文与课堂写作

定时检测与写作可以分别启用。仅启用定时检测时无需迁移课堂数据。首次升级到含课堂记录的版本时，部署负责人需先备份园方库，运行 `migrate` 完成 [008 迁移](database.md)，再更新 `backend`、`admin` 和 `frontend`。写作配置不改变 `collector` 的定时检测开关。

在园方 Compose 命令原有参数后追加 `-f compose.writer.yaml`，再接 `config --quiet` 或 `up` 等子命令。只向 `backend` 挂载只读配置，无需开启检测站或采集端。首次建立独立测试副本、共享站更新和撤回请见[内容优化](geo-writer.md)。

### 本机 GEO 联调

以下步骤仅用于同时运行两个站点。使用独立副本、项目名和配置，不要在已填云端开发凭证的副本运行配对脚本。

已有环境先备份，等待在途任务入库。保留项目名、客户编号、数据库、账号及图片卷、密钥卷、浏览器卷和两份配置。[官网工作台与 GEO 工作台](workbench-map.md)仅由本园信息科主管理员使用，两个入口共用账号和会话。首次部署按[账号交接说明](admin.md)激活主管理员。升级时保留原主管理员凭据和历史编辑记录，旧编辑账号无法登录或激活。

```bash
node --version
bash scripts/init-geo.sh
bash scripts/start-geo.sh
```

初始化补充缺少的配置并核对客户绑定。启动脚本也会执行初始化，再逐项完成两套 Compose 解析、镜像构建、容器启动、迁移和只读检查。遇到不匹配的客户编号、摘要或网络时，先检查工作副本和配置备份。不要覆盖已有数据库密码或把不同环境的配置混用。

下载慢时可用 `GEO_NPM_MIRROR=1 GEO_DEBIAN_MIRROR=1 bash scripts/start-geo.sh`。已有可信、同架构且匹配当前 Playwright 版本的 Chromium 基础镜像时，可运行 `CHROMIUM_BASE=geo-qa-chromium-base:1.66.0 bash scripts/start-geo.sh` 复用缓存。

在仓库根目录用以下 Bash 函数分别管理两个项目。独立站提供私有网络，手工启动时先启动独立站，再启动工作台。以下检查不会提交任务。

```bash
website_geo() {
  docker compose --project-directory apps/website --env-file apps/website/.env -f apps/website/compose.yaml -f apps/website/compose.geo.yaml "$@"
}
detector_geo() {
  (cd apps/geo-server && docker compose -p "${GEO_QA_PROJECT:-yqt-lianwen}" -f compose.yaml -f compose.integration.yaml "$@")
}
detector_geo config --quiet
website_geo config --quiet
detector_geo ps -a
website_geo ps -a
detector_geo exec -T api node --input-type=module < apps/geo-server/deploy/check.mjs
website_geo exec -T backend node --input-type=module - http://gateway < scripts/verify-geo.mjs
```

上面的检查确认页面可达和匿名请求被拒绝。需要登录并核对数据时，参考[带会话的验收](geo-dashboard.md)。两个 migrate 服务应成功退出，工作台六个常驻服务和检测站五个常驻服务应健康。访问 [GEO管理](http://127.0.0.1:8080/admin/geo)、[数据总览](http://127.0.0.1:8080/admin/dashboard)、[提及率](http://127.0.0.1:8080/admin/mentions)、[品牌对比](http://127.0.0.1:8080/admin/brands) 和[维护站](http://127.0.0.1:3001/)。维护站请按配置的 `127.0.0.1` 地址登录。健康检查通过只代表进程、接口和数据库可用，实际平台登录和提问需要管理员另行验证。详见[操作与核对用量](geo-dashboard.md)。

## 3. 容器设计与边界

| 服务 | 运行内容 | 容器内入口 | 启动或健康条件 |
| --- | --- | --- | --- |
| database | PostgreSQL 17，具名卷 postgres_data | database:5432 | pg_isready 通过 TCP 确认服务可用 |
| migrate | Node + pg，按序执行 SQL 并授权 | 无 HTTP 端口 | 等数据库健康，成功退出 |
| backend | NestJS，公开只读、编辑与 GEO 查询连接分开，图片存入 site_images，账号凭据存入 site_accounts | backend:3000 | 等迁移成功，/api/health 能读到公开视图 |
| frontend | Next.js，服务端按请求渲染 | frontend:3000 | 等后端健康，/healthz 返回 200 |
| admin | 构建模式由 Nginx 提供静态文件，开发模式由 Vite 提供 | admin:5173/admin/ | 独立启动，/admin/ 返回 200 |
| gateway | Nginx 同源入口和 WebSocket 代理 | gateway:80 | 等三个应用健康，反代 /api/health 成功 |
| collector | 启用 GEO 后的工作台同步进程，使用 geo_collector | collector:3000 | 迁移完成后检查本地存储，持续同步检测结果 |

基础配置只发布 `127.0.0.1:${WEB_PORT}:80`。官网使用 / 和 /admissions，管理端与其资源使用 /admin/，后端保留 /api/ 前缀。Docker 通过服务名解析地址。容器内的 localhost 指向该容器自身。管理端浏览器使用相对路径，Next.js 服务端读取 INTERNAL_API_URL，API 使用 PGHOST=database。主机 5432 无需监听，也不需要另装 PostgreSQL。

`apps/website/backend/Dockerfile` 从 apps/website 构建，使用该目录的 .dockerignore 限制输入。migration 目标包含脚本与 SQL，runtime 目标运行编译后的 API 和生产依赖。官网运行 Next standalone 和静态资源，管理端运行 Vite 构建产物。三个应用的开发目标都包含 TypeScript 和开发依赖。网关配置来自 apps/website/deploy/nginx.conf 和 routes.inc。镜像与数据库卷为两个独立生命周期。

本机联调的独立站由 `apps/geo-server/compose.yaml` 和 `apps/geo-server/compose.integration.yaml` 组成，默认项目名 `yqt-lianwen`。仅发布 `127.0.0.1:${GEO_ADMIN_PORT}:3000`。工作台叠加 `compose.geo.yaml` 后，collector 通过独立的 Docker 网络连接 `geo-qa-api:3000`，不经宿主机端口。

| 独立站服务 | 运行内容 | 运行边界 |
| --- | --- | --- |
| storage | PostgreSQL 17，数据库 detector | 仅站内网络访问，使用 detector_data 卷 |
| migrate | 独立数据库迁移至 `004_customer_access.sql`、角色授权和客户绑定 | 等 storage 健康，成功退出后启动 api |
| api | 管理员会话、平台配置、客户任务、回传与用量 | 密钥使用 vault 加密卷，服务接口按客户凭证校验 |
| doubao、qwen、yuanbao | 独立平台进程 | 原浏览器使用独立登录卷。夸克模式的 qwen 只接收本机扩展的回传，旧登录卷保留 |

### Windows 原生采集端

云端发布包沿用 `GEO_DEVICE_DIGEST` 绑定首台 Windows。先停止提交任务，等待批次结束并按部署手册备份。沿用原 Compose 项目名、配置及卷，先运行新版 migrate，再更新 api。003 新增设备与执行记录表，取消全站仅允许一个运行中批次的限制。云端只运行一个 API 实例。之后通过「采集管理」登记其他设备，无需重启 API 或开放新端口。

[Windows 桌面采集端](geo-installer.md)独立于 Compose。安装后打开「联问 GEO 采集端」，在平台管理中登录或接管，在连接配置中测试云端。客户端内置 Node.js，主动发起 WSS 连接。本机服务仅监听 `127.0.0.1:3101–3105`。调试用的[便携包](geo-windows.md)保留旧启动脚本，两者不能同时运行。

同机 Windows 维护站可通过 `GEO_NATIVE_KEY_FILE` 和各平台回环地址接入，详见[连接设置](geo-windows.md#同机维护站连接)。Compose 保留原有的三路网页采集和 DeepSeek API，不注入这些 Windows 变量、挂载桌面资料或映射采集端口。容器内的 `127.0.0.1` 指向容器自身。Kimi、百度文心在默认 Docker 环境中显示暂不可用。独立发布包采用[Windows 主动出站的三端部署](geo-release.md)，不依赖共享 Docker 网络。不要向公网映射 3101–3105。

### 千问夸克扩展

仅用于受控的 Mac、已安装的夸克浏览器和本地 Docker Desktop。默认 `QWEN_TRANSPORT=worker` 保留原有千问浏览器。确认检测已结束，在 `apps/geo-server/.env` 单独设置 `QWEN_TRANSPORT=quark`，再从仓库根目录执行以下命令。首次部署先按本节上方步骤初始化完整站点。

```bash
cd apps/geo-server
docker compose -p yqt-lianwen -f compose.yaml -f compose.integration.yaml config --quiet
docker compose -p yqt-lianwen -f compose.yaml -f compose.integration.yaml up -d --wait --no-deps --build qwen api
node ../geo-worker/quark/start.mjs
```

保留启动进程和夸克专用标签。首次由管理员在夸克登录，确认维护站千问显示已连接。程序只连接本机 Docker，默认项目名为 `yqt-lianwen`，自定义项目需同时设置启动器的 `GEO_QA_PROJECT` 并调整上述命令。专用登录目录默认为 `~/Library/Application Support/GEO/Quark`。可通过启动器的 `GEO_QUARK_PROFILE` 指向已有的受保护专用目录，不要使用个人日常浏览器目录。登录数据仅由夸克维护。退出本地启动器后千问心跳过期，客户可继续使用其他平台。

启动器动态加载仅针对千问夸克入口的扩展，使用短期随机凭证和本机回环临时端口，固定 Docker exec 管道转发消息。容器不挂载 Docker socket，不新增宿主机映射。重启启动器会产生新连接。旧批次不自动切换采集通道或重发。验证和接管按[操作说明](geo-dashboard.md#网页平台接管)处理。回退时先结束批次并退出助手，将 `QWEN_TRANSPORT` 改回 `worker`，用相同项目重新构建并仅更新 qwen 和 api，保留原卷。

旧版个人测试台仅单独使用 `apps/geo-server/compose.yaml`，默认端口 3000。保留其独立项目名和登录卷。不要用旧版命令接管新版维护站项目。

## 4. 环境变量与密钥

| 文件或变量 | 使用者 | 修改规则 |
| --- | --- | --- |
| apps/website/.env.example | 所有成员 | 只提交变量名、空密码和可公开默认值 |
| apps/website/.env | 当前工作副本的 Compose | 本机生成并妥善保存，换目录先沿用原项目的密钥 |
| POSTGRES_PASSWORD | database、migrate | 新数据库的 postgres 管理员密码 |
| APP_DB_PASSWORD | migrate、backend | 首次建立 website_reader 的密码，后端以 PGPASSWORD 接收 |
| EDITOR_DB_PASSWORD | migrate、backend | 首次建立 website_editor 的密码，需与其他密码分开 |
| WRITER_CONFIG | Compose | 可选。指向仓库外写作配置的绝对路径。容器中仅 backend 读取 `/run/secrets/activity_writer` |
| PREVIEW_IP | 预览网关 | 只在授权后叠加 compose.https.yaml 时填写，须与证书中的公网 IPv4 一致 |
| PREVIEW_HTTPS_PORT | 预览网关 | 明文跳转的加密目标端口，默认 443。预览也可用已验证能承载 TLS 的 80 |
| SITE_NAME | frontend、backend、collector | 首页首次发布前的园名和 GEO 监测品牌，默认煜青藤幼儿园。变更后重新执行 `docker compose up -d`。旧园名的数据保留在历史中，云端客户编号和名称不受影响。 |
| WEB_PORT | gateway | 回环监听端口，默认 8080 |
| SEED_DEMO | migrate、backend | true 时在路径空缺时写入演示简章，在无已发布版本时提供示例首页和六个栏目。关闭不会删除已保存的演示稿 |
| GEO_RELAY_KEY | backend、collector | 内部请求使用的独立随机值，32 字节小写十六进制，不能用客户凭证替代 |
| GEO_DB_PASSWORD | 工作台 migrate、collector | geo_collector 独立密码 |
| GEO_COMPETITORS | backend、collector | 可选初始值，用半角竖线分隔最多 10 个对比品牌。在[品牌对比](geo-dashboard.md#品牌对比)首次保存后按客户读取园方库，保存空名单只监控本园 |
| GEO_CUSTOMER_ID | backend、collector | 管理员签发的客户 UUID。轮换凭证时保持不变 |
| GEO_API_KEY | collector | 与客户编号配套的服务密钥。开发时使用个人凭证 |
| GEO_DAILY_DETECTION | collector | [定时检测](#定时检测)开关，默认 false。仅在目标园方部署设为 true |
| GEO_API_BASE_URL | 本机联调或独立发布包的 collector | 本机叠加配置默认 `http://geo-qa-api:3000`，发布包按部署环境填写。基础 Compose 使用内置云端地址，忽略旧配置中的此项 |
| GEO_PREVIOUS_API_BASE_URL、GEO_PREVIOUS_API_KEY | 本机联调或独立发布包的 collector | 旧 V2 实例未结束任务的可选查询配置 |
| GEO_NETWORK | 本机联调的两套 Compose | 默认 yqt-geo-private。两个项目必须使用同一名称 |
| apps/geo-server/.env | 独立站 | API_TOKEN 用于旧测试站。新版使用 WORKER_TOKEN 与 VAULT_SECRET，保留已有值 |
| GEO_ADMIN_PORT | 独立站 api | 默认 3001，绑定本机回环地址 |
| GEO_TRUSTED_PROXY_IP | 独立站 api | 默认空，直接使用连接来源。需要按实际出口限制客户时，仅填写覆盖 X-Real-IP 的专用网关在 API 侧的单个 IPv4，见[部署说明](geo-release.md) |
| GEO_MANAGED | 独立站 api、三个网页进程 | 由 compose.integration.yaml 固定为 true，使用托管账号和实时接管。独立站 API 的构建目标为 `managed-api`，旧版独立测试用 `api`。这两个镜像只包含各自的页面和接口。x11vnc 与 Chromium 同镜像，构建时需可访问 Debian 软件源。无新增主机端口或卷。 |
| ADMIN_LOGIN_VERIFIER | 官网 backend、独立站 api | 可选的测试管理员配置，见[共用测试管理员](#共用测试管理员)。留空沿用各自的登录方式 |
| GEO_ADMIN_PASSWORD、GEO_ADMIN_DIGEST | 独立站初始化、api | 维护站管理员账号为 `admin`。初始化脚本生成摘要，容器只接收摘要。设置测试配置后旧摘要不参与认证 |
| GEO_SERVICE_DIGEST、GEO_CUSTOMER_NAME | 独立站 migrate | 首次建立该 UUID 时使用的客户服务凭证 SHA-256 摘要和客户名称。已有客户以数据库为准 |
| GEO_POSTGRES_PASSWORD | 独立站 storage、migrate | 独立数据库管理员密码 |
| GEO_READER_PASSWORD、GEO_WRITER_PASSWORD | 独立站 migrate、api | detection_reader 和 detection_writer 各自独立的密码 |
| CHROMIUM_BASE | start-geo.sh | 可选已有的可信浏览器基础镜像，默认按 Dockerfile 构建 |
| GEO_NPM_MIRROR、GEO_DEBIAN_MIRROR | start-geo.sh | 仅在命令前设置为 1 启用 npm 和浏览器、Debian 构建镜像源 |
| GEO_PLAYWRIGHT_MIRROR | start-geo.sh | 默认跟随 GEO_NPM_MIRROR，可在命令前单独设为 0 或 1 |
| GEO_QA_PROJECT | start-geo.sh | 独立检测站项目名，默认 yqt-lianwen，自定义时在 shell 中 export |
| COMPOSE_PROJECT_NAME | Compose | 同机多副本时写入每份 .env，每人使用不同的英文小写项目名和端口 |

同机运行多套集成副本时，分别设置工作台项目名、维护站项目名、私有网络和两个回环入口端口。两套本地配置文件各自保存，权限为 0600。旧版个人工作区令牌已不参与鉴权。不要在聊天中提供管理员密码或在终端输出配置文件。

工作台数据库名为 kindergarten，检测站数据库名为 detector。真实密码、令牌及数据库导出禁止进入 Git、镜像、Agent 对话和公开日志。已有卷使用初始化时设置的密码。在 .env 直接换值不会重设数据库角色密码。需要轮换时由负责人先备份，在容器里用 psql 的 `\password` 交互命令更新指定角色，再同步 .env 并重建受影响服务。意外遗失配置先找回原有密钥。

修改管理员密码后重新执行初始化以更新摘要，再重建独立站 api。升级时先运行独立站 migrate 到 004，再启动新 api。已有客户自动归入正式客户，启停状态、凭证和历史用量保留。此后在[客户接入](geo-dashboard.md#客户接入)中换发凭证，保持客户 UUID 不变。先等在途批次确认，再更新工作台私有配置并重建 collector。更换客户 ID 时 backend 也需重建。本机配对初始化脚本仍会校验两侧配置，若换发了初始客户凭证，重跑脚本前须同步更新独立站配置的摘要。仅修改初始化环境变量不会改变已登记的凭证或恢复被撤销的密钥。

旧版本的 GEO_LOCAL_ACCESS 已失效，任何环境都需登录。

已有 .env 的开发副本要启用工作台时，备份后运行 `bash scripts/init-env.sh --enable-admin`。再次运行保留非空配置。接着 `docker compose --project-directory apps/website --env-file apps/website/.env up -d --build`，核对 migrate 正常退出。已有数据库角色的密码轮换须使用上一段的流程。保持 127.0.0.1 绑定。上传图片限制为 5 MiB，网关预留了表单开销。

升级已启用工作台的站点时，保留原项目名和卷，重建 backend、frontend、admin 三个服务，刷新工作台。此版没有新增迁移。正式切换前关闭 `SEED_DEMO` 并逐页检查已发布版本，检查 `/api/guide` 中没有含演示标记的页面，复核首页、招生简章和图片。回退到不认识分组的旧程序可能无法编辑新稿，应先冻结写入并用备份副本验证。

### 共用测试管理员

仅用于受控测试环境。两端使用同一份私有配置即可用 `admin` 和同一口令分别登录。官网和 GEO 工作台共用会话，独立检测中心仍需单独登录。此设置不改变客户 API 凭证、采集设备授权或数据库密码。正式使用前请轮换成独立的强密码。

已有私有文件时直接使用。需要新建或轮换时，在仓库根目录用 Bash 执行以下命令。文件保存加盐的 scrypt 校验值，权限为 600，必须像密码一样保管。使用新的文件名，脚本不会覆盖已有文件。

```bash
umask 077
mkdir -p release/admin-test
read -rs -p '测试管理员口令 ' ADMIN_INPUT
printf '%s' "$ADMIN_INPUT" | node scripts/test-admin.mjs create release/admin-test/test-admin.env
unset ADMIN_INPUT
```

先按各自的步骤初始化，升级或迁机时先保留或恢复原配置。通过私有渠道传送上述单行文件，在部署目录的 `.env` 中单独新增或替换 `ADMIN_LOGIN_VERIFIER`，其余配置不变。不要把文件放入 Git、镜像或公开发布包。源码部署可在仓库根目录运行下列命令，分机部署时每台只指定本站的目标文件。

```bash
node scripts/test-admin.mjs apply /secure/test-admin.env apps/website/.env apps/geo-server/.env
```

使用发布包时，目标改为各自发布目录的 `.env`。无 Node.js 的主机可用受控编辑器合入该行。使用新版镜像和 Compose 清单，按原项目名和原叠加文件执行部署步骤，重新创建官网 `backend`、`admin` 及独立站 `api`。仅重启旧容器不会载入新环境。登录两个入口，核对网站和检测中心的访问权限。

官网后端首次看到新的校验值时会将主管理员登录名设为 `admin` 并更新密码，旧会话失效。已停用账号不会被自动启用。相同配置重复启动会保留之后的手动改密、重置或交接。检测中心优先使用该设置，两端没有实时同步改密。要再次统一口令，请生成新文件并在两端重新应用。

结束测试时，先在官网工作台改密，再从两端配置移除该变量，并为检测中心设置新的独立 `GEO_ADMIN_DIGEST`。重建服务后检查登录。官网账号卷会保留最近一次密码，独立站则恢复使用独立摘要。

## 5. 每天如何改代码

以下命令适用于官网开发和云端 GEO 接入。在本机同时运行两个站点时，使用第 2 节的配对脚本重建。第一个终端保留 Watch 和日志，第二个终端进入同一目录执行检查。

```bash
docker compose --project-directory apps/website --env-file apps/website/.env -f apps/website/compose.yaml -f apps/website/compose.dev.yaml up --build --watch
```

在第二个终端中可以定义以下 Bash 函数，按需运行受影响应用的类型检查。

```bash
dcdev() {
  docker compose --project-directory apps/website --env-file apps/website/.env -f apps/website/compose.yaml -f apps/website/compose.dev.yaml "$@"
}
dcdev ps -a
dcdev logs --tail 80 backend
dcdev exec frontend npm run typecheck
dcdev exec admin npm run typecheck
dcdev exec backend npm run typecheck
```

| 修改位置 | 开发者操作 | 验收方式 |
| --- | --- | --- |
| apps/website/shared/ | 官网应用共用的类型变更后重建 | 核对预览和发布 |
| apps/website/frontend/app/ | 在宿主机编辑，Watch 同步至 /app/app | 刷新官网，观察 Next 开发日志 |
| apps/website/admin/src/ | 在宿主机编辑，Watch 同步至 /app/src | 验证 /admin/ 的状态与页面刷新 |
| apps/website/backend/src/ | Watch 同步至 /app/src，tsx 重启 API | 检查 /api/health 和相关业务接口 |
| 各应用的 package.json、package-lock.json | 在工作副本内更新两份文件，Watch 重建服务 | 检查依赖安装和类型检查 |
| apps/website/database/migrations/、apps/website/database/seeds/、迁移程序 | 停止 Watch 后按下一节重建，检查历史 | 核对迁移退出码和只读权限 |
| Compose、Dockerfile、tsconfig、网关、环境变量、其他未监听路径 | 停止 Watch 并重新执行带 --build 的启动命令 | 检查配置、镜像和真实请求 |

主机文件是提交依据。直接修改容器内文件的变动可能在重建后消失。开发环境文件同步为主机向容器单向传输。新增本地依赖时优先在模块目录使用 Node 24 的 npm 维护锁文件。只有 Docker 时，也可以在 macOS/Linux 仓库根目录使用一次性容器，例如下方以替换后的包名向 backend 增加依赖。

```bash
docker run --rm --user "$(id -u):$(id -g)" -e HOME=/tmp \
  -v "$PWD/apps/website/backend:/app" -w /app node:24-bookworm-slim \
  npm install --package-lock-only 包名
```

检查清单与锁文件的差异后，用容器重建验证。运行时镜像通常不含开发依赖，类型检查在 development 目标中执行。Watch 正运行时，使用 `dcdev` 管理该项目，避免基础配置把开发容器替换为运行镜像。

## 6. 数据库升级、备份和恢复

新迁移命名方式与历史校验规则见 [数据库说明](database.md)。先在个人副本演练。迁移镜像在构建时复制 SQL，修改脚本后要重新构建。共享环境先备份，检查拟执行的代码，确认旧 API 与新结构的兼容性。可能破坏兼容性时先安排维护窗口。以下命令适用于官网基础配置，含云端 GEO 接入。本机双站联调按第 2 节的独立启动步骤更新。

```bash
docker compose --project-directory apps/website --env-file apps/website/.env up -d --build
docker compose --project-directory apps/website --env-file apps/website/.env ps -a
docker compose --project-directory apps/website --env-file apps/website/.env logs --tail 80 migrate
docker compose --project-directory apps/website --env-file apps/website/.env exec database psql -U postgres -d kindergarten -c 'TABLE public.schema_migrations;'
```

备份示例。使用当前项目的 Compose 命令，服务器上给 docker 添加 sudo。导出逻辑备份到当前用户的受保护目录，校验可读后另行保存到可靠的备份位置。

```bash
umask 077
mkdir -p "$HOME/team-db-backups"
backup="$HOME/team-db-backups/website-$(date +%Y%m%d-%H%M%S).dump"
docker compose --project-directory apps/website --env-file apps/website/.env exec -T database pg_dump -U postgres -d kindergarten -Fc > "$backup"
docker compose --project-directory apps/website --env-file apps/website/.env exec -T database pg_restore --list < "$backup"
```

检测站需单独备份。在同一个终端定义第 2 节的 `detector_geo` 函数后执行。

```bash
umask 077
mkdir -p "$HOME/team-db-backups"
detector_backup="$HOME/team-db-backups/detector-$(date +%Y%m%d-%H%M%S).dump"
detector_geo exec -T storage pg_dump -U postgres -d detector -Fc > "$detector_backup"
detector_geo exec -T storage pg_restore --list < "$detector_backup"
```

独立站数据库备份可能包含未确认的临时原文，需限制访问并管理备份留存。数据库之外单独备份受保护配置、vault 及浏览器卷，确保备份时无任务写入。严禁让多个服务实例同时使用同一浏览器目录。两套数据库、两个迁移服务和各自的卷不可交叉使用。

数据库导出不含图片与登录凭据。请在导出前协调暂停写入，同一批次备份三份数据。以下命令沿用上面的 backup 变量和受保护目录。旧版没有账号卷时仅备份已有的数据。账号归档包含敏感散列值，不得放入仓库或公开共享。

```bash
docker compose --project-directory apps/website --env-file apps/website/.env exec -T backend tar -C /app/media -cf - . > "$backup.media.tar"
tar -tf "$backup.media.tar" > /dev/null
docker compose --project-directory apps/website --env-file apps/website/.env exec -T backend tar -C /app/accounts -cf - . > "$backup.accounts.tar"
tar -tf "$backup.accounts.tar" > /dev/null
```

恢复演练在新的隔离 Compose 项目中执行。替换示例项目名并保持每次演练独立。新建数据库时只启动 database，等待 pg_isready 成功再恢复。以下命令使用上一步的 backup 变量。恢复目标需为空，禁止覆盖共享库。

```bash
docker compose --project-directory apps/website --env-file apps/website/.env -p restore-check up -d --wait database
docker compose --project-directory apps/website --env-file apps/website/.env -p restore-check exec -T database pg_restore -U postgres -d kindergarten --exit-on-error --no-owner --no-privileges < "$backup"
docker compose --project-directory apps/website --env-file apps/website/.env -p restore-check run --rm --build -e SEED_DEMO=false migrate
docker compose --project-directory apps/website --env-file apps/website/.env -p restore-check run --rm -T --build --no-deps backend tar -C /app/media -xf - < "$backup.media.tar"
docker compose --project-directory apps/website --env-file apps/website/.env -p restore-check run --rm -T --no-deps backend tar -C /app/accounts -xf - < "$backup.accounts.tar"
docker compose --project-directory apps/website --env-file apps/website/.env -p restore-check exec database psql -U postgres -d kindergarten -c 'SELECT path, title FROM web.servable_page;'
docker compose --project-directory apps/website --env-file apps/website/.env -p restore-check down
```

恢复后由迁移服务创建或复用本环境的只读角色并授予视图权限。down 保留具名卷，再做恢复演练时更换项目名。仅当拥有明确授权且确认备份可用时才能删除指定卷。避免对共享环境运行 down -v、volume prune 和 system prune。

## 7. 云服务器交接与更新

本节用于官网和内容后台的交接。启用 GEO 另按[独立部署说明](geo-release.md)配置服务。旧目录升级必须同时核对 postgres_data、site_accounts、site_images 以及项目名。

**预览期间。** 在 GitHub 合并前，登录云服务器后用以下命令检查正在运行的环境。预览目录名与实际项目名不同，所有 Compose 命令都要带 `-p team-website`，包括第 6 节的备份命令。省略它可能让 Compose 选中另一套容器和数据卷。请勿在此目录执行个人开发的初始化和 Watch 命令。

```bash
cd ~/team-website-preview
sudo docker compose -p team-website ps -a
sudo docker compose -p team-website logs --tail 30 migrate
curl -fsS http://127.0.0.1:8080/api/health
sudo docker compose -p team-website exec -T backend node --input-type=module - http://gateway --demo < scripts/verify.mjs
```

**首次交接。** 初次联调使用服务器的 `~/team-website-preview` 目录和固定 Compose 项目名 `team-website`。当项目负责人把本次文件合并到 GitHub main 后，服务器的 `~/team-website` 才能接管。两个目录操作的是同一套容器和卷，请使用同一份 .env。先查看工作区，若有未提交改动先与负责人协调。

```bash
cd ~/team-website
git status -sb
git switch main
git pull --ff-only
test -f apps/website/compose.yaml
test -f .gitignore
git check-ignore apps/website/.env
```

确认上述文件存在且 Git 忽略 .env 后，再执行一次复制。若已有 .env，则保留并由部署人核对是否对应原有数据库卷。

```bash
if [ ! -e apps/website/.env ]; then
  install -m 600 ~/team-website-preview/.env apps/website/.env
fi
sudo docker compose --project-directory apps/website --env-file apps/website/.env -p team-website config --quiet
sudo docker compose --project-directory apps/website --env-file apps/website/.env -p team-website up -d --build
sudo docker compose --project-directory apps/website --env-file apps/website/.env -p team-website ps -a
sudo docker compose --project-directory apps/website --env-file apps/website/.env -p team-website exec -T backend node --input-type=module - http://gateway --published < scripts/verify.mjs
```

**以后每次发布。** 在已交接的目录中核对分支与提交，用 `git pull --ff-only` 获取合并结果，检查变更及迁移，执行上面四条 sudo 命令。只使用单一部署负责人更新共享环境。新的独立服务器没有预览目录时，按首次启动流程创建自己的配置和数据卷。

**访问。** 在个人电脑执行以下命令，将账号与服务器地址换成团队提供的值。保持窗口开启，打开 [官网](http://127.0.0.1:18080/admissions) 或 [管理端](http://127.0.0.1:18080/admin/)。已占用 18080 时只需改左侧本地端口和浏览器地址。

```bash
ssh -N -L 127.0.0.1:18080:127.0.0.1:8080 用户名@服务器地址
```

**回退。** 发布前记录已验证的提交号和备份位置。若仅应用回退且数据结构兼容，用独立工作目录构建已验证版本，沿用同一项目名与密钥。若迁移历史已变化，优先提供兼容修复迁移，在隔离环境验证后再部署。回滚应用不会自动回滚数据。

## 8. 常见故障定位

| 现象 | 先查什么 |
| --- | --- |
| 无法访问 Docker socket | 核对主机、context 和账号。云主机由部署人使用 sudo，普通成员通过 SSH 隧道访问。 |
| 镜像下载超时 | 先检查基础镜像与网络。腾讯云内网加速器仅适用于云内主机。npm ci 请求 npm 仓库，需单独检查。 |
| PostgreSQL 健康但 migrate 失败 | 看 migrate 日志，核对历史文件、实际卷、管理员密码及 SQL。失败时后端启动会等待。 |
| 后端 503 | 核对业务密码与已有角色，确认 web.servable_page 的权限和数据库服务状态。 |
| 官网没有招生页 | 检查 /api/pages 的 404、SEED_DEMO 和当前上线指针。已存在的页面不会由演示脚本重新发布。 |
| 网关 502 或页面无变化 | 看 gateway 和对应应用日志，核对 Compose 模式、项目名、监听目录、容器健康及服务地址。 |
| 端口冲突或出现空数据库 | 核对 WEB_PORT、项目名与卷名。修改 Compose 项目名会选择另一套容器和数据卷。 |
| 工作台 GEO 接口 401 或 403 | 从本站使用主管理员登录。核对会话有效期、同源 Origin、X-Site-Editor 及网关转发协议。 |
| 平台全部暂不可用 | 检查 collector。云端接入由管理员核对凭证、Docker 出口放行、证书和采集机状态。本机联调另查私有网络和独立站 api。 |
| 接管窗口无法连接 | 确认已刷新维护站并登录、使用配置中的本机地址，检查网页进程和 API 健康状态。接管使用同源 WebSocket，切勿映射 5900、3100 或浏览器调试端口。旧标签页关闭后再点击接管。 |
| 检测站登录失败 | 核对 127.0.0.1、GEO_ADMIN_PORT 与本人配置，确认已刷新密码摘要并重建 api。 |
| 结果已回传但数据总览或提及率为空 | 核对客户、SITE_NAME、日期与平台。只有完整、联网已验证且正文非空的回答进入分析。 |
| Git 拉取后页面仍是旧版 | 确认服务器运行目录、HEAD 与镜像构建时间，再重新构建受影响服务。 |

## 9. 给接手 Agent 的交接格式

记录工作副本、Git 分支、Compose 项目名、模式、改动服务、是否迁移、执行命令和可复查结果。敏感信息使用变量名。清楚说明哪些检查只验证了配置、哪些已在引擎上实际运行、哪些已在浏览器验证。第 7 节针对内部联调站。独立预览站另见[加密预览](https.md)，账号交接见[工作台手册](admin.md)。
