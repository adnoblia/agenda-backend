import { StandardSchemaValidationPipe } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { NestExpressApplication } from '@nestjs/platform-express';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import helmet from 'helmet';
import { applyApiCatalog } from './common/openapi/apply.js';
import type { Env } from './config/env.schema.js';
import { HttpErrorFilter } from './common/errors/http-error.filter.js';

export const API_PREFIX = 'api/v1';
/** Las sondas operativas viven en la raíz, fuera del prefijo de la API. */
export const UNPREFIXED_ROUTES = ['health', 'ready'];

/**
 * Todo lo que hace que la superficie HTTP se comporte igual en producción,
 * en las pruebas e2e y en las ejecuciones locales. Tanto `main.ts` como la suite
 * e2e lo llaman, así que una prueba nunca ejercita una app distinta de la que se publica.
 */
export function configureApp(
  app: NestExpressApplication,
  config: ConfigService<Env, true>,
): void {
  // Detrás de un balanceador o proxy, la IP del cliente viene de X-Forwarded-For.
  app.set('trust proxy', config.get('TRUST_PROXY', { infer: true }));

  app.use(helmet());
  const corsOrigins = config.get('CORS_ORIGINS', { infer: true });
  app.enableCors({
    // Una lista vacía significa "ningún origen de navegador permitido", nunca "cualquier origen".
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
