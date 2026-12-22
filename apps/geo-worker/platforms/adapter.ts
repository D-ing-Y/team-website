import type { DoubaoAttempt } from './doubao.js';
import type { Page } from 'playwright';
import type { Outcome } from '../../../packages/contracts/types.js';

export type NativeOutcome = Outcome & { diagnostics?: Record<string, string | number | boolean | null> };
export type NativeState = 'ready' | 'loading' | 'login' | 'verification' | 'capacity';
export type NativeContext = {
  page: Page;
  question: string;
  model?: string;
  mode?: string;
  signal: AbortSignal;
  resume: boolean;
  doubao?: DoubaoAttempt;
  binding?: { url: string; turn: string };
  beforeSend: () => void;
  bind: (url: string, turn: string) => void;
  saveAnswer: (text: string) => void;
};
export type NativeAdapter = {
  url: string;
  state(page: Page): Promise<NativeState>;
  ask(ctx: NativeContext): Promise<NativeOutcome>;
};
