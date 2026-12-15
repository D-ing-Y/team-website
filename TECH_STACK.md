# 技术选型与维护边界

技术选型由项目负责人统一维护。首期交付一所幼儿园的官网，优先复用已有的 PostgreSQL 五表、公开视图和发布校验。第一个可运行场景是从数据库读取已发布招生简章，在官网展示并在管理端检查。

| 模块 | 采用方案 | 选择依据与文件 |
| --- | --- | --- |
| 官网 | Next.js 16 App Router、React 19、TypeScript | 服务端输出可直接阅读的 HTML，适配招生简章与园所介绍。见 `frontend/app/`。 |
| 管理端 | React 19、Vite 8、Ant Design 6 | 复用表单、状态和列表组件。工作台位于 `/admin/`，编辑首页图文与简章，预览复用官网组件。 |
| 后端 | NestJS 12、TypeScript、node-postgres（pg 8） | 一个 API 应用，按业务逐步拆分模块。参数化 SQL 可直接沿用视图与触发器。 |
| 数据库 | PostgreSQL 17、UTF-8、SQL 迁移 | 表结构、内容版本与发布规则由 `database/migrations/` 管理。 |
| 运行与依赖 | Node.js 24 LTS、npm、TypeScript 5.9 | 三个应用独立安装，精确依赖由各自的 `package-lock.json` 锁定。 |
| 入口与部署 | Nginx 1.30、Docker Engine、Compose v2 | 默认只监听本机，独立预览可叠加 [HTTPS 配置](docs/https.md)。网关统一转发官网、管理端、API。 |
| 接口与协作 | HTTP JSON、OpenAPI 3.0.3、GitHub PR | `docs/openapi.yaml` 是前后端共享的请求与响应约定。 |

## 选型变更

- Node 主版本要同步核对 `.nvmrc`、三个应用的 package.json、Dockerfile 和锁文件。基础镜像按受支持的版本线更新补丁，锁文件固定应用依赖。需要二进制完全可复现的发布应记录镜像摘要。
- 数据库升级主版本需要单独的备份、恢复演练和迁移计划。PostgreSQL 17 的数据目录使用 `/var/lib/postgresql/data`。
- 公开接口保持只读。后台通过独立编辑角色和单实例会话写入现有五表，使用 sharp 校验、转码并清理图片元数据，文件留在 Docker 具名卷。未新增框架或基础服务。详见[工作台说明](docs/admin.md)。
- 新选型在 PR 中列明变更理由、影响模块、迁移与回退步骤，负责人确认后更新本文及运行配置。
