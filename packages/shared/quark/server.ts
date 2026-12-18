import { BadRequestException, Body, Controller, Get, HttpCode, Inject, Post, Query, Req, Res } from '@nestjs/common';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { z } from 'zod';
import { timeoutMs } from '../config.js';
import { httpApp } from '../http.js';
import { continuationSchema, questionSchema } from '../../contracts/types.js';
import { envelope, model, QuarkBridge } from './bridge.js';

const profile=z.string().regex(/^[a-f0-9]{64}$/);
const ask=z.strictObject({platform:z.literal('qwen'),profile,model:model.optional(),question:questionSchema,continuation:continuationSchema});
const control=z.strictObject({profile,action:z.enum(['open','close'])});

@Controller()
class QuarkApi {
  constructor(@Inject(QuarkBridge) private readonly bridge:QuarkBridge) {}

  @Get('ready')
  status(@Query() query:unknown) {
    if (!z.strictObject({profile:profile.optional()}).safeParse(query).success) throw new BadRequestException();
    return this.bridge.status();
  }
  @Post('takeover') @HttpCode(200)
  manage(@Body() input:unknown) {
    const body=control.safeParse(input);
    if (!body.success) throw new BadRequestException();
    return this.bridge.control(body.data.action);
  }
  @Post('ask') @HttpCode(200)
  async send(@Body() input:unknown,@Res({passthrough:true}) res:ServerResponse) {
    const body=ask.safeParse(input);
    if (!body.success) throw new BadRequestException();
    const stop=new AbortController();
    const cancel=()=>stop.abort();
    res.once('close',cancel);
    try {return await this.bridge.ask(body.data.question,body.data.continuation,timeoutMs(),stop.signal,body.data.model);}
    finally {res.off('close',cancel);}
  }
  @Post('exchange') @HttpCode(200)
  exchange(@Body() input:unknown,@Req() req:IncomingMessage) {
    const body=envelope.safeParse(input);
    if (!['127.0.0.1','::ffff:127.0.0.1'].includes(req.socket.remoteAddress??'') || !body.success) throw new BadRequestException();
    return this.bridge.exchange(body.data);
  }
}

export async function createQuark(token:string) {
  const app=await httpApp(token,QuarkApi,[QuarkBridge]);
  app.useBodyParser('json',{limit:'768kb'});
  return app;
}
