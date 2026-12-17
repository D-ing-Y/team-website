// Only the operator's local Compose CLI starts this process. Never return the worker
// credential, an arbitrary URL or Docker commands to the browser.
import { createInterface } from 'node:readline';
import { required } from '../config.js';

const headers={authorization:'Bearer '+required('WORKER_TOKEN'),'content-type':'application/json'};
const base='http://127.0.0.1:3100';
const ready=await fetch(base+'/ready',{headers,signal:AbortSignal.timeout(4000)});
if (!ready.ok || (await ready.json() as {transport?:string}).transport!=='quark') process.exit(1);
console.log(JSON.stringify({connected:true}));
for await (const line of createInterface({input:process.stdin})) {
  try {
    const response=await fetch(base+'/exchange',{headers,method:'POST',body:line,redirect:'error',signal:AbortSignal.timeout(4500)});
    console.log(JSON.stringify(response.ok?await response.json():{ok:false}));
  } catch {console.log(JSON.stringify({ok:false}));}
}
