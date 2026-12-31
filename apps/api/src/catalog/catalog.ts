import { Body, Controller, Delete, Get, HttpCode, Param, Post, Put, UseGuards } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import type { z } from 'zod';
import { CategoryInput, LeaveInput, ScheduleInput, ServiceInput, StaffInput } from '@salon/contracts';
import { Db, type Tx } from '../common/db';
import { AppError, notFound } from '../common/errors';
import { WorkspaceGuard } from '../common/guards';
import { Can, Doc, During, IdPipe, Ws, zod, type Workspace } from '../common/http';
import { audit, Clock } from '../common/support';
import { Entitlements } from '../tenancy/entitlements';

type ServiceIn = z.output<typeof ServiceInput>;
type StaffIn = z.output<typeof StaffInput>;

@ApiTags('Services')
@Controller('w/:businessId')
@UseGuards(WorkspaceGuard)
export class CatalogController {
  constructor(private readonly db: Db) {}

  @Get('services') @Can() @During('setup') @Doc('Categories and services')
  list(@Ws() ws: Workspace) {
    const where = { businessId: ws.businessId };
    return this.db.tenant(ws.businessId, async (tx) => {
      const services = await tx.service.findMany({ where, include: { staff: { select: { staffId: true } } }, orderBy: { name: 'asc' } });
      return {
        categories: await tx.serviceCategory.findMany({ where, orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }] }),
        services: services.map(({ staff, ...s }) => ({ ...s, staffIds: staff.map((x) => x.staffId) })),
      };
    });
  }

  @Post('categories') @Can('catalog.write') @During('setup') @Doc('Add a category', CategoryInput)
  addCategory(@Ws() ws: Workspace, @Body(zod(CategoryInput)) input: z.output<typeof CategoryInput>) {
    return this.db.tenant(ws.businessId, (tx) => tx.serviceCategory.create({ data: { ...input, businessId: ws.businessId } }));
  }

  @Post('services') @Can('catalog.write') @During('setup') @Doc('Add a service', ServiceInput)
  create(@Ws() ws: Workspace, @Body(zod(ServiceInput)) { staffIds, ...input }: ServiceIn) {
    return this.db.tenant(ws.businessId, async (tx) => {
      const s = await tx.service.create({ data: { ...input, businessId: ws.businessId, currency: ws.business.currency } });
      await this.assign(tx, ws.businessId, s.id, staffIds);
      return s;
    });
  }

  @Put('services/:id') @Can('catalog.write') @During('setup') @Doc('Update a service', ServiceInput)
  update(@Ws() ws: Workspace, @Param('id', IdPipe) id: string, @Body(zod(ServiceInput)) { staffIds, ...input }: ServiceIn) {
    return this.db.tenant(ws.businessId, async (tx) => {
      const before = await tx.service.findFirst({ where: { id, businessId: ws.businessId } });
      if (!before) throw notFound('service');
      const s = await tx.service.update({ where: { id }, data: input });
      await this.assign(tx, ws.businessId, id, staffIds);
      if (before.priceMinor !== s.priceMinor) {
        await audit(tx, ws, { action: 'service.price_changed', resource: 'service', resourceId: id, before: { priceMinor: before.priceMinor }, after: { priceMinor: s.priceMinor } });
      }
      return s;
    });
  }

  private async assign(tx: Tx, businessId: string, serviceId: string, staffIds?: string[]) {
    if (!staffIds) return;
    await tx.staffService.deleteMany({ where: { businessId, serviceId } });
    await tx.staffService.createMany({ data: [...new Set(staffIds)].map((staffId) => ({ businessId, serviceId, staffId })) });
  }
}

@ApiTags('Staff')
@Controller('w/:businessId/staff')
@UseGuards(WorkspaceGuard)
export class StaffController {
  constructor(
    private readonly db: Db,
    private readonly clock: Clock,
    private readonly entitlements: Entitlements,
  ) {}

  @Get() @Can('staff.write', 'appointments.read') @During('setup') @Doc('Staff with assigned services and weekly schedule')
  list(@Ws() ws: Workspace) {
    return this.db.tenant(ws.businessId, async (tx) => {
      const rows = await tx.staffProfile.findMany({
        where: { businessId: ws.businessId },
        include: {
          services: { select: { serviceId: true } },
          shifts: true,
          breaks: true,
          leaves: { where: { endsAt: { gt: this.clock.now() } }, orderBy: { startsAt: 'asc' } },
        },
        orderBy: { createdAt: 'asc' },
      });
      return rows.map(({ services, ...s }) => ({ ...s, serviceIds: services.map((x) => x.serviceId) }));
    });
  }

  @Post() @Can('staff.write') @During('setup') @Doc('Add a staff member. Shifts start as the opening hours', StaffInput)
  async create(@Ws() ws: Workspace, @Body(zod(StaffInput)) { serviceIds, ...input }: StaffIn) {
    const { businessId } = ws;
    if (input.active) await this.entitlements.assertRoom(ws.business, ws.access, 'staff');
    return this.db.tenant(businessId, async (tx) => {
      const branch = await tx.branch.findFirstOrThrow({ where: { businessId }, orderBy: { createdAt: 'asc' }, include: { hours: true } });
      const s = await tx.staffProfile.create({ data: { ...input, businessId, branchId: branch.id } });
      await tx.staffShift.createMany({
        data: branch.hours.map(({ weekday, startMin, endMin }) => ({ businessId, staffId: s.id, weekday, startMin, endMin })),
      });
      await this.assign(tx, businessId, s.id, serviceIds);
      return s;
    });
  }

  @Put(':id') @Can('staff.write') @During('setup') @Doc('Update a staff member', StaffInput)
  async update(@Ws() ws: Workspace, @Param('id', IdPipe) id: string, @Body(zod(StaffInput)) { serviceIds, ...input }: StaffIn) {
    const returning = input.active && (await this.db.tenant(ws.businessId, (tx) => tx.staffProfile.count({ where: { id, businessId: ws.businessId, active: false } })));
    if (returning) await this.entitlements.assertRoom(ws.business, ws.access, 'staff');
    return this.db.tenant(ws.businessId, async (tx) => {
      const before = await this.find(tx, ws.businessId, id);
      if (before.active && !input.active) {
        const upcoming = await tx.appointmentService.count({
          where: { businessId: ws.businessId, staffId: id, active: true, endsAt: { gt: this.clock.now() } },
        });
        if (upcoming) throw new AppError(409, 'STAFF_HAS_BOOKINGS', { upcoming });
      }
      const s = await tx.staffProfile.update({ where: { id }, data: input });
      await this.assign(tx, ws.businessId, id, serviceIds);
      return s;
    });
  }

  @Put(':id/schedule') @Can('staff.write') @During('setup') @HttpCode(204) @Doc('Replace weekly shifts and breaks', ScheduleInput)
  async schedule(@Ws() ws: Workspace, @Param('id', IdPipe) staffId: string, @Body(zod(ScheduleInput)) input: z.output<typeof ScheduleInput>) {
    const where = { businessId: ws.businessId, staffId };
    await this.db.tenant(ws.businessId, async (tx) => {
      await this.find(tx, ws.businessId, staffId);
      await tx.staffShift.deleteMany({ where });
      await tx.staffBreak.deleteMany({ where });
      await tx.staffShift.createMany({ data: input.shifts.map((s) => ({ ...s, ...where })) });
      await tx.staffBreak.createMany({ data: input.breaks.map((s) => ({ ...s, ...where })) });
    });
  }

  @Post(':id/leave') @Can('staff.write') @During('setup') @Doc('Add time off', LeaveInput)
  leave(@Ws() ws: Workspace, @Param('id', IdPipe) staffId: string, @Body(zod(LeaveInput)) input: z.output<typeof LeaveInput>) {
    return this.db.tenant(ws.businessId, async (tx) => {
      await this.find(tx, ws.businessId, staffId);
      const clash = await tx.appointmentService.count({
        where: { businessId: ws.businessId, staffId, active: true, startsAt: { lt: input.endsAt }, endsAt: { gt: input.startsAt } },
      });
      if (clash) throw new AppError(409, 'STAFF_HAS_BOOKINGS', { upcoming: clash });
      return tx.staffLeave.create({ data: { ...input, businessId: ws.businessId, staffId } });
    });
  }

  @Delete(':id/leave/:leaveId') @Can('staff.write') @During('setup') @HttpCode(204) @Doc('Remove time off')
  async removeLeave(@Ws() ws: Workspace, @Param('id', IdPipe) staffId: string, @Param('leaveId', IdPipe) id: string) {
    await this.db.tenant(ws.businessId, (tx) => tx.staffLeave.deleteMany({ where: { id, staffId, businessId: ws.businessId } }));
  }

  private async find(tx: Tx, businessId: string, id: string) {
    const s = await tx.staffProfile.findFirst({ where: { id, businessId } });
    if (!s) throw notFound('staff');
    return s;
  }

  private async assign(tx: Tx, businessId: string, staffId: string, serviceIds?: string[]) {
    if (!serviceIds) return;
    await tx.staffService.deleteMany({ where: { businessId, staffId } });
    await tx.staffService.createMany({ data: [...new Set(serviceIds)].map((serviceId) => ({ businessId, serviceId, staffId })) });
  }
}
