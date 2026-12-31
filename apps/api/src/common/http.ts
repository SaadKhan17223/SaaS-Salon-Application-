import { applyDecorators, createParamDecorator, ExecutionContext, Injectable, PipeTransform, SetMetadata } from '@nestjs/common';
import { ApiBody, ApiOperation } from '@nestjs/swagger';
import type { Request } from 'express';
import { z } from 'zod';
import type { AccessState, Permission, Role } from '@salon/contracts';
import type { Business } from '@salon/database';
import { AppError, notFound } from './errors';

export interface AuthUser {
  id: string;
  email: string;
  name: string;
  locale: string;
  phone: string | null;
  emailVerifiedAt: Date | null;
  sessionId: string;
}
export interface Access {
  state: AccessState;
  trial: { startedAt: Date; expiresAt: Date } | null;
  limits: { maxStaff: number | null; maxBookingsMonth: number | null };
}
/** The verified workspace for this request. Only WorkspaceGuard creates it. */
export interface Workspace {
  businessId: string;
  business: Business;
  role: Role;
  permissions: Permission[];
  staffId: string | null;
  access: Access;
  user: AuthUser;
  requestId: string;
}

declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace Express {
    interface Request {
      requestId: string;
      user?: AuthUser;
      workspace?: Workspace;
    }
  }
}

const request = (ctx: ExecutionContext) => ctx.switchToHttp().getRequest<Request>();
export const CurrentUser = createParamDecorator((_: unknown, ctx: ExecutionContext) => request(ctx).user);
export const Ws = createParamDecorator((_: unknown, ctx: ExecutionContext) => request(ctx).workspace);

/** No sign-in needed. Everything else requires a session. */
export const Public = () => SetMetadata('public', true);
/** The caller needs at least one of these. A workspace route without @Can is refused. */
export const Can = (...permissions: Permission[]) => SetMetadata('can', permissions);
/**
 * When the route is usable:
 *  operate (default) - only during a live trial or subscription
 *  setup             - also while the workspace is a draft
 *  always            - also after expiry or suspension: status, billing, support, export
 */
export type AccessLevel = 'operate' | 'setup' | 'always';
export const During = (level: AccessLevel) => SetMetadata('during', level);

@Injectable()
export class ZodPipe<T extends z.ZodType> implements PipeTransform {
  constructor(private readonly schema: T) {}
  transform(value: unknown): z.output<T> {
    const r = this.schema.safeParse(value ?? {});
    if (r.success) return r.data;
    throw new AppError(400, 'VALIDATION', {
      fields: r.error.issues.map((i) => ({ path: i.path.join('.'), rule: i.code === 'custom' ? i.message : i.code })),
    });
  }
}
export const zod = <T extends z.ZodType>(schema: T) => new ZodPipe(schema);

@Injectable()
export class IdPipe implements PipeTransform {
  transform(value: string): string {
    if (!z.uuid().safeParse(value).success) throw notFound('id');
    return value;
  }
}

/** Publishes the operation, and the Zod body schema, in OpenAPI. */
export function Doc(summary: string, body?: z.ZodType) {
  const op = ApiOperation({ summary });
  if (!body) return op;
  const schema = z.toJSONSchema(body, { target: 'openapi-3.0', io: 'input', unrepresentable: 'any' });
  return applyDecorators(op, ApiBody({ schema: schema as never }));
}
