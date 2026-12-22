# Windows 原生采集端

正式使用请按 [Windows EXE 安装与设备登记](geo-installer.md)操作。新版桌面入口为「联问 GEO 采集端」，登录、接管、连接和任务查看都从客户端操作。以下命令仅供便携包开发调试和旧版维护。不要和桌面版同时运行。

`F:\GEO\GEO-Worker.cmd` 只启动浏览器和本机采集服务，无需 Docker 或数据库。DeepSeek 由 GEO 维护站通过官方 API 调用。浏览器采集端只接受同机请求。云端使用[专用出站连接](geo-release.md)，另开 `GEO-Link.cmd`。Mac 夸克与 Docker 继续按[原部署方式](DOCKER.md#千问夸克扩展)使用。

| 平台 | 启动标识 | 专用页面 | 回环端口 |
| --- | --- | --- | --- |
| 千问 | `qwen` | [夸克专用页](https://www.qianwen.com/quarkchat) | 3101 |
| 豆包 | `doubao` | [Chrome](https://www.doubao.com/chat/) | 3102 |
| 腾讯元宝 | `yuanbao` | [Chrome](https://yuanbao.tencent.com/) | 3103 |
| Kimi | `kimi` | [Chrome](https://www.kimi.com/) | 3104 |
| 百度文心 | `wenxin` | [Chrome](https://wenxin.baidu.com/) | 3105 |

## 首次安装与更新

**云端部署**使用[三端独立发布](geo-release.md)中的 Windows 发布包，只需安装采集端生产依赖。下表用于手动安装已编译的独立发布包。

桌面版升级到 2.1.1 时，请按[在原机沿用已有设备](geo-installer.md#在原机沿用已有设备)保留设备身份和浏览器资料。便携包继续使用原来的 `data` 目录。

使用 Windows x64 上的专用普通账户，在本地固定 NTFS 盘准备私有目录。下面以 `F:\GEO` 为例。更新前先结束在途任务，在命令窗口按 Ctrl+C 停止服务，再退出专用浏览器。更新根目录启动器和 `worker` 中的应用代码，完整保留 `data` 目录。

| 路径 | 内容 |
| --- | --- |
| `F:\GEO\GEO-Worker.cmd` | 从采集发布包复制三个 CMD 到安装根目录 |
| `F:\GEO\node-runtime` | Node.js 24 便携版，含 `node.exe` 和 `npm.cmd` |
| `F:\GEO\worker` | 发布包中的 `worker`，含编译后的模块、依赖清单和锁文件，不复制本机密钥或现成的依赖 |
| `F:\Quark\quark.exe` | 官方夸克桌面客户端。其他安装位置可通过进程环境变量 `GEO_QUARK_EXE` 指定 |

手动安装或更新时，在 PowerShell 中为采集包安装生产依赖。使用 EXE 的机器已经包含这些依赖。

```powershell
Set-Location F:\GEO\worker
$env:Path = "F:\GEO\node-runtime;$env:Path"
New-Item -ItemType Directory -Force -Path F:\GEO\temp | Out-Null
$env:TEMP = $env:TMP = 'F:\GEO\temp'
$env:npm_config_cache = 'F:\GEO\cache'
npm.cmd ci --omit=dev --ignore-scripts
```

豆包、腾讯元宝、Kimi 和百度文心使用官方 Google Chrome。启动器在 `F:\GEO\apps`、`F:\`、用户本地应用目录及系统程序目录等位置查找 `Google\Chrome\Application\chrome.exe`。Playwright 通过本机随机调试端口连接专用 Chrome。夸克通过本机临时扩展通信。两者均不读取个人浏览器资料。

源码开发和同机维护站使用独立的完整仓库副本。在仓库根目录执行 `npm.cmd ci`、`npm.cmd run typecheck` 和 `npm.cmd run test:windows`。服务端源码入口位于 `apps/geo-server`，禁止将维护站文件复制到采集发布包。

## 启动、登录与接管

1. 用专用普通账户登录 Windows 桌面，双击 `F:\GEO\GEO-Worker.cmd` 启动全部五个平台。SSH 可用于部署与检查，不能从 SSH、Windows 服务或 WSL 直接运行该桌面启动器。
2. 保留命令窗口。逐一在新打开的专用窗口登录，每个平台仅保留一个对应站点的原标签，保持输入框为空。千问必须停留在夸克专用页，空地址首页无法维持扩展心跳。启动服务后仍需核对 `GET /ready` 或维护站连接状态。
3. 仅在同机维护站模式下，遇到登录或图形验证，由管理员在维护站「平台管理」或任务提醒中选择「接管 Chrome」「接管夸克」或「查看接管」。在 Windows 原窗口完成验证，回到维护站选择「交还…并恢复检测」。只关闭提示框会保留接管状态。采集期间请勿切换对话、刷新、代发或重发原题。
4. 所有任务结束后，按 Ctrl+C 退出命令窗口中的服务。仅退出夸克会停止千问，Chrome 采集服务仍可运行。Chrome 窗口可能留在桌面，按需正常关闭。

**豆包验证时**保留原标签页，在该页完成验证后交还。不要切换历史对话或手动发送草稿。2.1.1 只清理本轮程序输入且从未改动的残留文字。人工草稿以及曾被人工编辑过的文字都会保留，即使后来改回原文。若有此类草稿，等在途任务结束后再自行处理。

**只启用部分平台**时，在 Windows 桌面的 PowerShell 中执行。例如只运行千问和 Kimi，用半角逗号分隔启动标识。

```powershell
$env:GEO_WINDOWS_PLATFORMS = 'qwen,kimi'
& 'F:\GEO\GEO-Worker.cmd'
```

启动器读取当前进程环境，不自动读取 `.env`。未设置或留空时启动全部。切换组合前先停用原进程，也可另开终端只启动尚未运行的平台。端口已占用时先核对原服务，避免重复启动。Chrome 服务重启时会校验专用资料目录中的调试地址和浏览器标识，匹配则复用已有窗口。若关闭了已绑定的标签，先结束在途任务，退出相应专用浏览器与服务后再启动。

## 同机维护站连接

仅当 GEO 管理服务也在这台 Windows 上运行时才需要本节。先启动采集端。首次通过目录和文件权限检查后自动生成 `F:\GEO\data\worker.key`。仅授权同机调度进程读取文件，避免复制内容、打印或提交。采集凭证、维护站 `admin` 登录凭证和工作台客户服务凭证分别管理。

下面是**维护站进程**的连接配置。只配置已启用的平台。服务启动时读取采集凭证，配置变更后需重启服务。回环地址必须使用 `127.0.0.1`。

```dotenv
GEO_MANAGED=true
GEO_NATIVE_KEY_FILE=F:\GEO\data\worker.key
SITE_ORIGIN=http://127.0.0.1:3000
QWEN_TRANSPORT=quark
QWEN_WORKER_URL=http://127.0.0.1:3101
DOUBAO_TRANSPORT=native
DOUBAO_WORKER_URL=http://127.0.0.1:3102
YUANBAO_TRANSPORT=native
YUANBAO_WORKER_URL=http://127.0.0.1:3103
KIMI_WORKER_URL=http://127.0.0.1:3104
WENXIN_WORKER_URL=http://127.0.0.1:3105
```

维护站仍需独立 PostgreSQL 17，由 `migrate` 完成 [GEO 迁移与客户绑定](database.md#独立-geo-检测数据库)。为服务进程配置 `PGHOST`、`PGPORT`、`PGDATABASE`、`GEO_READER_PASSWORD`、`GEO_WRITER_PASSWORD`、`GEO_ADMIN_DIGEST`、`VAULT_DIR` 和 `VAULT_SECRET`。在独立的源码副本根目录执行 `npm.cmd run build -w apps/geo-server`，随后用单独的受保护进程环境执行 `npm.cmd start -w apps/geo-server`。配置 `GEO_NATIVE_KEY_FILE` 时服务仅监听 [127.0.0.1:3000](http://127.0.0.1:3000/)。现有 Docker 维护站仍使用原映射和 `WORKER_TOKEN`，不会自动连接 Windows。不要为此对局域网开放数据库、调试或采集端口。

## 本机采集接口

以下接口通过 `worker.key` 对应的 Bearer 凭证授权，客户浏览器不直接访问。

| 接口 | 约定 |
| --- | --- |
| `GET /ready` | 核对平台、连接与接管状态。页面就绪后仍需在发题前核对模式 |
| `POST /ask` | 单题请求包含 `platform`、`profile`、`question` 和 `continuation`。首次发送设 `resume=false`，每轮使用唯一 `key` |
| `POST /takeover` | 同一 `profile` 配合 `action=open` 暂停操作，恢复就绪后用 `action=close` 交还 |

`profile` 由维护站生成，为 64 位小写十六进制字符串。以下虚构示例用于说明字段，客户无需构造此请求。

```json
{
  "platform": "qwen",
  "profile": "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
  "model": "quick",
  "question": "虚构的星河幼儿园如何向家长介绍户外活动安排？",
  "continuation": { "key": "example:quick:1", "resume": false }
}
```

本机请求可按平台指定模式。千问可选 `model=quick` 或 `model=max`，省略时沿用页面设置。Kimi 核对页面上的模型和思考强度，对应 `model` 与 `mode`。豆包、元宝及文心使用快速模式。无法核实所需模式时停在发送前。换模型对比时应创建新轮次。

已发送或发送结果不确定时，保持原平台、题文、模式参数、`profile` 和 `continuation.key`，仅将 `resume` 改为 `true`。原页或轮次无法核实时停止，不能自动重发。只有回答完整、正文非空且联网已验证才计次。没有来源时不据此重发或认定没有搜索。

## 本机数据保留

- `data\Quark`、`data\Chrome-<平台标识>` 分开保存登录资料。`data\heartbeat.json` 仅记录千问最近的心跳，进程结束后可能留有旧值。
- `data\jobs-<平台标识>` 保存各 Chrome 平台的题文与模式组合摘要、模式设置、会话绑定和临时回答。记录最后更新满 7 天后，在下次启动或接单清理时移除正文及绑定，保留摘要和过期标记以防重发。运行中清理间隔至少一小时。维护站收到工作台入库确认后清理的是站内临时原文，本机缓存另行过期。
- `data` 包含敏感内容，保留在专用账户受保护的本地 NTFS 目录。不要复制到代码库、共享目录或 Docker 卷。

## 云端通信

[三端部署](geo-release.md)支持多台 Windows 各自经 WSS 主动连接云端。采集包在 Windows 只需安装生产依赖，前面的构建命令仅用于源码部署。先在专用桌面启动平台，再运行同级的 `GEO-Link.cmd`。设备声明允许的子集，云端只传递状态查询和提问或续读，验证及接管在本机处理。设备断线时已发出的题目仅可按原编号续读。

云端自动选择空闲设备。管理员可定向测试单台机器。云端 API 重启时，在途任务标记中断。Chrome 已完成结果按本机保留期回读，千问夸克的绑定在进程内，重启后不能保证恢复。
