import { Module } from '@nestjs/common';
import { BullModule } from '@nestjs/bullmq';
import { MailModule } from '@nestjs/mail';
import { ScheduleModule } from '@nestjs/schedule';
import { env } from '../config/env.js';
import { OutboxModule } from '../outbox/outbox.module.js';
import { HoldSweeper } from './hold-sweeper.service.js';
import { mailTransportFor } from './mail-transport.js';
import { NotificationProcessor } from './notifications.processor.js';
import { NOTIFICATIONS_QUEUE } from './notifications.constants.js';
import { NotificationSender } from './notification-sender.service.js';
import { OutboxRelay } from './outbox-relay.service.js';
import { ReminderScheduler } from './reminder-scheduler.service.js';
import { TRANSPORTE_WHATSAPP, transporteWhatsAppPara } from './whatsapp-transport.js';

const redis = new URL(env.REDIS_URL);

/**
 * Todo lo que corre en segundo plano: la cola y su worker, el relay del outbox,
 * los recordatorios, el barredor de retenciones y el envío de correo. Solo se carga con
 * WORKERS_ENABLED, así un proceso solo web no necesita Redis.
 */
@Module({
  imports: [
    ScheduleModule.forRoot(),
    BullModule.forRoot({
      connection: {
        host: redis.hostname,
        port: Number(redis.port || 6379),
        username: redis.username || undefined,
        password: redis.password || undefined,
        tls: redis.protocol === 'rediss:' ? {} : undefined,
        maxRetriesPerRequest: null,
      },
    }),
    BullModule.registerQueue({ name: NOTIFICATIONS_QUEUE }),
    MailModule.forRoot({
      transport: mailTransportFor(env),
      from: env.MAIL_FROM,
      isGlobal: true,
    }),
    OutboxModule,
  ],
  providers: [
    OutboxRelay,
    ReminderScheduler,
    HoldSweeper,
    NotificationSender,
    NotificationProcessor,
    { provide: TRANSPORTE_WHATSAPP, useFactory: () => transporteWhatsAppPara(env) },
  ],
})
export class WorkersModule {}
