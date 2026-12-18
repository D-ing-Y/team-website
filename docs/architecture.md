# 官网工作台与 GEO 检测系统

两个网站独立构建和部署，分别使用自己的 PostgreSQL 实例、凭据和数据卷。默认本机访问路径如下，当前集成副本的官网端口改为 8082。

```text
客户浏览器 → 127.0.0.1:8080 → 工作台 gateway
  ├─ /、/admissions                     → frontend → backend
  ├─ /admin/、/admin/dashboard、/admin/geo → admin
  ├─ /api/health、/api/pages、GEO 读取    → backend   → database / kindergarten
  └─ GEO 设置写入、平台状态、提交检测        → collector → database / kindergarten

collector → 私有网络，客户服务凭证 → GEO api /v2/*
管理员浏览器 → 127.0.0.1:3001 → GEO api /ops/*

GEO api
  ├─ 管理员会话 → API 进程内存，12 小时有效，服务重启后重新登录
  ├─ 客户校验、检测任务、用量与临时原文 → storage / detector
  ├─ 平台密钥 → 加密卷 → DeepSeek 接口
  └─ 网页平台 → Docker 中的豆包、千问、腾讯元宝，或专用浏览器采集端（含 Kimi、百度文心）
```

## 招生简章

1. 数据库的 `web.page` 保存路径和当前上线版本。发布函数校验版本、人员和素材，再移动上线指针。
2. 只读 API 使用参数化查询读取 `web.servable_page`，仅返回标题、路径、发布时间和不含素材引用的纯文字段落。
3. 官网服务端读取 `/api/pages?path=%2Fadmissions`。管理端展示同一公开版本，点刷新重新取数。未发布返回 404，数据库不可用返回 503。
4. `/healthz` 检查官网进程，`/api/health` 验证后端能读取公开视图。内容是否正确由 `scripts/verify.mjs` 和浏览器验收。

## GEO 业务请求

管理端浏览器只请求同源的 `/api/geo/*`。开发期显式开启 `GEO_LOCAL_ACCESS` 后，本机客户共享数据。业务主体由工作台配置给出。工作台将来接入统一登录后，由工作台判断当前员工是否具备信息科或客户权限。检测站只处理客户标识，不接收员工账号。

| 工作台请求 | 处理流程 |
| --- | --- |
| GET `/api/geo/overview`、`/api/geo/answers` | backend 以 `geo_reader` 查询本园有效回答，生成分析和原话 |
| GET / PUT `/api/geo/settings` | backend 读取共享草稿，collector 以版本号校验并写入设置 |
| GET `/api/geo/platforms` | collector 查询独立站 `GET /v2/platforms`，仅返回平台名和可用性 |
| POST `/api/geo/runs` | collector 先保存本地批次并返回本地编号，后台再向 `POST /v2/runs` 提交请求编号、问题和平台 |
| GET `/api/geo/runs`、`/api/geo/runs/{id}` | backend 按本园归属读取历史和详情，独立站离线仍可查 |

collector 通过私有 Docker 网络发出请求，使用后台配置的 Bearer 服务凭证。独立站用凭证摘要确认客户归属，再核对工作台发送的预期客户 ID。独立站按客户和请求编号去重。collector 轮询 `GET /v2/runs/{id}`，将进度、逐题结果和分析写到工作台，事务提交后调用 `POST /v2/runs/{id}/ack`。工作台本地编号和上游请求编号分别保存。

三个网页进程各有一个 Xvfb 显示器和一个托管浏览器。Playwright 管理会话与采集。管理员通过同源 `POST /ops/takeover/{platform}` 获得一次性路径，noVNC 使用管理员 Cookie 建立 WebSocket，API 核对来源、管理员会话和票据后，通过私有网络向指定进程发起经过鉴权的 CONNECT。该进程仅在已允许接管时启动 x11vnc，直接使用这条连接，不监听 VNC 端口。断开连接、注销、过期或结束接管时释放控制。接管期间不提交问题，交还后依据原题标识决定是否只读取原回答。

管理员使用独立站的 `/ops/*` 会话接口。平台密钥、登录画面和 Cookie 仅由独立站处理。客户服务凭证无权登录管理端或配置平台。新版部署关闭旧 `/site/*` 和 `/v1/*` 入口。需独立测试旧接口时用原测试站专用 Compose 项目和数据卷。

## 维护入口

- [工作台与维护站操作](geo-dashboard.md)
- [Docker 部署与回退](DOCKER.md)
- [两个数据库的迁移和权限](database.md)
- [工作台 OpenAPI](openapi.yaml) 和[检测服务 OpenAPI](../apps/geo-server/openapi.v2.json)
