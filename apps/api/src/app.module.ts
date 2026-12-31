import 'reflect-metadata';
import { randomUUID } from 'node:crypto';
import { ConsoleLogger, Controller, Get, INestApplication, Logger, Module } from '@nestjs/common';
import { APP_FILTER, APP_GUARD, NestFactory } from '@nestjs/core';
import { NestExpressApplication } from '@nestjs/platform-express';
import { ApiTags, DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import { ThrottlerGuard, ThrottlerModule } from '@nestjs/throttler';
import cookieParser from 'cookie-parser';
import type { NextFunction, Request, Response } from 'express';
import helmet from 'helmet';
import { AdminAccounts, AdminAuthController } from './admin/admin-auth';
import { AdminController } from './admin/admin.controller';
import { SubscriptionController, WebhookController } from './billing/billing.controller';
import { BillingService } from './billing/billing.service';
import { CronController } from './billing/cron.controller';
import { Providers } from './billing/providers';
import { NotificationsController, Notifier, Outbox } from './notifications/notifications';
import { PaymentsController, ReceiptController } from './payments/payments.controller';
import { PaymentsService } from './payments/payments.service';
import { ReportsController } from './reports/reports.controller';
import { AppointmentsController } from './appointments/appointments.controller';
import { AppointmentsService } from './appointments/appointments.service';
import { CatalogController, StaffController } from './catalog/catalog';
import { Db } from './common/db';
import { ErrorFilter } from './common/errors';
import { AuthGuard } from './common/guards';
import { Doc, Public } from './common/http';
import { BookingLinks, Clock, Mailer } from './common/support';
import { CustomersController } from './crm/customers';
import { IdentityController, IdentityService } from './identity/identity';
import { PublicController } from './public/public.controller';
import { DemoController } from './demo/demo.controller';
import { Live } from './queue/live';
import { PublicQueueController, QueueController } from './queue/queue.controller';
import { QueueService } from './queue/queue.service';
import { Scheduler } from './scheduling/scheduler';
import { WorkforceController } from './workforce/workforce.controller';
import { Entitlements } from './tenancy/entitlements';
import { BusinessesController, TenancyService, WorkspaceController } from './tenancy/tenancy';

@ApiTags('Health')
@Controller('health')
class HealthController {
  constructor(private readonly db: Db) {}
  @Public() @Get() @Doc('Liveness and database check')
  async check() {
    await this.db.$queryRaw`SELECT 1`;
    return { ok: true };
  }
}

@Module({
  imports: [ThrottlerModule.forRoot([{ ttl: 60_000, limit: 300 }])],
  controllers: [
    HealthController,
    IdentityController,
    BusinessesController,
    WorkspaceController,
    CatalogController,
    StaffController,
    AppointmentsController,
    CustomersController,
    PublicController,
    QueueController,
    PublicQueueController,
    WorkforceController,
    DemoController,
    PaymentsController,
    ReceiptController,
    ReportsController,
    NotificationsController,
    SubscriptionController,
    WebhookController,
    CronController,
    AdminAuthController,
    AdminController,
  ],
  providers: [
    Db,
    Clock,
    Mailer,
    BookingLinks,
    Entitlements,
    Scheduler,
    IdentityService,
    TenancyService,
    AppointmentsService,
    PaymentsService,
    Notifier,
    Outbox,
    Providers,
    BillingService,
    AdminAccounts,
    QueueService,
    Live,
    { provide: APP_GUARD, useClass: ThrottlerGuard },
    { provide: APP_GUARD, useClass: AuthGuard },
    { provide: APP_FILTER, useClass: ErrorFilter },
  ],
})
export class AppModule {}

export function configure(app: INestApplication): void {
  const http = new Logger('Http');
  (app as NestExpressApplication).set('trust proxy', Number(process.env.TRUST_PROXY_HOPS ?? 0));
  app.use(helmet());
  app.use(cookieParser());
  app.use((req: Request, res: Response, next: NextFunction) => {
    req.requestId = randomUUID();
    res.setHeader('x-request-id', req.requestId);
    res.setHeader('cache-control', 'no-store');
    const started = performance.now();
    res.on('finish', () => {
      // Booking links are credentials, so they stay out of the logs.
      const path = req.path.replace(/(\/public\/(?:bookings|queue|receipts)\/)[^/]+/, '$1:token');
      http.log({ requestId: req.requestId, method: req.method, path, status: res.statusCode, ms: Math.round(performance.now() - started) });
    });
    next();
  });
  app.setGlobalPrefix('api/v1');
  app.enableShutdownHooks();
}

export async function createApp(): Promise<INestApplication> {
  const app = await NestFactory.create<NestExpressApplication>(AppModule, {
    rawBody: true, // Webhook signatures cover the exact bytes received.
    logger: new ConsoleLogger({ json: process.env.NODE_ENV === 'production' }),
  });
  configure(app);
  const spec = SwaggerModule.createDocument(app, new DocumentBuilder().setTitle('Salon API').setVersion('1').addBearerAuth().build());
  SwaggerModule.setup('api/v1/docs', app, spec, { jsonDocumentUrl: 'api/v1/openapi.json' });
  return app;
}
