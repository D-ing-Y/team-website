# GEO Linux 离线部署与迁移

**004 升级说明。** 旧客户沿用原 UUID、有效凭证与状态，归入正式客户。已有 UUID 不再用部署配置覆盖数据库。迁移前备份库与配置，先迁移再启用新版 API。之后在「客户接入」增设开发客户、换发或撤销凭证。签发时下载的 `geo.env` 仅包含两项客户配置，请勿覆盖整份工作台配置。采用原出口白名单可保留客户来源为空。按客户限制公网出口时，先确认专用代理在工作台路由强制覆盖 `X-Real-IP`，并仅在 API 配置中信任其实际直连 IPv4（`GEO_TRUSTED_PROXY_IP`）。不要把普通客户端的地址设成可信代理。

此包仅供 GEO 运维团队使用。内含 linux/amd64 的 API、迁移、PostgreSQL 17、Nginx 1.30 四个镜像，以及 Compose 模板和运维工具。官网、浏览器、Windows 运行时、数据库内容、TLS 私钥和客户配置均另行管理。目标机需预装 Docker Engine、Compose 2.32 或更新版本、Bash、Python 3、OpenSSL、curl、tar 和常用 GNU 命令。准备充足空间容纳归档、解压、镜像库及数据。

## 解包与校验

先从受信发布渠道独立核对压缩包 SHA-256。内部校验用于发现损坏，不能证明发布者身份。用普通运维账户在私有新目录解压。以下示例均使用同一项目名。操作现有部署时务必换成现用项目名，避免接上空数据库。使用本机 Docker 上下文和干净终端，避免环境变量覆盖目录下的配置。

```bash
umask 077
mkdir -m 700 "$HOME/geo-release-01"
tar -xzf geo-linux-amd64.tar.gz -C "$HOME/geo-release-01"
cd "$HOME/geo-release-01/geo"
export GEO_PROJECT=lianwen-geo
bash geo.sh check
bash geo.sh load
```

仅 Docker 操作需授权。已使用交互式 sudo 管理 Docker 的机器可运行 `sudo env GEO_PROJECT="$GEO_PROJECT" bash geo.sh load`，其他 Docker 命令同理。初始化以普通账户执行。若发现同名不同内容的镜像，检查版本、来源和主机用途并重新分配镜像标签，脚本会停止加载。无需访问公共镜像站。

## 新建独立实例

**已有数据迁机直接跳到下一节。** 在新实例运行初始化，替换以下三个示例值。固定 IP 仅用于说明。工作台和采集机填写各自访问目标服务器时的公网出口 IPv4。

```bash
bash geo-init.sh init geo.example.org 203.0.113.21 203.0.113.22
bash geo.sh up
bash geo.sh status
curl -fsS http://127.0.0.1:13001/health
```

检查 storage 和 api 健康、migrate 正常退出。默认只绑定本机管理端口。初始化生成的私有文件由运维人员保管。

- 独立管理账号为 `admin`，默认密码保存在 `private/admin-password`。仅在受控测试时，可在初始化或恢复校验完成后、启动新版服务前，用受保护的编辑器把单独交付的 `ADMIN_LOGIN_VERIFIER` 一行合入 `.env`。启用后，默认密码不参与认证。保留原有配置的其他字段。使用新版清单和镜像重新创建 api。
- `private/workbench/.env` 与 `private/workbench/geo-public.crt` 仅供**新园所**的工作台后台使用。不要用新生成的配置覆盖旧园所的数据库密码或客户身份。工作台使用 HTTPS，不需要园方填写平台账号或端口。
- `site.json` 供团队制作 Windows 安装程序。设备配置默认只选元宝，可根据实际授权调整 `platforms`。浏览器资料、平台登录和 `worker.key` 留在原设备。试点自签证书有效期为 180 天，到期前安排更新。

**初始化后设备授权默认关闭。** 管理员从 Windows 安装程序核对设备登记摘要，确认没有在途任务且旧设备连接程序已停止，再运行 `bash geo-init.sh device <设备登记摘要>`。用实际 64 位十六进制摘要替换整个占位符。执行下文的 `bash geo.sh up --edge` 重建 API 后生效。该命令只用于配置或轮换首台设备。已有站点沿用原设备摘要。后续采集机在云端「采集管理 → 登记设备」分别输入名称与摘要，每机独立授权，凭证不得复用。多机使用单个 API 实例，迁移 003 后新增设备与执行记录表，随数据库一起备份。

## 迁移已有实例

先安排维护窗口，冻结新提交，等已发任务结束并确认工作台已入库。建议先用与来源同版本的镜像完成迁机，再单独升级。工作台数据库留在工作台端。旧服务器、原卷和上一版软件包一直保留到验收通过。

1. 在**源服务器**定位正在使用的发布目录、Compose 项目名及两个卷。脚本适用于独立版的 `项目名_detector_data` 和 `项目名_vault`。若旧版目录中没有 `geo-data.sh`，只将已校验的该脚本复制到原 `compose.yaml` 同级。停止来源入口和 API，保留 storage。没有 edge 时去掉 `-f compose.edge.yaml` 和 `stop` 后的 `edge` 服务名。

```bash
export GEO_PROJECT=lianwen-geo-pilot-1218
docker compose -p "$GEO_PROJECT" -f compose.yaml -f compose.edge.yaml stop edge api
bash geo-data.sh backup "$HOME/geo-snapshot-01"
```

2. 备份工具使用 `pg_dump` 和只读归档命令复制数据库与加密凭证卷。遇到未完成任务、在用 API、未知密钥文件或已有备份路径会停止。备份目录含敏感数据，请用受控加密通道传输，并在另一条受控渠道保管原 `.env`、TLS 证书及私钥、`edge.conf` 和初始化凭证。备份不包含明文密钥配置，单靠它无法解密 Vault。不要将上述内容放入软件包、源码库或日志。

3. 在**目标服务器**完成解包校验，将未编辑的来源 `.env` 安全置于新发布目录，权限为 600。保留同一客户 ID、客户与设备摘要、数据库密码、管理员摘要及 `VAULT_SECRET`。用全新项目恢复，**恢复前不要执行 up 或重新初始化**。

```bash
export GEO_PROJECT=lianwen-geo
bash geo-data.sh restore "$HOME/geo-snapshot-01"
```

脚本核对文件摘要和原配置匹配情况，拒绝已有容器或卷。它先启动独立空库，再以单一事务恢复业务数据和迁移记录，同时恢复应用加密凭证并比对六表行数。失败时保留目标卷供排查，改用全新项目名重试。若需调整目标机的 `GEO_EDGE_UID` 和 `GEO_EDGE_GID`，请在恢复完成后修改为当地持有证书文件的普通操作员 UID、GID。随后执行 `bash geo.sh up`，由 migrate 重建授权并校验迁移。检查本机健康接口、历史用量以及平台配置，避免用量重复或密钥失配。

## 开启入口和切换流量

- 核对 `tls/server.crt` 和 `tls/server.key` 与新地址匹配，私钥权限为 600。使用 IP 证书时变更服务器 IP 需换证。使用私有证书时，将经独立核验的公开证书同步给工作台后台和 Windows 连接程序。在客户端保持证书校验开启。
- 检查 `edge.conf` 的两处白名单及上游端口。管理站仅在本机访问。经负责人明确授权后，云防火墙和系统防火墙仅允许对应来源访问 TCP 18443。脚本不会修改防火墙。满足条件后执行 `bash geo.sh up --edge`，使用 `bash geo.sh status --edge` 确认服务。若后续修改证书或网关文件，需在维护窗口校验后重新创建 edge，使文件绑定和证书生效。
- 确保旧入口保持停止状态，再切换 DNS 或更新工作台后台的 `GEO_API_BASE_URL` 与设备的 `wss://域名:18443/device/v1`。公网 `/ops/session` 应返回 404，工作台来源无凭证访问 `/v2/platforms` 应返回 401。确认设备在线后用一条虚构问题核对回答、来源、工作台落库、云端用量和接收确认。
- 回滚时先停止新入口。如目标尚未接收新任务，可使用 `bash geo.sh stop --edge` 停掉目标，再恢复旧库、原址及原凭证并启动原项目。若目标已有新增任务或用量，先冻结新写入和核对两端增量，勿让两个实例同时收单。禁止直接用新库覆盖旧库，禁止删除旧卷。

## 维护发布包

在开发机构建 linux/amd64 的 GEO 应用镜像发布目录，按团队审核的 PostgreSQL 17、Nginx 1.30 镜像准备本机私有别名，禁止混入其他架构。以下命令在源仓库根目录运行。

```bash
DOCKER_DEFAULT_PLATFORM=linux/amd64 node scripts/pack-services.mjs geo ../release/geo build-01
docker image tag postgres:17-bookworm lianwen/geo-storage:postgres17-pilot
docker image tag nginx:1.30-alpine lianwen/geo-edge:nginx-1.30-pilot
node scripts/pack-geo-offline.mjs ../release/geo ../release/geo-linux-amd64.tar.gz
```

复用已有匹配的私有别名时跳过对应的 tag 命令。打包脚本重建公开配置模板，仅接收同版本的两张应用镜像和配套基础镜像，拒绝覆盖已有压缩包。
