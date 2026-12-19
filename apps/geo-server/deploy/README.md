# 独立部署 GEO 维护站

本机集成环境在仓库根目录运行下面的命令。首次初始化会同时设置工作台与检测站的客户绑定。GEO 工作台使用官网后台主管理员的账号和会话。

```bash
bash scripts/init-geo.sh
cd apps/geo-server
docker compose -p yqt-lianwen -f compose.yaml -f compose.integration.yaml up -d --build --wait
docker compose -p yqt-lianwen -f compose.yaml -f compose.integration.yaml exec -T api node --input-type=module < deploy/check.mjs
```

[维护站](http://127.0.0.1:3001/)的唯一管理员账号为 `admin`，首次生成的密码保存在当前目录受保护的 `.env` 文件中，变量名为 `GEO_ADMIN_PASSWORD`。已设置[共用测试管理员](../../../docs/DOCKER.md#共用测试管理员)时，优先使用 `ADMIN_LOGIN_VERIFIER` 对应的口令。登录后在平台管理中配置 DeepSeek 和三个网页账号。新站独立维护平台身份，不导入旧个人登录。

查看[两套系统的启动和升级步骤](../../../docs/geo-dashboard.md)及[备份与停用说明](../../../docs/DOCKER.md)。以下为 3000 端口旧测试站的独立部署步骤，仅用于兼容测试，务必与维护站分开项目和卷。

---

## 旧版资料 · 独立测试站部署与登录

在 `apps/geo-server/` 目录执行命令。测试站和 API 共用 [http://127.0.0.1:3000](http://127.0.0.1:3000)，与官网分开运行。Compose 只向主机回环地址发布 3000 端口。豆包、千问、元宝各有独立的工作容器、网络和浏览器卷，用户在测试站内登录。仅 DeepSeek 使用官方 API。

**从豆包 API 版升级前**，先等待所有批次结束并保存需要的结果。重建 API 容器会清空批次和临时回答。保留原有 `.env`、`VAULT_SECRET`、`vault` 密钥卷以及千问和元宝的登录卷。旧版豆包加密密钥文件仍留在卷中，新版不再读取，原有 DeepSeek 配置继续使用。升级会创建新的 `doubao-profile` 卷。每位用户须在测试站中单独登录豆包，旧 API 密钥无法转换成网页登录态。

## 1. 初始化与启动

主机需要安装 Node.js、Docker 和 Compose v2 或更新版本。建议使用 Docker Engine 28 或更新版本以确保回环端口隔离，参见 [Docker 端口发布说明](https://docs.docker.com/engine/network/port-publishing/)。确认 3000 端口空闲，主机能访问镜像仓库、npm、Debian、Playwright 下载站和四个平台。

```sh
node deploy/init-env.mjs
docker compose config --quiet
docker compose up -d --build --wait
docker compose ps
docker compose exec -T api node --input-type=module < deploy/check.mjs
```

- 首条命令仅在项目根目录没有 `.env` 时创建权限为 `0600` 的文件，分别随机生成 `API_TOKEN`、`WORKER_TOKEN` 和 `VAULT_SECRET`，不写入平台密钥，也不打印密钥。全新安装无需复制示例文件。
- **从旧版升级**时保留已有 `.env` 和浏览器卷。若此前从未配置密钥库，请在受保护的编辑器中补齐缺少的变量。每项使用独立的 32 字节随机值，编码为 64 个小写十六进制字符。已有密钥库必须使用原来的 `VAULT_SECRET`，更换后将无法解密旧数据。确认文件权限为 `0600`。
- 最后一条命令检查密钥目录权限、首页、API 及三个浏览器服务的 HTTP 响应，不调用大模型、不打开登录页。服务可访问时仍需在页面确认个人资料和平台登录状态。

### 本机已有 Chromium 缓存时

仅在可信、同架构且包含相同 Playwright 浏览器版本的本机镜像存在时使用以下命令。首次安装请用上方默认流程。更换 Playwright 版本后重新构建对应浏览器环境。运行依赖使用构建时 `npm ci` 下载的包，安装阶段通过临时挂载的缓存执行，缓存不写入运行镜像。

```sh
docker compose build --build-arg CHROMIUM_BASE=geo-qa-chromium-base:1.66.0
docker compose up -d --no-build --wait --wait-timeout 100
docker compose exec -T api node --input-type=module < deploy/check.mjs
```

如果要在已联网机器上为同版本后续构建预留浏览器镜像，可执行 `docker build -f Dockerfile --target browser-install -t geo-qa-chromium-base:1.66.0 ../..`。这只缓存浏览器所需环境，不包含用户登录数据。

如果部署在远端 Linux 服务器，在访问者电脑上建立 SSH 隧道并保持连接。将 `admin@server` 替换为实际 SSH 地址。

```sh
ssh -N -o ExitOnForwardFailure=yes -L 127.0.0.1:3000:127.0.0.1:3000 admin@server
```

直接访问上述回环网址。请保留协议、主机名和端口，避免切换到 `localhost` 导致站点来源和本地身份不一致。仅向可信测试者开放隧道，不要将端口映射到公网。

## 2. 每个测试者单独配置

1. 使用自己的浏览器用户资料访问测试站。首次访问时，网站生成随机身份令牌并保存在该站点的 `localStorage`。同一个浏览器资料的多个标签页共享该身份。不同测试者请使用不同浏览器资料。
2. 在页面中分别打开豆包、千问、元宝的登录窗口，使用本人有权使用的账号完成登录及验证。豆包窗口由容器打开[官方对话入口](https://www.doubao.com/chat/)，仅在本机其他标签页登录不会同步到容器。三个容器分别在 `doubao-profile`、`qwen-profile`、`yuanbao-profile` 卷内为不同身份使用不同浏览器目录。登录过期时，通过同一浏览器资料返回测试站重新登录。
3. 如需测试 DeepSeek，在页面中配置个人 API 密钥及模型。服务器按用户加密保存至 `vault` 卷。只测试网页平台时可跳过此步。
4. 勾选已完成配置或登录的平台，先用一条时效性问题检查正文、联网证据和来源，再尝试批量提问。提交会向相应平台发送真实请求，可能计费。

个人身份令牌相当于访问凭证，不要分享或复制。清除站点数据、更换浏览器资料或关闭无痕窗口可能丢失对原身份的访问，服务器卷内的资料仍可能保留。多人共用电脑时避免共用同一个浏览器资料。

## 3. 运行边界和恢复

- 测试站使用 `/site/` 和浏览器身份。独立集成接口 `/v1/` 使用 `API_TOKEN` 作为 Bearer 凭证，DeepSeek 的环境配置 `DEEPSEEK_API_KEY` 和 `DEEPSEEK_MODEL` 仅供该接口调用。三个网页平台均使用独立的集成浏览器目录，个人网页登录不会让 `/v1/` 获得同一登录态。`WORKER_TOKEN` 仅用于容器之间的通信。
- 项目运行记录在 API 内存中，重启会清空。修改环境变量后等执行中的批次结束，再执行 `docker compose up -d --wait` 重新创建受影响的容器。普通停机与恢复可使用 `docker compose stop` 和 `docker compose start`。
- 验收登录持久化时，在没有运行中任务的情况下执行 `docker compose restart doubao qwen yuanbao`。待服务恢复后用原浏览器资料重新查看三个网页平台。平台要求再次验证时由本人处理。
- 登录卷可能含有 Cookie、历史记录和缓存，按凭据保护。断开网页账号会隔离旧目录，旧浏览器文件仍留在卷中。如需撤销平台会话，请在平台账号的设备管理中操作。分别安全备份 `VAULT_SECRET` 与加密卷，避免删除卷或让多个实例打开同一浏览器目录。不要将 `.env`、未脱敏的 Compose 输出、登录截图或浏览器数据放入仓库和工单。
