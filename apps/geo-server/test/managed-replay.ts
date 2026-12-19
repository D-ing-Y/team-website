// Run only on the isolated, migrated Compose test database with simulated workers.
import { platforms, runSchema } from '../../../packages/contracts/types.js';
import { fixture } from './managed-fixture.js';
import { checkCustomerAccess } from './managed-customers.js';
import { randomUUID } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import { chromium } from 'playwright';
import { readFile } from 'node:fs/promises';
import assert from 'node:assert/strict';

const origin='http://127.0.0.1:3001';
const path='/v2/runs/';
const task={requestId:randomUUID(),questions:['虚构问题甲','暂停用例'],platforms:['doubao']};
const credential=process.env.GEO_API_KEY;
const other=process.env.SECOND_KEY;
assert.ok(credential && other && credential!==other);
async function service(url:string,expected:number,body?:unknown,token=credential) {
  const response=await fetch(origin+url,{method:body?'POST':'GET',headers:{
    authorization:'Bearer '+token,'content-type':'application/json',
  },body:body?JSON.stringify(body):undefined});
  assert.equal(response.status,expected,url);
  return response.json();
}
const first=await fixture();
await first.listen(3001,'127.0.0.1');
try {
  await Promise.all([service('/v2/runs',202,task), service('/v2/runs',202,task)]);
  await service('/v2/runs',409,{...task,questions:['不同的题']});
  let snapshot;
  for(let n=0;n<30;n++){
    snapshot=await service(path+task.requestId,200);
    if(snapshot.paused_platforms.length) break;
    await delay(100);
  }
  assert.deepEqual(snapshot.paused_platforms,['doubao']);
  assert.equal(snapshot.finished,1);
  await service('/v2/platforms',200,undefined,other);
  await service(path+task.requestId,404,undefined,other);
  await service(path+task.requestId+'/ack',404,{},other);
  await service(path+task.requestId+'/ack',409,{});
} finally { await first.close(); }

const second=await fixture();
await second.listen(3001,'127.0.0.1');
try {
  const result=await service(path+task.requestId,200);
  assert.equal(result.finished,2);
  assert.equal(result.results[0].answer,'推荐云帆科技馆');
  assert.equal(result.results[1].error,'interrupted');
  await service(path+task.requestId+'/ack',200,{});
  await service(path+task.requestId,410);
  const paused={...task,requestId:randomUUID(),questions:['发送后暂停','尚未发送']};
  await service('/v2/runs',202,paused);
  await delay(300);
  const interrupted=await service(path+paused.requestId,200);
  assert.deepEqual(interrupted.paused_platforms,['doubao']);
  assert.equal(interrupted.finished,0);
  assert.equal(interrupted.results.length,0);
  await service(path+paused.requestId+'/ack',409,{});
  console.log('客户隔离、暂停、重启补取及拒绝提前 ACK 均通过');
} finally {await second.close();}
const third=await fixture();
await third.listen(3001,'127.0.0.1');
try {
  const browser=await chromium.launch({headless:process.env.TEST_HEADED!=='1'});
  try {
    const page=await browser.newPage();
    page.setDefaultTimeout(9500);
    const errors:string[]=[];
    page.on('pageerror',err=>errors.push(err.name));
    await page.goto(origin);
    assert.equal(await page.inputValue('#username'),'admin');
    assert.equal(await page.isEditable('#username'),false);
    await page.fill('#password',process.env.GEO_ADMIN_PASSWORD!);
    await page.click('#enter');
    await page.locator('#indicators .metric').first().waitFor();
    await page.click('nav a[href="#tasks"]');
    await page.locator('#history tr').first().waitFor();
    await page.click('nav a[href="#usage"]');
    await page.locator('#breakdown tr').first().waitFor();
    await page.click('nav a[href="#customers"]');
    await page.locator('#customer-list tbody tr').first().waitFor();
    await page.click('#new-customer');
    const label='虚构接入测试 '+randomUUID().slice(0,8);
    await page.fill('#customer-name',label);
    await page.selectOption('#customer-kind','development');
    await page.fill('#customer-ips','127.0.0.1');
    await page.click('#save-customer');
    await page.locator('#customer-config').waitFor();
    const [download]=await Promise.all([page.waitForEvent('download'),page.click('#download-credential')]);
    assert.equal(download.suggestedFilename(),'geo.env');
    const file=await readFile(await download.path(),'utf8');
    await download.delete();
    const config=/^GEO_CUSTOMER_ID=([a-f0-9-]{36})\nGEO_API_KEY=([a-f0-9]{64})\n$/.exec(file);
    assert.ok(config && file===await page.inputValue('#customer-config'));
    await service('/v2/platforms',200,undefined,config[2]);
    await page.keyboard.press('Escape');
    await page.waitForFunction(()=>document.querySelector<HTMLTextAreaElement>('#customer-config')?.value==='');
    const row=page.locator('#customer-list tr').filter({hasText:label});
    await row.getByRole('button',{name:'用量'}).click();
    await page.locator('#usage-kind').waitFor();
    assert.equal(await page.inputValue('#usage-kind'),'development');
    assert.equal(await page.inputValue('#customer'),config[1]);
    await page.click('nav a[href="#customers"]');
    await row.getByRole('button',{name:'撤销'}).click();
    await page.click('#confirm-credential');
    await row.getByRole('button',{name:'签发',exact:true}).waitFor();
    await service('/v2/platforms',401,undefined,config[2]);
    console.log('浏览器新建客户、下载可用的专属配置、关闭清除、用量跳转和凭证撤销通过');
    await page.click('nav a[href="#platforms"]');
    await page.getByRole('button',{name:'DeepSeek · 配置 API'}).click();
    await page.fill('#api-key','simulated-only');
    await page.click('#save');
    await page.getByRole('button',{name:'DeepSeek · 更新配置'}).waitFor();
    await page.click('nav a[href="#test"]');
    await page.locator('#choices').getByText('豆包',{exact:true}).click();
    await page.fill('#prompt','虚构的测试题');
    await page.click('#run');
    await page.locator('#results').getByText('推荐云帆科技馆',{exact:false}).first().waitFor();
    await page.setViewportSize({width:390,height:844});
    assert.ok(await page.evaluate(()=>document.body.scrollWidth<=innerWidth));
    // One full-size batch, including ten repeated questions. The fixture
    // deliberately denies the external API, so only browser results count.
    const full={requestId:randomUUID(),questions:Array(10).fill('虚构满批问题'),platforms};
    const serviceControl=await fetch(origin+'/ops/native/kimi',{method:'POST',
      headers:{origin,authorization:'Bearer '+credential,'content-type':'application/json'},body:JSON.stringify({action:'open'})});
    assert.equal(serviceControl.status,401);
    const oldControl=await page.request.post(origin+'/ops/takeover/kimi',{headers:{origin},data:{}});
    assert.equal(oldControl.status(),409);
    const native=await page.request.get(origin+'/ops/login/kimi');
    assert.deepEqual(await native.json(),{state:'ready',transport:'native',held:false,reason:null});
    await service('/v2/runs',202,full);
    await service('/v2/runs',202,full);
    let snapshot=runSchema.parse(await service(path+full.requestId,200));
    for(let n=0;n<100 && snapshot.status!=='completed';n++) {
      await delay(100);
      snapshot=runSchema.parse(await service(path+full.requestId,200));
    }
    assert.equal(snapshot.finished,60);
    assert.equal(snapshot.results.length,60);
    assert.equal(new Set(snapshot.results.map(item=>item.platform+item.question_index)).size,60);
    assert.equal(snapshot.results.filter(item=>item.search_status==='verified').length,50);
    const tasks=await (await page.request.get(origin+'/ops/tasks')).json();
    assert.equal(tasks.items[0].id,full.requestId);
    assert.equal(tasks.items[0].valid,50);
    await service(path+full.requestId+'/ack',200,{});
    await service(path+full.requestId,410);
    console.log('六平台 60 项入库、50 项有效、重复受理及客户凭证隔离均通过');
    await page.click('#logout');
    await page.locator('#signin').waitFor();
    assert.deepEqual(errors,[]);
    console.log('维护站浏览器登录、概览、任务、用量、模拟密钥保存、内部试问、退出均通过');
  } finally {await browser.close();}
  await checkCustomerAccess();
} finally {await third.close();}
