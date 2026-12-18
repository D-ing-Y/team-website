import { ConflictException, NotFoundException } from '@nestjs/common';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import type { Pool, PoolClient } from 'pg';
import { z } from 'zod';

const name = z.string().trim().min(1).max(100).regex(/^[^\p{C}]+$/u);
const allowedIps = z.array(z.ipv4()).max(32).refine(ips => new Set(ips).size === ips.length);
const version = z.number().int().positive().max(2147483647);
export const customerKind = z.enum(['production', 'development']);
const status = z.enum(['active', 'paused', 'disabled']);
export const customerCreate = z.strictObject({name, kind:customerKind, allowedIps});
// Changing kind would retroactively move previous usage between reporting groups.
export const customerUpdate = z.strictObject({name, status, allowedIps, version});
export const credentialAction = z.strictObject({version});

export type CustomerKind = z.infer<typeof customerKind>;
export type Customer = z.infer<typeof customerUpdate> & {
  id: string; kind: CustomerKind; createdAt: string; credentialIssuedAt: string | null;
  credentialActive: boolean;
};
type Row = Omit<Customer, 'createdAt' | 'credentialIssuedAt'> & {
  createdAt: Date; credentialIssuedAt: Date | null;
};
type Transaction = <T>(op: (db: PoolClient) => Promise<T>) => Promise<T>;

// Explicit projection shared by all responses. Never return credential digests.
async function summaries(db: Pool | PoolClient, id?: string): Promise<Customer[]> {
  const {rows} = await db.query<Row>(`SELECT c.id, c.name, c.kind, c.version,
    CASE WHEN NOT c.enabled THEN 'disabled' WHEN c.paused THEN 'paused' ELSE 'active' END AS status,
    c.allowed_ips AS "allowedIps", c.created_at AS "createdAt", s.created_at AS "credentialIssuedAt",
    s.customer_id IS NOT NULL AS "credentialActive"
    FROM customers c LEFT JOIN service_credentials s ON s.customer_id=c.id AND s.revoked_at IS NULL
    WHERE ($1::uuid IS NULL OR c.id=$1) ORDER BY c.created_at DESC, c.id`, [id ?? null]);
  return rows.map(row => ({...row, createdAt:row.createdAt.toISOString(),
    credentialIssuedAt:row.credentialIssuedAt?.toISOString() ?? null}));
}

async function sign(db: PoolClient, id: string) {
  const apiKey = randomBytes(32).toString('hex');
  await db.query('INSERT INTO service_credentials(customer_id,digest) VALUES ($1,$2)',
    [id,createHash('sha256').update(apiKey).digest('hex')]);
  return apiKey;
}

async function invalidate(db: PoolClient, id: string) {
  const result = await db.query(`UPDATE service_credentials SET revoked_at=now()
    WHERE customer_id=$1 AND revoked_at IS NULL`, [id]);
  return result.rowCount;
}

export class Customers {
  constructor(private readonly reader: Pool, private readonly transaction: Transaction) {}

  list() { return summaries(this.reader); }

  async create(input: z.infer<typeof customerCreate>) {
    const id = randomUUID();
    return this.transaction(async db => {
      await db.query('INSERT INTO customers(id,name,kind,allowed_ips) VALUES ($1,$2,$3,$4)',
        [id,input.name,input.kind,input.allowedIps]);
      const apiKey = await sign(db,id);
      return {customer:(await summaries(db,id))[0], apiKey};
    });
  }

  // An edit or key change takes the same row lock and consumes exactly one version.
  // Stale sessions cannot accidentally revoke a key issued by another request.
  private async change<T>(id: string, expected: number, apply: (db: PoolClient) => Promise<T>) {
    return this.transaction(async db => {
      const changed = await db.query('UPDATE customers SET version=version+1 WHERE id=$1 AND version=$2',[id,expected]);
      if (!changed.rowCount) {
        if (!(await db.query('SELECT 1 FROM customers WHERE id=$1',[id])).rowCount)
          throw new NotFoundException('未找到客户');
        throw new ConflictException('客户资料或凭证已变更，请刷新后重试');
      }
      const result = await apply(db);
      return {customer:(await summaries(db,id))[0], result};
    });
  }

  async update(id: string, input: z.infer<typeof customerUpdate>) {
    const {customer} = await this.change(id,input.version,async db => {
      await db.query('UPDATE customers SET name=$2,enabled=$3,paused=$4,allowed_ips=$5 WHERE id=$1',
        [id,input.name,input.status!=='disabled',input.status==='paused',input.allowedIps]);
    });
    return customer;
  }

  async issue(id: string, expected: number) {
    const {customer, result:apiKey} = await this.change(id,expected,async db => {
      await invalidate(db,id);
      return sign(db,id);
    });
    return {customer,apiKey};
  }

  async revoke(id: string, expected: number) {
    const {customer} = await this.change(id,expected,async db => {
      if (!await invalidate(db,id)) throw new ConflictException('客户没有可撤销的凭证');
    });
    return customer;
  }
}
