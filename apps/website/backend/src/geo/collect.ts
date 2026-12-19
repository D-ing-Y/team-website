import 'reflect-metadata';
import {
  Body, Controller, Get, HttpCode, HttpException, Module, OnModuleDestroy, OnModuleInit, Post, Put,
  ServiceUnavailableException, UseGuards,
} from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { RelayGuard, relayKey } from './auth.js';
import { Sync } from './sync.js';
import { saveBrands } from './brand-settings.js';

@Controller()
class Collector implements OnModuleInit, OnModuleDestroy {
  private readonly sync = new Sync();
  private timer?: NodeJS.Timeout;

  onModuleInit() {
    relayKey();
    void this.sync.tick();
    this.timer = setInterval(() => void this.sync.tick(), 3000);
  }

  async onModuleDestroy() {
    clearInterval(this.timer);
    await this.sync.db.end();
  }

  @Get('health')
  async health() {
    try { await this.sync.db.query('SELECT acknowledged_at FROM geo.run LIMIT 0'); }
    catch { throw new ServiceUnavailableException(); }
    return { status: 'ok' };
  }

  @UseGuards(RelayGuard)
  @Post('api/geo/runs')
  @HttpCode(202)
  async submit(@Body() raw: unknown) {
    try { return await this.sync.submit(raw); }
    catch (error) {
      if (error instanceof HttpException) throw error;
      throw new ServiceUnavailableException('未能确认提交结果，请先查看历史');
    }
  }

  @UseGuards(RelayGuard)
  @Get('api/geo/platforms')
  platforms() { return this.sync.current.availability(); }

  @UseGuards(RelayGuard)
  @Put('api/geo/brands')
  async brands(@Body() raw: unknown) {
    try { return await saveBrands(this.sync.db, this.sync.owner, raw); }
    catch (error) {
      if (error instanceof HttpException) throw error;
      throw new ServiceUnavailableException('暂时无法保存监控品牌');
    }
  }

  @UseGuards(RelayGuard)
  @Put('api/geo/settings')
  async settings(@Body() raw: unknown) {
    try { return await this.sync.saveSettings(raw); }
    catch (error) {
      if (error instanceof HttpException) throw error;
      throw new ServiceUnavailableException('暂时无法保存设置');
    }
  }
}

@Module({ controllers: [Collector] })
class CollectorModule {}

const app = await NestFactory.create<NestExpressApplication>(CollectorModule, { logger: false });
app.useBodyParser('json', { limit: '256kb' });
app.enableShutdownHooks();
await app.listen(3000, '0.0.0.0');
