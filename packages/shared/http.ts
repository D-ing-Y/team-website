import 'reflect-metadata';
import {
  Controller, Get, Module, UnauthorizedException, type Provider, type Type,
} from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { resolve } from 'node:path';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { authorized } from './config.js';

@Controller()
class Health {
  @Get('health')
  alive() { return { status: 'ok' }; }
}

export async function httpApp(token: string, controller: Type, providers: Provider[], site?: {
  controller: Type; guard: (request: any) => boolean;
}) {
  @Module({ controllers: [Health, controller, ...(site ? [site.controller] : [])], providers })
  class AppModule {}

  const app = await NestFactory.create<NestExpressApplication>(AppModule, { logger: false, abortOnError: false });
  if (site) {
    app.use((_req: IncomingMessage, res: ServerResponse, next: () => void) => {
      res.setHeader('Content-Security-Policy', "default-src 'self'; img-src 'self' data:; base-uri 'none'; frame-ancestors 'none'; object-src 'none'; form-action 'self'");
      res.setHeader('Referrer-Policy', 'no-referrer');
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.setHeader('Cache-Control', 'no-store');
      next();
    });
    app.useStaticAssets(resolve('frontend'));
  }
  app.useGlobalGuards({
    canActivate(ctx) {
      if (ctx.getClass() === Health) return true;
      const http = ctx.switchToHttp();
      http.getResponse().setHeader('Cache-Control', 'no-store');
      if (site && ctx.getClass() === site.controller) return site.guard(http.getRequest());
      if (!authorized(http.getRequest().headers.authorization, token)) throw new UnauthorizedException();
      return true;
    },
  });
  return app;
}
