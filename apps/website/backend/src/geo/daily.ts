import { createHash } from 'node:crypto';
import type { Platform } from './metrics.js';
import type { Sync } from './sync.js';

// Use the same Beijing calendar as the reports, regardless of the host time zone.
export function dailySlot(now: number) {
  const local = new Date(now + 8 * 3_600_000);
  if (![9, 21].includes(local.getUTCHours()) || local.getUTCMinutes() >= 10) return;
  return local.toISOString().slice(0, 13);
}

// UUIDv8 derived from the customer and scheduled hour only. Changing settings,
// restarting or racing another collector cannot create another run for this slot.
export function dailyRequestId(owner: string, slot: string) {
  const bytes = createHash('sha256').update(`geo-daily:${owner}:${slot}`).digest();
  bytes[6] = (bytes[6]! & 0x0f) | 0x80;
  bytes[8] = (bytes[8]! & 0x3f) | 0x80;
  const hex = bytes.toString('hex', 0, 16);
  return [hex.slice(0, 8), hex.slice(8, 12), hex.slice(12, 16), hex.slice(16, 20), hex.slice(20)].join('-');
}

export class DailyDetection {
  private done?: string;
  private retryAt = 0;
  private checking = false;

  async check(sync: Pick<Sync, 'owner' | 'db' | 'current' | 'submit'>, clock = Date.now) {
    const now = clock();
    const slot = dailySlot(now);
    if (!slot || slot === this.done || this.checking || now < this.retryAt) return;
    this.checking = true;
    this.retryAt = now + 30_000;
    try {
      const requestId = dailyRequestId(sync.owner, slot);
      const pending = await sync.db.query<{ scheduled: boolean }>(
        `SELECT request_id=$2 AS scheduled FROM geo.run
         WHERE owner=$1 AND (request_id=$2 OR status IN ('submitting','running','uncertain'))`,
        [sync.owner, requestId]);
      if (pending.rows.some(row => row.scheduled)) this.done = slot;
      if (pending.rowCount) {
        if (this.done !== slot) console.info('GEO 定时检测等待上一批结束', slot);
        return;
      }

      // The service rejects a whole batch when any selected device is offline.
      // Never send to an unselected platform or fall back to stale readiness.
      const { platforms } = await sync.current.availability({ allowCached: false });
      const { rows } = await sync.db.query<{ questions: string[]; platforms: Platform[] }>(
        'SELECT questions, platforms FROM geo.settings WHERE owner=$1', [sync.owner]);
      const saved = rows[0];
      if (!saved?.questions.length || !saved.platforms.length) {
        this.done = slot;
        console.info('GEO 定时检测跳过，未保存问题或平台', slot);
        return;
      }
      const selected = saved.platforms.filter(p => platforms.some(a => a.platform === p && a.available));
      if (!selected.length) {
        console.warn('GEO 定时检测等待所选平台就绪', slot);
        return;
      }
      // A slow availability probe can outlive the 10-minute admission window.
      if (dailySlot(clock()) !== slot) return;
      await sync.submit({ requestId, questions: saved.questions, platforms: selected });
      this.done = slot;
      console.info('GEO 定时检测已入队', slot, '题数', saved.questions.length, '平台数', selected.length);
    } catch {
      // Includes races with manual submission. A later tick rechecks the durable
      // receipt before retrying. Scheduled checks must never stop polling or ACKs.
      console.warn('GEO 定时检测暂未确认入队，将在本时段内复查', slot);
    } finally {
      this.checking = false;
    }
  }
}
