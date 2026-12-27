import 'reflect-metadata';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { NestFactory } from '@nestjs/core';
import { SwaggerModule } from '@nestjs/swagger';
import { getEnv } from '@isp/config';
import { AppModule } from './app.module';
import { buildSwaggerConfig } from './app.setup';

/** Writes openapi.json at the repository root. Requires the same env as the API. */
async function main(): Promise<void> {
  getEnv();
  const app = await NestFactory.create(AppModule, { logger: false });
  app.setGlobalPrefix('v1');
  const document = SwaggerModule.createDocument(app, buildSwaggerConfig());
  const out = path.resolve(process.cwd(), 'openapi.json');
  fs.writeFileSync(out, `${JSON.stringify(document, null, 2)}\n`);
  await app.close();
  console.log(`OpenAPI written to ${out}`);
}

main().catch((error) => {
  console.error('OpenAPI export failed:', error);
  process.exit(1);
});
