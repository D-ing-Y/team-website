# Windows 采集端安装及设备登记

安装程序仅发给 GEO 团队。园方只使用官网工作台，不安装采集程序，也无需填写连接地址、设备凭证或平台账号。

## 选择安装程序

| 文件 | 适用情况 |
| --- | --- |
| `Lianwen-GEO-Setup-x64.exe` | 已预置一个站点。管理员在新电脑运行，确认目录后点击「安装并启动」。 |
| `Lianwen-GEO-Setup-Generic-x64.exe` | 适配其他站点。先选择由团队提供并核验的 `site.json`，再安装。 |

两种安装程序都包含 Windows x64 Node.js 24、采集模块、夸克扩展和生产依赖。目标机无需 Docker、npm、开发工具或命令行配置。浏览器单独安装，保持官方更新。千问使用夸克专用页面。豆包、元宝、Kimi、文心使用独立的 Chrome 资料目录。DeepSeek 由云端调用。仅安装所选平台所需的浏览器。新电脑的首次登录、短信及图形验证由管理员手动完成。

## 新机器

1. 在 Windows 10/11 x64 的专用普通账户桌面操作。要求本机 NTFS 固定磁盘、.NET Framework 4.8。核对可信来源的 SHA-256。构建脚本验证内置 Node 的发布者签名，安装包本身需由团队另做代码签名。切勿关闭系统安全检查。
2. 选择一个全新的短目录。优先显示 `F:\LianwenGEO`，没有合适 F 盘时使用当前用户的本地应用目录。不要选择原来的 `F:\GEO`、共享目录或同步盘。安装器为本机生成独立的设备令牌和浏览器服务密钥，限制新目录权限，拒绝覆盖已有目录。
3. 点击「复制设备摘要」，通过可信的团队渠道交给服务器维护人员。也可以取安装目录 `device-id.txt`。这是 64 位十六进制的 SHA-256 摘要。不要发送 `data` 目录、`device.json`、`worker.key` 或浏览器登录资料。
4. 维护人员核对设备和公网出口。新出口要经授权后才可调整防火墙与 `edge.conf` 的设备来源。保持工作台来源、设备来源和管理入口隔离。未登记或来源不符时，窗口会显示尚未获准连接，程序自动重连。
5. 观察控制台显示「GEO 云端已连接」。在工作台刷新平台状态，确认平台可用后用一道虚构问题核对回传和计次。保留 Windows 交互会话、命令窗口及平台原标签。停止前确认无在途任务，在采集窗口按 Ctrl+C。下次双击安装目录的 `GEO-Start.cmd`。安装器不注册开机启动、系统服务或远程管理权限。

## 团队授权与换机

同一站点只支持一台活动采集机。安装到其他电脑时不会自动抢占当前设备。**不要在原机仍有任务时替换授权。** 核对旧任务已完成且工作台已确认，保留旧设备摘要以便回退，停止原机连接程序。请在离线包的 `geo/` 下以配置文件所属普通账户执行。用实际项目名和新机器摘要替换示例。

```bash
export GEO_PROJECT=lianwen-geo
read -r -p "请粘贴新设备登记摘要 " device_id
bash geo-init.sh device "$device_id"
bash geo.sh up --edge
```

Docker 需要交互 sudo 时仅对最后一步使用 `sudo env GEO_PROJECT="$GEO_PROJECT" bash geo.sh up --edge`。重启 API 后新配置才生效。旧机恢复时按同样步骤换回旧摘要。旧版试点的启动脚本和项目名与新离线包不同，勿用空配置替换线上 `.env`。现有试点正常运行时无需执行换机步骤。

## 站点信息与换服务器

`site.json` 只允许以下字段。通过已核验的渠道分发，它指定了设备将信任的服务器。使用临时私有证书时保留由团队生成的 `ca` 字段，内容为单个 PEM 公开证书。使用受信任的域名证书时可省略该字段。禁止加入私钥、设备令牌、客户凭证和管理员密码。

```json
{
  "url": "wss://geo.example.org:18443/device/v1",
  "platforms": ["yuanbao", "doubao", "wenxin", "qwen"]
}
```

新站初始化默认启用元宝。可选值为 `yuanbao`、`doubao`、`kimi`、`wenxin`、`qwen`。不启用没有可用账号的平台。修改站点文件只影响此后安装的机器。迁移优先使用稳定域名和受信任的 TLS 证书。地址、证书、客户身份和设备授权不变时，更新 DNS 并核对出口白名单即可。

更换 IP 或自签证书时，维护人员先确认没有在途任务。保护原机的身份和浏览器资料。停用采集窗口，保留 `data/device.json` 原有的 `token`，仅更新公开的 `url` 和 `platforms`。通过已核验渠道更新 `data/geo-public.crt` 与工作台后台的 `geo-public.crt`。同步更新工作台后台的 `GEO_API_BASE_URL` 并重建 collector。不要把原机的令牌复制到其他机器。

## 从源代码构建

在开发机仓库根目录按锁文件生成干净的采集包。构建阶段使用 Docker，安装端不用 Docker。

```bash
node scripts/pack-windows.mjs ../release/windows
```

将 `windows/`、仓库的 `scripts/windows-files.mjs`、`scripts/pack-windows-exe.mjs`、`scripts/check-windows-exe.mjs` 和 `apps/geo-worker/installer/Setup.cs` 放在 Windows 构建目录。准备团队生成的 `site.json`。使用官方签名的 Node.js 24 x64 发行目录，含 npm、LICENSE 以及 Windows 自带的 .NET Framework 4.x 编译器。在有锁文件所需完整 npm 缓存的环境可设置 `$env:GEO_NPM_OFFLINE = '1'`。运行以下命令。

```powershell
$node = 'F:\GEO\node-runtime\node.exe'
$out = Join-Path $PWD.Path 'Lianwen-GEO-Setup-x64.exe'
& $node .\pack-windows-exe.mjs .\windows $out .\site.json .\Setup.cs
$generic = Join-Path $PWD.Path 'Lianwen-GEO-Setup-Generic-x64.exe'
& $node .\pack-windows-exe.mjs .\windows $generic - .\Setup.cs
```

脚本只读取指定发布清单中的文件，重新执行 `npm ci --omit=dev --ignore-scripts`，检查生产依赖、站点配置与内置载荷，拒绝覆盖目标文件。不要从运行中的工作目录直接生成安装包。归档校验和文件比对无法替代发布者签名。

预设版可使用 `node check-windows-exe.mjs <安装包路径> <预期SHA256>` 做离线安装验收。检查程序创建两份独立临时安装，验证目录权限、密钥隔离、拒绝覆盖以及模块加载。安装器的 `--verify-only` 校验内置文件，预设版 `--install-only <全新绝对路径>` 仅安装，不打开浏览器、不连接云端。两种模式均以退出码 0 表示成功。
