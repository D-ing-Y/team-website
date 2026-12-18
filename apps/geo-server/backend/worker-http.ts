import { BadRequestException, Body, Controller, Get, HttpCode, Inject, Post, Query } from '@nestjs/common';
import { z } from 'zod';
import type { ProfileSessions, Session } from './browser.js';
import { httpApp } from '../../../packages/shared/http.js';
import { continuationSchema, questionSchema, webPlatformSchema } from '../../../packages/contracts/types.js';
import { loginSchema, profileSchema } from '../../../packages/shared/web/login.js';

const bodySchema = z.strictObject({ platform: webPlatformSchema, question: questionSchema, profile: profileSchema.optional(),
  continuation: continuationSchema.optional() });
const takeoverSchema = z.strictObject({ profile: profileSchema, action: z.enum(['open', 'close']) });
const querySchema = z.strictObject({ profile: profileSchema.optional() });
const browser = Symbol('browser');
const people = Symbol('people');

@Controller()
class BrowserApi {
  constructor(
    @Inject(browser) private readonly session: Session,
    @Inject(people) private readonly profiles: ProfileSessions | null,
  ) {}

  @Get('ready')
  async status(@Query() query: unknown) {
    const parsed = querySchema.safeParse(query);
    if (!parsed.success) throw new BadRequestException();
    const { profile } = parsed.data;
    if (profile) {
      if (!this.profiles) throw new BadRequestException();
      const { state } = await this.profiles.status(profile);
      return { platform: this.session.platform, ready: state === 'ready', state };
    }
    const ready = await this.session.ready();
    return { platform: this.session.platform, ready, state: ready ? 'ready' : 'login' };
  }

  @Post('ask')
  @HttpCode(200)
  ask(@Body() body: unknown) {
    const payload = bodySchema.safeParse(body);
    if (!payload.success || payload.data.platform !== this.session.platform) throw new BadRequestException();
    const { question, profile, continuation } = payload.data;
    if (continuation && (!profile || !this.profiles?.managed)) throw new BadRequestException();
    if (!continuation && this.profiles?.managed) throw new BadRequestException();
    if (!profile) return this.session.ask(question);
    if (!this.profiles) throw new BadRequestException();
    return this.profiles.ask(profile, question, continuation);
  }

  @Post('takeover')
  @HttpCode(200)
  takeover(@Body() body: unknown) {
    const payload = takeoverSchema.safeParse(body);
    if (!payload.success || !this.profiles?.managed) throw new BadRequestException();
    const { profile, action } = payload.data;
    if (action === 'open') return this.profiles.openLive(profile);
    this.profiles.endLive(profile);
    return { state: 'idle' };
  }

  @Post('login')
  @HttpCode(200)
  login(@Body() body: unknown) {
    const payload = loginSchema.safeParse(body);
    if (!payload.success || !this.profiles ||
        this.profiles.managed && payload.data.action !== 'disconnect') throw new BadRequestException();
    return this.profiles.status(payload.data.profile, payload.data);
  }
}

export function createWorker(token: string, session: Session, profiles?: ProfileSessions) {
  return httpApp(token, BrowserApi, [
    { provide: browser, useValue: session },
    { provide: people, useValue: profiles ?? null },
  ]);
}
