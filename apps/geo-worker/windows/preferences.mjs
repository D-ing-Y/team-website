import { randomBytes, createHash, X509Certificate, randomUUID } from 'node:crypto';
import { existsSync, lstatSync, readFileSync, renameSync, writeFileSync, unlinkSync } from 'node:fs';
import { join } from 'node:path';
import { hostname } from 'node:os';
import { z } from 'zod';
import { ports, readConfig } from '../connection/link.mjs';

const platforms = z.array(z.enum(Object.keys(ports))).min(1).max(5).refine(p => new Set(p).size === p.length);
const url = z.string().max(500).regex(/^wss:\/\/[a-z0-9.-]+(?::[1-9][0-9]{0,4})?\/device\/v1$/i)
  .refine(s => URL.canParse(s) && new URL(s).pathname==='/device/v1');
const ca = z.string().max(16000).optional().transform(text => {
  if (!text) return '';
  if (!/^-----BEGIN CERTIFICATE-----[A-Za-z0-9+=/\r\n]+-----END CERTIFICATE-----\s*$/.test(text))
    throw Error('invalid certificate');
  const cert=new X509Certificate(text);
  if (!(Date.parse(cert.validTo)>Date.now() && Date.parse(cert.validFrom)<=Date.now())) throw Error('certificate expired');
  return cert.toString().trim();
});
export const siteSchema=z.strictObject({url,platforms,ca});
const settings=siteSchema.extend({
  name:z.string().trim().min(1).max(48).regex(/^[^\p{C}]+$/u),interval:z.number().int().min(0).max(60),
  tray:z.boolean(),auto:z.boolean(),
});
const stored=settings.extend({token:z.string().regex(/^[a-f0-9]{64}$/).optional()});
export function saveFile(path,value) {
  const tmp=path+'.'+randomUUID();
  writeFileSync(tmp,JSON.stringify(value),{mode:0o600,flag:'wx',flush:true});
  try { renameSync(tmp,path); } catch(error) { unlinkSync(tmp); throw error; }
}
export function safeRead(path,max=65536){
  const st=lstatSync(path);
  if(!st.isFile() || st.nlink!==1 || st.size>max)throw Error('not a regular file');
  return readFileSync(path,'utf8').replace(/^\uFEFF/,'');
}
export function preferences(base){
  const initial=readConfig();
  const file=join(base,'desktop.json');
  const certificate=join(process.env.GEO_WINDOWS_ROOT,'data','geo-public.crt');
  const defaults=settings.parse({name:hostname(),interval:0,tray:true,auto:false,
    url:initial.url,ca:existsSync(certificate)?safeRead(certificate):'',platforms:initial.platforms});
  const same=(a,b)=>a.url===b.url && a.ca===b.ca;
  let value=existsSync(file)?stored.parse(JSON.parse(safeRead(file))):defaults;
  function active(){
    const token=same(value,defaults)?initial.token:value.token;
    if(!token || token===initial.workerKey)throw Error('invalid identity');
    return {...value,token,workerKey:initial.workerKey,ca:value.ca||undefined};
  }
  function summary(){
    const {name,interval,tray,auto,url,platforms,ca}=value;
    return {name,interval,tray,auto,url,platforms,custom:!same(value,defaults),
      cert:ca?new X509Certificate(ca).fingerprint256:'',digest:createHash('sha256').update(active().token).digest('hex')};
  }
  function save(input,site) {
    const next=settings.parse({...input,ca:value.ca,...site});
    // Never send an existing device token to another origin or trust anchor.
    if(!same(next,defaults))next.token=same(next,value)?value.token:randomBytes(32).toString('hex');
    saveFile(file,next);
    value=next;
    return summary();
  }
  return {active,summary,save,defaults};
}
