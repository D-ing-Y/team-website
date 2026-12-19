# 官网工作台、GEO 服务和 Windows 采集端独立发布

一个仓库维护三个独立发布包。源代码留在开发机或构建环境。只有客户包交付园方，避免在客户服务器签出仓库。每个包都使用新的输出目录。凭证、证书私钥、数据库和浏览器目录不进入发布物。

```mermaid
flowchart LR
  A["客户浏览器"] --> B["官网与工作台"]
  B --> S["工作台后端 · 主管理员鉴权"]
  S -->|"查询本园数据"| D
  S -->|"保存设置、查询平台、提交批次"| C["工作台写入进程 collector"]
  C --> D[("园方 PostgreSQL")]
  C -->|"HTTPS /v2 · 客户凭证"| E["GEO TLS 入口"]
  E --> F["GEO 任务与用量"]
  F --> G[("GEO PostgreSQL")]
  H["Windows 连接程序"] -->|"主动建立 WSS /device/v1 · 设备凭证"| E
  E -. 同一连接派题 .-> H
  H -->|"本机回环"| I["专用 Chrome 和夸克"]
  F --> J["DeepSeek API"]
```

## 选择交付方式

受控测试部署若要共用 `admin`，请按[共用测试管理员](DOCKER.md#共用测试管理员)在两端完成初始化或恢复后、启动新版服务前，分别向发布目录的 `.env` 合入同一份 `ADMIN_LOGIN_VERIFIER`。独立站优先使用该配置，官网账号已激活时跳过邀请。更新时须同时换用新版 Compose 清单和镜像，凭据由部署人单独保管。

[仓库边界索引](geo-repository.md)标出三个部署单元和共享模块。园所服务器只接收 customer 发布物及团队单独配置的本园环境。运维团队可生成[内含四个镜像的 GEO 离线包](../apps/geo-server/deploy/MIGRATE.md)与 [Windows 安装程序](geo-installer.md)。Windows 安装后通过桌面图标「联问 GEO 采集端」操作。手动部署和开发调试可继续使用下方独立目录和分进程启动方式。

## 在构建机分别打包

在仓库根目录使用 Node 24、Docker、Compose 2.32 或更新版本。按部署主机选择架构。示例中两台 Linux 都为 x86_64，ARM 服务器改用 `linux/arm64`。在 Mac 上构建另一种架构需要可用的 Docker 跨架构构建环境。

```bash
export DOCKER_DEFAULT_PLATFORM=linux/amd64
node scripts/pack-services.mjs customer ../release/customer pilot-01
node scripts/pack-services.mjs geo ../release/geo pilot-01
unset DOCKER_DEFAULT_PLATFORM
node scripts/pack-windows.mjs ../release/windows
node scripts/check-release.mjs ../release/customer ../release/geo ../release/windows
```

最后一条命令核对三份未配置的发布目录、镜像名称、挂载方式与采集端依赖，需在复制任何本机配置之前执行。打包脚本自动创建父目录，拒绝覆盖已有发布目录。两个 Docker 命令均可追加 `--manifest-only` 单独生成清单。只读合并 Compose 模板并保留变量，发布清单无 build、源码挂载或同机外部网络依赖。两个应用包分别通过 `docker load -i images.tar` 加载，另外需要匹配架构的 PostgreSQL 17 bookworm 镜像。Linux 选用示例入口时需 nginx:1.30-alpine。离线环境预先导入依赖镜像。不要混用三端的配置。

## 客户包 customer

需要写作时仅在客户包保留 `compose.writer.yaml`，配置 `WRITER_CONFIG` 指向另行交接的私有文件，在原有 Compose 命令中追加 `-f compose.writer.yaml`。详见[内容优化的部署与复验](geo-writer.md)。检测站和采集端无此文件。

包含官网、工作台静态站、网关、后台 API、迁移和数据库配置。collector 复用后台镜像，负责提交问题、查询进度、落库及确认。它没有浏览器平台的登录能力。

1. 在受控目录按 `.env.example` 建立权限 600 的 `.env`。数据库使用独立随机密码。设置园名、端口、客户 ID、客户服务凭证及 `GEO_API_BASE_URL`。地址只填 HTTPS 源，例如 `https://geo.example.org:18443`，不要附加路径。
2. 使用私有试点证书时，通过可信途径取得并校验云端公开证书，保存为 `geo-public.crt`。启动时加上 `-f compose.trust.yaml`。该文件仅对 collector 增加证书信任。正式可信证书可省略这层。
3. 首次使用 `docker compose -p garden -f compose.yaml -f compose.trust.yaml up -d --no-build --wait`。维护时沿用已有项目名和数据卷。检查网关、历史、平台可用性与一条虚构任务。

官网入口仅绑定回环。[官网工作台与 GEO 工作台](workbench-map.md)共用唯一的信息科主管理员账号和会话。首次部署按[账号交接说明](admin.md)激活主管理员。升级保留原主管理员凭据和旧编辑记录，旧编辑账号无法登录或激活。

客户包中的 `GEO_RELAY_KEY` 用 `openssl rand -hex 32` 独立生成。四个数据库角色的密码必须互不相同，编辑使用 `EDITOR_DB_PASSWORD`。升级沿用原项目名、客户编号、尚未确认任务所需的服务凭证与地址，确认三个卷 `postgres_data`、`site_images`、`site_accounts` 来自同一站点。已部署的包在原受控配置中补齐缺项，勿整份替换旧配置。尚未激活主管理员的新站点在客户包目录用实际项目名和官网地址执行以下一次性初始化，输出的激活链接仅交给主管理员。

```bash
docker compose -p garden exec -T backend node dist/invite-admin.js init https://garden.example.org
```

客户包附带主线的可选 HTTPS 预览配置及续期模板，未包含任何证书或私钥。默认只监听回环，不会自动开放公网端口。已获授权的预览站按[HTTPS 手册](https.md)在发布包目录叠加 `compose.https.yaml`，保留原有 `compose.trust.yaml`（如有）及项目名，并使用 `up -d --no-build --wait`。启用前先确认授权范围和证书。

## Linux 包 geo

服务为 storage、migrate、api。浏览器在 Windows 上运行。API 通过原生设备通道调度五个网页平台，DeepSeek 仍由 API 调用。管理员在回环地址管理，公网入口仅转发设备升级请求与客户接口。

- 在云端按模板独立生成数据库密码和 32 字节随机十六进制 `VAULT_SECRET`。保存原库与原密钥配对备份。首次部署设置与客户包相同的客户 UUID，`GEO_SERVICE_DIGEST` 填客户凭证原文（64 个小写十六进制字符，不含换行）的 SHA-256 十六进制摘要。升级至迁移 004 后已有客户凭证、名称和状态只通过[客户接入](geo-dashboard.md#客户接入)管理，旧配置不会重置密钥。
- `GEO_ADMIN_DIGEST` 是独立随机管理员密码的摘要。`GEO_DEVICE_DIGEST` 是首台设备令牌的摘要。管理员密码、客户凭证、本机 worker.key 和设备令牌分开管理。只将各自所需的凭证交付相应一端，绝不把 worker.key 复制到云端。云模式不设置 `GEO_NATIVE_KEY_FILE`。
- 使用示例入口时 `GEO_ADMIN_PORT=13001`。令 `GEO_EDGE_UID`、`GEO_EDGE_GID` 等于持有 TLS 文件的非特权操作员 UID 和 GID。证书链为 `tls/server.crt`，私钥为 `tls/server.key`，仅操作员可读取私钥。确保证书匹配公网域名或 IP 并按期更新。复制 `edge.conf.example` 为 `edge.conf`，把两处示例地址分别换成 Windows 出口和客户工作台出口。仅在授权后于云防火墙和系统防火墙允许这些来源的 TCP 18443。改变入口端口时同步更新客户端地址。
- 通过 `docker compose -p geo-cloud -f compose.yaml -f compose.edge.yaml up -d --no-build --wait` 启动。示例入口用 Linux host 网络连接本机 13001。若由现有 HTTPS 网关终止 TLS，可仅启用基础清单，并为设备路径启用 WebSocket 升级及足够的空闲超时。不要代理整个管理站。
- 在主机上检查 `curl -fsS http://127.0.0.1:13001/health`。外部请求 `/ops/session` 应返回 404。客户来源无凭证访问 `/v2/platforms` 应返回 401。

**按客户限制来源。** API 默认只识别 TCP 对端 IPv4。直连工作台保持 `GEO_TRUSTED_PROXY_IP` 为空。网关转发时，须先核实 API 容器所见的专用网关地址，确保只有该网关能通过此地址访问 API。旧网关在 `/v2/` 位置补上 `proxy_set_header X-Real-IP $remote_addr;`，覆盖请求自带的同名头。确认生效后，在服务端把 `GEO_TRUSTED_PROXY_IP` 设置为这个直连网关的单个 IPv4，重建 API。仅信任该跳覆盖的单个 IPv4，不接受 X-Forwarded-For。无法保证专用来源时不要启用代理信任，继续使用边缘白名单。更换网关网络或迁移宿主机后再次核实。客户列表中的允许来源不自动修改防火墙、Nginx 或 Windows 设备授权。

## Windows 包 windows

正式交付请继续[构建 EXE](geo-installer.md#从源代码构建)，安装后使用图形界面。下面步骤仅适用于独立调试采集引擎的便携包。

### 便携包调试

保持专用普通账户、Node 24、独立浏览器资料及已有的受保护本地磁盘目录。将发布包放在安装根目录，保留 `data`、浏览器和 `node-runtime`，只在 `worker` 运行 `npm.cmd ci --omit=dev --ignore-scripts`。发布包已编译，无需运行源码构建。

1. 运行 `GEO-Worker.cmd`，登录或复用需要的原生窗口。设置 `GEO_WINDOWS_PLATFORMS` 可限制启动范围。
2. 在受保护的 `data/device.json` 保存设备地址、64 位小写十六进制随机设备令牌及允许采集的平台。私有证书试点另放经核验的 `data/geo-public.crt`。只使用公开证书。
3. 启动 `GEO-Link.cmd`，保持两个进程在线。先以一个平台验证状态和一次回传，再扩大平台集合。只重启 Link 可重新加载设备配置。不得为调试向局域网或公网发布浏览器、数据库或 3101–3105 端口。

```json
{"url":"wss://geo.example.org:18443/device/v1","token":"替换为独立随机设备令牌","platforms":["yuanbao"]}
```

### 从 Windows 桌面运行单平台试点

在专用账户的 PowerShell 运行以下命令。示例只启用元宝，要求设备配置也已允许该平台。本机采集服务首次运行会创建 `worker.key`。首次安装时请等它启动完成，再执行最后一行。保持两个命令窗口及原浏览器标签打开，关闭 Mac 运维终端不会中断业务连接。

```powershell
$env:GEO_WINDOWS_PLATFORMS = 'yuanbao'
Start-Process -FilePath 'F:\GEO\GEO-Worker.cmd'
& 'F:\GEO\GEO-Link.cmd'
```

确认工作台能看到元宝可用。退出连接程序后，若无其他采集机提供该平台，平台应变为不可用，已入库的历史和总览仍可读取。重新打开连接程序，核对平台恢复且没有增加任务。若两个来源地址不同，防火墙和网关须分别允许正确的出口地址。校园网出口变更或证书到期时，先核对来源和证书，再更新对应配置，保持证书校验开启。

## 通信与恢复

每台 Windows 用单独的 Bearer 凭证主动连接云端。每个凭证同时只允许一条连接，拒绝浏览器 Origin。设备以 pull 声明平台，云端仅能查询状态（ready）和分派问题或续读（ask）。每 15 秒探测心跳，45 秒未收到回应清除连接。回执必须匹配设备、消息 UUID 和平台。连接程序无法代理任意 URL、远程命令或浏览器调试。

管理员在「采集管理」查看设备和平台余量，按[设备登记说明](geo-installer.md#团队授权与换机)配置或定向测试。云端按优先级、负载比例和最近分配顺序选机，保留题序。不同机器可并行处理同一平台，同机同平台串行。园方接口不接受设备编号。客户用量以结果入库为准，设备执行记录单列内部测试和续读。

短时掉线按退避重连。只有确认未发送的题目才能重新调度。可能已发出的题目只允许在原设备按原编号续读，不能自动跨机重发。云端 API 运行单实例，重启会把未完成任务标成中断。

升级前按[官网内容验收](site-content-release.md)记录公开版本、栏目和图片快照。确认在途任务结束，备份数据库及密钥。切换后须用同一快照复核，不能仅检查健康接口和首页状态码。更换镜像时保留项目名、原有卷和凭证，迁移只经 migrate。回退时使用兼容数据库的前一版本。停用试点时停止本项目和 Link，保留卷，撤销试点防火墙规则与设备令牌。
