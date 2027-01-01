import { Body, Controller, HttpCode, Post, Req, Res } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { hash } from '@node-rs/argon2';
import type { Request, Response } from 'express';
import { z } from 'zod';
import { Db } from '../common/db';
import { notFound } from '../common/errors';
import { Doc, Public, zod } from '../common/http';
import { randomToken } from '../common/support';
import { IdentityService } from '../identity/identity';
import { DEMO_USERS, prepareDemo } from './demo';

const DemoInput = z.object({ as: z.enum(['owner', 'reception', 'staff', 'barber']).default('owner') });

/** Lets anyone look around the demo salon of a preview site. Off unless DEMO_MODE=1. */
@ApiTags('Demo')
@Controller('demo')
export class DemoController {
  constructor(
    private readonly db: Db,
    private readonly identity: IdentityService,
  ) {}

  @Public() @Throttle({ default: { limit: 10, ttl: 60_000 } }) @Post('session') @HttpCode(200) @Doc('Sign in to the demo salon')
  async open(@Body(zod(DemoInput)) { as }: z.output<typeof DemoInput>, @Req() req: Request, @Res({ passthrough: true }) res: Response) {
    if (process.env.DEMO_MODE !== '1') throw notFound('demo');
    // Nobody knows this password, so the demo can only be opened here.
    const passwordHash = await hash(randomToken());
    await this.db.$transaction((tx) => prepareDemo(tx, passwordHash), { timeout: 25_000, maxWait: 10_000 });
    const user = await this.db.user.findUniqueOrThrow({ where: { email: DEMO_USERS[as] } });
    return this.identity.signIn(user.id, req, res);
  }
}
