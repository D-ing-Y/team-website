# 官网后台与 GEO 工作台开发

- 页面和静态资源使用 `/admin/` 前缀。[入口](src/entry.ts)按路径加载内容后台或 GEO 工作台。浏览器只请求同源 [`/api/`](../../../docs/openapi.yaml)，不直连检测站。构建产物不得包含令牌、数据库密码或私有素材。
- [官网工作台](../../../docs/admin.md)和 GEO 工作台仅允许本园信息科主管理员登录，服务端校验同一管理员身份。保留原编辑账号记录，禁止旧编辑登录、激活或获邀。官网工作台登录页可匿名检查公开版本。`/admin/dashboard`、`/admin/mentions`、`/admin/brands`、`/admin/sentiment`、`/admin/citations`、`/admin/geo`（含 `?tab=writer`）和 `/admin/publication` 均通过 `/api/geo/session` 校验主管理员会话。
- 品牌对比页通过 `GET /api/geo/brands` 读取名单和版本，用 `PUT /api/geo/brands` 保存本园、最多 10 个对比品牌及每个品牌最多 10 个别名。提交完整 profiles 和 version，首项为本园，仅用于 GEO 监控。保存后刷新报表，不触发检测。
- 登录页和工作台左上角共用 [WorkspaceSwitch](src/WorkspaceSwitch.tsx)，官网用绿色园舍，GEO 用蓝色雷达。保留各自的菜单、样式和未保存提醒。入口见[工作台结构图](../../../docs/workbench-map.md)。
- 管理写请求带 `X-Site-Editor: 1`。按页保存时提交 `base` 和 `live`，遇到 409 保留本地输入，提示重新读取核对。预览只向同源 `/preview` 窗口发送草稿，网址不带草稿内容。
- 经网关检查首次加载、刷新、空内容、接口失败和官网链接。按改动验证主管理员一次登录和双向切换、拒绝旧编辑账号、保存冲突、发布结果，以及任一端退出后两端的会话状态。
