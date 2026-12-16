# 数据总览与联问工作台

在[数据总览](http://127.0.0.1:8080/admin/dashboard)发起提问、跟踪进度、查看原话与六项统计。管理端原有的[发布检查](http://127.0.0.1:8080/admin/)保留。浏览总览、筛选、打印 PDF、重新打开历史都不会发送新问题。

## 从已测试的本地版本升级

1. 在原仓库目录操作。保留原项目名、端口、根目录 .env 和数据库卷，按 [Docker 手册](DOCKER.md)备份。停止旧版采集排期。若已有联问任务，先等它结束并保存结果。请勿复制他人的登录目录、密钥或测试台身份。
2. 确认 Docker Desktop 已启动，在根目录运行以下命令。第一条只准备配置，已有值会保留。随后可在本机编辑器中核对 SITE_NAME 和 GEO_COMPETITORS，后者最多 19 个，用半角竖线分隔。演示环境可以保留 SEED_DEMO=true，正式环境使用 false。

```bash
bash scripts/init-geo.sh
bash scripts/start-geo.sh
```

网络慢时可将第二条替换为 `GEO_NPM_MIRROR=1 GEO_DEBIAN_MIRROR=1 bash scripts/start-geo.sh`。分别为本次镜像构建选择 npmmirror（npm 包和 Playwright 浏览器）和清华 Debian 软件源，不修改系统配置。首次安装还需下载 Playwright 浏览器。重复启动会利用已有构建缓存。

启动脚本自动补齐工作区配置，仅在缺失时创建 geo-qa/.env。先解析两套 Compose、构建镜像，启动联问并检查 API 和三个网页进程，再启动网站，运行 migrate 和只读验收。不会自动提交问题。网站仅通过原有本机端口访问，联问使用私有网络。自定义端口时替换链接中的 8080。一个主机默认只部署一套联问。多套部署须隔离项目名、网络、卷和密钥。可在命令前 export GEO_QA_PROJECT 和 GEO_NETWORK，后文手动命令的 yqt-lianwen 也需改为对应项目名。

3. 在本机编辑器打开根目录 .env，找到 GEO_USERS 中自己账号冒号后面的 64 位个人令牌。默认账号是 site/admin。不要在聊天、截图、命令行参数或日志中暴露令牌。演示页点“进入个人工作区”，非演示页直接输入令牌。仅保存在页面内存，刷新后重新输入。
4. 打开“联问工作台”。DeepSeek 点“配置”，录入个人 API Key 和模型名。显示已配置只代表已保存。豆包、千问、腾讯元宝各点“登录”，在弹窗内由本人完成平台验证。按“检查连接”，勾选就绪平台。联问独立测试台使用另一套浏览器身份，先前的登录、密钥和批次无法自动导入。
5. 先选择一个已授权的平台，每行一个虚构问题，点击“开始提问”会向所选平台发送原题，可能计费。每批 1–10 题，每题最多 4000 字符，每人同时限一批。勿输入幼儿、家长等个人信息。关闭抽屉后仍会同步，重新登录可查“历史批次”。如提示登录暂停，在同一工作区重新登录对应平台，等待原批次继续。若显示“待核实”，请先人工确认，避免二次收费。

## 配置与数据范围

- 根目录 GEO_USERS 按 `园所ID/用户ID:令牌` 定义，可用英文逗号分隔多人。ID 由英文数字、下划线或短横线组成。每人使用独立的 32 字节随机值转成小写十六进制。变更后重建相关容器。不要将同一个 ID 重新分配给其他人。个人工作区只看自己的提问，园名仍取本站 SITE_NAME。
- GEO_WORKSPACE_SECRET 用于稳定派生联问工作区。更换个人令牌时保留原 ID 和派生密钥。根目录 .env、geo-qa/.env 中的 VAULT_SECRET 和联问密钥卷、登录卷需分别妥善备份。旧的四组平台 URL、账号密码和 GEO_QUESTIONS 不再读入。联问存放密钥和会话，网站数据库只记录问题、回答、状态、来源及品牌分析。
- 旧版 GEO_TOKEN 只读 002 的非演示样本，不具备提问和个人历史访问权。SEED_DEMO=true 时未登录只读演示数据，首次迁移生成近 30 天共 480 条虚构回答。演示、旧版、个人三种范围相互隔离。仅演示可按 README 的基础 Compose 启动，不需要联问或真实账号。
- 本地默认使用联问内网地址。自定义网络需在启动脚本前用 export 设置 GEO_NETWORK，使两套 Compose 名称一致。对接已有远端联问时只启动网站的两份 Compose 文件，预先准备专用网络和受保护的 HTTPS 入口，设置 GEO_API_BASE_URL 为源地址，不带路径。上游需匹配 Host、Origin 与 /site/* 契约。GEO_API_KEY 仅用于需要 Bearer 的上游网关。切换期间可用 GEO_PREVIOUS_API_BASE_URL 和 GEO_PREVIOUS_API_KEY 保留旧实例查询，待全部结束再撤下。不要向公网暴露联问或 worker。
- 管理端远程使用 HTTPS 或 SSH 转发。上线前确定可访问人员、数据保存期限和删除流程。每个网页平台同时保留的个人浏览器实例有限，先小范围验证。

## 同步与统计

联问接口见[集成说明](../geo-qa/INTEGRATION.md)，网站接口见 [OpenAPI](openapi.yaml)。collector 通过 /site/* 代用户提交，约每 3 秒查询完整批次。进度取 finished / total。按批次、题号和平台保存，重复问题分别统计，重复快照不增加样本。发送前的待登录占位会在恢复后替换。服务重启或结果过期可能导致上游返回 404，历史标记同步中断并保留已存结果。提交响应丢失时不会自动重发。

- 只有回答完成、正文非空且联网已验证的联问结果进入统计。部分回答、失败或未验证结果可在工作台核对。日期取提交时的北京时间，近 7、30、90 天均含今天。
- 品牌按标准化后的全名匹配，每条回答对同一品牌最多计一次。提及率及各推荐比例的分母均是有效回答数。推荐位依赖明确的首推措辞或推荐列表中的数字位次。只有提及或没有可识别顺序的推荐不计入有名次的推荐。前三、前五包含首推。
- 竞争排名按提及次数降序，同分并列，零提及不排名。趋势没有样本时留空，有样本但未提及时显示 0%。各平台单独计算。
- 情感占比以提及本园的回答为分母。正负线索冲突或证据不足归为未标注。联问提供原文，品牌、推荐位和情感由本地规则估算，简称、反讽和复杂句可能漏判或误判。请结合“看 AI 原话”复核。修改竞品不会追溯重算，修改园名会切换统计范围。
- 正文引用取 citations，候选来源取 sources，分开显示。单回答内去掉 URL 片段后按链接去重，引用按主机名汇总，去掉开头的 www.。同一链接在不同回答中分别计数。

## 本次 V1 联调记录

基于同事分支 89832b3，保留独立联问服务及其测试台。网站使用以下对应关系。

| 网站请求 | 处理路径 |
| --- | --- |
| GET /api/geo/overview、/api/geo/answers | geo_reader 查询 geo.samples，返回总览和原话 |
| POST /api/geo/runs | collector 写 geo.run，再提交 /site/runs。数组下标保留题序，同一题可重复采样 |
| GET /api/geo/runs、/api/geo/runs/{id} | geo.history 和 geo.history_item 只读视图，使用本站编号 |
| GET /api/geo/qa/config、PUT 或 DELETE /api/geo/qa/config/deepseek | 转接联问个人配置接口 |
| GET 或 POST /api/geo/qa/login/{platform} | 转接三个网页平台的个人状态与登录动作 |

在隔离的 Docker 项目中验证了以下场景，数据库和登录目录使用临时存储。

- 空库、原 002 升级至 003、重复迁移以及下架后重跑均通过。数据库不可用时健康检查、公开页面和总览返回 503。
- 两套 Compose 构建和启动通过。联问及三个网页进程健康，网站能读取个人配置状态。官网、管理端和总览通过网关验收。
- 使用联问样例回放，暂停进度为 3/4，结束后保留 4 条结果、3 条有效回答、3 条候选来源和 1 条正文引用。验证重复快照、采集进程恢复、切换上游、404 和提交结果未知。回放脚本位于 backend/test/replay.mjs，只可在独立、已迁移的 geo_test_ 前缀测试库中使用。
- 网站浏览器通过模拟平台提问，相同问题两次、四个平台共保存 8 条，6 条有效。已验证个人账号隔离、同日排期去重、页面刷新及上游离线后的历史查询。
- 三个应用的开发容器类型检查、后端 6 项测试通过。联问离线 Chromium 回归与镜像构建同时运行时 67/70 通过。停止其他测试容器、结束镜像构建后，在禁网 checks 容器用原超时和 `node --import tsx --test --test-concurrency=2 test/*.test.ts` 单独复测，70/70 通过。
- 尚未使用真实账号验证登录、额度和平台当前页面，也未部署 V2 多客户服务。正式上线前需用获授权账号联调。

## 验收、排期与回退

```bash
docker compose -f compose.yaml -f compose.geo.yaml ps -a
docker compose -f compose.yaml -f compose.geo.yaml exec -T backend node --input-type=module - http://gateway --connected < scripts/verify-geo.mjs
(cd geo-qa && docker compose -p yqt-lianwen -f compose.yaml -f compose.integration.yaml ps -a)
```

migrate 应退出 0，其余服务应正常运行。只读脚本检查统计、筛选和原话，--connected 还会检查历史和配置接口的鉴权及连通性。联问离线时可去掉此参数单独检查总览。再用个人工作区确认连接与历史。开发时可在 Node 24 上运行以下离线业务测试，首次 npm ci 需要下载依赖。

```bash
(cd backend && npm ci && npm run build && node --test test/*.test.mjs)
(cd admin && npm ci && npm run build)
(cd geo-qa && npm ci && npm run typecheck && node --import tsx --test test/{api,site,runs,official,vault}.test.ts)
```

默认无定时提问。如需排期，先在同一工作区配置平台。由已有调度程序从项目根目录执行下列命令，会真实提交问题。私有 JSON 文件示例为 `{"owner":"site/admin","plan":"daily","platforms":["doubao"],"questions":["虚构的星芽园有哪些课程？"]}`。同一账号、排期名和北京时间日期只受理一次，失败时也应先查历史。

```bash
docker compose -f compose.yaml -f compose.geo.yaml exec -T collector node --input-type=module -e "$(cat scripts/geo-submit.mjs)" < /path/to/private-plan.json
```

停用联问时，先等任务同步结束，停止 collector，再恢复普通网站配置，最后停止联问。保留所有卷、迁移记录和密钥。应用回退需要兼容 003 的迁移程序及只读权限，修复表结构使用后续递增迁移。

```bash
docker compose -f compose.yaml -f compose.geo.yaml stop collector
docker compose up -d --no-build
(cd geo-qa && docker compose -p yqt-lianwen -f compose.yaml -f compose.integration.yaml stop)
```
