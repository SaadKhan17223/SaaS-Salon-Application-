import { Body, Controller, Get, HttpCode, MessageEvent, Param, Post, Sse, UseGuards } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import type { Observable } from 'rxjs';
import type { z } from 'zod';
import { QueueActionInput, QueueAddInput } from '@salon/contracts';
import { Db } from '../common/db';
import { AppError, notFound } from '../common/errors';
import { WorkspaceGuard } from '../common/guards';
import { Can, Doc, IdPipe, Public, Ws, zod, type Workspace } from '../common/http';
import { BookingLinks } from '../common/support';
import { Entitlements } from '../tenancy/entitlements';
import { Live } from './live';
import { QueueService } from './queue.service';

const actorOf = (ws: Workspace) => ({ kind: 'USER' as const, id: ws.user.id, name: ws.user.name });

@ApiTags('Queue')
@Controller('w/:businessId')
@UseGuards(WorkspaceGuard)
export class QueueController {
  constructor(
    private readonly db: Db,
    private readonly live: Live,
    private readonly links: BookingLinks,
    private readonly queue: QueueService,
    private readonly entitlements: Entitlements,
  ) {}

  @Sse('live') @Can('appointments.read', 'appointments.own') @Doc('Signals that something changed. Reload the current state on every message')
  stream(@Ws() ws: Workspace): Observable<MessageEvent> {
    return this.live.stream(ws.businessId);
  }

  @Get('queue') @Can('appointments.read', 'appointments.own') @Doc("Today's queue with estimated start times")
  async show(@Ws() ws: Workspace) {
    const front = ws.permissions.includes('appointments.read');
    const rows = await this.db.tenant(ws.businessId, (tx) => this.queue.board(tx, ws.business));
    return rows.map((r) => ({
      ...r,
      customer: front ? r.customer : { id: r.customer.id, name: r.customer.name },
      token: front ? this.links.create(ws.businessId, r.id, 'queue') : undefined,
    }));
  }

  @Post('queue') @Can('appointments.write') @Doc('Add a walk-in to the queue and give a number', QueueAddInput)
  async add(@Ws() ws: Workspace, @Body(zod(QueueAddInput)) input: z.output<typeof QueueAddInput>) {
    await this.entitlements.assertRoom(ws.business, ws.access, 'bookings');
    const e = await this.queue.add(ws.business, input, actorOf(ws));
    return { id: e.id, number: e.number, token: this.links.create(ws.businessId, e.id, 'queue') };
  }

  @Post('queue/:id') @Can('appointments.write', 'appointments.own') @HttpCode(204) @Doc('Start, assign, pause, resume, remove or move to the front', QueueActionInput)
  act(@Ws() ws: Workspace, @Param('id', IdPipe) id: string, @Body(zod(QueueActionInput)) input: z.output<typeof QueueActionInput>) {
    if (input.action === 'first' && !ws.permissions.includes('queue.prioritize')) throw new AppError(403, 'FORBIDDEN');
    if (ws.permissions.includes('appointments.write')) return this.queue.act(ws.business, id, input, actorOf(ws));
    if (input.action !== 'start' || !ws.staffId) throw new AppError(403, 'FORBIDDEN');
    return this.queue.act(ws.business, id, input, actorOf(ws), ws.staffId);
  }
}

@ApiTags('Public booking')
@Public()
@Controller('public/queue/:token')
export class PublicQueueController {
  constructor(
    private readonly db: Db,
    private readonly live: Live,
    private readonly links: BookingLinks,
    private readonly queue: QueueService,
  ) {}

  private ids(token: string) {
    const ids = this.links.verify(token, 'queue');
    if (!ids) throw notFound('queue');
    return { businessId: ids.businessId, entryId: ids.appointmentId };
  }

  @Get() @Doc('A customer follows their place in the queue from a private link')
  async show(@Param('token') token: string) {
    const { businessId, entryId } = this.ids(token);
    const b = await this.db.business.findUniqueOrThrow({ where: { id: businessId } });
    const board = await this.db.tenant(businessId, (tx) => this.queue.board(tx, b));
    const e = board.find((x) => x.id === entryId);
    if (!e) throw notFound('queue');
    // Only this customer's own entry. Other people appear as a count.
    return { salon: { name: b.name, phone: b.phone, timezone: b.timezone }, number: e.number, status: e.status, ahead: e.ahead, estimatedStart: e.estimatedStart, services: e.services.map(({ name, nameUr }) => ({ name, nameUr })) };
  }

  @Sse('live') @Doc('Signals that the queue changed')
  stream(@Param('token') token: string): Observable<MessageEvent> {
    return this.live.stream(this.ids(token).businessId);
  }
}
