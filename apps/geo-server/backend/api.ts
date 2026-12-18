import { createHmac } from 'node:crypto';
import type { IncomingMessage } from 'node:http';
import { BadRequestException, Body, Controller, Delete, Get, HttpCode, Inject, NotFoundException, Put, Req, UnauthorizedException,
  Param, Post } from '@nestjs/common';
import { Site, web, type SiteOptions } from './site.js';
import { httpApp } from '../../../packages/shared/http.js';
import { openapi } from './openapi.js';
import { Runs, type RunnerOptions } from './runs.js';
import { loginCommand } from './site-contract.js';
import { officialPlatform, requestSchema } from '../../../packages/contracts/types.js';

// Only the standalone compatibility entrypoint accepts workspace headers
// and legacy browser commands. The managed service never imports this module.
type WebRequest = IncomingMessage & { profile: string };

@Controller('site')
class SiteController {
  constructor(@Inject(Site) private readonly site: Site) {}

  @Get('config')
  summary(@Req() req: WebRequest) { return this.site.summary(req.profile); }

  @Put('config/:provider')
  change(@Req() req: WebRequest, @Param('provider') name: string, @Body() input: unknown) {
    if (!officialPlatform.safeParse(name).success) throw new BadRequestException();
    return this.site.change(req.profile, input);
  }

  @Delete('config/:provider')
  remove(@Req() req: WebRequest, @Param('provider') name: string) {
    if (!officialPlatform.safeParse(name).success) throw new BadRequestException();
    return this.site.remove(req.profile);
  }

  @Get('login/:provider')
  status(@Req() req: WebRequest, @Param('provider') name: string) {
    return this.site.status(req.profile, web(name));
  }

  @Post('login/:provider') @HttpCode(200)
  login(@Req() req: WebRequest, @Param('provider') name: string, @Body() body: unknown) {
    const action = loginCommand.safeParse(body);
    if (!action.success) throw new BadRequestException();
    return this.site.login(req.profile, web(name), action.data);
  }

  @Post('runs') @HttpCode(202)
  submit(@Req() req: WebRequest, @Body() input: unknown) { return this.site.submit(req.profile, input); }

  @Get('runs/:id')
  result(@Req() req: WebRequest, @Param('id') id: string) { return this.site.result(req.profile, id); }
}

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
  const host = ui && new URL(ui.origin).host;
  function authenticate(request: WebRequest) {
    const id = request.headers['x-workspace'];
    const origin = request.headers.origin;
    if (!ui || request.headers.host !== host ||
        ((request.method !== 'GET' || origin) && origin !== ui.origin) ||
        typeof id !== 'string' || !/^[a-f0-9]{64}$/.test(id)) throw new UnauthorizedException();
    request.profile = createHmac('sha256', ui.secret).update('workspace:' + id).digest('hex');
    return true;
  }
  return httpApp(token, Api, [
    { provide: Runs, useValue: new Runs(options) },
    ...(site ? [{ provide: Site, useValue: site }] : []),
  ], site && { controller: SiteController, guard: authenticate });
}
