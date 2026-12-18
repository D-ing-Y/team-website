import { ConflictException, NotFoundException } from '@nestjs/common';
import { z } from 'zod';
import { browserPlatformSchema } from '../../../packages/contracts/types.js';
import type { Pool } from 'pg';

export const deviceName=z.string().trim().min(1).max(48).regex(/^[^\p{C}]+$/u);
export const enrollDevice=z.strictObject({name:deviceName,digest:z.string().regex(/^[a-f0-9]{64}$/)});
export const deviceSettings=z.strictObject({
  name:deviceName, enabled:z.boolean(), paused:z.boolean(),
  priority:z.number().int().min(1).max(10), capacity:z.number().int().min(1).max(5),
  disabled:z.array(browserPlatformSchema).max(5).refine(v=>new Set(v).size===v.length),
});
export type Collector=z.infer<typeof deviceSettings> & {id:string;digest:string};
export type Route={deviceId?:string;customer?:string;requestId?:string};
export type Attempt={id:string;deviceId:string;customer?:string;runId:string;index:number;platform:string;resumed:boolean};

export class Collectors {
  constructor(private read:Pool,private write:Pool) {}
  async load(bootstrap:string) {
    // Stable ID for the original pilot. Rotation preserves its settings and history.
    await this.write.query(`INSERT INTO collectors(id,digest,name)
      VALUES ('00000000-0000-4000-8000-000000000001',$1,'GEO-WIN-01')
      ON CONFLICT (id) DO UPDATE SET digest=excluded.digest`,[bootstrap]);
    await this.write.query("UPDATE collector_attempts SET ended_at=now(),outcome='failed',reason='interrupted' WHERE ended_at IS NULL");
    return (await this.read.query<Collector>('SELECT * FROM collectors ORDER BY created_at')).rows;
  }
  async enroll(input:z.infer<typeof enrollDevice>){
    const {rows}=await this.write.query<Collector>('INSERT INTO collectors(name,digest) VALUES ($1,$2) ON CONFLICT DO NOTHING RETURNING *',[input.name,input.digest]);
    if(!rows.length)throw new ConflictException('设备已登记');
    return rows[0];
  }
  async update(id:string,v:z.infer<typeof deviceSettings>){
    const {rows}=await this.write.query<Collector>(`UPDATE collectors SET name=$2,enabled=$3,paused=$4,priority=$5,capacity=$6,disabled=$7
      WHERE id=$1 RETURNING *`,[id,v.name,v.enabled,v.paused,v.priority,v.capacity,v.disabled]);
    if(!rows.length)throw new NotFoundException('未找到设备');
    return rows[0];
  }
  async begin(a:Attempt){
    await this.write.query(`INSERT INTO collector_attempts(id,device_id,customer_id,run_id,question_index,platform,resumed)
      VALUES ($1,$2,$3,$4,$5,$6,$7)`,[a.id,a.deviceId,a.customer,a.runId,a.index,a.platform,a.resumed]);
  }
  async end(id:string,outcome:string,reason?:string|null){
    await this.write.query('UPDATE collector_attempts SET ended_at=now(),outcome=$2,reason=$3 WHERE id=$1',
      [id,outcome,reason && /^[a-z0-9_]{1,64}$/.test(reason)?reason:null]);
  }
  async recent(deviceId?:string){
    return (await this.read.query(`SELECT a.id,device_id AS "deviceId",c.name AS device,run_id AS "runId",
      question_index AS "questionIndex",platform,customer_id IS NULL AS internal,resumed,
      started_at AS "startedAt",ended_at AS "endedAt",outcome,reason
      FROM collector_attempts a JOIN collectors c ON c.id=device_id WHERE ($1::uuid IS NULL OR device_id=$1)
      ORDER BY started_at DESC LIMIT 50`,[deviceId])).rows;
  }
  async today(){
    return (await this.read.query(`SELECT device_id AS "deviceId",platform,count(*)::int AS attempts,
      count(*) FILTER (WHERE outcome='verified')::int AS valid,
      round(avg(extract(epoch FROM ended_at-started_at))::numeric,1)::float AS seconds
      FROM collector_attempts WHERE started_at >= date_trunc('day',now(),'Asia/Shanghai')
      AND ended_at IS NOT NULL GROUP BY device_id,platform`)).rows;
  }
}
