import { Injectable, OnModuleDestroy } from '@nestjs/common';
import { Prisma, PrismaClient } from '@salon/database';

export type Tx = Prisma.TransactionClient;

/** Behind a transaction pooler Prisma must not use prepared statements, and each server needs few connections. */
export function databaseUrl(): string {
  if (!process.env.DATABASE_URL) throw new Error('DATABASE_URL is not set: connect a database first');
  const url = new URL(process.env.DATABASE_URL);
  if (url.hostname.includes('-pooler') && !url.searchParams.has('pgbouncer')) {
    url.searchParams.set('pgbouncer', 'true');
    url.searchParams.set('connection_limit', '5');
  }
  return url.toString();
}

@Injectable()
export class Db extends PrismaClient implements OnModuleDestroy {
  constructor() {
    super({ datasourceUrl: databaseUrl() });
  }

  /**
   * The only way to touch tenant-owned tables. Inside the transaction Postgres runs as salon_app
   * with app.business_id set, so row-level security hides every other business even if a query
   * forgets its filter. Using Db directly bypasses that: keep it to identity and tenant lookup.
   */
  tenant<T>(businessId: string, fn: (tx: Tx) => Promise<T>): Promise<T> {
    return this.$transaction(
      async (tx) => {
        await tx.$executeRaw`SELECT set_config('app.business_id', ${businessId}, true), set_config('role', 'salon_app', true)`;
        return fn(tx);
      },
      // A rush of bookings shares a few connections. Waiting a little beats failing.
      { timeout: 10_000, maxWait: 8_000 },
    );
  }

  onModuleDestroy() {
    return this.$disconnect();
  }
}
