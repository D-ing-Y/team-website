# team-website 协作约定

本仓库包含官网与工作台、GEO 检测站和 Windows 采集端。[目录与发布边界](docs/geo-repository.md)说明各应用、共享模块和部署入口。先读[协作与验收](docs/development.md)、[技术选型](TECH_STACK.md)和目标目录的 `AGENTS.md`。涉及接口或跨模块改动时查阅 [OpenAPI](docs/openapi.yaml)，Docker 操作按需查阅[手册](docs/DOCKER.md)。

## 操作边界

- 先用 `git status -sb` 核对工作区，保护已有改动。提交、推送和合并遵循本次授权。
- DingYi 决定技术选型。新增框架、基础服务或更换数据库须先确认。官网各应用分别用 `npm ci` 构建，GEO 两端从仓库根目录使用 npm workspaces 和同一锁文件，依赖变更同步更新清单与锁文件。
- 表结构只通过 `migrate` 服务执行递增迁移，API 使用只读账号。
- 测试只用虚构数据。真实密码、数据库导出和幼儿或家长资料留在受控环境。不得输出 `.env`、含密码的连接串或展开了密钥的 Compose 配置。
- 保护现有卷和其他项目。删除卷、清空数据库、扩大端口开放范围或更改服务器权限须经项目负责人明确授权。

## 交付

- 环境变量、端口或启动步骤变化时，同步更新 `.env.example`、Compose、README 和 Docker 手册的相关条目。
- 按改动范围验收。说明改动、命令、结果和未验证项，区分配置解析、镜像构建、容器启动和业务请求。
