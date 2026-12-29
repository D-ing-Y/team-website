# team-website

**第一次接手项目，请从[开发交接与架构导读](docs/ONBOARDING.md)开始。** 导读包含三端架构图、官网发布和 GEO 检测流程、代码入口以及可复制给 Agent 的任务模板。

同一仓库维护三个独立发布单元。信息科主管理员在[官网工作台](docs/admin.md)编辑并发布官网内容，在 [GEO 工作台](docs/geo-dashboard.md)管理问题、发起检测和分析回答。两个入口的位置和内容流向见[官网与工作台结构图](docs/workbench-map.md)。Linux GEO 服务负责设备登记、调度和客户用量统计。Windows 采集端负责网页登录、采集和人工验证。

开工前阅读[仓库约定](AGENTS.md)、[分工与验收](docs/development.md)、[技术选型](TECH_STACK.md)及目标目录的 `AGENTS.md`。已有旧版副本先看[目录和配置迁移](docs/geo-repository.md#从旧目录升级本地副本)。

工作台可选 DeepSeek、豆包、千问、腾讯元宝、Kimi 和百度文心，每批最多 10 题、60 项。实际可选平台取决于检测站连接情况。DeepSeek 使用官方 API。

园方服务器可[启用定时检测](docs/DOCKER.md#定时检测)。每天北京时间 **09:00 和 21:00**，服务按「GEO 管理」中已保存的问题和所选可用平台自动提问，结果进入检测历史。开发副本保持默认的 `GEO_DAILY_DETECTION=false`。

## 开发工作台连接云端 GEO

正在功能分支上开发的同事，请按[更新代码和接入云端 GEO 操作说明](docs/geo-cloud-quickstart.md)同步主线、配置和验证。

本分支的官网初始园名和 GEO 监测品牌统一为「煜青藤幼儿园」。已有开发副本请在 `apps/website/.env` 中核对 `SITE_NAME=煜青藤幼儿园`。保留个人开发客户编号和密钥。旧园名的检测记录仍可在历史中查看，不计入新园名的分析。

1. 新副本先在仓库根目录运行 `bash scripts/init-env.sh`。已有 `apps/website/.env` 可跳过。
2. 在 `apps/website/.env` 中填入管理员给你的 `GEO_CUSTOMER_ID` 和 `GEO_API_KEY`，保留其他配置。两项留空可单独开发官网。
3. 沿用平时的 Docker 启动命令。例如在 `apps/website` 下运行 `docker compose up -d --build`。用本地主管理员登录 [GEO管理](http://127.0.0.1:8080/admin/geo)，查看可用平台。自定义端口以 `WEB_PORT` 为准。

工作台已配好云端地址和公开证书。开发机无需另装联调包、检测站或 Windows 采集端。旧配置迁移、网络放行和换发凭证见 [Docker 手册](docs/DOCKER.md#连接云端-geo)。

## 采集机配置

[Windows 采集端](docs/geo-installer.md)安装后双击桌面上的「联问 GEO 采集端」。在「平台管理」中打开专用浏览器完成登录，保存选择后点击「开始接收任务」。客户端主动连接云端，浏览器接口只监听本机。管理员在云端「采集管理」查看各平台可用和空闲的采集机，登记后续设备或点设备旁的「测试」。下方 Docker 环境独立运行。

## 源码目录

| 应用 | 路径 | 发布入口 |
| --- | --- | --- |
| 官网与工作台 | [apps/website](apps/website/) | `node scripts/pack-services.mjs customer ../release/customer v1` |
| GEO 检测站 | [apps/geo-server](apps/geo-server/) | `node scripts/pack-services.mjs geo ../release/geo v1` |
| Windows 采集端 | [apps/geo-worker](apps/geo-worker/) | `node scripts/pack-windows.mjs ../release/windows`，再[构建桌面安装包](docs/geo-installer.md#从源代码构建) |

共享类型和工具位于 [packages](packages/)。上表是发布打包命令，从仓库根目录执行，输出到新目录。日常开发可直接按下方说明启动官网或本机联调环境。

## 独立交付

先按[仓库边界索引](docs/geo-repository.md)定位三端代码。GEO 团队使用 [Linux 镜像离线包和迁机工具](apps/geo-server/deploy/MIGRATE.md)及 [Windows 安装程序](docs/geo-installer.md)。园方仅访问工作台。

按[三端独立部署](docs/geo-release.md)从同一仓库分别打包。客户仅接收官网和工作台应用镜像、部署清单与本园配置。Linux GEO 端和 Windows 采集端单独升级。Windows 主动发起加密连接。

## 本机启动官网工作台和 GEO 检测站

仅在需要同时开发本机检测站时使用以下流程。请使用单独的工作副本和项目名，避免混用云端凭证与本机配对配置。

维护人员登录检测中心后进入[客户接入](docs/geo-dashboard.md#客户接入)，可为园所或开发者签发独立工作台凭证、设置来源 IPv4、暂停接入和查询分类用量。配置文件只在签发时提供。仅通过受控渠道交付给对应的工作台部署人员。

使用 Node.js 24、Git、Docker Engine 或 Docker Desktop、Compose 2.32 及以上版本、Bash 和 OpenSSL。Windows 可在 WSL2 中运行。命令均从仓库根目录执行。已有环境先核对 Docker 项目名和端口，按[升级步骤](docs/geo-dashboard.md)备份并确认没有在途任务。

```bash
git status -sb
docker context show
docker compose ls -a
bash scripts/init-geo.sh
bash scripts/start-geo.sh
```

Mac 本机可单独启用[千问夸克扩展](docs/DOCKER.md#千问夸克扩展)，在独立站配置 `QWEN_TRANSPORT=quark`，启动容器后运行 `node apps/geo-worker/quark/start.mjs`。豆包、元宝和 DeepSeek 保持原来的采集方式。

两个工作台仅向本园信息科主管理员开放。登录前后均可点击左上角的工作台名称，在绿色园舍「官网工作台」和蓝色雷达「GEO 工作台」之间切换。同一站点登录一次即可访问两端。首次部署按[账号交接说明](docs/admin.md)激活主管理员。启动脚本只检查访问边界，不会向 AI 平台提问。

| 入口 | 用法 |
| --- | --- |
| [GEO管理](http://127.0.0.1:8080/admin/geo) | 每个客户共享一套问题和平台设置，手动开始检测，查看当前进度和历史回答 |
| [数据总览](http://127.0.0.1:8080/admin/dashboard) | 查看本园检测的有效回答和分析，首次没有数据时可前往 GEO管理 |
| [提及率](http://127.0.0.1:8080/admin/mentions) | 按平台、时间和问法查看提及率、推荐位与原话，导出筛选结果 |
| [品牌对比](http://127.0.0.1:8080/admin/brands) | 比较各品牌分平台提及率、合计推荐位和每日趋势 |
| [情感分析](http://127.0.0.1:8080/admin/sentiment) | 按问法和平台查看口碑分布、趋势和词云，用官网资料核对 AI 说法 |
| [引用分析](http://127.0.0.1:8080/admin/citations) | 查看信源分布、问题和文章排名，区分正文引用与候选来源，回查 AI 回答 |
| [独立 GEO 维护站](http://127.0.0.1:3001/) | 仅限管理员账号 `admin` 登录。默认使用本机 `apps/geo-server/.env` 中的 `GEO_ADMIN_PASSWORD`，指定测试配置后使用测试口令 |
| [官网工作台](http://127.0.0.1:8080/admin/) | 账号管理、官网内容编辑、预览和发布 |
| [发布检查](http://127.0.0.1:8080/admin/publication) | 主管理员登录后核对已发布简章。匿名检查可从官网后台登录页进入 |

官网入口使用 `WEB_PORT`，默认 8080。如将 WEB_PORT 设为 8082，可直接打开 [GEO管理](http://127.0.0.1:8082/admin/geo) 和[数据总览](http://127.0.0.1:8082/admin/dashboard)。管理员需要先在独立站配置平台，首次云端联调用一个获授权的平台和一道真实公开问题。虚构数据限本地隔离回归。主管理员可在[品牌对比](docs/geo-dashboard.md#品牌对比)直接管理最多 10 个对比品牌。使用原版浏览器时，三个网页平台均支持在维护站通过 noVNC 接管。千问使用夸克扩展时，由管理员在专用夸克窗口操作。检测中出现验证时，由管理员在十分钟窗口内处理，工作台继续显示检测进度。详情见[操作、用量与验收](docs/geo-dashboard.md)。

### GEO 工作台的内容优化

主管理员在 `/admin/geo?tab=writer` 输入主题，一次生成家长解读稿和公众号纪实稿。选稿、核对后可发布到官网「园所动态」。[启用写作、试用和回退](docs/geo-writer.md)只涉及园方站，模型密钥和写作规则由部署负责人单独挂载。

「课堂记录」位于 `/admin/geo?tab=writer&mode=classroom`。两种记录均可试听本机录音并导入转写。课堂支持按师生名册核对片段、整理观察记录和归入成长档案。官网「一日生活」只展示另行审核发布的脱敏稿。升级前请备份并执行园方库 008 迁移。语音转写服务待接入。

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

工作台用账号和密码登录。首次运行由部署人按[工作台交接说明](docs/admin.md)生成一次性邀请，给主管理员设置密码。登录名默认为 `admin`，交接后以实际设置为准。原编辑账号和邀请无法登录或激活，既有账号记录保留。不要分享数据库密码或 .env。

受控测试时，两个工作台和独立检测中心可用同一套 `admin` 登录信息。部署前按[测试管理员配置](docs/DOCKER.md#共用测试管理员)分别设置 `ADMIN_LOGIN_VERIFIER`。代码和发布包都不携带口令。工作台与检测中心各自维护登录会话。

园方与同学可在浏览器直接打开负责人提供的 HTTPS 预览地址。上方的本机链接用于独立开发。默认配置只监听本机，公网预览需单独授权并按[加密预览部署说明](docs/https.md)配置。

## 开发与维护

官网开发和云端 GEO 接入均可运行 `docker compose --project-directory apps/website --env-file apps/website/.env -f apps/website/compose.yaml -f apps/website/compose.dev.yaml up --build --watch`。本机双站联调时保持使用两套对应的 Compose 文件和项目名。

- [Docker 操作手册](docs/DOCKER.md)
- [请求路径与系统架构](docs/architecture.md)
- [数据库设计与迁移](docs/database.md)
- [官网工作台接口](docs/openapi.yaml)与[检测服务接口](apps/geo-server/openapi.v2.json)
