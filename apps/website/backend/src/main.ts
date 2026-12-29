import 'reflect-metadata';
import { Module } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { PublicController } from './public.controller.js';
import { ActivationController, AdminController, SessionController } from './admin.controller.js';
import { GeoController } from './geo/controller.js';
import { WriterController } from './geo/writer.controller.js';
import { ClassroomController } from './geo/classroom.controller.js';
import { Editor } from './editor.js';
import { configureAdministrator } from './accounts.js';
import type { NestExpressApplication } from '@nestjs/platform-express';

@Module({ controllers: [PublicController, GeoController, WriterController, ClassroomController, SessionController, AdminController, ActivationController], providers: [Editor] })
class AppModule {}

async function bootstrap() {
  for (const key of ['PGHOST', 'PGPORT', 'PGUSER', 'PGPASSWORD', 'PGDATABASE']) {
    if (!process.env[key]) {
      throw new Error('Missing database environment variable: ' + key);
    }
  }

  configureAdministrator();
  const app = await NestFactory.create<NestExpressApplication>(AppModule);
  app.useBodyParser('json', { limit: '512kb' });
  app.enableShutdownHooks();
  await app.listen(3000, '0.0.0.0');
}

void bootstrap();
