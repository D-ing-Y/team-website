import { BadRequestException, Body, Controller, Get, HttpCode, Inject, NotFoundException,
  Param, Post } from '@nestjs/common';
import { Site, SiteController, type SiteOptions } from './site.js';
import { httpApp } from './http.js';
import { openapi } from './openapi.js';
import { Runs, type RunnerOptions } from './runs.js';
import { requestSchema } from './types.js';

@Controller()
class Api {
  constructor(@Inject(Runs) private readonly runs: Runs) {}

  @Post('v1/runs')
  @HttpCode(202)
  create(@Body() body: unknown) {
    const parsed = requestSchema.safeParse(body);
    if (!parsed.success) throw new BadRequestException('questions 必须包含 1 至 10 条非空字符串');
    return this.runs.submit(parsed.data.questions);
  }

  @Get('v1/runs/:run_id')
  get(@Param('run_id') id: string) {
    const run = this.runs.get(id);
    if (!run) throw new NotFoundException('批次不存在或已过期');
    return run;
  }

  @Get('openapi.json')
  spec() { return openapi; }
}

export function createApi(token: string, options: RunnerOptions, ui?: SiteOptions) {
  const site = ui && new Site(ui, options.timeoutMs);
  return httpApp(token, Api, [
    { provide: Runs, useValue: new Runs(options) },
    ...(site ? [{ provide: Site, useValue: site }] : []),
  ], site && { controller: SiteController, guard: request => site.authenticate(request) });
}
