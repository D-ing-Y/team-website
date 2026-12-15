import { BadRequestException, Body, Controller, Get, HttpCode, Inject, Post, Query } from '@nestjs/common';
import { z } from 'zod';
import type { ProfileSessions, Session } from './browser.js';
import { httpApp } from './http.js';
import { questionSchema, webPlatformSchema } from './types.js';
import { loginSchema, profileSchema } from './web/login.js';

const bodySchema = z.strictObject({ platform: webPlatformSchema, question: questionSchema, profile: profileSchema.optional() });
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
    const { question, profile } = payload.data;
    if (!profile) return this.session.ask(question);
    if (!this.profiles) throw new BadRequestException();
    return this.profiles.ask(profile, question);
  }

  @Post('login')
  @HttpCode(200)
  login(@Body() body: unknown) {
    const payload = loginSchema.safeParse(body);
    if (!payload.success || !this.profiles) throw new BadRequestException();
    return this.profiles.status(payload.data.profile, payload.data);
  }
}

export function createWorker(token: string, session: Session, profiles?: ProfileSessions) {
  return httpApp(token, BrowserApi, [
    { provide: browser, useValue: session },
    { provide: people, useValue: profiles ?? null },
  ]);
}
