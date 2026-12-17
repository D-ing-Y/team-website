# team-website

这是四人协作开发的单园官网。首页从园所介绍、班级与课程、师资团队、园所环境、一日生活、招生简章和联系与参观中提取内容。园方可在[官网工作台](docs/admin.md)按栏目改图文、保存草稿、预览、发布、隐藏或恢复历史版本。第一阶段复用[现有五张业务表](docs/database.md)。开发前请阅读[四人协作与验收](docs/development.md)和[技术选型](TECH_STACK.md)。使用 Agent 时遵循[仓库约定](AGENTS.md)。

## 第一次在自己的电脑上启动

准备 Git、Docker Engine（或 Docker Desktop）、Compose 2.32 及以上版本、Bash 和 OpenSSL。Windows 可在 WSL2 下执行。以下命令在仓库根目录运行，面向全新开发副本。

```bash
bash scripts/init-env.sh --demo
docker compose config --quiet
docker compose up -d --build
docker compose ps -a
```

启动完成后打开 [官网](http://127.0.0.1:8080/)、[工作台](http://127.0.0.1:8080/admin/) 和 [接口健康状态](http://127.0.0.1:8080/api/health)。演示副本应显示“招生简章（演示）”。空库未启用演示时看到“暂无公开内容”符合预期。

工作台用账号和密码登录。首次运行由部署人按[工作台交接说明](docs/admin.md)生成一次性邀请，给主管理员设置密码。登录名默认为 `admin`，交接后以实际设置为准。成员通过「账号管理」领取各自的邀请。不要分享数据库密码或 .env。

园方与同学可在浏览器直接打开负责人提供的 HTTPS 预览地址。上方的本机链接用于独立开发。默认配置只监听本机，公网预览需单独授权并按[加密预览部署说明](docs/https.md)配置。

按预期状态验收。以下命令检查已发布的招生简章，空库或已下架时把 `--published` 换成 `--unpublished`。

```bash
docker compose exec -T backend node --input-type=module - http://gateway --published < scripts/verify.mjs
```

## 日常写代码

在个人开发副本中切换到热更新模式。保持终端开启，修改 frontend/app、backend/src 或 admin/src 后观察页面或日志。

```bash
docker compose -f compose.yaml -f compose.dev.yaml up --build --watch
```

结束时按 Ctrl+C。可用 `docker compose down` 移除本项目的容器和网络，具名数据库卷会保留。腾讯云部署、SSH 转发、服务命令、数据库备份与故障定位详见 [Docker 操作手册](docs/DOCKER.md)。

## 项目文档

- [Agent 的 Docker 开发与部署手册](docs/DOCKER.md)
- [请求路径与系统架构](docs/architecture.md)
- [数据库设计与迁移](docs/database.md)
- [接口契约与样例](docs/openapi.yaml)
