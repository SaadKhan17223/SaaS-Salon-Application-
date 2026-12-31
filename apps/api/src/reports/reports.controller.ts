import { Controller, Get, Header, Query, Res, UseGuards } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import type { Response } from 'express';
import type { z } from 'zod';
import { currencyExponent, DateRangeQuery, ReportExportQuery } from '@salon/contracts';
import { Db } from '../common/db';
import { WorkspaceGuard } from '../common/guards';
import { Can, Doc, Ws, zod, type Workspace } from '../common/http';
import { audit } from '../common/support';
import { dayRange } from '../common/time';
import { toCsv } from './csv';

@ApiTags('Reports')
@Controller('w/:businessId/reports')
@UseGuards(WorkspaceGuard)
@Can('reports.read')
export class ReportsController {
  constructor(private readonly db: Db) {}

  @Get() @Doc('Money received, sales by service and person, visits and customers')
  show(@Ws() ws: Workspace, @Query(zod(DateRangeQuery)) q: z.output<typeof DateRangeQuery>) {
    const id = ws.businessId;
    const zone = ws.business.timezone;
    const { gte, lt } = dayRange(zone, q.from, q.to);
    return this.db.tenant(id, async (tx) => {
      const days = await tx.$queryRaw<{ date: string; netMinor: number }[]>`
        SELECT to_char(at AT TIME ZONE ${zone}, 'YYYY-MM-DD') AS date, sum(amount)::int AS "netMinor" FROM (
          SELECT created_at AS at, amount_minor AS amount FROM salon_payments WHERE business_id = ${id}::uuid AND created_at >= ${gte} AND created_at < ${lt}
          UNION ALL SELECT created_at, -amount_minor FROM refunds WHERE business_id = ${id}::uuid AND created_at >= ${gte} AND created_at < ${lt}
        ) x GROUP BY 1 ORDER BY 1`;
      const methods = await tx.$queryRaw<{ method: string; netMinor: number }[]>`
        SELECT method, sum(amount)::int AS "netMinor" FROM (
          SELECT method::text, amount_minor AS amount FROM salon_payments WHERE business_id = ${id}::uuid AND created_at >= ${gte} AND created_at < ${lt}
          UNION ALL SELECT p.method::text, -r.amount_minor FROM refunds r JOIN salon_payments p ON p.id = r.payment_id WHERE r.business_id = ${id}::uuid AND r.created_at >= ${gte} AND r.created_at < ${lt}
        ) x GROUP BY 1 ORDER BY 2 DESC`;
      // Sales: finished services at the price after discount, whether or not they are paid yet.
      const sales = await tx.$queryRaw<{ service: string; staffId: string; staff: string; count: number; salesMinor: number }[]>`
        SELECT s.service_name AS service, s.staff_id::text AS "staffId", p.name AS staff, count(*)::int AS count,
               sum(s.price_minor - CASE WHEN a.price_minor = 0 THEN 0 ELSE round(a.discount_minor::numeric * s.price_minor / a.price_minor) END)::int AS "salesMinor"
        FROM appointment_services s JOIN appointments a ON a.id = s.appointment_id JOIN staff_profiles p ON p.id = s.staff_id
        WHERE s.business_id = ${id}::uuid AND a.status = 'COMPLETED' AND a.starts_at >= ${gte} AND a.starts_at < ${lt}
        GROUP BY 1, 2, 3`;
      const startsAt = { gte, lt };
      const statuses = await tx.appointment.groupBy({ by: ['status'], where: { businessId: id, startsAt }, _count: true });
      const [visitors] = await tx.$queryRaw<{ total: number; returning: number }[]>`
        SELECT count(*)::int AS total, count(*) FILTER (WHERE EXISTS (
          SELECT 1 FROM appointments b WHERE b.business_id = ${id}::uuid AND b.customer_id = v.customer_id AND b.status = 'COMPLETED' AND b.starts_at < ${gte}
        ))::int AS returning
        FROM (SELECT DISTINCT customer_id FROM appointments WHERE business_id = ${id}::uuid AND status = 'COMPLETED' AND starts_at >= ${gte} AND starts_at < ${lt}) v`;
      const commission = await tx.commissionEntry.aggregate({ where: { businessId: id, createdAt: { gte, lt } }, _sum: { amountMinor: true } });
      const group = <K extends 'service' | 'staff'>(k: K) =>
        [...sales.reduce((m, s) => {
          const key = k === 'staff' ? s.staffId : s.service;
          const was = m.get(key) ?? { name: s[k], count: 0, salesMinor: 0 };
          return m.set(key, { ...was, count: was.count + s.count, salesMinor: was.salesMinor + s.salesMinor });
        }, new Map<string, { name: string; count: number; salesMinor: number }>()).values()].sort((a, b) => b.salesMinor - a.salesMinor);
      return {
        currency: ws.business.currency,
        receivedMinor: days.reduce((n, d) => n + d.netMinor, 0),
        salesMinor: sales.reduce((n, s) => n + s.salesMinor, 0),
        commissionMinor: commission._sum.amountMinor ?? 0,
        days,
        methods,
        services: group('service'),
        staff: group('staff'),
        statuses: Object.fromEntries(statuses.map((s) => [s.status, s._count])),
        customers: { total: visitors?.total ?? 0, returning: visitors?.returning ?? 0 },
      };
    });
  }

  @Get('export') @Header('content-type', 'text/csv; charset=utf-8') @Doc('Download as CSV')
  async export(@Ws() ws: Workspace, @Query(zod(ReportExportQuery)) q: z.output<typeof ReportExportQuery>, @Res({ passthrough: true }) res: Response) {
    const businessId = ws.businessId;
    const range = dayRange(ws.business.timezone, q.from, q.to);
    const exp = currencyExponent(ws.business.currency);
    const money = (n: number) => (n / 10 ** exp).toFixed(exp);
    const at = (d: Date) => new Intl.DateTimeFormat('sv-SE', { timeZone: ws.business.timezone, dateStyle: 'short', timeStyle: 'short' }).format(d);
    const rows = await this.db.tenant(businessId, async (tx): Promise<(string | number)[][]> => {
      await audit(tx, ws, { action: 'report.exported', resource: 'report', resourceId: q.type, after: { from: q.from, to: q.to } });
      if (q.type === 'payments') {
        const payments = await tx.salonPayment.findMany({ where: { businessId, createdAt: range }, include: { appointment: { include: { customer: true } } }, orderBy: { createdAt: 'asc' } });
        const refunds = await tx.refund.findMany({ where: { businessId, createdAt: range }, include: { payment: { include: { appointment: { include: { customer: true } } } } }, orderBy: { createdAt: 'asc' } });
        return [
          ['Date', 'Type', 'Booking', 'Customer', 'Method', 'Amount', 'Currency', 'Reference or reason', 'Recorded by'],
          ...payments.map((p) => [at(p.createdAt), 'Payment', p.appointment.reference, p.appointment.customer.name, p.method, money(p.amountMinor), p.currency, p.reference ?? '', p.actorName]),
          ...refunds.map((r) => [at(r.createdAt), 'Refund', r.payment.appointment.reference, r.payment.appointment.customer.name, r.payment.method, money(-r.amountMinor), r.payment.currency, r.reason, r.actorName]),
        ];
      }
      if (q.type === 'appointments') {
        const list = await tx.appointment.findMany({ where: { businessId, startsAt: range }, include: { customer: true, services: { orderBy: { position: 'asc' }, include: { staff: true } } }, orderBy: { startsAt: 'asc' } });
        return [
          ['Start', 'Booking', 'Customer', 'Service', 'Staff', 'Price', 'Currency', 'Status', 'Source'],
          ...list.flatMap((a) => a.services.map((s) => [at(s.startsAt), a.reference, a.customer.name, s.serviceName, s.staff.name, money(s.priceMinor), a.currency, a.status, a.source])),
        ];
      }
      const list = await tx.commissionEntry.findMany({ where: { businessId, createdAt: range }, include: { staff: true, service: { include: { appointment: true } } }, orderBy: { createdAt: 'asc' } });
      return [
        ['Date', 'Staff', 'Type', 'Booking', 'Service', 'Amount', 'Currency', 'Reason'],
        ...list.map((c) => [at(c.createdAt), c.staff.name, c.type, c.service?.appointment.reference ?? '', c.service?.serviceName ?? '', money(c.amountMinor), c.currency, c.reason ?? '']),
      ];
    });
    res.setHeader('content-disposition', `attachment; filename="${ws.business.slug}-${q.type}-${q.from}-${q.to}.csv"`);
    return toCsv(rows);
  }
}
