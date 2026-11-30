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
 * Everything that runs in the background: the queue and its worker, the
 * outbox relay, reminders, the hold sweeper and the mailer. Loaded only when
 * WORKERS_ENABLED, so a web-only process needs no Redis.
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
