import { BadRequestException, ConflictException } from '@nestjs/common';
import { isDeepStrictEqual as sameBody } from 'node:util';
import type { Admissions, GuideItem, Home, InfoKey, PageKey } from '../../shared/site.js';
import { exampleImages, schema } from './guide.js';

export type Section = PageKey;
export type Content = Home | Admissions;
type Block = Record<string, unknown>;
export type Body = { blocks: Block[] };

export function initialHome(): Home {
  const demo = process.env.SEED_DEMO === 'true';
  const name = process.env.SITE_NAME?.trim() || '示范幼儿园';
  return {
    name, description: `了解${name}的班级课程、教师团队、园所环境与一日生活，查阅招生简章和参观指引。`,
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

export function validatePage(key: InfoKey, v: Partial<Admissions>, publish: boolean): Admissions {
  if (!Array.isArray(v?.paragraphs) || v.paragraphs.length > 40) {
    throw new BadRequestException('请检查正文，最多 40 段。');
  }
  const page: Admissions = {
    title: field(v.title, '页面标题', 80),
    paragraphs: v.paragraphs.map((p, i) => field(p, `第 ${i + 1} 段`, 2000)),
  };
  if (v.guide === undefined && key === 'admissions') {
    if (publish && !page.paragraphs.length) throw new BadRequestException('请填写简章正文或招生安排。');
    return page;
  }
  const guide = v.guide;
  if (!guide || typeof guide.visible !== 'boolean' || typeof guide.demo !== 'boolean' ||
      (key === 'admissions' && !guide.visible) || !Array.isArray(guide.items) || guide.items.length > 80) {
    throw new BadRequestException('请检查栏目设置，每页最多 80 项。');
  }
  const counts = new Map<string, number>();
  const items = guide.items.map((entry): GuideItem => {
    const group = schema[key].groups.find(g => g.kind === entry?.kind);
    if (!group || !entry.values || typeof entry.values !== 'object' || Array.isArray(entry.values) ||
        Object.keys(entry.values).some(k => !group.fields.some(f => f[0] === k))) {
      throw new BadRequestException('栏目包含未支持的内容，请刷新后核对。');
    }
    const n = (counts.get(group.kind) ?? 0) + 1;
    counts.set(group.kind, n);
    if (n > (group.limit ?? 40)) throw new BadRequestException(`请检查「${group.label}」的条目数量。`);
    const values: Record<string, string> = {};
    for (const [id, label, type] of group.fields) {
      const max = type === 'area' ? 2000 : type === 'link' ? 1024 : 160;
      const value = field(entry.values[id] ?? '', label, max, id !== 'name' || !publish || !guide.visible);
      if (!value) continue;
      if (type === 'link' && !validLink(value)) throw new BadRequestException(`「${label}」需要完整的 HTTPS 网址。`);
      if (type === 'phone' && (!/^\+?[\d() -]{5,32}$/.test(value) || value.replace(/\D/g, '').length < 5)) {
        throw new BadRequestException('请填写有效联系电话，每个校区填写一个号码。');
      }
      if (type === 'color' && !/^#[\da-fA-F]{6}$/.test(value)) throw new BadRequestException('请选择有效的主色。');
      values[id] = value;
    }
    const image = entry.image;
    if (typeof image !== 'string' || (image !== 'none' && (!group.photo ||
      (!uuid.test(image) && !(guide.demo && exampleImages.includes(image)))))) {
      throw new BadRequestException('请替换或移除示意照片，再取消演示标记。');
    }
    return { kind: group.kind, values, image, alt: field(entry.alt, '图片说明', 100, true) };
  });
  if (publish && key === 'admissions' && !page.paragraphs.length && !counts.has('intake')) {
    throw new BadRequestException('没有简章原文时，请至少填写一项招生安排。');
  }
  if (publish && guide.visible && !items.length && !page.paragraphs.length) throw new BadRequestException('请先填写正文或栏目内容，或选择隐藏栏目。');
  return { ...page, guide: { visible: guide.visible, demo: guide.demo, items } };
}

function validLink(value: string) {
  try {
    const url = new URL(value);
    return /^https:\/\//i.test(value) && url.protocol === 'https:' && !url.username && !url.password && !/\s/.test(value);
  } catch { return false; }
}

// 图片只在顶层块登记 source_id，交由现有发布触发器逐项核对。
export function encode(value: Content) {
  if ('paragraphs' in value) {
    const blocks: Block[] = value.paragraphs.map(text => ({ type: 'paragraph', text }));
    const ids = new Set<string>();
    if (value.guide) {
      const { visible, demo, items } = value.guide;
      blocks.push({ type: 'guide', visible, demo });
      for (const { image, ...entry } of items) {
        if (uuid.test(image)) ids.add(image);
        blocks.push({ type: 'entry', ...entry, ...(uuid.test(image) ? { source_id: image } : { preset: image }) });
      }
    }
    return { title: value.title, body: { blocks }, ids: [...ids] };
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
    const info = body.blocks.find(b => b.type === 'guide');
    const result = key === 'home' ? decodeHome(title, body) : validatePage(key, {
      title, paragraphs: body.blocks.filter(b => b.type === 'paragraph').map(x => x.text as string),
      guide: info ? {
        visible: info.visible as boolean, demo: info.demo as boolean,
        items: body.blocks.filter(b => b.type === 'entry').map(b => ({
          kind: b.kind as string, values: b.values as Record<string, string>, image: (b.source_id ?? b.preset) as string, alt: b.alt as string,
        })),
      } : undefined,
    }, false);
    const encoded = encode(result);
    if (encoded.title === title && sameBody(encoded.body, body)) return result;
  } catch { /* 统一返回保留原稿的提示 */ }
  throw new ConflictException('已有稿件包含暂不支持的内容，工作台已保留原稿，请与开发同学核对。');
}
