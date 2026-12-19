# 官网与工作台后端开发

- ESM 本地导入带 `.js` 后缀。容器监听 `0.0.0.0:3000`，数据库连接参数由 Compose 注入。接口变更先更新[工作台 OpenAPI](../../../docs/openapi.yaml)。错误响应隐藏数据库、凭据和堆栈信息。
- [公开接口](src/public.controller.ts)用 `website_reader` 参数化查询 `web.servable_page` 和 `web.servable_media`。过滤隐藏栏目，校验图片授权。`/api/pages` 正文只返回不含 `source_id` 的文字段落。
- [内容编辑](src/editor.ts)用 `website_editor` 独立连接池。校验会话与账号状态，写请求还须检查同源 Origin 和 `X-Site-Editor: 1`。保存时在事务内锁定目标页，核对 `base` 和 `live`，冲突返回 409。
- GEO 先读[三端分工](../../../docs/geo-repository.md)与[检测服务 V2 契约](../../geo-server/openapi.v2.json)。[`/api/geo/*`](src/geo/controller.ts) 仅限主管理员，写请求用 JSON。按服务端确定的客户归属用 `geo_reader` 查询本园数据。
- 后端只向内部 [collector](src/geo/collect.ts) 转交平台查询、问题和品牌名单保存、检测提交。该进程用 `geo_collector` 写入园方库，通过 [provider](src/geo/provider.ts) 调用独立站，保留切换服务实例的能力。完整结果的写入事务提交后再向上游确认收妥。禁止转发任意上游路径或浏览器凭据。
- 以客户标识隔离 GEO 样本。品牌名称与别名只决定提及归属，不作为客户标识或官网资料。按批次快照入库，报表仅在完整名单匹配时复用原标注，旧名单和旧批次按当前配置重新识别，不覆盖原文。
- GEO 信息核对仅使用已发布、可见且明确标记为非演示的栏目分组。内容生成跳过演示首页的标题，沿用部署园名或“本园”。勿把演示初值、后台草稿或示例图片自动注入提示词。
- 验证健康接口、已发布页面、非法路径（400）和未发布路径（404）。仅在隔离环境验证数据库不可用时的 503。按改动补验认证与越权、并发冲突、重复提交和同步恢复。
