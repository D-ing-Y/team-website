# team-website

这是四人协作开发的单园官网。官网通过只读 API 展示已发布的招生简章，管理端用于核对公开版本和查看 AI 品牌监测数据。开发前请阅读[四人协作与验收](docs/development.md)和[技术选型](TECH_STACK.md)。使用 Agent 时遵循[仓库约定](AGENTS.md)。

## 第一次在自己的电脑上启动

准备 Git、Docker Engine（或 Docker Desktop）、Compose 2.32 及以上版本、Bash 和 OpenSSL。Windows 可在 WSL2 下执行。以下命令在仓库根目录运行，面向全新开发副本。

```bash
bash scripts/init-env.sh --demo
docker compose config --quiet
docker compose up -d --build
docker compose ps -a
```

启动完成后打开 [官网](http://127.0.0.1:8080/admissions)、[发布检查页](http://127.0.0.1:8080/admin/) 和 [接口健康状态](http://127.0.0.1:8080/api/health)。官网应显示“招生简章（演示）”，管理端可刷新并跳转官网。已有 .env 会保留原值，空库未启用演示时看到“暂无公开内容”符合预期。

按预期状态验收。以下命令检查已发布的招生简章，空库或已下架时把 `--published` 换成 `--unpublished`。

```bash
docker compose exec -T backend node --input-type=module - http://gateway --published < scripts/verify.mjs
```

## AI 数据总览

首次使用上面的演示启动命令后，打开[数据总览](http://127.0.0.1:8080/admin/dashboard)。演示模式提供四个平台的虚构回答，无需平台账号。需要提问时，在仓库根目录运行 `bash scripts/start-geo.sh`，从总览进入个人工作区和联问工作台。旧版令牌只读原有样本。首次升级前备份数据库并保留两套本机密钥。详见[统计口径、接口约定与切换步骤](docs/geo-dashboard.md)。

```bash
docker compose exec -T backend node --input-type=module - http://gateway < scripts/verify-geo.mjs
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
