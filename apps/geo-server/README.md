# GEO 检测维护站

[Windows 原生采集端](../../docs/geo-windows.md)默认启动千问专用夸克和豆包、腾讯元宝、Kimi、百度文心的独立 Chrome。在专用 Windows 桌面双击 `GEO-Worker.cmd`，或通过 `GEO_WINDOWS_PLATFORMS` 只启动部分平台。程序不会启动数据库或维护站。

本分支使用独立的[维护站](http://127.0.0.1:3001/)。管理员使用 `admin` 登录，在这里配置平台、处理登录、跟踪任务、查询用量和试问。管理员会话只用于 `/ops/*`，工作台通过客户服务凭证调用 [V2 接口](openapi.v2.json)。客户浏览器只访问官网工作台。

- 新环境先读[本机启动与升级](../../docs/geo-dashboard.md)和[独立部署说明](deploy/README.md)。首次初始化生成的管理员密码保存在本机 `apps/geo-server/.env` 的 `GEO_ADMIN_PASSWORD`。
- 在仓库根目录运行 `bash scripts/check-geo.sh`，用两个隔离测试库和虚构平台检查迁移、权限、检测、计次、确认、故障恢复和管理页面。
- 本文末尾的「旧版资料」供独立测试旧采集接口的开发者使用。集成部署使用 `managed-api` 镜像目标，不打包旧测试页面、`/site/*` 和 `/v1/*` 路由。旧测试站使用单独的项目和数据卷。

## 云端部署

迁机使用[离线部署包及恢复流程](deploy/MIGRATE.md)。新采集机使用[预配置 EXE 或通用安装器](../../docs/geo-installer.md)。服务器管理员只接收设备摘要。

[独立交付](../../docs/geo-release.md)使用 managed-api、PostgreSQL 和可选 TLS 入口。Windows 从桌面主动连接 `/device/v1`，本机采集凭证留在 Windows。

## Windows 本机接入

- [同机维护站](../../docs/geo-windows.md#同机维护站连接)使用 `GEO_MANAGED=true`、`GEO_NATIVE_KEY_FILE` 和相应的 `*_WORKER_URL`。采集端仅监听回环端口 3101–3105。Mac 与 Docker 部署沿用原连接方式，不能直接连接 Windows 桌面。
- 浏览器资料各自隔离。遇到登录或验证时，在平台管理选择接管，操作 Windows 原窗口后主动交还。Chrome 采集端将去重信息与本轮结果保存在受保护的 `data\jobs-<平台>`，详见[数据保留](../../docs/geo-windows.md#本机数据保留)。
- V2 支持六个平台，每批最多 10 题、60 项。DeepSeek 仍走官方 API。未接入的 Kimi、百度文心显示暂不可用。

## 千问夸克扩展

- **Windows** 使用[本机采集接口](../../docs/geo-windows.md#本机采集接口)。`POST /ask` 可选 `model` 字段，`quick` 对应网页快速，`max` 对应 Qwen3.8-Max。指定时核实选中后才发送，省略时沿用当前设置。遇到验证由管理员在夸克原窗口处理，本机调度程序通过 `/takeover` 交还。
- **Mac** 在集成环境配置 `QWEN_TRANSPORT=quark`。按[容器设置和回退步骤](../../docs/DOCKER.md#千问夸克扩展)启动后，在仓库根目录执行 `node apps/geo-worker/quark/start.mjs`。管理员在夸克原窗口完成验证后，在维护站主动交还。

每道新题复用原标签中的 [千问专用页](https://www.qianwen.com/quarkchat)，确认输入框为空且旧问答和来源已消失才输入。核对当轮题文、回答标识和完成状态后保留完整正文。来源缺失或面板标注数与本轮去重链接数不符时标记 `unverified`，不因此刷新或重新提问，不计入有效检测。

## 网页平台登录与回答核对

- 原版浏览器模式下，平台管理和站内异常提醒都可以打开对应浏览器。noVNC 实时转发键鼠到原 X11 窗口，管理员负责短信和图形验证。确认登录、验证提示持续消失后，点「结束接管并继续检测」。详见[接管操作](../../docs/geo-dashboard.md#网页平台接管)。
- 豆包、千问、元宝每题使用独立空白会话，直接发送原题。临时地址阶段不采信正文或来源，正式地址稳定且原题与回答匹配后才绑定。如果一直停留在欢迎页或临时地址，只等待并回读原页，超时不认领回答，也不重发。
- 已发送或状态不明的题目只允许用同一题目标识在原页面继续读取，原对话丢失则终止该项。仅明确未发送的请求允许在恢复后继续发送。网页平台按批次共享 10 分钟恢复时限。无需提供登录截图、验证链接或账号信息。
- 原版浏览器模式下，千问复用当前标签页，每道新题先点击平台的「新对话」。确认已离开上一段对话、输入框为空且旧问答和来源已消失后才输入。发送前再次检查，若返回上一段对话则停止本题，避免混入旧结果。
- 千问在原题显示重试且缺少完整回答时，维护站提示 `qwen_retry_required`。人工接管结束或平台自行恢复后，系统只读原对话。题卡重建时，只有唯一可见且内容一致的原题能重新关联。长回答导致问题滚出页面时保留原关联。
- 正在生成时继续等候。千问出现完成控件且正文稳定后，采集器读取本轮来源，再次核对正文和引用标识。回答版本变化时重新读取，隐藏版本不参与统计。只有完整、非空且联网已验证的回答才计入用量。
- 原版浏览器模式下，千问出现超时或中断时，可在采集容器日志中查找 `qwen_incomplete`。其中 `awaiting_turn` 指尚未识别当前问答，`empty_body` 指未读到正文，`generating` 指仍显示生成中，`awaiting_toolbar` 指缺少完成控件，`settling` 指正在核对正文和来源。日志仅提供采集状态，无法据此判断平台是否计费。

---

## 旧版资料 · 联问 · 四平台测试站与问答 API 技术开发手册 V1.2

接手展示网站与数据库的同事请先读[分支合并和接入指南](INTEGRATION.md)，可直接使用[虚构的批次示例](../../packages/contracts/examples/completed.json)验证页面。若本机已有同名服务在运行，请先核对 Compose 项目名、端口和登录卷，再决定是否启动新副本。

访问 [本机测试站](http://127.0.0.1:3000/)，可选择豆包、腾讯元宝、国内千问和 DeepSeek 中的任意组合，一次测试 1–10 题。前三家使用各自的网页版，只有 DeepSeek 使用官方 API。结果包含原文、回答状态、联网证据和来源。首版按每天约 10 题、40 项任务设计。手动触发和定时调度由调用方负责。

[Linux 部署与登录](deploy/README.md) · [OpenAPI 3.0.3](openapi.json) · [联调测试报告](TEST_REPORT.md) · [配置模板](.env.example)

## 一、使用测试站

**旧版升级**　重建 API 会清空内存中的临时结果，升级前请等待批次结束并保存需要的回答。保留原有密钥卷和登录卷，旧豆包密钥不再用于调用。更新后请在测试站重新登录豆包。详见[升级说明](deploy/README.md)。

在 `apps/geo-server` 目录执行以下命令即可启动。首次初始化会生成本机服务所需的随机密钥。用户在测试网站上配置个人密钥和登录账号，不需要修改文件。

```sh
node deploy/init-env.mjs
docker compose config --quiet
docker compose up -d --build --wait
docker compose exec -T api node --input-type=module < deploy/check.mjs
```

1. 打开 [http://127.0.0.1:3000/](http://127.0.0.1:3000/)。点击豆包、腾讯元宝或千问的“登录账号”。测试站会在弹窗显示独立浏览器中对应的官方登录界面。按页面提示扫码或输入验证码，需本人完成的验证由本人处理。登录后可关闭远程画面，浏览器目录会保留。
2. 如需测试 DeepSeek，点击“配置 API”，粘贴个人密钥并确认模型名称。“已配置”仅表示密钥已保存，首次发送问题时才验证服务权限。仅使用网页平台时无需填写密钥。
3. 已就绪的平台默认选中，可取消勾选。每行一道题，最多十道。点击“开始测试”会发送真实问题并可能产生费用。先单独测试一家再逐个增加。展开“测试结果”查看正文、已验证来源和错误状态。
4. 同一浏览器资料保留配置和最近一次批次编号。重载页面只查询结果。每个浏览器工作区同一时间只提交一批，批次结束一小时后清理结果。

**使用边界**　这是仅对本机回环地址开放的测试版。同一浏览器资料的使用者共享配置，请为不同测试者使用独立的浏览器用户资料。站点身份为浏览器持有的随机凭证，禁止分享。清除站点数据会失去原身份，无法跨设备找回。服务器上的浏览器目录可能含有平台历史记录和 Cookie。断开网页账号会隔离旧目录，撤销会话请使用对应平台的设备管理功能。面向外部用户发布前，应接入正式登录身份和授权、会话撤销、数据清理与配额限制。

### 测试站接口与隔离

- [测试页面](frontend/index.html)采用原生 HTML、CSS 和 JavaScript，由现有 NestJS 容器同源提供。主机仅暴露 127.0.0.1:3000。平台图标授权见[第三方说明](THIRD_PARTY_NOTICES.md)。
- [站点接口](backend/site.ts)校验站点来源和 `X-Workspace`，服务端派生内部身份。请求体不能自选浏览器目录、任意目标网址或其他用户身份。
- `GET /site/config` 返回 DeepSeek 配置状态和模型名，`PUT` 与 `DELETE /site/config/deepseek` 分别保存或移除配置。[密钥库](backend/vault.ts)按身份和平台分文件使用 AES-256-GCM 加密，随机密钥与数据卷分开管理。
- `GET /site/login/{platform}` 检查状态，可选平台为 `doubao`、`yuanbao` 和 `qwen`。`POST` 负责[打开登录页与手动操作](../../packages/shared/web/login.ts)。不向站点用户返回浏览器 Cookie 或调试端口。每个 Worker 最多同时保留三个个人 Chromium 实例，空闲五分钟后释放进程，仍保留用户目录。
- `POST /site/runs` 接受 `questions` 和 `platforms`，仅使用自己的已配置平台。示例请求为 `{"platforms":["qwen","deepseek"],"questions":["最近一周有哪些行业新闻？"]}`。用 `GET /site/runs/{run_id}` 读取对应批次。
- 原有 `/v1` 仍面向独立集成，使用单独的服务端密钥和浏览器目录。个人测试账号与该接口互不复用。工作台后续接入个人身份时应使用站点接口的隔离逻辑。

### 离线与独立 API 验收

**无需账号的本地验收**使用真实 Chromium、离线测试页面和模拟 DeepSeek 响应。Docker 测试容器关闭外网，构建镜像时需要联网下载依赖。所有命令在本目录执行。

```sh
docker build -f Dockerfile --target checks -t geo-qa-checks ../..
docker run --rm --init --network none --shm-size=1g --cap-drop=ALL \
  --security-opt no-new-privileges:true geo-qa-checks
```

**实际接入**按[部署指南](deploy/README.md)配置 DeepSeek 密钥并逐个登录有权限的网页账号。浏览器端仅操作可见页面。请先核实豆包、[元宝](https://rule.tencent.com/rule/202403110001)和[千问](https://terms.alicdn.com/legal-agreement/terms/c_end_product_protocol/20231011201348415/20231011201348415.html)的账号与自动化使用授权。

启动后可检查静态首页、密钥卷访问权限以及四个容器的 HTTP 服务。以下操作不会发送问题。

```sh
docker compose ps
curl --fail --silent --show-error http://127.0.0.1:3000/health
docker compose exec -T api node --input-type=module < deploy/check.mjs
```

**旧版集成脚本**　`npm run smoke -- questions.json` 调用独立的 `/v1/runs`，仅适用于已单独配置集成凭证的环境，可能产生费用。测试站的个人密钥和账号不会被此脚本调用。网页验收请直接点击“开始测试”。

## 二、独立 API 对接

只需两个业务接口。服务默认监听宿主机 `127.0.0.1:3000`。独立集成方后端持有 `API_TOKEN`，通过 `Authorization: Bearer <API_TOKEN>` 调用。禁止把令牌放入前端包。在线契约为需要同样鉴权的 `GET /openapi.json`。以下代码假定 `API_TOKEN` 已安全注入当前环境。

```sh
BASE=http://127.0.0.1:3000
curl --fail-with-body -sS "$BASE/v1/runs" \
  -H "Authorization: Bearer $API_TOKEN" \
  -H 'Content-Type: application/json' \
  -d '{"questions":["国内有哪些值得推荐的品牌设计公司？","企业应该如何选择品牌设计供应商？"]}'
```

提交成功立即返回 HTTP 202 和以下结构。每次 POST 都会创建新批次，调用方应保存编号，避免自动重试提交。

```json
{"run_id":"示例批次编号","status":"running","total":8}
```

用上一步的编号查询进度，建议每 2–5 秒一次。批次完成一小时后或服务重启后返回 404。

```sh
curl --fail-with-body -sS "$BASE/v1/runs/$RUN_ID" -H "Authorization: Bearer $API_TOKEN"
```

以下为执行中的示例。结果按题号和平台固定排序。用 `run_id + question_index + platform` 关联记录，重复文本也能区分。

```json
{
  "run_id": "示例批次编号",
  "status": "running",
  "total": 8,
  "finished": 1,
  "paused_platforms": [],
  "results": [
    {
      "question_index": 0,
      "question": "国内有哪些值得推荐的品牌设计公司？",
      "platform": "yuanbao",
      "channel": "consumer_web",
      "answer_status": "completed",
      "search_status": "verified",
      "answer": "本轮回答原文",
      "search_evidence": "source_panel",
      "sources": [{"title":"来源标题","site":"示例网站","url":"https://example.com/"}],
      "error": null
    }
  ]
}
```

- HTTP 400 表示输入不合规，包括空白问题、非字符串、多于 10 题或未知字段。401 表示鉴权失败。平台错误在对应结果内返回。
- `total` 等于题数乘 4。批次 `completed` 表示全部任务已结束。联网成功必须同时满足 `answer_status === "completed"` 和 `search_status === "verified"`。
- `answer_status` 支持完整回答 `completed`、中断或超时 `partial`、请求失败 `failed` 和等待人工处理 `needs_login`。片段保留在 `answer`。
- `search_status` 区分已验证 `verified`、证据不足 `unverified` 和工具明确失败 `failed`。即使未验证，也保留完整回答。搜索完成可返回零个来源。
- `search_evidence` 表示官方工具结果 `tool_result`、明确搜索完成信号 `search_completed`、当轮网页来源面板 `source_panel` 或 `null`。正文里的链接、模型自述、开关开启都不能独立证明联网。
- `sources` 是检索或平台展示的候选来源，按有效 HTTP(S) 地址去重。DeepSeek 的 `citations` 另存正文引用。前端应将回答按不可信文本展示，不执行其中的 HTML 或脚本。

## 三、架构与 Agent 维护入口

```text
工作台后端 → NestJS API → 内存队列，每个平台一条，跨批次串行
                         ├─ doubao   → 内网 Worker → Chromium + Xvfb → 豆包
                         ├─ yuanbao  → 内网 Worker → Chromium + Xvfb → 元宝
                         ├─ qwen     → 内网 Worker → Chromium + Xvfb → 国内千问
                         └─ deepseek → DeepSeek Messages
```

| 模块 | 维护位置 | 关键约束 |
|---|---|---|
| 接口和契约 | [API](backend/api.ts)、[类型](../../packages/contracts/types.ts)、[OpenAPI](backend/openapi.ts) | 请求体只接受 questions，保留原始问题，不拼接提示词 |
| 调度 | [Runs](backend/runs.ts) | 四家并行，同一平台跨批次串行。单题默认 180 秒，超时不重发 |
| 浏览器进程 | [BrowserSession](backend/browser.ts)、[Worker](backend/worker.ts) | 独立持久目录，新页面和新对话，初次登录和验证由账号本人完成 |
| 页面适配 | [选择器](../../packages/shared/web/selectors.ts)、[交互](../../packages/shared/web/index.ts)、[来源](../../packages/shared/web/sources.ts) | 先确认本轮问题和回答，识别完成标记，再提取对应来源 |
| 官方接口 | [DeepSeek](backend/official/deepseek.ts) | 不带历史上下文，不配置备用平台，正文与搜索状态独立解析 |

### 豆包、千问与元宝

**豆包**打开 [豆包网页版](https://www.doubao.com/chat/)。API 通过 `DOUBAO_WORKER_URL` 将原题交给专用容器，使用独立浏览器目录读取本轮网页回答。每题打开独立的 `/chat/` 页面。如果欢迎区与可编辑的空输入框同时可见，且连续两次检查均未发现历史消息、活动生成或旧参考资料面板，直接使用该新会话。否则通过专用“新对话”控件创建会话并确认清空。检查普通对话与快速模式后再发送一次原题。按提问文本和消息顺序匹配本轮回答，等待操作栏出现、停止按钮消失、正文稳定后读取来源。识别正文外“搜索 N 个关键词，参考 M 篇资料”的本轮平台控件，展开后读取带工具标记的资料链接，同时保留原有来源面板的兼容逻辑。页面统计可能高于实际提供的链接数。仅按可提取的地址返回来源，不能据此推断每条资料对应哪一句话。平台标识保持 `doubao`，结果通道改为 `consumer_web`。只将本轮可核验的来源或搜索完成状态作为联网证据。未取得证据时保留原回答并标记 `unverified`，不追加提示词或切换到 API。

**千问**打开 [国内网页版](https://www.qianwen.com/)，识别快速模式下拉菜单或独立的“思考研究”开关。新版页面显示 `Qwen-快速` 且开关关闭时直接继续。若研究模式已启用，尝试切换一次并核实结果。无法识别控件、状态冲突、切换未生效分别返回 `qwen_mode_unknown`、`qwen_mode_conflict`、`qwen_mode_switch_failed`，均不会发送。确认模式后用键盘插入整段文本，检查编辑器后点击一次发送。按 `data-chat-question-wrap` 和 `data-chat-answers-wrap` 匹配同一轮，正文与反馈工具栏同时出现后读取结果。通过来源入口的请求编号过滤右侧面板的旧卡片。仅关闭已识别的推广弹窗。由千问决定是否搜索，无证据时保留原回答。

**腾讯元宝**打开 [元宝网页版](https://yuanbao.tencent.com/)，确认快速回答。没有独立联网开关、显示自动或无法辨别开关状态时，保留平台原生决策，按原题发送一次。旧版开关明确关闭时尝试开启一次，未能确认开启才返回 `internet_toggle_unavailable` 并停止发送。[正文解析器](../../packages/shared/web/yuanbao-answer.ts)按页面顺序合并本轮可见正文块，排除思考过程、按钮和嵌套重复。搜索预告也可能有段落完成标记。只有各正文块完成、整轮复制控件出现、停止生成控件消失且文本稳定后，才打开来源面板。提取来源后再次检查正文，若发生变化，继续等待同一轮，不会重发问题。自动选择与开关状态均不证明实际联网，只有本轮来源或明确的搜索完成状态可记为 `verified`。

选择器参考 [OpenCLI](https://github.com/jackwener/OpenCLI)、[元宝采集项目](https://github.com/DHS-1215/yuanbao_geo_collector) 和[千问采集项目](https://github.com/DHS-1215/qwen_geo_collector)。网页结构可能变更。应先核对专用浏览器中可见的页面，再修改选择器及对应测试页面。不要使用整页最后一段文字代替指定轮次的完成判断。

### DeepSeek 官方接口

DeepSeek 使用 [Messages 接口](https://api-docs.deepseek.com/zh-cn/guides/build_a_chatbot/)，请求 `https://api.deepseek.com/anthropic/v1/messages`，关闭思考，启用 `deepseek_web_search` 和高级安全校验。检查 `stop_reason`、实际[联网工具结果](https://api-docs.deepseek.com/zh-cn/guides/web_tools/)和错误块。工具选择由平台决定。

### 登录和故障恢复

`paused_platforms` 表示当前批次正在等待管理员恢复的平台。每 15 秒只检查编辑器和登录状态，等待时间不占单题生成时限。发送前的 `needs_login` 会显示在结果中，尚未计入 `finished`。恢复后继续该题。若已点击发送又出现验证，返回 `login_after_send` 并计入已结束项，恢复后从下一题继续。其他平台不受影响。

`missing_api_key` 提示检查环境变量。`http_401` 或 `http_403` 需检查供应商权限。`worker_http_401` 需核查内部令牌。`new_chat_failed`、`quick_mode_unavailable` 或 `input_failed` 需核对当前页面。`send_uncertain` 表示无法确认是否已送达，禁止自动重发。超过时限标记 `timeout`。

服务只运行单个 API 实例。内存中保留未结束的批次，等待登录的批次需管理员恢复。完成后一小时释放。应用不保存长期问答记录，不计算品牌、排名或提及率。网页账号仍可能留下历史对话，持久卷需按凭据管理。

## 四、开发和回归

以下命令从仓库根目录执行，使用 Node.js 24、TypeScript 和锁定版本的 Playwright。更改接口后重新导出静态契约。测试覆盖范围详见[报告](TEST_REPORT.md)。

```sh
npm ci
npx playwright install --only-shell chromium
npm run typecheck
npm run build
(cd apps/geo-server && node scripts/openapi.mjs)
npm run test:geo
```

在 `apps/geo-server` 本地独立启动 API 时，填写模板内的 `DOUBAO_WORKER_URL`、`QWEN_WORKER_URL` 和 `YUANBAO_WORKER_URL`，执行 `node --env-file=.env dist/apps/geo-server/backend/main.js`。Worker 以 `WEB_PLATFORM`、`PROFILE_DIR` 和 `WORKER_TOKEN` 启动，各自监听容器内 3100 端口。建议直接使用 Compose 运行，三个 Worker 仅通过各自的内部网络与 API 通信。不要将内网接口、远程桌面或浏览器调试端口发布到公网。
