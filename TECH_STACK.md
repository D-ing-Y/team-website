# 技术选型与维护边界

技术选型由项目负责人统一维护。官网、工作台与检测服务在同一仓库开发。工作台和检测站独立部署，通过服务接口传递问题和回答，各自管理数据库。

| 模块 | 采用方案 | 实现边界 |
| --- | --- | --- |
| 官网 | Next.js 16 App Router、React 19、TypeScript | 服务端输出 HTML，展示已发布的首页、栏目、招生简章和授权图片，支持管理端预览。见 `apps/website/frontend/app/`。 |
| 工作台 | React 19、Vite 8、Ant Design 6 | 内容管理后台与 GEO 工作台分别加载，使用 `/admin/` 前缀，通过同源接口请求数据。 |
| 工作台后端 | NestJS 12、TypeScript、node-postgres 8 | 公开读取、编辑与 GEO 读取分开授权。网站后端校验会话，读取使用只读角色，collector 负责设置、任务和同步。 |
| 独立 GEO 站 | NestJS 12、TypeScript、静态 HTML/CSS/JavaScript、Zod、Playwright、Xvfb、x11vnc、noVNC、ws | 云端通过 WSS 连接多台 Windows，按平台和设备余量调度并独立计次。以下网页接管工具用于本地容器部署。DeepSeek 使用 API，豆包和元宝使用各自的浏览器进程。千问可选 Mac 夸克 Manifest V3 扩展，通过本机 Node.js 和 Docker Compose 的标准输入输出连接独立采集容器。 |
| [Windows 原生采集端](docs/geo-windows.md) | C#、WPF、.NET Framework 4.8、Node.js 24、夸克 Manifest V3 扩展、Playwright 通过 CDP 连接本机 Chrome | 千问使用夸克专用页。豆包、腾讯元宝、Kimi、百度文心各用独立 Chrome 资料目录。服务只监听回环地址，管理员在原窗口处理验证。 |
| 数据库 | 两套 PostgreSQL 17、UTF-8、SQL 迁移 | 工作台使用 `apps/website/database/migrations/`，独立站使用 `apps/geo-server/database/migrations/`。每套由各自的 migrate 服务升级。 |
| 运行与依赖 | Node.js 24 LTS、npm、TypeScript | 官网子应用独立安装。GEO 两端在根目录使用 npm workspaces、`npm ci` 和统一锁文件，按各自的依赖清单构建。 |
| 入口与部署 | Nginx 1.30、Docker Engine、Compose v2 | Nginx 转发官网、工作台和业务 API。维护站单独绑定本机地址，后台通过私有网络访问检测服务。 |
| 接口与协作 | HTTP JSON、OpenAPI 3.0.3、GitHub PR | `docs/openapi.yaml` 约定工作台接口，`apps/geo-server/openapi.v2.json` 约定检测服务接口。 |

## 选型变更

- Node 主版本调整时同步核对 `.nvmrc`、各应用的 package.json、Dockerfile 和锁文件。基础镜像按受支持的版本线更新补丁，需要完全可复现时记录镜像摘要。Playwright 升级时同步重建匹配的浏览器镜像。
- PostgreSQL 17 的数据目录为 `/var/lib/postgresql/data`。主版本升级前分别完成备份、恢复演练和迁移计划，不交叉复用两个数据库的卷。
- GEO 工作台沿用官网后台主管理员会话，后端校验权限、请求来源和客户归属。GEO 站按客户核对服务凭证。新的账号池、缓存、队列或其他基础服务需另行评估。
- 新选型在 PR 中列明变更理由、影响模块、迁移和回退步骤，负责人确认后更新本文及运行配置。
