import type { FactClaim, FactReport } from '../../../shared/facts.js';
import type { SentimentSample } from '../../../shared/insights.js';
import type { InfoKey } from '../../../shared/site.js';
import { decodeDocument, type Body } from '../content.js';
import { percent, type BrandProfile } from './metrics.js';
import { brandMatcher, type BrandMatcher } from './brand-match.js';

const labels = {
  phone: '联系电话', address: '园所地址', founded: '创办年份', mission: '教育理念', nursery: '托育服务',
};
type Field = keyof typeof labels;
type Page = { path: string; title: string; body: Body };
const sections: InfoKey[] = ['about', 'visit', 'programs', 'day', 'admissions'];
const compact = (s: string) => s.normalize('NFKC').replace(/[\s*_\x60“”「」『』]/g, '').toLowerCase();

// Only explicit statements of availability count. A page with no nursery listing
// is not evidence that the kindergarten does not provide nursery care.
function nursery(s: string) {
  const match = s.match(/^(?:目前)?(暂不|暂未|暂无|不|未|无)?(?:提供|开设|开办|设有|设|有)?(?:小托班|托班|托育班|托育服务|托育)$/);
  return match && (match[1] ? '无' : '有');
}

function canonical(field: Field, value: string) {
  const text = compact(value).replace(/[。.]$/, '');
  if (/^(?:暂无|未填写|待补充|待定|尚未公布)$/.test(text)) return;
  if (field === 'phone') return text.replace(/\D/g, '').replace(/^86(?=1\d{10}$)/, '');
  if (field === 'founded') return text.match(/^(?:19|20)\d\d(?=年|$|[-./])/)?.[0];
  if (field === 'nursery') return nursery(text);
  return text;
}

// Input comes exclusively from web.servable_page. Never substitute initialPage,
// sample details or paragraphs unrelated to a structured field.
function officialValues(pages: Page[], names: Set<string>) {
  const values = new Map<Field, Set<string>>();
  function add(field: Field, value?: string) {
    if (!value || !canonical(field, value)) return;
    if (!values.has(field)) values.set(field, new Set());
    values.get(field)!.add(value);
  }
  for (const { path, title, body } of pages) {
    const section = sections.find(key => path === '/' + key);
    if (!section) continue;
    let page;
    try { page = decodeDocument(section, title, body); }
    catch { continue; }
    if (!('guide' in page) || !page.guide?.visible || page.guide.demo !== false) continue;
    for (const { kind, values: v } of page.guide.items) {
      if (kind === 'identity') {
        if (v.name && !names.has(compact(v.name))) return new Map<Field, Set<string>>();
        add('founded', v.founded);
      } else if (kind === 'contact') {
        add('phone', v.phone);
        add('address', v.address);
      } else if (kind === 'mission') {
        add('mission', v.name);
        add('mission', v.text);
      } else if (['class', 'intake', 'care', 'pickup'].includes(kind)) {
        add('nursery', v.name);
      }
    }
  }
  return values;
}

function attribute(text: string): [Field, string] | undefined {
  const part = text.replace(/^的/, '');
  if (/可能|疑似|据说|不详|不明|待核实|未公开|请咨询|暂无信息|暂未公布/.test(part)) return;
  const phone = part.match(/^(?:招生|咨询|联系|招生咨询)?(?:电话|热线|号码)(?:为|是|:)?(\+?[\d()-]{5,32})$/);
  if (phone && phone[1]!.replace(/\D/g, '').length >= 5) return ['phone', phone[1]!];
  const address = part.match(/^(?:(?:园所)?地址(?:为|是|:|位于)?|位于|坐落于)(.{4,160})$/);
  if (address && /[区县街路镇乡村道巷号弄]/.test(address[1]!)) return ['address', address[1]!];
  const founded = part.match(/^(?:创办|成立|建园)(?:时间|年份)?(?:为|是|于|:)?((?:19|20)\d\d)(?:年(?:\d{1,2}月)?)?$/);
  if (founded) return ['founded', founded[1]!];
  const mission = part.match(/^(?:教育|办园)理念(?:为|是|:)(.{2,160})$/);
  if (mission) return ['mission', mission[1]!];
  if (nursery(part)) return ['nursery', part];
}

// Only follow a brand into a contiguous list of its own attributes. Stop on
// another subject, an activity or an unrecognized clause.
function statements(answer: string, brand: string, match: BrandMatcher) {
  const result = new Map<Field, Set<string>>();
  let heading = false;
  for (const line of answer.split(/[。；;！!\n]/)) {
    const text = compact(line).replace(/^[#>\-•]*(?:\d+[.、)])?/, '');
    const first = match(text)[0];
    const local = first?.index === 0 && first.brand === brand;
    if (local && (text === first.label || text === first.label + ':')) {
      heading = true;
      continue;
    }
    if ((!local && !heading) || text.includes('?')) {
      heading = false;
      continue;
    }
    const fields = local ? text.slice(first.label.length).replace(/^[:,]/, '') : text;
    for (const clause of fields.split(',')) {
      const pair = attribute(clause);
      if (!pair) {
        heading = false;
        break;
      }
      const [field, value] = pair;
      if (!result.has(field)) result.set(field, new Set());
      result.get(field)!.add(value);
    }
  }
  return result;
}

export function factReport(samples: SentimentSample[], brand: string, pages: Page[],
    profiles: BrandProfile[] = [{ name: brand, aliases: [] }]): FactReport {
  const match = brandMatcher(profiles, compact);
  const known = officialValues(pages, new Set([brand, ...profiles[0]!.aliases].map(compact)));
  const normalized = new Map([...known].map(([field, values]) =>
    [field, new Set([...values].map(value => canonical(field, value)))] as const));
  const claims = new Map<Field, FactClaim[]>();
  let matched = 0, comparable = 0;
  for (const { id, day, platform, question, answer, mentioned } of samples) {
    if (!mentioned || !brand) continue;
    for (const [field, values] of statements(answer, brand, match)) {
      // One vote per answer and field. Contradictory values need review.
      const expected = normalized.get(field);
      const actual = [...values];
      const status = !expected ? 'missing' :
        actual.every(value => expected.has(canonical(field, value))) ? 'matched' : 'review';
      if (status !== 'missing') comparable++;
      if (status === 'matched') matched++;
      if (!claims.has(field)) claims.set(field, []);
      claims.get(field)!.push({ id, day, platform, question, excerpt: actual.join('、').slice(0, 240), status });
    }
  }
  const items = [...claims].map(([field, rows]) => ({
    label: labels[field], official: [...(known.get(field) ?? [])], claims: rows,
  }));
  return { matched, comparable, score: comparable ? percent(matched, comparable) : null, items };
}
