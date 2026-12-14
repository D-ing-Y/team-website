import 'reflect-metadata';
import { Module } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { PublicController } from './public.controller.js';

@Module({ controllers: [PublicController] })
class AppModule {}

async function bootstrap() {
  for (const key of ['PGHOST', 'PGPORT', 'PGUSER', 'PGPASSWORD', 'PGDATABASE']) {
    if (!process.env[key]) {
      throw new Error('Missing database environment variable: ' + key);
    }
  }

  const app = await NestFactory.create(AppModule);
  app.enableShutdownHooks();
  await app.listen(3000, '0.0.0.0');
}

void bootstrap();
