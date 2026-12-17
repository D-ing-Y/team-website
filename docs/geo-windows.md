# Windows 原生千问采集端

在专用的 Windows 桌面运行夸克扩展和本机采集服务。管理员日常只需双击 `F:\GEO\GEO-Worker.cmd`。启动器自动检查目录、打开夸克并维持心跳。此节点不需要 Docker 或数据库，尚未接入云端任务分发。官网工作台、GEO 维护站及其他平台的部署保持原样。

## 首次安装与更新

使用 Windows x64 上的专用普通账户，在本地固定 NTFS 盘准备私有目录。下面以 `F:\GEO` 为例。更新前先结束在途任务，退出专用夸克，再替换程序文件。保留原来的 `data` 目录。

| 路径 | 内容 |
| --- | --- |
| `F:\GEO\GEO-Worker.cmd` | 从仓库的 `geo-qa\windows\GEO-Worker.cmd` 复制到安装根目录 |
| `F:\GEO\node-runtime` | Node.js 24 便携版，含 `node.exe` 和 `npm.cmd` |
| `F:\GEO\worker` | 仓库的 `geo-qa` 应用代码、依赖清单和锁文件，不复制本机密钥或现成的依赖 |
| `F:\Quark\quark.exe` | 官方夸克桌面客户端。其他安装位置可通过进程环境变量 `GEO_QUARK_EXE` 指定 |

仅首次安装或更新时需构建。在 PowerShell 中执行以下命令。测试使用虚构题目和模拟事件，`test:windows` 会先构建应用。

```powershell
Set-Location F:\GEO\worker
$env:Path = "F:\GEO\node-runtime;$env:Path"
New-Item -ItemType Directory -Force -Path F:\GEO\temp | Out-Null
$env:TEMP = $env:TMP = 'F:\GEO\temp'
$env:npm_config_cache = 'F:\GEO\cache'
npm.cmd ci
npm.cmd run typecheck
npm.cmd run test:windows
```

## 启动和接管

1. 在已登录的 Windows 桌面双击 `GEO-Worker.cmd`，保留命令窗口和夸克原标签。SSH 可以部署文件和检查服务，启动浏览器需要交互式桌面。
2. 首次在专用窗口登录千问。每道新题使用原标签中的 [千问夸克专用页](https://www.qianwen.com/quarkchat)。扩展确认输入框为空且旧问答和来源已经消失才输入。夸克空地址首页可能显示相似界面，但扩展只在专用路径工作。
3. 遇到登录或图形验证时暂停。管理员在原窗口手动处理，保持原对话，不要新建或重发。页面就绪后，由本机调度程序通过 `POST /takeover` 交还。已发送或发送结果不确定的题目仅允许读取原轮次，无法核对时停止该题。
4. 待所有任务结束后，退出专用夸克即可停止服务。启动器不注册 Windows 服务，不修改系统 PATH、执行策略或 ACL。

服务只监听 `127.0.0.1:3101`。扩展通过另一个随机回环端口通信。首次启动校验文件和目录访问权限后生成 `data\worker.key`，以后沿用。只有同机受信任的调度程序读取该凭证作为 Bearer 令牌。不要将它交给浏览器、写入命令行或加入仓库。

`data\Quark` 保存专用登录资料，`data\Temp` 用于浏览器临时文件。`data\heartbeat.json` 定期记录状态和时间，退出后可能留有旧值。实时状态以 `GET /ready` 为准。若显示离线，先检查专用窗口、原标签和扩展是否仍在运行。

## 本机采集接口

| 接口 | 用法 |
| --- | --- |
| `GET /ready` | 查看页面状态和是否需要接管。`ready` 表示页面就绪，模型仍需在发送时核实 |
| `POST /ask` | 按题提交。每个模型和题目组合使用独立的 `continuation.key`，首次提交将 `resume` 设为 `false` |
| `POST /takeover` | 提交同一 `profile` 和 `action`。用 `open` 暂停自动操作，人工处理完成后用 `close` 交还 |

下面是本机 `/ask` 的虚构请求体。可选字段 `model` 设为 `quick` 选择网页快速，设为 `max` 选择 Qwen3.8-Max。指定模型时须在页面上确认选中后才发送，识别失败或无法切换则停止。省略该字段时沿用网页当前设置。只读续取时保持原题、模型、`profile` 和任务标识一致，将 `resume` 设为 `true`。

```json
{
  "platform": "qwen",
  "profile": "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
  "model": "quick",
  "question": "虚构的星河幼儿园如何向家长介绍户外活动安排？",
  "continuation": { "key": "example:quick:1", "resume": false }
}
```

核对当轮问题、会话、回答标识和完成控件后，保留稳定的非空正文，再核对来源。来源缺失或无法核实的完整回答仍返回 `answer_status=completed` 和 `search_status=unverified`，不为此刷新页面或重新提问，不计入有效检测。来源面板标注数与本轮去重后的有效链接数一致且大于零，才能通过来源核验。正文中提到的资料名或模型选择不能单独证明发生过联网搜索。

## 对比测试

用完全相同的虚构问题分别测试两种模型，同一账户串行运行，保持相同的题间间隔。逐题记录实际选中的模型、搜索迹象、来源数、耗时和人工接管情况。将无法确认搜索的结果单列，避免把来源缺失直接解读为没有联网。未经模型确认的题目不纳入该模型的已发送结果。

## 云端通信建议（待选型）

官网工作台只调用云端 GEO 的客户接口。采集机以独立设备身份经出站 HTTPS 443 长轮询认领任务、续租并回传结果。云端只分发已定义的检测动作，不接收远程命令、任意 URL 或浏览器 Cookie。管理员 SSH 用于维护，和业务凭证分开。

- 设备按平台和账号声明能力，先保持单账号串行。同一题分配唯一任务标识和租约版本，平台间允许并行。
- 云端持久化发送许可后才允许点击发送。断网时仅重新分配确认未发送的任务。已获发送许可、已发送或状态不确定时，保留原节点和会话线索，恢复后只读或转人工。
- 本地暂存待确认结果，重复回传以同一标识去重。云端在一次事务中存结果和有效检测次数，确认后再清理本机副本。收到工作台入库确认后按现有规则清理云端原文。
- 共享批次截止时间。节点失联时继续可用平台，运维信息只对管理员可见。多机共享同一校园出口，仍需考虑整网断线和电力故障。
