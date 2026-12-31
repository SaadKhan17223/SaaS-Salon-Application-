import { CanActivate, ExecutionContext, Injectable } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { Request } from 'express';
import { z } from 'zod';
import { permissionsFor, type Permission } from '@salon/contracts';
import { Entitlements } from '../tenancy/entitlements';
import { Db } from './db';
import { AppError, notFound } from './errors';
import type { AccessLevel } from './http';
import { Clock, sha256 } from './support';

export const SESSION_COOKIE = 'salon_session';

@Injectable()
export class AuthGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly db: Db,
    private readonly clock: Clock,
  ) {}

  async canActivate(ctx: ExecutionContext): Promise<boolean> {
    const req = ctx.switchToHttp().getRequest<Request>();
    const isPublic = this.reflector.getAllAndOverride<boolean>('public', [ctx.getHandler(), ctx.getClass()]);
    if (isPublic) return true;

    const bearer = /^Bearer (.+)$/.exec(req.headers.authorization ?? '')?.[1];
    const cookie = req.cookies?.[SESSION_COOKIE] as string | undefined;
    const token = bearer ?? cookie;
    if (!token) throw new AppError(401, 'UNAUTHENTICATED');
    // Another site can make a browser send our cookie, but cannot add this header without CORS approval.
    if (!bearer && !['GET', 'HEAD'].includes(req.method) && !req.headers['x-requested-with']) throw new AppError(403, 'CSRF');

    const now = this.clock.now();
    const session = await this.db.session.findUnique({ where: { tokenHash: sha256(token) }, include: { user: true } });
    if (!session || session.revokedAt || session.expiresAt <= now) throw new AppError(401, 'UNAUTHENTICATED');
    if (now.getTime() - session.lastSeenAt.getTime() > 5 * 60_000) {
      await this.db.session.update({ where: { id: session.id }, data: { lastSeenAt: now } });
    }
    const { id, email, name, locale, phone, emailVerifiedAt } = session.user;
    req.user = { id, email, name, locale, phone, emailVerifiedAt, sessionId: session.id };
    return true;
  }
}

/** Resolves /w/:businessId from the caller's own membership, then checks permission and entitlement. */
@Injectable()
export class WorkspaceGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly db: Db,
    private readonly entitlements: Entitlements,
  ) {}

  async canActivate(ctx: ExecutionContext): Promise<boolean> {
    const req = ctx.switchToHttp().getRequest<Request>();
    const businessId = z.uuid().safeParse(req.params.businessId).data;
    if (!businessId || !req.user) throw notFound('workspace');

    const m = await this.db.membership.findUnique({
      where: { businessId_userId: { businessId, userId: req.user.id } },
      include: { business: true, staff: { select: { id: true } } },
    });
    // Same answer for "does not exist" and "not yours".
    if (!m || !m.active) throw notFound('workspace');

    const permissions = permissionsFor(m.role, m.permissions);
    const needed = this.reflector.getAllAndOverride<Permission[] | undefined>('can', [ctx.getHandler(), ctx.getClass()]);
    if (!needed || (needed.length > 0 && !needed.some((p) => permissions.includes(p)))) throw new AppError(403, 'FORBIDDEN');

    const access = await this.entitlements.access(m.business);
    const level = this.reflector.getAllAndOverride<AccessLevel | undefined>('during', [ctx.getHandler(), ctx.getClass()]) ?? 'operate';
    this.entitlements.assert(access, level);

    req.workspace = {
      businessId,
      business: m.business,
      role: m.role,
      permissions,
      staffId: m.staff?.id ?? null,
      access,
      user: req.user,
      requestId: req.requestId,
    };
    return true;
  }
}
