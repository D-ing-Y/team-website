# team-website

单园官网展示已发布的招生简章。官网工作台供客户和信息科管理问题、发起 GEO 检测、分析回答。云端 GEO 站负责设备登记、调度、定向试问和客户用量统计。各平台网页登录与人工验证留在对应的 Windows 采集机。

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
bash scripts/init-geo.sh --local
bash scripts/start-geo.sh --local
```

Mac 本机可单独启用[千问夸克扩展](docs/DOCKER.md#千问夸克扩展)，在独立站配置 `QWEN_TRANSPORT=quark`，启动容器后运行 `node apps/geo-worker/quark/start.mjs`。豆包、元宝和 DeepSeek 保持原来的采集方式。

`--local` 只供受控的个人电脑使用。该模式允许本机工作台直接查看本园数据并发起可能产生费用的检测。默认关闭，勿对共享或公网环境开启。首次运行只生成所需配置、构建镜像、启动服务并进行只读检查，不会向 AI 平台提问。

| 入口 | 用法 |
| --- | --- |
| [GEO管理](http://127.0.0.1:8080/admin/geo) | 每个客户共享一套问题和平台设置，手动开始检测，查看当前进度和历史回答 |
| [数据总览](http://127.0.0.1:8080/admin/dashboard) | 查看本园检测的有效回答和分析，首次没有数据时可前往 GEO管理 |
| [独立 GEO 维护站](http://127.0.0.1:3001/) | 仅限管理员 DingYi 登录，初始密码保存在本机 `apps/geo-server/.env` 的 `GEO_ADMIN_PASSWORD` 中 |
| [发布检查](http://127.0.0.1:8080/admin/) | 刷新并核对官网上已发布的招生简章 |

官网入口使用 `WEB_PORT`，默认 8080。本次集成副本使用 8082，可直接打开 [GEO管理](http://127.0.0.1:8082/admin/geo) 和[数据总览](http://127.0.0.1:8082/admin/dashboard)。管理员需要先在独立站配置平台，首次联调请选一个可用平台和一个虚构问题。使用原版浏览器时，三个网页平台均支持在维护站通过 noVNC 接管。千问使用夸克扩展时，由管理员在专用夸克窗口操作。检测中出现验证时，由管理员在十分钟窗口内处理，工作台继续显示检测进度。详情见[操作、用量与验收](docs/geo-dashboard.md)。

## 仅启动官网和发布检查

在全新个人副本中可单独使用基础 Compose。若需要一份已发布的虚构招生简章，首次初始化加 `--demo`。已有本地配置和数据库卷会保留，旧 GEO 演示样本不参与工作台统计。

```bash
bash scripts/init-env.sh --demo
docker compose --project-directory apps/website --env-file apps/website/.env config --quiet
docker compose --project-directory apps/website --env-file apps/website/.env up -d --build
docker compose --project-directory apps/website --env-file apps/website/.env ps -a
docker compose --project-directory apps/website --env-file apps/website/.env exec -T backend node --input-type=module - http://gateway --published < scripts/verify.mjs
```

访问[官网](http://127.0.0.1:8080/admissions)、[发布检查](http://127.0.0.1:8080/admin/)和[接口健康状态](http://127.0.0.1:8080/api/health)。空库未启用演示或已下架时，应看到“暂无公开内容”，验收参数改用 `--unpublished`。

## 开发与维护

基础官网开发可运行 `docker compose --project-directory apps/website --env-file apps/website/.env -f apps/website/compose.yaml -f apps/website/compose.dev.yaml up --build --watch`。进行 GEO 联调时保持使用两套对应的 Compose 文件和项目名，避免用基础启动命令替换运行中的集成服务。

- [Docker 操作手册](docs/DOCKER.md)
- [请求路径与系统架构](docs/architecture.md)
- [数据库设计与迁移](docs/database.md)
- [官网工作台接口](docs/openapi.yaml)与[检测服务接口](apps/geo-server/openapi.v2.json)
