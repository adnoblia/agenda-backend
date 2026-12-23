import 'reflect-metadata';
import { ConsoleLogger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { NestFactory } from '@nestjs/core';
import { NestExpressApplication } from '@nestjs/platform-express';
import { AppModule, ObserveInstrument } from './app.module.js';
import { configureApp } from './app.setup.js';
import type { Env } from './config/env.schema.js';

async function bootstrap(): Promise<void> {
  const isProduction = process.env.NODE_ENV === 'production';

  const app = await NestFactory.create<NestExpressApplication>(AppModule, {
    instrument: ObserveInstrument,
    // Líneas JSON en producción para la plataforma de registros; texto legible en otro caso.
    logger: new ConsoleLogger({
      json: isProduction,
      colors: !isProduction,
      redact: ['password', 'authorization', 'cookie', 'token'],
    }),
  });

  const config = app.get<ConfigService<Env, true>>(ConfigService);
  configureApp(app, config);

  await app.listen(config.get('PORT', { infer: true }));
}

await bootstrap();
