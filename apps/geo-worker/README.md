# Windows 采集端

从仓库根目录执行 `node scripts/pack-windows.mjs ../release/windows`。打包脚本只复制 [清单](../../scripts/windows-files.mjs) 指定的文件，使用根锁文件和采集端依赖构建。随后在 Windows x64 构建机上按 [EXE 安装说明](../../docs/geo-installer.md) 生成安装器。安装后双击「联问 GEO 采集端」，或打开安装目录的 `LianwenGEO.exe`。

- `desktop/` 是 C# WPF 界面。通过标准输入输出与 `windows/agent.mjs` 交换操作和状态，不增加本地管理端口。
- `windows/host.mjs` 独立启动各 Chrome 采集进程，`windows/preferences.mjs` 保存设备偏好。`connection/` 主动连接检测站，`browser/` 管理专用 Chrome。
- `platforms/` 负责豆包、元宝、Kimi、文心。千问使用 `quark/` 扩展和 [共享桥接程序](../../packages/shared/quark/)。
- `installer/` 存放安装器源码和便携包调试脚本。正式安装器不包含 CMD 启动入口。设备身份、浏览器资料和平台登录态留在采集机。
- 在开发副本根目录执行 `npm ci` 和 `npm run test:windows`。浏览器测试见 [断网回归](../geo-server/README.md)。[本机运行手册](../../docs/geo-windows.md) 说明操作与接管流程。
