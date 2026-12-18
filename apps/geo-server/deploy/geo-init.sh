#!/usr/bin/env bash
# First deployment only. A migration keeps its original credentials.
set -euo pipefail
umask 077
cd -- "$(dirname -- "$0")"
exec python3 - "$@" <<'PY'
from pathlib import Path
import hashlib, ipaddress, json, os, re, secrets, stat, subprocess, sys, tempfile, uuid

def fail(msg):
    raise SystemExit(msg)

def sha(text):
    return hashlib.sha256(text.encode("ascii")).hexdigest()

def create(path, text):
    with path.open('x', encoding='utf-8') as f:
        f.write(text)

def operator_file(file):
    s = file.lstat()
    if not stat.S_ISREG(s.st_mode) or s.st_uid != os.getuid() or s.st_mode & 0o077 or s.st_nlink != 1:
        fail('配置文件必须为操作员独占的普通文件。')

def ip(text):
    try:
        addr = ipaddress.IPv4Address(text)
    except ValueError:
        fail('出口必须是单个 IPv4 地址。')
    if addr.is_unspecified or addr.is_multicast or str(addr) != text or addr.is_reserved:
        fail('无效的 IPv4 地址。')
    return text

def host(value):
    if re.fullmatch('[0-9.]+',value):
        return 'IP:' + ip(value)
    if len(value)>253 or '.' not in value or any(not re.fullmatch(r'[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?',s) for s in value.split('.')):
        fail('请提供完整域名或 IPv4，不附加端口或路径。')
    return 'DNS:' + value

def write_site(folder, endpoint, platforms, cert):
    if not platforms or len(set(platforms)) != len(platforms) or not set(platforms) <= {'yuanbao','qwen','doubao','kimi','wenxin'}:
        fail('平台列表无效。')
    site = dict(url='wss://' + endpoint + ':18443/device/v1', platforms=platforms, ca=cert)
    create(folder/'site.json', json.dumps(site, indent=2)+'\n')

def init(endpoint, client, worker):
    san = host(endpoint)
    client, worker = ip(client), ip(worker)
    targets = ['.env','edge.conf','tls','private','site.json']
    if any(os.path.lexists(p) for p in targets):
        fail('检测到已有部署文件，拒绝覆盖。迁移时请保留原密钥和客户身份。')
    template = Path('edge.conf.example').read_text()
    if any(template.count(s) != 1 for s in ('192.0.2.10/32','192.0.2.20/32')):
        fail('入口模板不匹配。')
    edge = re.sub(r'192\.0\.2\.(10|20)/32', lambda m: (worker if m[1]=='10' else client)+'/32',template)
    customer, key, password = str(uuid.uuid4()), secrets.token_hex(32), secrets.token_hex(20)
    # No device can log in before explicit authorization.
    server = dict(GEO_ADMIN_PORT='13001', GEO_ADMIN_DIGEST=sha(password),
        GEO_CUSTOMER_ID=customer, GEO_CUSTOMER_NAME='示范幼儿园', GEO_SERVICE_DIGEST=sha(key),
        GEO_DEVICE_DIGEST=sha(secrets.token_hex(32)), GEO_READER_PASSWORD=secrets.token_hex(24),
        GEO_WRITER_PASSWORD=secrets.token_hex(24), GEO_POSTGRES_PASSWORD=secrets.token_hex(24),
        VAULT_SECRET=secrets.token_hex(32), QUESTION_TIMEOUT_MS='180000',
        GEO_EDGE_UID=os.getuid(), GEO_EDGE_GID=os.getgid())
    # This template belongs only on a NEW customer's backend. Never replace a live database password.
    client_env = dict(GEO_API_BASE_URL='https://'+endpoint+':18443', GEO_CUSTOMER_ID=customer,
        GEO_API_KEY=key, GEO_RELAY_KEY=secrets.token_hex(32), WEB_PORT='8080', SITE_NAME='示范幼儿园',
        POSTGRES_PASSWORD=secrets.token_hex(24), APP_DB_PASSWORD=secrets.token_hex(24),
        EDITOR_DB_PASSWORD=secrets.token_hex(24), GEO_DB_PASSWORD=secrets.token_hex(24), SEED_DEMO='false')
    def env(settings):
        return ''.join(k+'='+str(v)+'\n' for k,v in settings.items())
    with tempfile.TemporaryDirectory(dir='.') as tmp:
        t = Path(tmp)
        (t/'private/workbench').mkdir(parents=True, mode=0o700)
        (t/'tls').mkdir(mode=0o700)
        subprocess.run(['openssl','req','-x509','-newkey','ec','-pkeyopt','ec_paramgen_curve:prime256v1',
            '-nodes','-days','180','-sha256','-subj','/CN=GEO','-addext','subjectAltName='+san,
            '-addext','extendedKeyUsage=serverAuth','-keyout',str(t/'tls/server.key'),'-out',str(t/'tls/server.crt')],check=True)
        cert = (t/'tls/server.crt').read_text()
        create(t/'private/workbench/geo-public.crt',cert)
        create(t/'private/workbench/.env',env(client_env))
        create(t/'private/admin-password',password+'\n')
        create(t/'edge.conf',edge)
        create(t/'.env',env(server))
        write_site(t,endpoint,['yuanbao'],cert)
        for name in targets:
            if os.path.lexists(name): fail('配置已存在，请核对当前目录。')
            (t/name).rename(name)
    print('初始化完成。仅向工作台后台安全交付 private/workbench。管理员密码位于 private/admin-password。')
    print('site.json 仅用于团队打包。试点证书有效期 180 天。当前未授权新设备。')

def device(digest):
    if not re.fullmatch('[0-9a-f]{64}',digest):
        fail('请使用安装器生成的 64 位设备登记摘要。')
    file = Path('.env')
    operator_file(file)
    text = file.read_text()
    changed,n = re.subn(r'^GEO_DEVICE_DIGEST=[a-f0-9]{64}$','GEO_DEVICE_DIGEST='+digest,text,flags=re.M)
    if n != 1: fail('现有设备配置格式错误。')
    if changed == text:
        print('设备摘要已匹配。')
        return
    with tempfile.TemporaryDirectory(dir='.') as tmp:
        target = Path(tmp)/'new'
        create(target,changed)
        target.replace(file)
    print('已更新首台设备授权。新增设备应在采集管理中登记。确认旧机空闲并停止其连接后，重新执行 bash geo.sh up --edge 生效。')

if os.getuid()==0 or os.getgid()==0:
    fail('请使用持有配置目录的非 root 普通操作员账户执行初始化。')
args = sys.argv[1:]
if len(args)==4 and args[0]=='init':
    init(*args[1:])
elif len(args)==2 and args[0]=='device':
    device(args[1])
else:
    fail('用法 bash geo-init.sh init <云端域名或IPv4> <工作台出口IPv4> <Windows出口IPv4> 或 bash geo-init.sh device <设备登记摘要>')
PY
