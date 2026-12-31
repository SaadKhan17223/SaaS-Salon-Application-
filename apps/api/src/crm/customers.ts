import { Body, Controller, Get, HttpCode, Param, Post, Put, Query, UseGuards } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { z } from 'zod';
import { ConsentInput, CustomerInput, NoteInput, normalizePhone } from '@salon/contracts';
import { Db, type Tx } from '../common/db';
import { AppError, notFound } from '../common/errors';
import { WorkspaceGuard } from '../common/guards';
import { Can, Doc, IdPipe, Ws, zod, type Workspace } from '../common/http';

const PAGE = 30;
const SearchQuery = z.object({ q: z.string().trim().max(80).default(''), page: z.coerce.number().int().min(1).max(1000).default(1) });
type In = z.output<typeof CustomerInput>;

@ApiTags('Customers')
@Controller('w/:businessId/customers')
@UseGuards(WorkspaceGuard)
export class CustomersController {
  constructor(private readonly db: Db) {}

  @Get() @Can('customers.read') @Doc('Search by name or phone')
  search(@Ws() ws: Workspace, @Query(zod(SearchQuery)) { q, page }: z.output<typeof SearchQuery>) {
    // "0300 1234567" and "+92 300 1234567" must both find the stored +923001234567.
    const digits = q.replace(/\D/g, '').replace(/^0+/, '');
    const where = {
      businessId: ws.businessId,
      ...(q
        ? { OR: [{ name: { contains: q, mode: 'insensitive' as const } }, ...(digits.length >= 3 ? [{ phone: { contains: digits } }] : [])] }
        : {}),
    };
    return this.db.tenant(ws.businessId, async (tx) => ({
      total: await tx.customer.count({ where }),
      pageSize: PAGE,
      items: await tx.customer.findMany({ where, orderBy: [{ name: 'asc' }, { id: 'asc' }], skip: (page - 1) * PAGE, take: PAGE }),
    }));
  }

  @Get(':id') @Can('customers.read') @Doc('Profile, notes, consent, visit history and summary')
  async show(@Ws() ws: Workspace, @Param('id', IdPipe) id: string) {
    const where = { businessId: ws.businessId, customerId: id };
    return this.db.tenant(ws.businessId, async (tx) => {
      const customer = await this.find(tx, ws, id);
      const appointments = await tx.appointment.findMany({
        where,
        include: { services: { orderBy: { position: 'asc' }, include: { staff: { select: { id: true, name: true } } } } },
        omit: { idempotencyKey: true, idempotencyHash: true },
        orderBy: { startsAt: 'desc' },
        take: 50,
      });
      const done = { ...where, status: 'COMPLETED' as const };
      const totals = await tx.appointment.aggregate({ where: done, _count: true, _sum: { priceMinor: true }, _max: { startsAt: true } });
      const [top] = await tx.appointmentService.groupBy({ by: ['staffId'], where: { businessId: ws.businessId, appointment: done }, _count: true, orderBy: { _count: { staffId: 'desc' } }, take: 1 });
      const preferred = top && (await tx.staffProfile.findUnique({ where: { id: top.staffId }, select: { name: true } }));
      const consents = await tx.customerConsent.findMany({ where, orderBy: { createdAt: 'desc' }, distinct: ['channel'] });
      return {
        customer,
        summary: {
          visits: totals._count,
          valueMinor: totals._sum.priceMinor ?? 0,
          lastVisitAt: totals._max.startsAt,
          noShows: await tx.appointment.count({ where: { ...where, status: 'NO_SHOW' } }),
          preferredStaff: preferred?.name ?? null,
        },
        notes: await tx.customerNote.findMany({ where, orderBy: { createdAt: 'desc' } }),
        consents: Object.fromEntries(consents.map((c) => [c.channel, c.granted])),
        appointments,
      };
    });
  }

  @Post() @Can('customers.write') @Doc('Add a customer. Returns 409 DUPLICATE_CUSTOMER with matches first', CustomerInput)
  create(@Ws() ws: Workspace, @Body(zod(CustomerInput)) input: In) {
    const { allowDuplicate, ...data } = this.normalize(ws, input);
    return this.db.tenant(ws.businessId, async (tx) => {
      if (!allowDuplicate) await this.warnDuplicate(tx, ws, data);
      return tx.customer.create({ data: { ...data, businessId: ws.businessId } });
    });
  }

  @Put(':id') @Can('customers.write') @Doc('Update contact details', CustomerInput)
  update(@Ws() ws: Workspace, @Param('id', IdPipe) id: string, @Body(zod(CustomerInput)) input: In) {
    const { allowDuplicate, ...data } = this.normalize(ws, input);
    return this.db.tenant(ws.businessId, async (tx) => {
      await this.find(tx, ws, id);
      if (!allowDuplicate) await this.warnDuplicate(tx, ws, data, id);
      return tx.customer.update({ where: { id }, data });
    });
  }

  @Post(':id/notes') @Can('customers.write') @Doc('Add a note', NoteInput)
  note(@Ws() ws: Workspace, @Param('id', IdPipe) customerId: string, @Body(zod(NoteInput)) { body }: z.output<typeof NoteInput>) {
    return this.db.tenant(ws.businessId, async (tx) => {
      await this.find(tx, ws, customerId);
      return tx.customerNote.create({ data: { businessId: ws.businessId, customerId, body, authorId: ws.user.id, authorName: ws.user.name } });
    });
  }

  @Post(':id/consent') @Can('customers.write') @HttpCode(204) @Doc('Record contact consent for a channel', ConsentInput)
  async consent(@Ws() ws: Workspace, @Param('id', IdPipe) customerId: string, @Body(zod(ConsentInput)) input: z.output<typeof ConsentInput>) {
    await this.db.tenant(ws.businessId, async (tx) => {
      await this.find(tx, ws, customerId);
      await tx.customerConsent.create({ data: { ...input, businessId: ws.businessId, customerId, source: `staff:${ws.user.id}` } });
    });
  }

  private normalize(ws: Workspace, input: In) {
    if (!input.phone) return { ...input, phone: null };
    const phone = normalizePhone(input.phone, ws.business.country);
    if (!phone) throw new AppError(400, 'PHONE_INVALID');
    return { ...input, phone };
  }

  private async warnDuplicate(tx: Tx, ws: Workspace, c: { phone: string | null; email?: string | null }, exceptId?: string) {
    const same = [...(c.phone ? [{ phone: c.phone }] : []), ...(c.email ? [{ email: c.email }] : [])];
    if (!same.length) return;
    const matches = await tx.customer.findMany({
      where: { businessId: ws.businessId, OR: same, id: { not: exceptId } },
      select: { id: true, name: true, phone: true },
      take: 5,
    });
    if (matches.length) throw new AppError(409, 'DUPLICATE_CUSTOMER', { matches });
  }

  private async find(tx: Tx, ws: Workspace, id: string) {
    const c = await tx.customer.findFirst({ where: { id, businessId: ws.businessId } });
    if (!c) throw notFound('customer');
    return c;
  }
}
