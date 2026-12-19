# team-website

这是四人协作开发的单园官网。首页从园所介绍、班级与课程、师资团队、园所环境、一日生活、招生简章和联系与参观中提取内容。园方可在[官网工作台](docs/admin.md)按栏目改图文、保存草稿、预览、发布、隐藏或恢复历史版本。第一阶段复用[现有五张业务表](docs/database.md)。开发前请阅读[四人协作与验收](docs/development.md)和[技术选型](TECH_STACK.md)。使用 Agent 时遵循[仓库约定](AGENTS.md)。

独立的 GEO 工作台供主管理员管理问题、发起检测、分析回答。云端 GEO 站负责设备登记、调度、定向试问和客户用量统计。各平台网页登录与人工验证留在对应的 Windows 采集机。

开发前请阅读[协作与验收](docs/development.md)、[技术选型](TECH_STACK.md)和[仓库约定](AGENTS.md)。

工作台可选 DeepSeek、豆包、千问、腾讯元宝、Kimi 和百度文心，每批最多 10 题、60 项。实际可选平台取决于检测站连接情况。DeepSeek 使用官方 API。

[Windows 采集端](docs/geo-installer.md)安装后双击桌面上的「联问 GEO 采集端」。在「平台管理」中打开专用浏览器完成登录，保存选择后点击「开始接收任务」。客户端主动连接云端，浏览器接口只监听本机。管理员在云端「采集管理」查看各平台可用和空闲的采集机，登记后续设备或点设备旁的「测试」。下方 Docker 环境独立运行。

## 源码目录

| 应用 | 路径 | 发布入口 |
| --- | --- | --- |
| 官网与工作台 | [apps/website](apps/website/) | `node scripts/pack-services.mjs customer ../release/customer v1` |
| GEO 检测站 | [apps/geo-server](apps/geo-server/) | `node scripts/pack-services.mjs geo ../release/geo v1` |
| Windows 采集端 | [apps/geo-worker](apps/geo-worker/) | `node scripts/pack-windows.mjs ../release/windows`，再[构建桌面安装包](docs/geo-installer.md#从源代码构建) |

共享类型和工具位于 [packages](packages/)。命令从仓库根目录执行，输出到新目录。升级旧副本前先按[配置迁移说明](docs/geo-repository.md#从旧目录升级本地副本)核对环境文件和项目名，保留原卷。

## 独立交付

先按[仓库边界索引](docs/geo-repository.md)定位三端代码。GEO 团队使用 [Linux 镜像离线包和迁机工具](apps/geo-server/deploy/MIGRATE.md)及 [Windows 安装程序](docs/geo-installer.md)。园方仅访问工作台。

按[三端独立部署](docs/geo-release.md)从同一仓库分别打包。客户仅接收官网和工作台应用镜像、部署清单与本园配置。Linux GEO 端和 Windows 采集端单独升级。Windows 主动发起加密连接。

## 本机启动官网工作台和 GEO 检测站

使用 Node.js 24、Git、Docker Engine 或 Docker Desktop、Compose 2.32 及以上版本、Bash 和 OpenSSL。Windows 可在 WSL2 中运行。命令均从仓库根目录执行。已有环境先核对 Docker 项目名和端口，按[升级步骤](docs/geo-dashboard.md)备份并确认没有在途任务。

```bash
git status -sb
docker context show
docker compose ls -a
bash scripts/init-geo.sh
bash scripts/start-geo.sh
```

Mac 本机可单独启用[千问夸克扩展](docs/DOCKER.md#千问夸克扩展)，在独立站配置 `QWEN_TRANSPORT=quark`，启动容器后运行 `node apps/geo-worker/quark/start.mjs`。豆包、元宝和 DeepSeek 保持原来的采集方式。

GEO 工作台与官网后台共用主管理员账号和会话，菜单和页面独立。受邀编辑仍可按原权限管理官网，无法查看或提交 GEO 检测。首次部署按[账号交接说明](docs/admin.md)激活主管理员，已有账号沿用原登录名和密码。 启动脚本只检查访问边界，不会向 AI 平台提问。

| 入口 | 用法 |
| --- | --- |
| [GEO管理](http://127.0.0.1:8080/admin/geo) | 每个客户共享一套问题和平台设置，手动开始检测，查看当前进度和历史回答 |
| [数据总览](http://127.0.0.1:8080/admin/dashboard) | 查看本园检测的有效回答和分析，首次没有数据时可前往 GEO管理 |
| [提及率](http://127.0.0.1:8080/admin/mentions) | 按平台、时间和问法查看提及率、推荐位与原话，导出筛选结果 |
| [品牌对比](http://127.0.0.1:8080/admin/brands) | 比较各品牌分平台提及率、合计推荐位和每日趋势 |
| [独立 GEO 维护站](http://127.0.0.1:3001/) | 仅限管理员 DingYi 登录，初始密码保存在本机 `apps/geo-server/.env` 的 `GEO_ADMIN_PASSWORD` 中 |
| [官网后台](http://127.0.0.1:8080/admin/) | 账号管理、官网内容编辑、预览和发布 |
| [发布检查](http://127.0.0.1:8080/admin/publication) | 刷新并核对官网上已发布的招生简章 |

官网入口使用 `WEB_PORT`，默认 8080。如将 WEB_PORT 设为 8082，可直接打开 [GEO管理](http://127.0.0.1:8082/admin/geo) 和[数据总览](http://127.0.0.1:8082/admin/dashboard)。管理员需要先在独立站配置平台，首次联调请选一个可用平台和一个虚构问题。使用原版浏览器时，三个网页平台均支持在维护站通过 noVNC 接管。千问使用夸克扩展时，由管理员在专用夸克窗口操作。检测中出现验证时，由管理员在十分钟窗口内处理，工作台继续显示检测进度。详情见[操作、用量与验收](docs/geo-dashboard.md)。

## 单独启动官网和内容管理后台

全新个人副本首次初始化加 `--demo`，即可预览官网插画、六个园所栏目、招生简章和入园问答。此开关只影响官网，不会添加 GEO 样本。已有配置会保留，切换本机预览模式见 [Docker 手册](docs/DOCKER.md#2-先跑通一个真实请求)。

```bash
bash scripts/init-env.sh --demo
docker compose --project-directory apps/website --env-file apps/website/.env config --quiet
docker compose --project-directory apps/website --env-file apps/website/.env up -d --build
docker compose --project-directory apps/website --env-file apps/website/.env ps -a
docker compose --project-directory apps/website --env-file apps/website/.env exec -T backend node --input-type=module - http://gateway --homepage-demo < scripts/verify.mjs
```

未启用演示且没有已发布简章时，验收参数换成 `--unpublished`。启动完成后打开 [官网](http://127.0.0.1:8080/)、[工作台](http://127.0.0.1:8080/admin/) 和 [接口健康状态](http://127.0.0.1:8080/api/health)。演示副本应显示“招生简章（演示）”。空库未启用演示时看到“暂无公开内容”符合预期。

工作台用账号和密码登录。首次运行由部署人按[工作台交接说明](docs/admin.md)生成一次性邀请，给主管理员设置密码。登录名默认为 `admin`，交接后以实际设置为准。成员通过「账号管理」领取各自的邀请。不要分享数据库密码或 .env。

园方与同学可在浏览器直接打开负责人提供的 HTTPS 预览地址。上方的本机链接用于独立开发。默认配置只监听本机，公网预览需单独授权并按[加密预览部署说明](docs/https.md)配置。

## 开发与维护

基础官网开发可运行 `docker compose --project-directory apps/website --env-file apps/website/.env -f apps/website/compose.yaml -f apps/website/compose.dev.yaml up --build --watch`。进行 GEO 联调时保持使用两套对应的 Compose 文件和项目名，避免用基础启动命令替换运行中的集成服务。

- [Docker 操作手册](docs/DOCKER.md)
- [请求路径与系统架构](docs/architecture.md)
- [数据库设计与迁移](docs/database.md)
- [官网工作台接口](docs/openapi.yaml)与[检测服务接口](apps/geo-server/openapi.v2.json)
