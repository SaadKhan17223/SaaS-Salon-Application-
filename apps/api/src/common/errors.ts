import { ArgumentsHost, Catch, ExceptionFilter, HttpException, Logger } from '@nestjs/common';
import type { Request, Response } from 'express';
import { ThrottlerException } from '@nestjs/throttler';
import { Prisma } from '@salon/database';

/** Every expected failure. `code` is stable and is what clients translate. */
export class AppError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    readonly details?: unknown,
  ) {
    super(code);
  }
}
export const notFound = (what: string) => new AppError(404, 'NOT_FOUND', { what });

/** True when the database's no-overlap constraint rejected the write. */
export function isOverlap(e: unknown): boolean {
  return e instanceof Error && /23P01|appointments_no_overlap/.test(e.message);
}

/** The database was too busy, or stopped one of two transactions that blocked each other. Nothing was saved, so trying again is safe. */
export function isBusy(e: unknown): boolean {
  return e instanceof Error && (/40P01|40001|deadlock detected|Unable to start a transaction/.test(e.message) || (e instanceof Prisma.PrismaClientKnownRequestError && (e.code === 'P2034' || e.code === 'P2024')));
}

@Catch()
export class ErrorFilter implements ExceptionFilter {
  private readonly log = new Logger('Error');

  catch(e: unknown, host: ArgumentsHost) {
    const req = host.switchToHttp().getRequest<Request>();
    const res = host.switchToHttp().getResponse<Response>();
    let status = 500;
    let code = 'INTERNAL';
    let details: unknown;
    if (e instanceof AppError) ({ status, code, details } = e);
    else if (isOverlap(e)) [status, code] = [409, 'SLOT_TAKEN'];
    else if (isBusy(e)) [status, code] = [503, 'BUSY'];
    else if (e instanceof ThrottlerException) [status, code] = [429, 'RATE_LIMITED'];
    else if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002') [status, code] = [409, 'ALREADY_EXISTS'];
    else if (e instanceof SyntaxError) [status, code] = [400, 'BAD_REQUEST'];
    else if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2003') [status, code] = [409, 'REFERENCE_INVALID'];
    else if (e instanceof HttpException) {
      status = e.getStatus();
      code = status === 404 ? 'NOT_FOUND' : 'BAD_REQUEST';
    }
    if (status >= 500) this.log.error({ requestId: req.requestId, path: req.path, err: e instanceof Error ? e.stack : String(e) });
    res.status(status).json({ error: { code, details, requestId: req.requestId } });
  }
}
