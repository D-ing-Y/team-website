import { BadRequestException, Body, Controller, Get, HttpCode, Inject, Post, Query } from '@nestjs/common';
import { z } from 'zod';
import { timeoutMs } from '../../../packages/shared/config.js';
import { httpApp } from '../../../packages/shared/http.js';
import { NativeSession, profile, request } from './session.js';

@Controller()
class NativeApi {
  constructor(@Inject(NativeSession) private readonly worker: NativeSession) {}

  @Get('ready')
  ready(@Query() query: unknown) {
    if (!z.strictObject({ profile: profile.optional() }).safeParse(query).success) throw new BadRequestException();
    return this.worker.status();
  }

  @Post('takeover') @HttpCode(200)
  control(@Body() body: unknown) {
    const input = z.strictObject({profile, action: z.enum(['open','close'])}).safeParse(body);
    if (!input.success) throw new BadRequestException();
    return this.worker.status(input.data.action);
  }

  @Post('ask') @HttpCode(200)
  ask(@Body() body: unknown) {
    const input = request.safeParse(body);
    if (!input.success || input.data.platform !== this.worker.platform) throw new BadRequestException();
    // Finish and cache even if the caller loses its connection after dispatch.
    return this.worker.ask(input.data, timeoutMs());
  }
}

export async function createNative(token: string, session: NativeSession) {
  if (!/^[a-f0-9]{64}$/.test(token)) throw Error('Invalid Windows worker credential');
  return httpApp(token, NativeApi, [{provide: NativeSession, useValue: session}]);
}
