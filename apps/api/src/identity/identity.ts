import { randomInt } from 'node:crypto';
import { Body, Controller, Delete, Get, HttpCode, Injectable, Param, Patch, Post, Req, Res } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { hash, verify } from '@node-rs/argon2';
import type { Request, Response } from 'express';
import type { z } from 'zod';
import { ForgotPasswordInput, LoginInput, RegisterInput, ResetPasswordInput, UpdateMeInput, VerifyEmailInput } from '@salon/contracts';
import { Db } from '../common/db';
import { AppError, notFound } from '../common/errors';
import { SESSION_COOKIE } from '../common/guards';
import { CurrentUser, Doc, IdPipe, Public, zod, type AuthUser } from '../common/http';
import { Clock, Mailer, mailOnScreen, randomToken, sha256 } from '../common/support';
import { messages } from './mail-text';

const SESSION_DAYS = 30;
// @node-rs/argon2 defaults to Argon2id; parameters follow the OWASP password storage guidance.
const ARGON = { memoryCost: 19456, timeCost: 2, parallelism: 1 };
const MINUTE = 60_000;

@Injectable()
export class IdentityService {
  /** Compared against when the email is unknown, so both cases take the same time. */
  private readonly decoy = hash('no such account', ARGON);

  constructor(
    private readonly db: Db,
    private readonly clock: Clock,
    private readonly mailer: Mailer,
  ) {}

  private in(ms: number) {
    return new Date(this.clock.now().getTime() + ms);
  }

  async register(input: z.output<typeof RegisterInput>) {
    if (await this.db.user.findUnique({ where: { email: input.email } })) throw new AppError(409, 'EMAIL_TAKEN');
    const { password, ...rest } = input;
    const user = await this.db.user.create({ data: { ...rest, passwordHash: await hash(password, ARGON) } });
    await this.sendCode(user);
    return user;
  }

  async login(input: z.output<typeof LoginInput>) {
    const user = await this.db.user.findUnique({ where: { email: input.email } });
    const ok = await verify(user?.passwordHash ?? (await this.decoy), input.password);
    if (!user || !ok) throw new AppError(401, 'BAD_CREDENTIALS');
    return user;
  }

  async openSession(userId: string, req: Request) {
    const token = randomToken();
    const expiresAt = this.in(SESSION_DAYS * 24 * 60 * MINUTE);
    await this.db.session.create({
      data: { userId, tokenHash: sha256(token), expiresAt, ip: req.ip, userAgent: req.headers['user-agent']?.slice(0, 300) },
    });
    return { token, expiresAt };
  }

  /** Browsers get an HTTP-only cookie. Mobile clients send X-Client: mobile and store the token in secure storage. */
  async signIn(userId: string, req: Request, res: Response) {
    const { token, expiresAt } = await this.openSession(userId, req);
    if (req.headers['x-client'] === 'mobile') return { token, expiresAt };
    res.cookie(SESSION_COOKIE, token, {
      httpOnly: true,
      sameSite: 'lax',
      secure: process.env.NODE_ENV === 'production',
      expires: expiresAt,
      path: '/',
    });
    return { expiresAt };
  }

  async sendCode(user: { id: string; email: string; locale: string }) {
    await this.mailer.send({ to: user.email, ...messages(user.locale).verify(await this.newCode(user.id)) });
  }

  async newCode(userId: string): Promise<string> {
    const code = String(randomInt(1_000_000)).padStart(6, '0');
    await this.db.$transaction([
      this.db.userToken.deleteMany({ where: { userId, kind: 'EMAIL_VERIFY' } }),
      this.db.userToken.create({
        data: { userId, kind: 'EMAIL_VERIFY', tokenHash: sha256(`${userId}:${code}`), expiresAt: this.in(15 * MINUTE) },
      }),
    ]);
    return code;
  }

  async verifyEmail(user: AuthUser, code: string) {
    if (user.emailVerifiedAt) return;
    const now = this.clock.now();
    // Count the attempt first, in one statement, so parallel guesses cannot exceed the limit.
    const counted = await this.db.userToken.updateMany({
      where: { userId: user.id, kind: 'EMAIL_VERIFY', usedAt: null, expiresAt: { gt: now }, attempts: { lt: 5 } },
      data: { attempts: { increment: 1 } },
    });
    if (!counted.count) throw new AppError(400, 'CODE_EXPIRED');
    const used = await this.db.userToken.updateMany({
      where: { userId: user.id, kind: 'EMAIL_VERIFY', usedAt: null, tokenHash: sha256(`${user.id}:${code}`) },
      data: { usedAt: now },
    });
    if (!used.count) throw new AppError(400, 'CODE_WRONG');
    await this.db.user.update({ where: { id: user.id }, data: { emailVerifiedAt: now } });
  }

  /** Always succeeds from the caller's view, so it does not reveal which emails have accounts. */
  async forgot(email: string) {
    // Said to everyone alike, before looking anyone up.
    if (mailOnScreen()) throw new AppError(503, 'EMAIL_OFF');
    const user = await this.db.user.findUnique({ where: { email } });
    if (!user) return;
    const token = randomToken();
    await this.db.userToken.create({
      data: { userId: user.id, kind: 'PASSWORD_RESET', tokenHash: sha256(token), expiresAt: this.in(30 * MINUTE) },
    });
    await this.mailer.send({ to: user.email, ...messages(user.locale).reset(`${process.env.WEB_ORIGIN}/reset#${token}`) });
  }

  async reset(input: z.output<typeof ResetPasswordInput>) {
    const now = this.clock.now();
    const passwordHash = await hash(input.password, ARGON);
    await this.db.$transaction(async (tx) => {
      const where = { kind: 'PASSWORD_RESET' as const, tokenHash: sha256(input.token), usedAt: null, expiresAt: { gt: now } };
      const token = await tx.userToken.findFirst({ where });
      const used = await tx.userToken.updateMany({ where, data: { usedAt: now } });
      if (!token || !used.count) throw new AppError(400, 'LINK_EXPIRED');
      await tx.user.update({ where: { id: token.userId }, data: { passwordHash } });
      await tx.session.updateMany({ where: { userId: token.userId, revokedAt: null }, data: { revokedAt: now } });
    });
  }
}

const strict = Throttle({ default: { limit: 10, ttl: MINUTE } });

@ApiTags('Identity')
@Controller('auth')
export class IdentityController {
  constructor(
    private readonly identity: IdentityService,
    private readonly db: Db,
    private readonly clock: Clock,
  ) {}

  @Public() @strict @Post('register') @Doc('Create an account and sign in', RegisterInput)
  async register(@Body(zod(RegisterInput)) input: z.output<typeof RegisterInput>, @Req() req: Request, @Res({ passthrough: true }) res: Response) {
    const user = await this.identity.register(input);
    return this.identity.signIn(user.id, req, res);
  }

  @Public() @strict @Post('login') @HttpCode(200) @Doc('Sign in', LoginInput)
  async login(@Body(zod(LoginInput)) input: z.output<typeof LoginInput>, @Req() req: Request, @Res({ passthrough: true }) res: Response) {
    const user = await this.identity.login(input);
    return this.identity.signIn(user.id, req, res);
  }

  @Post('logout') @HttpCode(204) @Doc('Sign out of this device')
  async logout(@CurrentUser() user: AuthUser, @Res({ passthrough: true }) res: Response) {
    await this.db.session.update({ where: { id: user.sessionId }, data: { revokedAt: this.clock.now() } });
    res.clearCookie(SESSION_COOKIE, { path: '/' });
  }

  @strict @Post('verify-email') @HttpCode(204) @Doc('Confirm the emailed code', VerifyEmailInput)
  verify(@CurrentUser() user: AuthUser, @Body(zod(VerifyEmailInput)) input: z.output<typeof VerifyEmailInput>) {
    return this.identity.verifyEmail(user, input.code);
  }

  @Throttle({ default: { limit: 3, ttl: MINUTE } }) @Post('verify-email/resend') @HttpCode(204) @Doc('Send a new code')
  resend(@CurrentUser() user: AuthUser) {
    return this.identity.sendCode(user);
  }

  @strict @Post('verify-email/on-screen') @HttpCode(200) @Doc('Test sites without email only: a new code for the signed-in person')
  async onScreen(@CurrentUser() user: AuthUser) {
    if (!mailOnScreen() || user.emailVerifiedAt) throw notFound('code');
    return { code: await this.identity.newCode(user.id) };
  }

  @Public() @strict @Post('forgot-password') @HttpCode(204) @Doc('Email a reset link', ForgotPasswordInput)
  forgot(@Body(zod(ForgotPasswordInput)) input: z.output<typeof ForgotPasswordInput>) {
    return this.identity.forgot(input.email);
  }

  @Public() @strict @Post('reset-password') @HttpCode(204) @Doc('Set a new password and end all sessions', ResetPasswordInput)
  reset(@Body(zod(ResetPasswordInput)) input: z.output<typeof ResetPasswordInput>) {
    return this.identity.reset(input);
  }

  @Get('me') @Doc('Current user and the workspaces they belong to')
  async me(@CurrentUser() user: AuthUser) {
    const memberships = await this.db.membership.findMany({
      where: { userId: user.id, active: true },
      select: { role: true, business: { select: { id: true, name: true, slug: true, status: true } } },
      orderBy: { createdAt: 'asc' },
    });
    const { sessionId: _, ...profile } = user;
    return { user: profile, workspaces: memberships.map((m) => ({ ...m.business, role: m.role })) };
  }

  @Patch('me') @HttpCode(204) @Doc('Update name or language', UpdateMeInput)
  async update(@CurrentUser() user: AuthUser, @Body(zod(UpdateMeInput)) input: z.output<typeof UpdateMeInput>) {
    await this.db.user.update({ where: { id: user.id }, data: input });
  }

  @Get('sessions') @Doc('Signed-in devices')
  async sessions(@CurrentUser() user: AuthUser) {
    const rows = await this.db.session.findMany({
      where: { userId: user.id, revokedAt: null, expiresAt: { gt: this.clock.now() } },
      select: { id: true, userAgent: true, ip: true, createdAt: true, lastSeenAt: true },
      orderBy: { lastSeenAt: 'desc' },
    });
    return rows.map((s) => ({ ...s, current: s.id === user.sessionId }));
  }

  @Delete('sessions/:id') @HttpCode(204) @Doc('Sign a device out')
  async revoke(@CurrentUser() user: AuthUser, @Param('id', IdPipe) id: string) {
    await this.db.session.updateMany({ where: { id, userId: user.id, revokedAt: null }, data: { revokedAt: this.clock.now() } });
  }
}
