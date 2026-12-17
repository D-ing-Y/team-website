import type { Admissions, GuideItem, GuideSchema, InfoKey } from '../../shared/site.js';

// 公开渲染、表单与服务端校验共用字段定义。存稿使用稳定的键，中文标签可以调整。
export const schema: GuideSchema = {
  about: { name: '园所介绍', groups: [
    { kind: 'identity', label: '园所档案', photo: '园所外观', limit: 1, fields: [
      ['name', '幼儿园全称'], ['short', '简称'], ['english', '英文名称'], ['founded', '创办时间'],
      ['sites', '校区名称'], ['color', '品牌主色（深色）', 'color'], ['link', '公开宣传册', 'link']] },
    { kind: 'mission', label: '教育理念', limit: 1, fields: [['name', '理念标题'], ['text', '教育理念与采用蒙氏教育的初衷', 'area']] },
    { kind: 'feature', label: '办学特色', limit: 5, fields: [['name', '特色名称'], ['text', '孩子如何体验', 'area']] },
    { kind: 'honor', label: '认证与合作', photo: '公开证明', fields: [['name', '认证、合作或荣誉名称'], ['text', '颁发单位、时间与说明', 'area'], ['link', '核验来源', 'link']] },
  ] },
  programs: { name: '班级与课程', groups: [
    { kind: 'class', label: '班级设置', photo: '班级环境', fields: [
      ['name', '班级名称'], ['age', '招收年龄'], ['mix', '混龄情况'], ['size', '班级人数'], ['staff', '师资配置'],
      ['text', '主要课程与教育目标', 'area']] },
    { kind: 'domain', label: '蒙氏五大领域', limit: 5, photo: '教具或活动照片', fields: [
      ['name', '领域名称'], ['text', '学习内容与培养目标', 'area'], ['example', '教具与活动示例', 'area']] },
    { kind: 'specialty', label: '特色课程', photo: '课程照片', fields: [['name', '课程名称'], ['text', '课程说明', 'area']] },
    { kind: 'method', label: '教学方式', fields: [['name', '主题'], ['text', '自主学习、混龄教学或幼小衔接安排', 'area']] },
  ] },
  team: { name: '师资团队', groups: [
    { kind: 'staff', label: '园长与教师', photo: '已获同意的照片', fields: [
      ['name', '公开称呼'], ['role', '岗位'], ['classroom', '任教班级'], ['years', '教龄'],
      ['education', '教育经历', 'area'], ['training', '教师资格、蒙氏认证与培训', 'area'], ['text', '个人介绍', 'area']] },
    { kind: 'teamwork', label: '团队协作', photo: '团队合照', fields: [['name', '班级或团队名称'], ['text', '主教、助教与保育人员的分工', 'area']] },
  ] },
  campus: { name: '园所环境', groups: [
    { kind: 'scale', label: '园区概况', photo: '大门或园区全景', fields: [
      ['name', '校区名称'], ['area', '园所面积'], ['rooms', '教室数量'], ['outside', '户外面积'], ['text', '主要设施', 'area']] },
    { kind: 'room', label: '教室与教具', photo: '教室或教具照片', fields: [
      ['name', '区域名称'], ['classroom', '班级或位置'], ['text', '空间布置与教具用途', 'area']] },
    { kind: 'space', label: '户外与生活空间', photo: '空间照片', fields: [['name', '空间名称'], ['text', '设施与用途', 'area']] },
  ] },
  day: { name: '一日生活', groups: [
    { kind: 'time', label: '一日作息', fields: [['name', '活动'], ['time', '时间或时段'], ['text', '活动安排', 'area']] },
    { kind: 'meal', label: '膳食与食谱', photo: '餐点或食谱样表', fields: [['name', '餐次或适用日期'], ['text', '膳食安排', 'area']] },
    { kind: 'care', label: '健康与照护', fields: [['name', '保育环节'], ['text', '清洁、晨检、午睡看护与安全照护', 'area']] },
    { kind: 'pickup', label: '接送与家园沟通', fields: [['name', '服务事项'], ['text', '接送时间、校车、延时服务或沟通渠道', 'area']] },
  ] },
  admissions: { name: '招生简章', groups: [
    { kind: 'intake', label: '招生安排', fields: [
      ['name', '适用学年与班级'], ['site', '适用校区'], ['start', '报名开始'], ['end', '报名截止'], ['age', '年龄范围'],
      ['places', '招生人数'], ['text', '报名条件、插班与招满安排', 'area']] },
    { kind: 'material', label: '报名材料', fields: [['name', '材料名称'], ['text', '提交时间、方式与要求', 'area']] },
    { kind: 'step', label: '入园流程', fields: [['name', '步骤名称'], ['text', '办理说明', 'area']] },
    { kind: 'fees', label: '收费说明', fields: [['name', '收费项目'], ['text', '金额、计费周期或咨询方式', 'area']] },
    { kind: 'apply', label: '报名渠道', photo: '报名二维码', fields: [['name', '报名平台或方式'], ['text', '报名指引', 'area'], ['link', '前往报名平台', 'link']] },
  ] },
  visit: { name: '联系与参观', groups: [
    { kind: 'contact', label: '各校区联系方式', photo: '公众号或微信二维码', fields: [
      ['name', '校区名称'], ['address', '详细地址'], ['phone', '招生电话', 'phone'], ['hours', '咨询时间'],
      ['wechat', '官方微信或公众号'], ['map', '打开地图', 'link'], ['text', '入口与交通指引', 'area']] },
    { kind: 'tour', label: '参观指引', photo: '园区入口', fields: [
      ['name', '参观主题或校区'], ['text', '是否接受预约、参观时间及方式', 'area'], ['link', '预约参观', 'link']] },
  ] },
};
export const keys = Object.keys(schema) as InfoKey[];
export const exampleImages = ['hero-classroom', 'learning-blocks', 'creative-hands'];
const item = (kind: string, name: string, text: string, extra = {}, image = 'none', alt = ''): GuideItem =>
  ({ kind, values: { name, ...(text ? { text } : {}), ...extra }, image, alt });

// 只供演示环境首次展示。不虚构园方资质、联系方式、师生身份和招生承诺。
const examples: Record<InfoKey, [string, GuideItem[]]> = {
  about: ['推开教室的门，先看看孩子伸手就能拿到什么。一只小水壶、一块抹布、一本摊开的绘本，都可以成为孩子独立完成一件事的起点。', [
    item('identity', process.env.SITE_NAME?.trim() || '示范幼儿园', '', {}, 'hero-classroom', '阳光照进摆着小木椅的教室'),
    item('mission', '让孩子试一试，也等一等', '孩子想给一盆花浇水时，大人可以先示范怎样托住壶底，再把水壶交给他。水洒出来了，旁边的小抹布能帮他把这件事做完。'),
    item('feature', '自己选择', '在有限的几种材料中做选择，想清楚今天先做什么。'),
    item('feature', '完整地做一件事', '从取用、练习到归位，给孩子足够的时间和空间。'),
    item('feature', '学会一起生活', '等待同伴用完一件教具，或邀请朋友一起整理桌面。'),
  ]],
  programs: ['从照顾自己到理解身边的世界，看看不同年龄的孩子可以怎样学习。', [
    item('class', '托班', '学着换鞋、洗手、把小杯子放回原处，在熟悉的生活节奏中慢慢适应集体。', { age: '2–3 岁' }),
    item('class', '儿童之家', '从搭建、配对和讲述开始，在自己选择的工作中练习专注，也学着留意同伴的需要。', { age: '3–6 岁', mix: '混龄示例' }, 'learning-blocks', '孩子用不同颜色的积木搭建'),
    item('domain', '日常生活', '练习舀、夹、倒和整理，让双手的动作更准确，逐步学会照顾自己。', { example: '把壶里的水平均分到两只杯子里。' }),
    item('domain', '感官', '用眼睛、耳朵和双手辨认大小、声音与质地，再试着分类、排序。', { example: '找出两块触感相同的布料。' }),
    item('domain', '语言', '把听到的声音和熟悉的事物联系起来，用自己的话讲一个小故事。', { example: '按先后顺序讲出三幅图里的故事。' }),
    item('domain', '数学', '先摸到、数到具体的量，再认识数字和数量的关系。', { example: '为每一个数字配上相应数量的木棒。' }),
    item('domain', '文化', '从身边的植物、地形与节气出发，观察环境的变化。', { example: '比较几种不同形状的叶片，画出它们的叶脉。' }),
    item('specialty', '色彩与表达', '用两种颜色调出新颜色，给它取一个名字，说说在哪里见过它。', {}, 'creative-hands', '用彩笔为纸上的圆形上色'),
    item('method', '混龄班里怎样学习？', '年龄小的孩子可以先看同伴如何使用材料，熟练的孩子则有机会把过程讲给别人听。'),
  ]],
  team: ['家长来园时，可以从一次晨间交接、一段教具示范，了解不同岗位的老师怎样陪伴孩子。', [
    item('staff', '班级主教', '观察孩子对什么感兴趣，判断何时需要示范，何时可以把时间留给孩子。'),
    item('staff', '班级助教', '准备好活动材料，留意孩子需要帮助的时刻，协助记录日常观察。'),
    item('teamwork', '一次交接里，老师们关注什么？', '从进班时的情绪到午休和进餐，老师之间分享观察，再把具体的生活片段讲给家长听。'),
  ]],
  campus: ['把视线放低到孩子的高度，看看他们怎样找到想读的书、取出材料，又怎样安静地把它们送回原处。', [
    item('room', '教室里的低矮桌椅', '桌椅的高度、走道的宽度，会影响孩子能否自己坐下、起身和移动。', {}, 'hero-classroom', '窗边的木桌与小椅子'),
    item('room', '生活练习区', '小托盘里放着水壶和两只杯子，方便孩子端起一整套材料。'),
    item('room', '阅读角', '封面朝外的绘本让还不识字的孩子也能选到自己喜欢的故事。'),
    item('space', '户外观察角', '一片树荫、几株小苗，就是观察季节变化的好地方。'),
  ]],
  day: ['从清晨的问候到傍晚的告别，一起看看孩子一天里学习、游戏和休息的节奏。以下作息只作示例。', [
    ...[['08:00', '入园与早餐', '和老师问好，把随身物品放回自己的位置。'], ['09:00', '自主工作', '选择材料，专注练习，完成后整理归位。'],
      ['10:30', '户外活动', '走、跑、跳，在自然里发现新的变化。'], ['11:30', '午餐', '一起准备餐桌，练习自己进餐。'],
      ['12:30', '午休', '在安静的环境里放松和休息。'], ['15:00', '点心与游戏', '补充能量，和伙伴读绘本、做手工。'],
      ['16:30', '离园', '收好物品，和老师、朋友道别。']].map(([time, name, text]) => item('time', name!, text!, { time })),
    item('meal', '每天吃些什么？', '参观时可向园方了解当周食谱、餐点次数，以及如何提前说明食物过敏情况。'),
    item('care', '从入园到午休', '建议了解晨间检查、日常清洁、午睡巡视及身体不适时的家园沟通流程。'),
    item('pickup', '放学前的交接', '接送时间、委托接送要求、校车和延时服务请向园方确认。'),
  ]],
  admissions: ['', [
    item('intake', '招生对象与时间', '请核对适用学年、班级和出生日期范围。示例班级的年龄段不作为报名条件。'),
    item('material', '材料准备', '请先向园方确认材料清单和提交方式。本站不收集儿童证件或家庭资料。'),
    item('step', '咨询班级', '确认适龄班级、报名时间和名额。'), item('step', '了解园所', '咨询是否可以预约参观，并了解一日安排。'),
    item('step', '按通知报名', '根据园方正式通知准备材料，核对提交渠道和时间。'),
    item('fees', '费用咨询', '咨询时请分别确认保教费、餐费、计费周期以及其他可选项目。'),
  ]],
  visit: ['想了解哪一个班？可以先记下希望入园的月份、想了解的班级和方便参观的时间。', [
    item('tour', '参观前，先和老师约好时间', '请先通过园方已公布的官方渠道确认参观安排、园区入口和到访要求。当前演示页不接受在线预约。'),
    item('tour', '带着问题看教室', '不妨留意孩子怎样选择材料，老师怎样回应求助。离开前，还可以问问每天怎样与老师沟通。'),
  ]],
};

export function initialPage(key: InfoKey): Admissions {
  const demo = process.env.SEED_DEMO === 'true' && key !== 'admissions';
  const [intro, items] = examples[key];
  return { title: schema[key].name, paragraphs: demo ? [intro] : [],
    guide: { visible: true, demo, items: demo ? structuredClone(items) : [] } };
}

export function withSampleDetails(key: InfoKey, page: Admissions): Admissions {
  if (key === 'admissions' && !page.guide && process.env.SEED_DEMO === 'true' && page.title === '招生简章（演示）' &&
      page.paragraphs[0] === '本页用于演示官网发布流程，所列内容仅供开发联调。') {
    return { ...page, guide: { visible: true, demo: true, items: structuredClone(examples.admissions[1]) } };
  }
  return page;
}
