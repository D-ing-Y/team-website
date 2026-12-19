// Only manage the deployment keys used by this pair of installations. Never print credentials.
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { lstatSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
const random = () => randomBytes(32).toString('hex');
const sha = v => createHash('sha256').update(v).digest('hex');
const options = process.argv.slice(2);
if (options.length && (options.length !== 1 || options[0] !== '--local')) throw Error('用法 bash scripts/init-geo.sh');
if (options.length) console.warn('--local 已停用，GEO 工作台始终需要主管理员登录。');
function env(file) {
  const info = lstatSync(file,{throwIfNoEntry:false});
  if (info && !info.isFile()) throw Error('请使用独立的常规配置文件');
  const original = info ? readFileSync(file,'utf8') : '';
  let text = original;
  function get(key) {
    const hits = [...text.matchAll(new RegExp('^'+key+'=(.*)$','gm'))];
    if (hits.length>1) throw Error('配置重复 '+key);
    return hits[0]?.[1]?.trim();
  }
  function put(key,value) {
    if (!value || /[\r\n]/.test(value)) throw Error('配置无效 '+key);
    if (get(key)===undefined) text = text.trimEnd()+'\n'+key+'='+value+'\n';
    else text=text.replace(new RegExp('^'+key+'=.*$','m'),()=>key+'='+value);
    return value;
  }
  function ensure(key,fallback=random) { return get(key) || put(key,fallback()); }
  function save() {
    if (original===text && !(info.mode & 0o077)) return;
    const tmp=file+'.'+randomUUID();
    writeFileSync(tmp,text,{mode:0o600,flag:'wx'});
    renameSync(tmp,file);
  }
  return {get,put,ensure,save};
}
const site=env('apps/website/.env'), ops=env('apps/geo-server/.env');
site.ensure('EDITOR_DB_PASSWORD');
site.ensure('GEO_DB_PASSWORD');
const relay=site.ensure('GEO_RELAY_KEY');
if (!/^[a-f0-9]{64}$/.test(relay)) throw Error('请检查工作台内部转发密钥格式');
const id=site.ensure('GEO_CUSTOMER_ID',()=>ops.get('GEO_CUSTOMER_ID') || randomUUID());
if (ops.ensure('GEO_CUSTOMER_ID',()=>id)!==id) throw Error('已有客户编号不一致，请核对本机工作副本');
if (ops.get('GEO_SERVICE_DIGEST') && !site.get('GEO_API_KEY')) throw Error('请找回原服务凭证');
const key=site.ensure('GEO_API_KEY');
if (!/^[a-f0-9]{64}$/.test(key)) throw Error('本地 v2 客户服务凭证格式不正确');
if (ops.ensure('GEO_SERVICE_DIGEST',()=>sha(key))!==sha(key)) throw Error('客户服务凭证与摘要不一致');
ops.ensure('GEO_CUSTOMER_NAME',()=>site.get('SITE_NAME') || '煜青藤幼儿园');
ops.ensure('GEO_ADMIN_PORT',()=>'3001');
const network=site.ensure('GEO_NETWORK',()=>'yqt-geo-private');
if (ops.ensure('GEO_NETWORK',()=>network)!==network) throw Error('请核对 GEO 私网名称');
for (const k of ['API_TOKEN','WORKER_TOKEN','VAULT_SECRET','GEO_POSTGRES_PASSWORD','GEO_READER_PASSWORD','GEO_WRITER_PASSWORD']) ops.ensure(k);
const password=ops.ensure('GEO_ADMIN_PASSWORD',()=>randomBytes(24).toString('base64url'));
ops.put('GEO_ADMIN_DIGEST',sha(password));
site.save();
ops.save();
console.log('已检查客户绑定及维护站配置。检测中心以 admin 登录，优先使用 ADMIN_LOGIN_VERIFIER，未配置时沿用 GEO_ADMIN_PASSWORD。');
