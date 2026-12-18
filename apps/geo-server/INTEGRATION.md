# 当前工作台接入方式

本分支已采用独立 GEO 维护站和两套数据库。工作台后端使用客户服务凭证访问 `/v2/*`，管理员通过独立会话配置共享平台账号。详见[工作台和检测站联调](../../docs/geo-dashboard.md)、[系统边界](../../docs/architecture.md)和[现行检测接口](openapi.v2.json)。

以下内容记录早期分支的设计和接入过程，仅用于查阅旧版实现。

---

## 旧版资料 · 联问接入指南 · 展示网站与 PostgreSQL

**合并前先读 [GEO 后端开发规划](BACKEND_PLAN.md)。** 本次只做 V1 单服务器接入，预留 V2 独立平台切换。下文的“业务批次”指一次业务运行。若采用 `geo.batch` 单平台模型，一次运行按采样配置拆成多条批次，共用同一个 `run_key`。

适用于接收 `feat/geo-qa-service` 的网站开发者。问答服务基线为 `ee99d2a`，来自 `team-website` 的 `main`（`a32feef`）。这份交付只新增 `geo-qa/`，保留此前的测试页面、独立 Compose 和问答接口。根目录官网、网关和数据库均未修改。同事的网站和数据库尚未进入此版本，下文对网站侧的字段、路由、写入和部署安排都是待联调建议。

**先做一条完整链路。** 用[请求](../../packages/contracts/examples/request.json)、[受理](../../packages/contracts/examples/accepted.json)、[暂停](../../packages/contracts/examples/paused.json)、[完成](../../packages/contracts/examples/completed.json)四份虚构数据串通页面和数据库。随后接入一个个人账号，验证一题一平台，最后再试多个平台。无需先改动四个采集器。

如已单独收到 `geo-qa-real-sample.zip`，请在仓库外解压，按包内说明用模拟接口回放。该样本保留了实际回答长度、来源列表和一次超时，适合检查长文本布局与异常结果入库。样本按测试台可见字段整理，使用替代批次号。勿提交到 Git 或直接发送给真实平台。

## 1. 谁负责合并

由掌握展示网站和数据库的一方负责联调，问答服务作者复核账号隔离与采集结果。两条原始分支保留到验收结束，双方后续改动在联调分支协调。示例中的网站分支和联调分支名可以替换。

| 分支 | 内容 | 负责人 |
| --- | --- | --- |
| `feat/geo-qa-service` | 此次可独立运行的问答服务、文档与示例 | 问答服务作者 |
| `feat/site-db-base` | 同事当前能运行的页面、后端、数据库迁移和虚构种子 | 网站作者 |
| `feat/geo-integration` | 合入两份原版后适配接口、数据库和页面，最终向 `main` 提 PR | 网站作者主导，双方评审 |

### 先保留同事的版本

- 如果网站已有本仓库的 Git 历史，先 `git status -sb`。尚未提交的修改直接在当前版本上 `git switch -c feat/site-db-base`，逐文件暂存，检查 `git diff --cached --check` 和 `git diff --cached` 再提交。已有自己的分支也可以直接使用。不要在有未保存工作时先执行拉取或覆盖。
- 如果网站是独立文件夹或另一套 Git 历史，保留原目录，在新目录克隆 `D-ing-Y/team-website`，从 `origin/main` 建网站分支。仅迁入自己维护的源码、锁文件、配置模板和迁移，核对与仓库现有文件的差异。不要复制 `.git`、真实配置、数据库导出或卷，也不需要强制合并无共同历史的仓库。
- 两位作者在各自的分支上，准备共享时分别执行 `git push -u origin HEAD`。先保留原版分支，无需分别将两个尚未适配的版本合入 `main`。

### 在网站副本中合入服务

从仓库根目录执行。先确认工作区干净、网站原版已提交。以下示例假定两条原版分支已上传。

```sh
git status -sb
git fetch origin
git switch -c feat/geo-integration origin/feat/site-db-base
git merge --no-ff origin/feat/geo-qa-service -m "合入四平台问答原版，保留两个开发起点"
git diff --stat origin/feat/site-db-base...HEAD
```

若问答分支尚未推送，可在**已有本仓库历史**的网站副本中改用增量 Git 包。把包放在仓库上级目录，在创建联调分支后用以下命令**替代上面的服务合并步骤**。包依赖 `a32feef` 及之前的历史，浅克隆缺少基线时先补齐历史。网站分支仍在本地时可以从本地 `feat/site-db-base` 创建联调分支。

```sh
git bundle verify ../geo-qa-service.bundle
git fetch ../geo-qa-service.bundle refs/heads/feat/geo-qa-service:refs/heads/handoff/geo-qa-service
git merge --no-ff handoff/geo-qa-service -m "合入四平台问答原版，保留两个开发起点"
```

出现冲突时先看 `git status`，逐项核对双方意图，按文件 `git add` 再 `git merge --continue`。不要整仓覆盖。没有文件冲突也要检查接口、账号归属和数据语义。ZIP 只用于独立查看或试跑，已经合并 Git 分支时无需再解压覆盖。

### 接下来分四次提交

1. **约定接口并跑模拟数据。** 一起确认网站用户主键、授权范围、页面已有字段、接口路径和错误格式。先在网站的接口文档里记录差异。仓库公开接口见 `docs/openapi.yaml`，问答接口见 [openapi.json](openapi.json)。
2. **接入网站后端。** 保留网站已有页面所需的字段，在后端集中转换问答服务的数据和状态。确实需要调整问答接口时，同一提交更新契约、实现、调用方和测试。
3. **映射数据库并接通页面。** 先复用同事已有表和授权逻辑，缺少字段时再新增迁移。跑通提交、暂停、重新登录、保存及历史查看。
4. **验收后合并。** 联调分支可先推送并向 `main` 开草稿 PR。合并前 `git fetch origin`、`git merge origin/main`，解决新冲突后复验。两方审核通过后只合这一个 PR。若仓库允许，使用合并提交可保留两份原始版本的祖先关系。若原有网站 PR 必须先上线，等它进入 `main` 后，从更新后的 `main` 建联调分支再合问答代码，避免重复引入网站历史。

## 2. 接到哪里

```text
展示网站的已登录用户
   ↓ 网站自己的会话、权限、限流
受保护的网站后端 ── 私有 HTTP ── 联问 API ── 三个浏览器 Worker / DeepSeek
   ↓ 保存批次、每题每平台的结果和来源
同事现有业务数据库 ── 按用户授权查询历史记录
```

**用户各自登录、各自配置密钥，选 `/site/*`。** 网站后端以认证后的用户身份访问联问。独立测试台可用于对照页面行为。当前官网公开 API 只有读权限，现有管理端是发布检查页，不能直接承担用户认证和私有结果写入。

| 调用方式 | 个人工作区 `/site/*` | 默认集成 `/v1/*` |
| --- | --- | --- |
| 提交与查询 | `POST /site/runs`、`GET /site/runs/{run_id}` | `POST /v1/runs`、`GET /v1/runs/{run_id}` |
| 请求体 | `questions` 和 `platforms` 均必填，见[示例](../../packages/contracts/examples/request.json) | 只接受 `questions`，固定调用四家 |
| 凭据 | `X-Workspace`、Host 和 Origin 校验，每个工作区独立 | 服务端 `Authorization: Bearer <API_TOKEN>`，独立的默认浏览器目录与环境密钥 |
| 使用限制 | 同一工作区一次只运行一批，先检查所选平台 | 不复用个人配置或个人登录，需另行准备集成账号 |

**不要跨接口查询同一个批次。** 用户端的 `/site` 登录不会让 `/v1` 获得该用户账号。`GET /health` 无鉴权，只检查进程存活。在线 `GET /openapi.json` 使用 Bearer 鉴权，也可直接看仓库内的静态文件。

### 账号、登录与密钥

- 网站后端从已验证会话取得业务用户 ID，有租户时同时绑定租户。为每个主体生成一次并安全保管独立的 32 字节随机值，或以网站专用密钥稳定派生。传递 64 位小写十六进制 `X-Workspace`。服务器覆盖浏览器传来的同名头，按用户校验每次批次、配置和登录操作。禁止用可猜的 ID 直接充当凭据。工作区值不得放在 URL、明文业务表或日志。
- 测试台在浏览器本地随机生成工作区。网站换了身份映射后，用户需重新绑定账号、填写密钥。不要复制团队成员的浏览器数据。测试台禁止 iframe 嵌入。可参考 [登录窗口](frontend/login.js)、[页面请求](frontend/common.js)移植交互，由网站后端代理允许的动作。
- 默认 `SITE_ORIGIN` 为 `http://127.0.0.1:3000`。联问校验 Host 为 `127.0.0.1:3000`，非 GET 必须传完全一致的 Origin，GET 若带 Origin 也要一致。它们仅用于联问内网这一跳，网站入口另行验证原始请求、会话和防伪令牌。
- 每个服务的容器内 `127.0.0.1` 指向自身。联调建议仅将网站后端和联问 API 加入同一个受控网络，给 API 独立别名。可以在联调专用 Compose 覆盖文件中将 `SITE_ORIGIN` 改为该内部地址并匹配请求头，或由可信内部代理匹配默认 Host 和 Origin。改成内部地址将影响原测试台的直连，需保留独立测试环境。不要对公网发布 Worker 或将 `/site` 原样代理给未认证用户。

| 操作 | 联问内部接口 | 实际行为 |
| --- | --- | --- |
| 网页账号状态 | `GET /site/login/{platform}` | `platform` 为 `doubao`、`yuanbao` 或 `qwen`。区分 `idle / loading / login / ready / busy / offline`，HTTP 200 也要检查状态 |
| 打开登录 | `POST /site/login/{platform}` | 先发 `{"action":"start"}`，串行获取 `{"action":"frame"}`。按返回的宽高映射坐标，用户本人完成登录和验证。就绪后清除图像并关闭窗口 |
| 关闭或断开 | 同一 POST | `close` 关闭登录窗口，`disconnect` 隔离本地账号目录，未向平台注销会话。登录帧、密码、验证码及 Cookie 不记录、不入库 |
| DeepSeek 配置 | `GET /site/config`，`PUT /site/config/deepseek`，`DELETE /site/config/deepseek` | PUT 传 `{"key":"<用户输入>","model":"deepseek-flash"}`。GET 只返回配置状态和模型名。已配置不保证额度和密钥有效 |

登录动作按 [站点契约](backend/site-contract.ts)和 [Worker 校验](../../packages/shared/web/login.ts)取较严的限制，单次 `text` 最多 128 字符。运行中更换或删除密钥、断开账号会返回 409。批次中主要轮询批次进度，遇到明确的登录暂停再打开登录窗口。每平台当前最多同时保留 3 个个人浏览器实例，应先小规模验证。

## 3. 批次和页面状态

建议网站自己的受保护接口沿用现有命名。若尚未定义，可考虑 `POST /api/geo/runs` 和 `GET /api/geo/runs/{业务批次ID}`。这两个路由**尚未实现**。浏览器只拿本站批次标识，网站后端负责查归属、调用联问和同步进度，即使页面关闭也能保留结果。

| 阶段 | 网站后端动作 | 页面验收 |
| --- | --- | --- |
| 用户提交 | 校验 1–10 个非空问题、1–4 个不重复的平台，保留问题原文、顺序和重复题。先创建一条带提交标识的本地批次，防重复点击 | 仅一次 POST，前端显示提交中 |
| 联问受理 | 收到 HTTP 202 后立即保存 [run_id、status 和 total](../../packages/contracts/examples/accepted.json)。总任务数为题数乘以平台数 | 显示 `0 / total`。预检平台可能需约 45 秒，代理须预留时间 |
| 后端轮询 | 每 2–5 秒按相同工作区 GET，单批轮询串行。每次拿到整个快照，事务中更新结果与进度 | 按 `finished / total` 展示。不要用结果数组长度 |
| 登录暂停 | [暂停示例](../../packages/contracts/examples/paused.json)有 4 条结果但只完成 3 条。看 `paused_platforms`，提醒对应用户恢复登录，其他平台继续 | 登录后服务约每 15 秒探测恢复，继续轮询原批次，不新建批次 |
| 完成 | 收到 [完成快照](../../packages/contracts/examples/completed.json)后保存终态、停止轮询。结果仅在单个 API 进程内保留，完成 1 小时后过期，重启即清空 | 从业务库查看历史。示例中 4 条均已结束，3 条为有效联网回答 |

**处理异常。** 400 检查请求字段，401 检查授权及来源，409 检查账号就绪或现有任务。GET 网络中断可退避后重查同一批次。404 先核对身份及接口，服务重启或过期后保留已落库的结果并标注同步中断。当前联问没有批次列表、幂等提交键、取消或回调接口。若 POST 发出后无法确认受理，先标记待核实，保留本地请求记录，禁止自动补发。默认单题 180 秒，等待人工登录可超过这一时长。

### 数据库对照表

以下为业务含义和建议约束，实际表名与列名以同事版本为准。先核对现有模型，不要求重建数据库。

| 数据 | 联问原字段 | 网站侧建议 |
| --- | --- | --- |
| 批次 | `run_id`、`status`、`total`、`finished`、`paused_platforms` | 以业务批次 ID 为主键。绑定用户、可选租户、调用通道、上游批次 ID、创建与同步时间。同步异常与上游状态分开存 |
| 请求 | `questions`、`platforms` | 记录有序问题和选定平台，提交前即保存。在结果尚未出现时也能显示等待项 |
| 结果身份 | `question_index`、`question`、`platform`、`channel` | 以 `(业务批次ID, question_index, platform)` 建唯一约束。题号从 0 开始，不能用问题文本去重。网页渠道为 `consumer_web`，DeepSeek 为 `official_api` |
| 回答 | `answer_status`、`answer`、`error` | 原文按纯文本显示，保留换行与错误码。区分 `completed / partial / failed / needs_login`，中断片段也可保存 |
| 搜索 | `search_status`、`search_evidence` | 状态为 `verified / unverified / failed`，证据为 `source_panel / search_completed / tool_result` 或空。仅 `answer_status=completed` 且 `search_status=verified` 计入有效联网样本 |
| 资料 | `sources[]` 中的 `title / url / site`，可选 `citations[]` | 保持顺序，可用现有子表或 JSONB。引用和候选资料分别保存。来源为零时仍可能有平台搜索完成证据。只展示合法 HTTP(S) 链接，不抓取目标页 |

同一批次每轮采用按键插入或更新。发送前 `answer_status=needs_login` 且 `error=needs_login` 时该行暂时占位，恢复后会短暂消失，再由新结果替换。`error=login_after_send` 表示已发送，计入完成数，当前题不重发。不得让旧快照覆盖终态。取消重复轮询也不能删除已保存的正常行。

**私有数据边界。** 联问本身不使用 PostgreSQL。当前官网 `website_reader` 仅可读公开视图。网站侧若已有受保护的写入模块，应复用其权限和事务。若没有，先与负责人确认私有写入路径及最小权限角色，不给官网读账号增权。问答记录不进入公开内容表，搜索链接不复用授权素材表 `evidence.source`。不保存个人密钥、工作区令牌、登录画面或 Cookie。上线前由双方明确哪些人可查看、保留多久、怎样删除。

**如需改表。** 遵循仓库 `docs/database.md`，只在 `database/migrations/` 新增连续编号的 `NNN_name.sql`，由 `migrate` 统一执行事务。禁止改写已合并或已在共享环境运行的脚本。冲突只顺延未共享的新迁移。用隔离数据库验证空库、升级、重复执行、只读权限和跨用户隔离。

## 4. 验收与回退

- **先离线演练。** 将四个示例按顺序送入网站的模拟接口，重复导入完成快照两次。预期仅一条批次、四条结果、三条有效联网回答。元宝的待登录占位被替换，千问原文保留为未验证。再验证同题两次、越权访问、超时和过期。账号 B 不能看到 A 的配置或结果。
- **独立试跑。** 在空闲的开发机进入 `apps/geo-server/`，按[部署手册](deploy/README.md)初始化、启动和检查。apps/website 的 Compose 不会启动此服务。默认项目名 `geo-qa`，回环入口 `127.0.0.1:3000`。同一台机器若已有旧目录在运行，切勿从第二个副本直接 `up`，相同项目名可能复用原有容器与卷。并行运行需隔离项目名、端口、站点来源、密钥和卷。
- **改接口时。** 对照 [站点控制器](backend/site.ts)、[请求类型](backend/site-contract.ts)、[统一结果](../../packages/contracts/types.ts)、[批次状态](backend/runs.ts) 和 [OpenAPI 生成入口](backend/openapi.ts)。在仓库根目录用 Node.js 24 执行 `npm ci`、`(cd apps/geo-server && node scripts/openapi.mjs)`、`npm run typecheck` 和 `npm run build`。按[开发手册](README.md)跑断网回归，并检查静态契约与运行时一致。更新网站侧调用、文档和测试。
- **联合验收。** 以虚构问题先验证一题一平台。获授权后再测四家。检查原文、来源、登录恢复、个人密钥隔离，刷新网页或重启问答 API 后应仍能从业务库查到已保存结果。现有[测试报告](TEST_REPORT.md)只覆盖问答服务，网站与数据库尚待双方联调。
- **回退。** 部署前记录验证过的版本。先关闭网站问答入口、停止新任务，保存已经返回的结果。保留数据库、登录卷、密钥卷和原 `VAULT_SECRET`。应用可切回兼容版本，数据库通过新的修复迁移处理。不要用删除卷或改写提交历史的方式回退。
