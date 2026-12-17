# Docker 开发与联调手册

面向四位开发者和操作仓库的 Agent。首期为单园官网。团队用 Git 共享源码、锁文件、Dockerfile、Compose 和 SQL，每个环境使用自己的密码与数据库卷。所有命令从仓库根目录运行。操作前先确认当前 Docker 主机和项目，尤其是远程 SSH 会话。

## 1. 先判断在哪台机器上工作

| 场景 | 执行位置 | 运行方式 |
| --- | --- | --- |
| 个人日常开发 | 个人电脑、独立工作副本 | 基础 Compose 叠加开发配置，开启 Watch |
| 干净构建验收 | 个人电脑或隔离环境 | 基础 Compose，构建运行镜像，通过网关验证 |
| 四人共同联调 | 云服务器，由部署负责人操作 | 固定项目名 team-website，基础 Compose，使用受控 .env |
| 访问团队内部测试站 | 各成员自己电脑 | SSH 转发到云服务器回环端口，各用各的 SSH 账号 |
| 访问授权的独立预览站 | 园方与同学的浏览器 | 直接打开 [HTTPS 预览地址](https.md)，编辑者使用个人账号 |

运行下列命令。Docker 需要已启动，命令行需能连接到所选 Docker 引擎。项目使用 Compose v2，建议 2.32 或以上，开发机可用 Docker Desktop 或 Linux 上的 Engine 与 Compose 插件。初始化脚本用 Bash 和 OpenSSL。Windows 建议在 WSL2 文件系统里克隆并执行。

```bash
git status -sb
docker context show
docker version
docker compose version
docker buildx version
```

服务器账号若受 Docker socket 权限限制，使用 `sudo docker ...`。只需访问联调网页的成员用 SSH 转发即可。密码由账号本人在终端中输入。Agent 遇到权限不足时记录阻塞步骤，避免修改 socket 权限、用户组或 sudo 策略。

## 2. 先跑通一个真实请求

以下步骤适合全新的个人项目副本。首次下载镜像和依赖需要网络，构建时可用 `docker compose --progress plain build` 查看逐项输出。

```bash
bash scripts/init-env.sh --demo
docker compose config --quiet
docker compose -f compose.yaml -f compose.dev.yaml config --quiet
docker compose up -d --build
docker compose ps -a
docker compose logs --tail 30 migrate
```

- 脚本只在 .env 缺失时生成密码。`--demo` 允许插入虚构的招生简章。空库开发若希望自行录入内容，首次执行使用 `bash scripts/init-env.sh`。
- `config --quiet` 成功时通常没有输出。完整 `config` 会展开密码，排查时只取 `--services`、`--images` 或 `--volumes`。
- 等五个常驻服务变成 healthy。迁移服务 `migrate` 状态应为 `Exited (0)`，它按设计完成一次就退出。初始化首次出现 `应用迁移 001_single_site.sql`，后续正常复跑只需看到完成提示。

浏览器打开 [官网](http://127.0.0.1:8080/)、[招生简章](http://127.0.0.1:8080/admissions) 和 [管理端](http://127.0.0.1:8080/admin/)。登录页的“查看公开版本与服务状态”可检查当前简章。登录后的图文、草稿与发布验收见[工作台手册](admin.md)。若改过 WEB_PORT，相应替换地址中的 8080。

```bash
curl -fsS http://127.0.0.1:8080/api/health
curl -sS -i 'http://127.0.0.1:8080/api/pages?path=%2Fadmissions'
docker compose exec -T backend node --input-type=module - http://gateway --published < scripts/verify.mjs
```

健康检查应返回 `{"status":"ok","database":"ok"}`。验收脚本检查网关、错误响应、官网内容和管理端脚本。根据预期状态选择参数，后续服务器命令也适用。

- `--published`（默认，兼容旧参数 `--demo`）要求页面 API 返回 200，首页与招生页标题均与 API 一致。
- `--unpublished` 用于空库或已下架场景，要求页面 API 返回 404，首页与招生页均显示“暂无公开内容”。

主机已装 Node 24 时也可运行 `node scripts/verify.mjs http://127.0.0.1:8080 --published`。验收参数只检查状态，不会写入或下架内容。

## 3. 容器设计与边界

| 服务 | 运行内容 | 容器内入口 | 启动或健康条件 |
| --- | --- | --- | --- |
| database | PostgreSQL 17，具名卷 postgres_data | database:5432 | pg_isready 通过 TCP 确认服务可用 |
| migrate | Node + pg，按序执行 SQL 并授权 | 无 HTTP 端口 | 等数据库健康，成功退出 |
| backend | NestJS，公开只读与编辑连接分开，图片存入 site_images，账号凭据存入 site_accounts | backend:3000 | 等迁移成功，/api/health 能读到公开视图 |
| frontend | Next.js，服务端按请求渲染 | frontend:3000 | 等后端健康，/healthz 返回 200 |
| admin | 构建模式由 Nginx 提供静态文件，开发模式由 Vite 提供 | admin:5173/admin/ | 独立启动，/admin/ 返回 200 |
| gateway | Nginx 同源入口和 WebSocket 代理 | gateway:80 | 等三个应用健康，反代 /api/health 成功 |

基础配置只发布 `127.0.0.1:${WEB_PORT}:80`。官网使用 / 和 /admissions，管理端与其资源使用 /admin/，后端保留 /api/ 前缀。Docker 通过服务名解析地址。容器内的 localhost 指向该容器自身。管理端浏览器使用相对路径，Next.js 服务端读取 INTERNAL_API_URL，API 使用 PGHOST=database。主机 5432 无需监听，也不需要另装 PostgreSQL。

`backend/Dockerfile` 从仓库根目录构建，使用根 .dockerignore 限制输入。migration 目标包含脚本与 SQL，runtime 目标运行编译后的 API 和生产依赖。官网运行 Next standalone 和静态资源，管理端运行 Vite 构建产物。三个应用的开发目标都包含 TypeScript 和开发依赖。网关配置来自 deploy/nginx.conf。镜像与数据库卷为两个独立生命周期。

## 4. 环境变量与密钥

| 文件或变量 | 使用者 | 修改规则 |
| --- | --- | --- |
| .env.example | 所有成员 | 只提交变量名、空密码和可公开默认值 |
| .env | 当前工作副本的 Compose | 本机生成并妥善保存，换目录先沿用原项目的密钥 |
| POSTGRES_PASSWORD | database、migrate | 新数据库的 postgres 管理员密码 |
| APP_DB_PASSWORD | migrate、backend | 首次建立 website_reader 的密码，后端以 PGPASSWORD 接收 |
| EDITOR_DB_PASSWORD | migrate、backend | 首次建立 website_editor 的密码，需与其他密码分开 |
| PREVIEW_IP | 预览网关 | 只在授权后叠加 compose.https.yaml 时填写，须与证书中的公网 IPv4 一致 |
| PREVIEW_HTTPS_PORT | 预览网关 | 明文跳转的加密目标端口，默认 443。预览也可用已验证能承载 TLS 的 80 |
| SITE_NAME | frontend、backend | 首页首次发布前的园名，默认示范幼儿园 |
| WEB_PORT | gateway | 回环监听端口，默认 8080 |
| SEED_DEMO | migrate、backend | true 时在路径空缺时写入演示简章，在无已发布版本时提供示例首页和六个栏目。关闭不会删除已保存的演示稿 |
| COMPOSE_PROJECT_NAME | Compose | 同机多副本时写入每份 .env，每人使用不同的英文小写项目名和端口 |

容器内数据库名固定为 kindergarten，角色和服务名在 compose.yaml 统一设置。真实密码、令牌及数据库导出禁止进入 Git、镜像、Agent 对话和公开日志。已有卷使用初始化时设置的密码。在 .env 直接换值不会重设数据库角色密码。需要轮换时由负责人先备份，在容器里用 psql 的 `\password` 交互命令更新指定角色，再同步 .env 并重建受影响服务。意外遗失配置先找回原有密钥。

已有 .env 的开发副本要启用工作台时，备份后运行 `bash scripts/init-env.sh --enable-admin`。再次运行保留非空配置。接着 `docker compose up -d --build`，核对 migrate 正常退出。已有数据库角色的密码轮换须使用上一段的流程。保持 127.0.0.1 绑定。上传图片限制为 5 MiB，网关预留了表单开销。

升级已启用工作台的站点时，保留原项目名和卷，重建 backend、frontend、admin 三个服务，刷新工作台。此版没有新增迁移。正式切换前关闭 `SEED_DEMO` 并逐页检查已发布版本，检查 `/api/guide` 中没有含演示标记的页面，复核首页、招生简章和图片。回退到不认识分组的旧程序可能无法编辑新稿，应先冻结写入并用备份副本验证。

## 5. 每天如何改代码

先在个人分支上启动开发模式。第一个终端保留 Watch 和日志，第二个终端进入同一目录执行检查。

```bash
docker compose -f compose.yaml -f compose.dev.yaml up --build --watch
```

在第二个终端中可以定义以下 Bash 函数，按需运行受影响应用的类型检查。

```bash
dcdev() {
  docker compose -f compose.yaml -f compose.dev.yaml "$@"
}
dcdev ps -a
dcdev logs --tail 80 backend
dcdev exec frontend npm run typecheck
dcdev exec admin npm run typecheck
dcdev exec backend npm run typecheck
```

| 修改位置 | 开发者操作 | 验收方式 |
| --- | --- | --- |
| frontend/app/ | 在宿主机编辑，Watch 同步至 /app/app | 刷新官网，观察 Next 开发日志 |
| shared/ | 跨应用类型变更时重建三端 | 复测工作台预览和官网 |
| admin/src/ | 在宿主机编辑，Watch 同步至 /app/src | 验证 /admin/ 的状态与页面刷新 |
| backend/src/ | Watch 同步至 /app/src，tsx 重启 API | 检查 /api/health 和相关业务接口 |
| 各应用的 package.json、package-lock.json | 在工作副本内更新两份文件，Watch 重建服务 | 检查依赖安装和类型检查 |
| database/migrations/、database/seeds/、迁移程序 | 停止 Watch 后按下一节重建，检查历史 | 核对迁移退出码和只读权限 |
| Compose、Dockerfile、tsconfig、网关、环境变量、其他未监听路径 | 停止 Watch 并重新执行带 --build 的启动命令 | 检查配置、镜像和真实请求 |

主机文件是提交依据。直接修改容器内文件的变动可能在重建后消失。开发环境文件同步为主机向容器单向传输。新增本地依赖时优先在模块目录使用 Node 24 的 npm 维护锁文件。只有 Docker 时，也可以在 macOS/Linux 仓库根目录使用一次性容器，例如下方以替换后的包名向 backend 增加依赖。

```bash
docker run --rm --user "$(id -u):$(id -g)" -e HOME=/tmp \
  -v "$PWD/backend:/app" -w /app node:24-bookworm-slim \
  npm install --package-lock-only 包名
```

检查清单与锁文件的差异后，用容器重建验证。运行时镜像通常不含开发依赖，类型检查在 development 目标中执行。Watch 正运行时，使用 `dcdev` 管理该项目，避免基础配置把开发容器替换为运行镜像。

## 6. 数据库升级、备份和恢复

新迁移命名方式与历史校验规则见 [数据库说明](database.md)。先在个人副本演练。迁移镜像在构建时复制 SQL，修改脚本后要重新构建。共享环境先备份，检查拟执行的代码，确认旧 API 与新结构的兼容性。可能破坏兼容性时先安排维护窗口。

```bash
docker compose up -d --build
docker compose ps -a
docker compose logs --tail 80 migrate
docker compose exec database psql -U postgres -d kindergarten -c 'TABLE public.schema_migrations;'
```

备份示例。使用当前项目的 Compose 命令，服务器上给 docker 添加 sudo。导出逻辑备份到当前用户的受保护目录，校验可读后另行保存到可靠的备份位置。

```bash
umask 077
mkdir -p "$HOME/team-db-backups"
backup="$HOME/team-db-backups/website-$(date +%Y%m%d-%H%M%S).dump"
docker compose exec -T database pg_dump -U postgres -d kindergarten -Fc > "$backup"
docker compose exec -T database pg_restore --list < "$backup"
```

数据库导出不含图片与登录凭据。请在导出前协调暂停写入，同一批次备份三份数据。以下命令沿用上面的 backup 变量和受保护目录。旧版没有账号卷时仅备份已有的数据。账号归档包含敏感散列值，不得放入仓库或公开共享。

```bash
docker compose exec -T backend tar -C /app/media -cf - . > "$backup.media.tar"
tar -tf "$backup.media.tar" > /dev/null
docker compose exec -T backend tar -C /app/accounts -cf - . > "$backup.accounts.tar"
tar -tf "$backup.accounts.tar" > /dev/null
```

恢复演练在新的隔离 Compose 项目中执行。替换示例项目名并保持每次演练独立。新建数据库时只启动 database，等待 pg_isready 成功再恢复。以下命令使用上一步的 backup 变量。恢复目标需为空，禁止覆盖共享库。

```bash
docker compose -p restore-check up -d --wait database
docker compose -p restore-check exec -T database pg_restore -U postgres -d kindergarten --exit-on-error --no-owner --no-privileges < "$backup"
docker compose -p restore-check run --rm --build -e SEED_DEMO=false migrate
docker compose -p restore-check run --rm -T --build --no-deps backend tar -C /app/media -xf - < "$backup.media.tar"
docker compose -p restore-check run --rm -T --no-deps backend tar -C /app/accounts -xf - < "$backup.accounts.tar"
docker compose -p restore-check exec database psql -U postgres -d kindergarten -c 'SELECT path, title FROM web.servable_page;'
docker compose -p restore-check down
```

恢复后由迁移服务创建或复用本环境的只读角色并授予视图权限。down 保留具名卷，再做恢复演练时更换项目名。仅当拥有明确授权且确认备份可用时才能删除指定卷。避免对共享环境运行 down -v、volume prune 和 system prune。

## 7. 云服务器交接与更新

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
test -f compose.yaml
test -f .gitignore
git check-ignore .env
```

确认上述文件存在且 Git 忽略 .env 后，再执行一次复制。若已有 .env，则保留并由部署人核对是否对应原有数据库卷。

```bash
if [ ! -e .env ]; then
  install -m 600 ~/team-website-preview/.env .env
fi
sudo docker compose -p team-website config --quiet
sudo docker compose -p team-website up -d --build
sudo docker compose -p team-website ps -a
sudo docker compose -p team-website exec -T backend node --input-type=module - http://gateway --published < scripts/verify.mjs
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
| Git 拉取后页面仍是旧版 | 确认服务器运行目录、HEAD 与镜像构建时间，再重新构建受影响服务。 |

## 9. 给接手 Agent 的交接格式

记录工作副本、Git 分支、Compose 项目名、模式、改动服务、是否迁移、执行命令和可复查结果。敏感信息使用变量名。清楚说明哪些检查只验证了配置、哪些已在引擎上实际运行、哪些已在浏览器验证。第 7 节针对内部联调站。独立预览站另见[加密预览](https.md)，账号交接见[工作台手册](admin.md)。
