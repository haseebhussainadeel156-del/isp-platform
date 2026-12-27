import type { INestApplication } from '@nestjs/common';
import { DocumentBuilder, SwaggerModule, type OpenAPIObject } from '@nestjs/swagger';
import cookieParser from 'cookie-parser';
import { AllExceptionsFilter } from './common/all-exceptions.filter';
import { requestIdMiddleware } from './common/request-id.middleware';

export function buildSwaggerConfig() {
  return new DocumentBuilder()
    .setTitle('ISP CRM Platform API')
    .setDescription(
      'Phase 1 — Foundation & Identity. Success responses use `{ data, meta? }`. Errors use ' +
        '`{ error: { code, message, fields?, requestId } }`. Browser clients authenticate with the ' +
        'HTTP-only `isp_session` cookie and echo `isp_csrf` in the `X-CSRF-Token` header on writes. ' +
        'API clients may send `Authorization: Bearer <token>`.',
    )
    .setVersion('0.1.0')
    .addCookieAuth('isp_session')
    .addBearerAuth()
    .build();
}

/** Shared by main.ts and tests so the HTTP surface behaves identically everywhere. */
export function configureApp(app: INestApplication, options: { docs?: boolean } = {}): OpenAPIObject | null {
  app.setGlobalPrefix('v1');
  app.use(requestIdMiddleware);
  app.use(cookieParser());
  app.useGlobalFilters(new AllExceptionsFilter());

  if (options.docs === false) return null;
  const document = SwaggerModule.createDocument(app, buildSwaggerConfig());
  SwaggerModule.setup('docs', app, document, { jsonDocumentUrl: 'openapi.json' });
  return document;
}
