// Run only on the isolated, migrated Compose test database with simulated workers.
import { fixture } from './managed-fixture.js';
import { randomUUID } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import { chromium } from 'playwright';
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
    await page.fill('#username','DingYi');
    await page.fill('#password',process.env.GEO_ADMIN_PASSWORD!);
    await page.click('#enter');
    await page.locator('#indicators .metric').first().waitFor();
    await page.click('nav a[href="#tasks"]');
    await page.locator('#history tr').first().waitFor();
    await page.click('nav a[href="#usage"]');
    await page.locator('#breakdown tr').first().waitFor();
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
    await page.click('#logout');
    await page.locator('#signin').waitFor();
    assert.deepEqual(errors,[]);
    console.log('维护站浏览器登录、概览、任务、用量、模拟密钥保存、内部试问、退出均通过');
  } finally {await browser.close();}
} finally {await third.close();}
