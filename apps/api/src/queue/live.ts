import { Injectable, Logger, OnModuleDestroy } from '@nestjs/common';
import { Client } from 'pg';
import { finalize, interval, map, merge, Observable, of, Subject, takeUntil, timer } from 'rxjs';

const CHANNEL = 'salon_changed';
// Streams end before the hosting limit. The browser reconnects, which checks access again.
const STREAM_MS = 4 * 60_000;

/**
 * Tells connected screens that something in their salon changed. Messages carry no data: the screen
 * then loads the current state through the normal, authorized API. That makes missed messages and
 * reconnects harmless. Postgres carries the signal between API servers, so no other service is needed.
 */
@Injectable()
export class Live implements OnModuleDestroy {
  private readonly log = new Logger('Live');
  private readonly rooms = new Map<string, Set<Subject<void>>>();
  private client: Promise<Client> | null = null;

  stream(businessId: string): Observable<{ data: { type: string } }> {
    const mine = new Subject<void>();
    const room = this.rooms.get(businessId) ?? new Set();
    this.rooms.set(businessId, room.add(mine));
    this.listen().catch((e: Error) => this.log.error(`Cannot listen for changes: ${e.message}`));
    return merge(of('ready'), mine.pipe(map(() => 'changed')), interval(25_000).pipe(map(() => 'ping'))).pipe(
      map((type) => ({ data: { type } })),
      takeUntil(timer(STREAM_MS)),
      finalize(() => {
        room.delete(mine);
        if (!room.size && this.rooms.get(businessId) === room) this.rooms.delete(businessId);
        if (!this.rooms.size) void this.close();
      }),
    );
  }

  private listen(): Promise<Client> {
    this.client ??= (async () => {
      // LISTEN needs a session of its own, which a connection pooler does not give.
      const client = new Client({ connectionString: process.env.DATABASE_URL_UNPOOLED || process.env.DATABASE_URL });
      const lost = () => {
        if (this.client === current) this.client = null;
        if (this.rooms.size) setTimeout(() => this.rooms.size && this.listen().then(() => this.everyone(), () => undefined), 2000).unref();
      };
      client.on('error', (e) => this.log.warn(`Listener lost: ${e.message}`));
      client.on('end', lost);
      client.on('notification', (n) => this.rooms.get(n.payload ?? '')?.forEach((s) => s.next()));
      await client.connect();
      await client.query(`LISTEN ${CHANNEL}`);
      return client;
    })();
    const current = this.client;
    current.catch(() => {
      if (this.client === current) this.client = null;
    });
    return current;
  }

  /** After a gap in listening, ask every screen to refresh. */
  private everyone() {
    for (const room of this.rooms.values()) for (const s of room) s.next();
  }

  private async close() {
    const client = this.client;
    this.client = null;
    await (await client?.catch(() => null))?.end().catch(() => undefined);
  }

  onModuleDestroy() {
    this.rooms.clear();
    return this.close();
  }
}
