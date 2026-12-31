import { Injectable, OnModuleDestroy } from '@nestjs/common';
import { Prisma, PrismaClient } from '@salon/database';

export type Tx = Prisma.TransactionClient;

@Injectable()
export class Db extends PrismaClient implements OnModuleDestroy {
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
      { timeout: 10_000 },
    );
  }

  onModuleDestroy() {
    return this.$disconnect();
  }
}
