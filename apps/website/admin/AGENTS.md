# 官网后台与 GEO 工作台开发

- 页面和静态资源使用 `/admin/` 前缀。[入口](src/entry.ts)按路径加载内容后台或 GEO 工作台。浏览器只请求同源 [`/api/`](../../../docs/openapi.yaml)，不直连检测站。构建产物不得包含令牌、数据库密码或私有素材。
- [内容后台](../../../docs/admin.md)支持受邀编辑保存草稿、预览、发布和撤回图片授权。账号管理和 GEO 仅限主管理员，权限由服务端校验。登录页可匿名检查公开版本，`/admin/dashboard`、`/admin/mentions`、`/admin/brands`、`/admin/geo`（含 `?tab=writer`）和 `/admin/publication` 均通过 `/api/geo/session` 校验主管理员会话。
- 管理写请求带 `X-Site-Editor: 1`。按页保存时提交 `base` 和 `live`，遇到 409 保留本地输入，提示重新读取核对。预览只向同源 `/preview` 窗口发送草稿，网址不带草稿内容。
- 经网关检查首次加载、刷新、空内容、接口失败和官网链接。按改动验证编辑与主管理员权限、保存冲突、发布结果，以及退出后 [GEO 工作台](../../../docs/geo-dashboard.md)的会话状态。
