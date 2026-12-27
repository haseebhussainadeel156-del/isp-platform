import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import { getEnv } from '@isp/config';
import { AppModule } from './app.module';
import { configureApp } from './app.setup';

async function bootstrap(): Promise<void> {
  const env = getEnv();
  const app = await NestFactory.create(AppModule);
  configureApp(app);
  app.enableCors({
    origin: env.WEB_ORIGIN.split(',')
      .map((s) => s.trim())
      .filter(Boolean),
    credentials: true,
    allowedHeaders: ['Content-Type', 'Authorization', 'X-CSRF-Token', 'X-Request-Id'],
    exposedHeaders: ['X-Request-Id'],
  });
  app.enableShutdownHooks();
  await app.listen(env.API_PORT);
  console.log(`ISP API ready at http://localhost:${env.API_PORT}/v1 (docs: http://localhost:${env.API_PORT}/docs)`);
}

bootstrap().catch((error) => {
  console.error('API failed to start:', error);
  process.exit(1);
});
