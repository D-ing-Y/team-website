import { BadRequestException, ConflictException } from '@nestjs/common';
import { isDeepStrictEqual as sameBody } from 'node:util';
import type { Admissions, Home } from '../../shared/site.js';

export type Section = 'home' | 'admissions';
export type Content = Home | Admissions;
type Block = Record<string, unknown>;
export type Body = { blocks: Block[] };

export function initialHome(): Home {
  const demo = process.env.SEED_DEMO === 'true';
  const name = process.env.SITE_NAME?.trim() || '示范幼儿园';
  return {
    name, description: `查阅${name}的招生简章、发布时间和入园常见问题。`,
    badge: demo ? '网站演示' : '', navHome: '首页', navAdmissions: '招生简章', navQuestions: '入园问答',
    logo: 'default', hero: demo ? 'default' : 'none', heroAlt: '', position: 'center',
    headline: demo ? '让好奇心' : '欢迎来到幼儿园', accent: demo ? '慢慢发芽' : '',
    action: '查看招生简章', target: '/admissions', readMore: '阅读全文', faqFirst: false,
    footer: demo ? '本页为演示版本，插画为场景示意。招生信息以园方正式通知为准。' : '',
    questions: demo ? [
      { question: '在哪里查看招生时间和对象？', answer: '请查看当年的招生简章，核对适用学年、报名日期和出生日期范围。演示内容不作为报名依据。' },
      { question: '报名需要准备哪些材料？', answer: '请以园方正式公布的材料清单为准。清单公布前，可以先记下想向老师确认的问题，例如是否需要原件、何时提交。' },
      { question: '可以在网站上直接报名吗？', answer: '目前网站只提供信息查阅，不接受在线报名。请按园方正式通知中的方式报名。' },
    ] : [],
  };
}

export const uuid = /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/;

export function field(value: unknown, name: string, max: number, optional = false) {
  if (typeof value !== 'string' || (!optional && !value.trim()) ||
      value.trim().length > max || value.includes('\0')) {
    throw new BadRequestException(`请检查${name}，${optional ? '' : '不能为空，'}最多 ${max} 个字符。`);
  }
  return value.trim();
}

function picture(value: unknown) {
  if (typeof value === 'string' && (value === 'none' || value === 'default' || uuid.test(value))) return value;
  throw new BadRequestException('请选择图片库中的图片。');
}

export function validateHome(v: Partial<Home>): Home {
  if (!Array.isArray(v?.questions) || v.questions.length > 20 || typeof v.faqFirst !== 'boolean' ||
      !['top', 'center', 'bottom'].includes(v.position ?? '') ||
      (v.target !== '/admissions' && v.target !== '/#questions')) {
    throw new BadRequestException('请检查首页布局和问答数量。');
  }
  const action = field(v.action, '按钮文字', 16, true);
  if (action && v.target === '/#questions' && !v.questions.length) {
    throw new BadRequestException('没有问答，请将主图按钮改为指向招生简章。');
  }
  return {
    name: field(v.name, '园名', 40), description: field(v.description, '网站简介', 180, true),
    badge: field(v.badge, '页头标记', 12, true), navHome: field(v.navHome, '首页导航', 8),
    navAdmissions: field(v.navAdmissions, '招生导航', 10), navQuestions: field(v.navQuestions, '问答标题', 10),
    logo: picture(v.logo), hero: picture(v.hero), heroAlt: field(v.heroAlt, '图片说明', 100, true),
    position: v.position!, headline: field(v.headline, '主标题', 12), accent: field(v.accent, '副标题', 12, true),
    action, target: v.target, readMore: field(v.readMore, '阅读全文链接', 12),
    faqFirst: v.faqFirst, footer: field(v.footer, '页脚', 300, true),
    questions: v.questions.map((q, i) => ({
      question: field(q?.question, `第 ${i + 1} 个问题`, 80),
      answer: field(q?.answer, `第 ${i + 1} 个回答`, 800),
    })),
  };
}

export function validateAdmissions(v: Partial<Admissions>, publish: boolean): Admissions {
  if (!Array.isArray(v?.paragraphs) || v.paragraphs.length > 40 || (publish && !v.paragraphs.length)) {
    throw new BadRequestException('招生简章最多 40 段，发布时至少须有一段正文。');
  }
  return {
    title: field(v.title, '简章标题', 80),
    paragraphs: v.paragraphs.map((p, i) => field(p, `第 ${i + 1} 段`, 2000)),
  };
}

// 图片只在顶层块登记 source_id，交由现有发布触发器逐项核对。
export function encode(value: Content) {
  if ('paragraphs' in value) {
    return { title: value.title, body: { blocks: value.paragraphs.map(text => ({ type: 'paragraph', text })) }, ids: [] };
  }
  const { name, hero, logo, questions, ...settings } = value;
  const images = Object.entries({ hero, logo }).map(([slot, id]) =>
    uuid.test(id) ? { type: 'image', slot, source_id: id } : { type: 'image', slot, preset: id });
  const blocks = [{ type: 'site', ...settings }, ...images, ...questions.map(q => ({ type: 'question', ...q }))];
  return { title: name, body: { blocks }, ids: [...new Set([hero, logo].filter(id => uuid.test(id)))] };
}

export function decodeHome(title: string, body: Body): Home {
  const { blocks } = body;
  const pick = (slot: string) => {
    const b = blocks.find(x => x.type === 'image' && x.slot === slot);
    return (b?.source_id ?? b?.preset) as string;
  };
  return validateHome({
    ...blocks.find(x => x.type === 'site'), name: title, hero: pick('hero'), logo: pick('logo'),
    questions: blocks.filter(x => x.type === 'question').map(x => ({
      question: x.question as string, answer: x.answer as string,
    })),
  });
}

// 不把其他同学已写入的未知字段或非文字内容静默删掉。
export function decodeDocument(key: Section, title: string, body: Body): Content {
  try {
    const result = key === 'home' ? decodeHome(title, body) :
      validateAdmissions({ title, paragraphs: body.blocks.map(x => x.text as string) }, false);
    const encoded = encode(result);
    if (encoded.title === title && sameBody(encoded.body, body)) return result;
  } catch { /* 统一返回保留原稿的提示 */ }
  throw new ConflictException('已有稿件包含暂不支持的内容，工作台已保留原稿，请与开发同学核对。');
}
