# 单园官网的请求路径

```text
浏览器 → 127.0.0.1:8080 → gateway:80
                           ├─ /、/admissions → frontend:3000 → backend:3000
                           ├─ /admin/        → admin:5173
                           └─ /api/          → backend:3000 → database:5432
启动时                       migrate ─────────────────────→ database:5432
```

网关使用 Docker DNS 解析服务名。两个应用都可以在各自的容器内使用 3000。浏览器只知道网关，管理端的请求使用同源相对路径。官网在服务端请求内部 API，直接返回 HTML。前端、管理端均不接触数据库密码。

## 招生简章

1. 数据库的 `web.page` 保存路径及当前上线版本。发布函数校验版本、人员和素材，再移动当前版本指针。
2. 只读 API 用参数化查询读取 `web.servable_page`。输出标题、路径、发布时间和无素材引用的纯文字段落，正文以普通文本展示。
3. 官网读取 `/api/pages?path=%2Fadmissions`，每次请求均重新读取。管理端展示同一公开版本，点刷新会重新取数。未发布返回 404，数据库不可用返回 503。
4. `/healthz` 检查官网进程，`/api/health` 验证后端能读取公开视图。业务内容是否正确由 `scripts/verify.mjs` 和浏览器验收。

## 数据总览

管理端 /admin/dashboard 经同源 /api/geo/overview、answers 和 runs 查询指标、原话与个人历史。backend 用独立只读角色查询视图，对每次查询校验访问范围。演示数据和旧版只读数据各自隔离。

叠加 compose.geo.yaml 后，网关将提交批次和账号操作路由给常驻 collector。它校验个人令牌、派生工作区身份，经私有网络访问联问 /site/*，轮询批次并将快照写入 PostgreSQL。浏览器不能指定上游地址或工作区。联问管理个人密钥和网页会话，网站不保存登录画面、Cookie 和平台密码。详见[对接文档](geo-dashboard.md)。

## 维护入口

- 启动、热更新、权限、更新与回退见 [Docker 操作手册](DOCKER.md)。
- 表结构和版本变更见 [数据库说明](database.md)。
- 端点、状态码和样例见 [OpenAPI](openapi.yaml)。
