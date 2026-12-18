# 官网开发

- 服务端通过 `INTERNAL_API_URL` 请求后端，浏览器走同源 [`/api/`](../../../docs/openapi.yaml)。数据库密码和内部服务名留在服务端。`/healthz` 只检查官网进程。
- [首页和栏目](app/home.ts)读取 `/api/home` 与 `/api/guide`。六个园所栏目共用 `app/[section]/page.tsx`。栏目隐藏后同步检查导航、首页摘要和详情页，公开的上传图片走 `/api/images/{id}`。
- `/` 和 `/admissions` 共用[招生简章组件](app/bulletin.tsx)，按纯文本渲染 `/api/pages` 返回的公开段落。仅当栏目更新时间与简章发布时间一致时合并分组资料。
- [预览页](app/preview/preview.tsx)只接收同源父窗口的草稿消息，不从网址读取草稿。预览图片通过已登录的管理接口读取。
- 经网关按 [README](../../../README.md) 运行[官网验收脚本](../../../scripts/verify.mjs)。核对首页与简章 HTML 的已发布标题，区分未发布和请求失败。按改动补验栏目展示、图片撤回和预览。
