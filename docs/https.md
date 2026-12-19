# 独立预览站的加密访问

**访客**打开负责人提供的完整 HTTPS 地址。**信息科主管理员**可在同一地址下的 `/admin/` 或 `/admin/dashboard` 登录，通过左上角切换工作台。看演示无需 SSH。任何知道 IP 的人都能看到已发布内容，预览期请只使用虚构或已获准公开的素材。

## 部署条件

- 仅在项目负责人明确授权的独立预览站使用。基础 Compose 和团队内部测试站仍使用回环入口。数据库、应用、开发端口及 Docker 服务都不对外映射。
- 在云防火墙核实获准的 TCP 80、443。80 用于证书验证和跳转。443 可达时使用标准 HTTPS。若 443 暂未开通且已验证 80 可承载 TLS，可将 `PREVIEW_HTTPS_PORT` 设为 `80`，分享 `https://公网IP:80/`。两种入口都拒绝明文登录。浏览器若提示证书错误，停止登录并联系部署人。
- 先按 [Docker 手册](DOCKER.md)备份，核对独立项目名和 .env。填写 `PREVIEW_IP`、`PREVIEW_HTTPS_PORT`，保持原数据库密钥和回环端口。不要将开发模式与公网配置混用。
- IP 预览只用于测试，网关发送禁止索引的响应头。正式服务上线前请核对[腾讯云测试说明](https://cloud.tencent.com/document/product/243/19630)及[备案要求](https://cloud.tencent.com/document/product/243/18910)。

## 证书和上线

主机示例使用 Linux、Docker Compose、systemd。证书和私钥保存在主机受控路径，仓库不保存。已有 `yqt-ip` 证书时跳过首次签发。

1. 仅经授权并同意 [Let’s Encrypt 订户协议](https://letsencrypt.org/repository/) 后签发证书。按 [Certbot IP 证书说明](https://letsencrypt.org/2026/03/11/shorter-certs-certbot)使用支持 IP 的版本和 webroot 模式。首次验证时须有单独的 HTTP 服务把 80 的 `/.well-known/acme-challenge/` 对应到 `/var/lib/yqt-preview/www/.well-known/acme-challenge/`。证书名称为 `yqt-ip`。复用续期服务文件中的 Certbot 镜像和四个卷映射，首次签发子命令为 `certonly --preferred-profile shortlived --cert-name yqt-ip --webroot -w /var/www/acme --ip-address 公网IP`。验证成功后让出 80、443。
2. 从源码运行时，在已备份的目标项目根目录执行以下命令。使用[客户发布包](geo-release.md)时留在包目录，跳过 cd，沿用已启用的信任配置，启动时将 --build 改为 --no-build。示例项目名必须按实际替换，沿用同一项目名才能使用原卷。

```bash
cd apps/website
project=site-preview
preview() { sudo docker compose -p "$project" -f compose.yaml -f compose.https.yaml "$@"; }
preview config --quiet
preview up -d --build --wait
preview exec -T gateway nginx -t
preview ps -a
```

3. 从外部网络打开首页、招生页、管理端，确认 HTTP 自动跳转到正确的 HTTPS 地址。用 `node scripts/verify.mjs "$origin" --published` 检查已发布简章的站点。`origin` 应设为实际加密入口，包含非标准端口。匿名读取 `/api/admin/workspace` 必须返回 401。
4. 仅第一次配置时在私密终端执行 `preview exec -T backend node dist/invite-admin.js init "$origin"`，链接只能由主管理员使用。主管理员改密及访问恢复见[账号说明](admin.md)。请勿将激活链接写入脚本日志。

## 续期和回退

IP 证书有效期很短。以下定时任务每天检查三次，成功后检查配置并重载网关。只安装在本机的唯一预览站，安装前核对镜像、挂载路径、网关容器名和系统中的同名任务。若容器改名，需同步更新配置。

```bash
printf 'PREVIEW_GATEWAY=%s-gateway-1\n' "$project" | sudo tee /etc/yqt-preview-gateway >/dev/null
sudo install -m 644 deploy/yqt-preview-renew.{service,timer} /etc/systemd/system/
sudo systemctl daemon-reload
sudo systemctl enable --now yqt-preview-renew.timer
sudo systemctl start yqt-preview-renew.service
sudo systemctl list-timers yqt-preview-renew.timer
sudo systemctl show yqt-preview-renew.service -p Result
```

首次部署和变更网络后，用相同镜像和挂载运行 `renew --cert-name yqt-ip --dry-run --no-random-sleep-on-renew`。检查服务日志及外部实际证书日期，保持证书验证路径可用。定期检查任务失败情况。

如需撤下公网访问，在同目录运行 `sudo docker compose -p "$project" -f compose.yaml up -d --force-recreate --no-deps gateway`，确认仅剩回环端口。撤站期间停用对应定时器，保留证书及数据卷。应用回退前核对备份和账号状态。
