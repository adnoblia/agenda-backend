import { StandardSchemaValidationPipe } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { NestExpressApplication } from '@nestjs/platform-express';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import helmet from 'helmet';
import { applyApiCatalog } from './common/openapi/apply.js';
import type { Env } from './config/env.schema.js';
import { HttpErrorFilter } from './common/errors/http-error.filter.js';

export const API_PREFIX = 'api/v1';
/** Operational probes live at the root, outside the API prefix. */
export const UNPREFIXED_ROUTES = ['health', 'ready'];

/**
 * Everything that makes the HTTP surface behave the same in production,
 * in e2e tests and in local runs. `main.ts` and the e2e suite both call it,
 * so a test never exercises a different app than the one that ships.
 */
export function configureApp(
  app: NestExpressApplication,
  config: ConfigService<Env, true>,
): void {
  // Behind a load balancer or proxy, the client IP comes from X-Forwarded-For.
  app.set('trust proxy', config.get('TRUST_PROXY', { infer: true }));

  app.use(helmet());
  const corsOrigins = config.get('CORS_ORIGINS', { infer: true });
  app.enableCors({
    // An empty list means "no browser origin allowed", never "any origin".
    origin: corsOrigins.length > 0 ? corsOrigins : false,
    credentials: true,
  });

  app.setGlobalPrefix(API_PREFIX, { exclude: UNPREFIXED_ROUTES });
  app.useGlobalPipes(new StandardSchemaValidationPipe());
  app.useGlobalFilters(new HttpErrorFilter());
  app.enableShutdownHooks();

  const swagger = new DocumentBuilder()
    .setTitle('Agenda API')
    .setDescription(
      'Reservas multitenant: profesionales, servicios y disponibilidad.',
    )
    .setVersion('1.0')
    .addBearerAuth()
    .build();
  SwaggerModule.setup('docs', app, () =>
    applyApiCatalog(SwaggerModule.createDocument(app, swagger)),
  );
}
