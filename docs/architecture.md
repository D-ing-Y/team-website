# 官网工作台与 GEO 检测系统

先看[三端架构与代码入口](ONBOARDING.md)。园方官网与工作台、Linux GEO 服务、Windows 采集端分别发布。两个网站各自使用独立的 PostgreSQL 实例、凭据和数据卷。下面按本机联调的默认端口说明请求路径，跨主机连接见[三端独立部署](geo-release.md)。

```text
客户浏览器 → 127.0.0.1:8080 → 工作台 gateway
  ├─ 首页、栏目、简章与预览                    → frontend
  ├─ /admin/ 及其子路径                       → admin
  ├─ 公开读取、后台编辑、GEO 历史和分析         → backend → database / kindergarten
  ├─ 内容优化生成（可选）                      → backend → DeepSeek 写作接口
  └─ GEO 设置写入、平台状态、提交检测           → backend → collector

collector → 园方库保存设置、批次和同步结果
collector → 私有网络，客户服务凭证 → GEO api /v2/*
管理员浏览器 → 127.0.0.1:3001 → GEO api /ops/*

GEO api
  ├─ 管理员会话 → API 进程内存，12 小时有效，服务重启后重新登录
  ├─ 客户校验、检测任务、用量与临时原文 → storage / detector
  ├─ 平台密钥 → 加密卷 → DeepSeek 接口
  └─ 本机网页平台 → Docker 托管浏览器，千问可选 Mac 夸克扩展
```

## 招生简章

1. 数据库的 `web.page` 保存路径及当前上线版本。发布函数校验版本、人员和素材，再移动当前版本指针。
2. 只读 API 用参数化查询读取 `web.servable_page`。输出标题、路径、发布时间和无素材引用的纯文字段落，正文以普通文本展示。
3. 官网读取 `/api/pages?path=%2Fadmissions`，每次请求均重新读取。管理端登录页保留公开检查。未发布返回 404，数据库不可用返回 503。
4. `/healthz` 检查官网进程，`/api/health` 验证后端能读取公开视图。业务内容是否正确由 `scripts/verify.mjs` 和浏览器验收。

## 内容优化与园所动态

同源 `/api/geo/writer` 使用官网会话并要求主管理员。写作规则与密钥仅由园方后端读取。生成前后检查会话和图片授权，等待模型期间释放数据库连接。活动稿保存和发布复用 `web.page` 的 `article` 类型、`content.revision` 和 `content.revision_source`，保存时核对草稿版本与线上版本。经确认的非空录音佐证触发另一套活动规则。

课堂记录走 `/api/geo/writer/classroom`，使用园方库的 `education` 表。浏览器在本地试听音频、按转写标签和带班名单提出归属建议。主管理员逐条确认，校对观察稿后归档。后端用版本号和事务保护整堂课的修改。教师与幼儿名册不承担账号认证。

只有单独确认过的教学展示标题和正文可以写入 `/day/teaching/{独立编号}` 的公开版本。该路径仅作内部存储键。公开接口 `/api/guide` 仅在一日生活可见时提供 `teaching`。活动列表、通用页面接口和检测服务都不读取课堂档案。

`/api/activities` 和文章详情通过只读角色读取已发布视图，过滤失效图片。官网按需显示动态入口。[操作、配置和验收](geo-writer.md)。

## GEO 业务请求

[官网工作台与 GEO 工作台](workbench-map.md)共用唯一的信息科主管理员账号和会话，保留各自的菜单和页面。登录前后都可从左上角切换。后端按主管理员内部身份授权，拒绝旧编辑账号登录或激活。首次部署按[账号交接说明](admin.md)激活主管理员。浏览器通过同源 `/api/admin/session` 登录，Cookie `site_editor` 限于 `/api`，会话有效期 8 小时。

园方后端核验会话与成员状态，按服务端配置确定园所。GEO 写请求还需同源 Origin、JSON 和 `X-Site-Editor: 1`。仅 backend 用内部凭证 `GEO_RELAY_KEY` 将三项固定操作交给 collector，网关不直接访问写入进程。

| 工作台请求 | 处理流程 |
| --- | --- |
| GET `/api/geo/overview`、`/api/geo/mentions`、`/api/geo/brands`、`/api/geo/answers` | backend 以 `geo_reader` 查询本园有效回答，生成总览、提及率分析、品牌对比和分页原话 |
| GET `/api/geo/sentiment`、`/api/geo/citations`、`/api/geo/evidence` | backend 以 `geo_reader` 汇总本园情感与引用，按回答编号返回原话。情感页另用官网只读连接查询 `web.servable_page` 中已发布的园所资料，核对 AI 说法 |
| GET / PUT `/api/geo/settings` | backend 读取共享草稿，collector 以版本号校验并写入设置 |
| PUT `/api/geo/brands` | backend 鉴权并按白名单转发，collector 按客户和独立版本保存对比品牌。GET 返回当前版本。新批次记录名单快照，查询时按当前名单识别快照不同的有效原文，无需访问检测中心 |
| GET `/api/geo/platforms` | collector 查询独立站 `GET /v2/platforms`，仅返回平台名和可用性 |
| POST `/api/geo/runs` | collector 先保存本地批次并返回本地编号，后台再向 `POST /v2/runs` 提交请求编号、问题和平台 |
| GET `/api/geo/runs`、`/api/geo/runs/{id}` | backend 按本园归属读取历史和详情，独立站离线仍可查 |

启用[定时检测](DOCKER.md#定时检测)后，`collector` 在进程内读取本客户的 `geo.settings`，只使用已保存的问题和已选平台中可用的部分。每个客户在同一北京时间日期、同一时段使用固定的请求编号，由 `geo.run` 的唯一约束防止重启后重复建批。定时和手动批次共用品牌快照、在途限制和结果同步流程。

collector 在本机联调时走私有 Docker 网络，独立部署时经 HTTPS 访问检测站。检测站核对 Bearer 服务凭证摘要、客户状态、可选来源限制和预期客户 ID，按客户与请求编号去重。工作台分别保存本地批次号和上游请求编号。collector 用上游编号轮询 `GET /v2/runs/{id}`，将进度、逐题结果和分析写入园方库。完整批次事务提交后调用 `POST /v2/runs/{id}/ack`。回执丢失时只重试确认，保留已提交结果。

维护站通过 `/ops/customers` 管理客户，`/ops/customers/{id}/credentials` 和 `/ops/customers/{id}/revoke` 分别处理签发与撤销。只有同源管理员会话可以操作。客户类型在创建时确定，`/ops/usage` 可按 `kind`、客户、平台和日期筛选。网关仍需单独配置允许的公网来源。详见[客户接入](geo-dashboard.md#客户接入)。

## 平台执行与恢复

**独立部署。** DeepSeek 由检测站调用官方 API。Windows 采集端用设备凭证主动建立 WSS `/device/v1` 连接。检测站通过同一连接向可用设备派题并接收结果。专用浏览器的登录资料和人工验证留在采集机。只有确认未发送的问题可重新调度，可能已发送的问题仅可在原设备按原编号续读。详见[通信与恢复](geo-release.md#通信与恢复)。

**本机 Docker 托管浏览器。** 以下接管流程适用于容器里的浏览器。使用 Mac 夸克扩展时在专用夸克窗口操作，见[夸克扩展说明](DOCKER.md#千问夸克扩展)。

三个网页进程各有一个 Xvfb 显示器和一个托管浏览器。Playwright 管理会话与采集。管理员通过同源 `POST /ops/takeover/{platform}` 获得一次性路径，noVNC 使用管理员 Cookie 建立 WebSocket，API 核对来源、管理员会话和票据后，通过私有网络向指定进程发起经过鉴权的 CONNECT。该进程仅在已允许接管时启动 x11vnc，直接使用这条连接，不监听 VNC 端口。断开连接、注销、过期或结束接管时释放控制。接管期间不提交问题，交还后依据原题标识决定是否只读取原回答。

**运维权限。** 管理员使用独立站的 `/ops/*` 会话接口。园方工作台不接收平台密钥、登录画面和 Cookie。客户服务凭证无权登录管理端或配置平台。新版部署关闭旧 `/site/*` 和 `/v1/*` 入口。独立测试旧接口时使用原测试站专用 Compose 项目和数据卷。

## 首页和编辑

- 官网服务端并行请求 `/api/home` 和 `/api/guide`，分别读取首页设置和公开栏目。简章摘要与详情共用公开简章，仅在栏目更新时间与简章发布时间一致时合并分组。尚未发布首页时使用当前环境起始内容，只有演示模式包含示例问答。
- 首页、招生简章和六个园所栏目分别保存和发布。后端校验会话、请求来源及账号状态，独立编辑连接池处理事务。行锁和 `base`、`live` 版本校验防止并发覆盖，冲突返回 409。
- 工作台通过同源消息向 `/preview` 传入当前编辑内容。预览复用官网组件，网址不携带草稿。图片不作为静态目录暴露，公开请求查授权视图，预览请求需有效会话。
- 详见[编辑和版本维护](admin.md)。

## 维护入口

- [工作台与维护站操作](geo-dashboard.md)
- [Docker 部署与回退](DOCKER.md)
- [两个数据库的迁移和权限](database.md)
- [工作台 OpenAPI](openapi.yaml) 和[检测服务 OpenAPI](../apps/geo-server/openapi.v2.json)
