import { timingSafeEqual } from 'node:crypto';
import { Body, CanActivate, Controller, createParamDecorator, ExecutionContext, Get, HttpCode, Injectable, Post, Req, Res, SetMetadata, UseGuards } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { hash, verify } from '@node-rs/argon2';
import type { Request, Response } from 'express';
import type { z } from 'zod';
import { adminCan, AdminLoginInput, AdminSetupInput, type AdminPower, type AdminRole } from '@salon/contracts';
import type { Prisma } from '@salon/database';
import { Db, type Tx } from '../common/db';
import { AppError } from '../common/errors';
import { Doc, Public, zod } from '../common/http';
import { Clock, randomToken, sha256 } from '../common/support';
import { matchStep, newSecret, seal, unseal } from './totp';

const COOKIE = 'salon_admin';
const HOURS = 8;
const ARGON = { memoryCost: 19456, timeCost: 2, parallelism: 1 };

export interface CurrentAdmin { id: string; name: string; email: string; role: AdminRole; sessionId: string; requestId: string }
declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace Express {
    interface Request { admin?: CurrentAdmin }
  }
}
/** What the route needs. A route without it is refused. */
export const Power = (p: AdminPower) => SetMetadata('power', p);
export const Admin = createParamDecorator((_: unknown, ctx: ExecutionContext) => ctx.switchToHttp().getRequest<Request>().admin);

/** A separate world from salon accounts: own table, own cookie, own sessions, always two factors. */
@Injectable()
export class AdminGuard implements CanActivate {
  constructor(private readonly reflector: Reflector, private readonly db: Db, private readonly clock: Clock) {}
  async canActivate(ctx: ExecutionContext): Promise<boolean> {
    const req = ctx.switchToHttp().getRequest<Request>();
    const bearer = req.headers['x-client'] === 'test' ? /^Bearer (.+)$/.exec(req.headers.authorization ?? '')?.[1] : undefined;
    const token = bearer ?? (req.cookies?.[COOKIE] as string | undefined);
    if (!token) throw new AppError(401, 'UNAUTHENTICATED');
    if (!bearer && !['GET', 'HEAD'].includes(req.method) && !req.headers['x-requested-with']) throw new AppError(403, 'CSRF');
    const s = await this.db.adminSession.findUnique({ where: { tokenHash: sha256(token) }, include: { admin: true } });
    if (!s || s.revokedAt || s.expiresAt <= this.clock.now() || !s.admin.active) throw new AppError(401, 'UNAUTHENTICATED');
    const power = this.reflector.getAllAndOverride<AdminPower | undefined>('power', [ctx.getHandler(), ctx.getClass()]);
    if (!power || !adminCan(s.admin.role, power)) throw new AppError(403, 'FORBIDDEN');
    const { id, name, email, role } = s.admin;
    req.admin = { id, name, email, role, sessionId: s.id, requestId: req.requestId };
    return true;
  }
}

export async function adminAudit(tx: Tx, a: Pick<CurrentAdmin, 'id' | 'requestId'>, e: { action: string; resource: string; resourceId?: string; businessId?: string; reason?: string; before?: unknown; after?: unknown }) {
  await tx.auditLog.create({
    data: { ...e, before: e.before as Prisma.InputJsonValue | undefined, after: e.after as Prisma.InputJsonValue | undefined, actorId: a.id, requestId: a.requestId, channel: 'admin' },
  });
}

@Injectable()
export class AdminAccounts {
  private readonly decoy = hash('no such admin', ARGON);
  constructor(private readonly db: Db, private readonly clock: Clock) {}

  /** Returns what an authenticator app needs. It is shown once and never again. */
  async create(tx: Tx, input: { name: string; email: string; password: string; role: AdminRole }) {
    if (await tx.platformAdmin.findUnique({ where: { email: input.email } })) throw new AppError(409, 'EMAIL_TAKEN');
    const { password, ...rest } = input;
    const secret = newSecret();
    const admin = await tx.platformAdmin.create({ data: { ...rest, passwordHash: await hash(password, ARGON), totpSecret: seal(secret) } });
    return { admin, secret, uri: `otpauth://totp/${encodeURIComponent(`Salon Admin:${input.email}`)}?secret=${secret}&issuer=${encodeURIComponent('Salon Admin')}` };
  }

  async login(input: z.output<typeof AdminLoginInput>) {
    const admin = await this.db.platformAdmin.findUnique({ where: { email: input.email } });
    const good = await verify(admin?.passwordHash ?? (await this.decoy), input.password);
    const now = this.clock.now();
    const step = admin && good ? matchStep(unseal(admin.totpSecret), input.code, now) : null;
    // One message for a wrong email, password or code.
    if (!admin || !admin.active || step === null) throw new AppError(401, 'BAD_CREDENTIALS');
    // Each code works once, even for someone who watched it being typed.
    const fresh = await this.db.platformAdmin.updateMany({ where: { id: admin.id, totpLastStep: { lt: step } }, data: { totpLastStep: step } });
    if (!fresh.count) throw new AppError(401, 'BAD_CREDENTIALS');
    const token = randomToken();
    const expiresAt = new Date(now.getTime() + HOURS * 3_600_000);
    await this.db.adminSession.create({ data: { adminId: admin.id, tokenHash: sha256(token), expiresAt, createdAt: now } });
    return { token, expiresAt };
  }
}

const strict = Throttle({ default: { limit: 5, ttl: 60_000 } });

@ApiTags('Platform admin')
@Controller('admin/auth')
export class AdminAuthController {
  constructor(private readonly db: Db, private readonly clock: Clock, private readonly accounts: AdminAccounts) {}

  @Public() @strict @Post('setup') @Doc('Create the first administrator, once, with the setup token', AdminSetupInput)
  async setup(@Body(zod(AdminSetupInput)) { token, ...input }: z.output<typeof AdminSetupInput>, @Req() req: Request) {
    const expected = process.env.ADMIN_SETUP_TOKEN ?? '';
    if (expected.length < 24 || !timingSafeEqual(Buffer.from(sha256(token)), Buffer.from(sha256(expected)))) throw new AppError(403, 'SETUP_CLOSED');
    return this.db.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended('admin-setup', 0))`;
      if (await tx.platformAdmin.count()) throw new AppError(403, 'SETUP_CLOSED');
      const { admin, secret, uri } = await this.accounts.create(tx, { ...input, role: 'SUPER_ADMIN' });
      await adminAudit(tx, { id: admin.id, requestId: req.requestId }, { action: 'admin.first_created', resource: 'admin', resourceId: admin.id });
      return { secret, uri };
    });
  }

  @Public() @strict @Post('login') @HttpCode(200) @Doc('Password and authenticator code together', AdminLoginInput)
  async login(@Body(zod(AdminLoginInput)) input: z.output<typeof AdminLoginInput>, @Req() req: Request, @Res({ passthrough: true }) res: Response) {
    const { token, expiresAt } = await this.accounts.login(input);
    if (req.headers['x-client'] === 'test' && process.env.NODE_ENV !== 'production') return { token, expiresAt };
    res.cookie(COOKIE, token, { httpOnly: true, sameSite: 'strict', secure: process.env.NODE_ENV === 'production', expires: expiresAt, path: '/api/v1/admin' });
    return { expiresAt };
  }

  @Public() @UseGuards(AdminGuard) @Power('read') @Post('logout') @HttpCode(204) @Doc('Sign out')
  async logout(@Admin() a: CurrentAdmin, @Res({ passthrough: true }) res: Response) {
    await this.db.adminSession.update({ where: { id: a.sessionId }, data: { revokedAt: this.clock.now() } });
    res.clearCookie(COOKIE, { path: '/api/v1/admin' });
  }

  @Public() @UseGuards(AdminGuard) @Power('read') @Get('me') @Doc('Current administrator')
  me(@Admin() { id, name, email, role }: CurrentAdmin) {
    return { id, name, email, role };
  }
}
