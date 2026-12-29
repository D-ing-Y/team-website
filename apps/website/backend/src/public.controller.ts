import {
  BadRequestException,
  Controller,
  Get,
  Header,
  Logger,
  NotFoundException,
  OnModuleDestroy,
  Param,
  Query,
  ServiceUnavailableException,
} from '@nestjs/common';
import { Pool } from 'pg';
import { decodeDocument, decodeHome, initialHome, uuid } from './content.js';
import { initialPage, keys, schema, withSampleDetails } from './guide.js';
import type { Admissions, GuideBook } from '../../shared/site.js';
import { image } from './images.js';
import { pageIndex, publicStories } from './geo/stories.js';

interface PublishedPage {
  path: string;
  title: string;
  body: { blocks: Record<string, unknown>[] };
  published_at: Date;
}

const pagePath = /^\/(?:[^/?#\s\p{Cc}]+(?:\/[^/?#\s\p{Cc}]+)*)?$/u;

@Controller('api')
export class PublicController implements OnModuleDestroy {
  private readonly db = new Pool({
    max: 5,
    connectionTimeoutMillis: 3000,
    statement_timeout: 4000,
    query_timeout: 5000,
  });

  constructor() {
    this.db.on('error', () => Logger.warn('空闲数据库连接已断开'));
  }

  async onModuleDestroy() {
    await this.db.end();
  }

  @Get('health')
  @Header('Cache-Control', 'no-store')
  async health() {
    try {
      await this.db.query('SELECT path, title, body, published_at FROM web.servable_page LIMIT 0');
      return { status: 'ok', database: 'ok' };
    } catch {
      throw new ServiceUnavailableException({ status: 'unavailable', database: 'unavailable' });
    }
  }

  @Get('home')
  @Header('Cache-Control', 'no-store')
  async home() {
    try {
      const { rows: [page] } = await this.db.query<PublishedPage & { images: string[] }>(
        `SELECT title, body, ARRAY(SELECT m.source_id FROM web.servable_media m
          WHERE m.revision_id=p.revision_id AND m.object_key='site/' || m.source_id::text || '.webp') images
          FROM web.servable_page p WHERE path=$1`, ['/'],
      );
      if (!page) return initialHome();
      const home = decodeHome(page.title, page.body);
      for (const slot of ['hero', 'logo'] as const) {
        if (uuid.test(home[slot]) && !page.images.includes(home[slot])) home[slot] = 'none';
      }
      return home;
    } catch {
      throw new ServiceUnavailableException('暂时无法读取首页');
    }
  }

  @Get('guide')
  @Header('Cache-Control', 'no-store')
  async guide(): Promise<GuideBook> {
    try {
      const { rows } = await this.db.query<PublishedPage & { images: string[] }>(
        `SELECT path,title,body,published_at,ARRAY(SELECT m.source_id FROM web.servable_media m
          WHERE m.revision_id=p.revision_id AND m.object_key='site/' || m.source_id::text || '.webp') images
          FROM web.servable_page p WHERE path=ANY($1::text[])`, [keys.map(k => '/' + k)],
      );
      const pages: GuideBook['pages'] = {};
      for (const key of keys) {
        const row = rows.find(r => r.path === '/' + key);
        if (!row && (key === 'admissions' || process.env.SEED_DEMO !== 'true')) continue;
        if (row && key !== 'admissions' && !row.body.blocks.some(b => b.type === 'guide')) continue;
        let page: Admissions;
        try {
          page = row ? withSampleDetails(key, decodeDocument(key, row.title, row.body) as Admissions) : initialPage(key);
        } catch { continue; } // 未支持的旧版格式不作为新栏目展示。
        if (page.guide && !page.guide.visible) continue;
        for (const item of page.guide?.items ?? []) {
          if (uuid.test(item.image) && !row?.images.includes(item.image)) item.image = 'none';
        }
        pages[key] = { ...page, updated: row?.published_at.toISOString() ?? null };
      }
      if (pages.day) {
        const result=await this.db.query<{title:string;text:string}>(`SELECT title,body#>>'{blocks,0,text}' AS text
          FROM web.servable_page WHERE path LIKE '/day/teaching/%' AND body#>>'{blocks,0,type}'='teaching'
          ORDER BY published_at DESC,path`);
        if(result.rowCount)return {pages,schema,teaching:result.rows};
      }
      return { pages, schema };
    } catch {
      throw new ServiceUnavailableException('暂时无法读取园所资料。');
    }
  }

  @Get('activities')
  @Header('Cache-Control','no-store')
  async stories(@Query('page') page?: string, @Query('category') category?: string) {
    return publicStories(this.db, pageIndex(page), category).catch(error => {
      if (error instanceof BadRequestException) throw error;
      throw new ServiceUnavailableException('暂时无法读取园所动态。');
    });
  }

  @Get('activities/:id')
  @Header('Cache-Control','no-store')
  async story(@Param('id') id: string) {
    const result = await publicStories(this.db,0,undefined,id).catch(error => {
      if (error instanceof NotFoundException) throw error;
      throw new ServiceUnavailableException('暂时无法读取文章。');
    });
    return result.articles[0];
  }

  @Get('images/:id')
  @Header('Cache-Control', 'no-store')
  @Header('X-Content-Type-Options', 'nosniff')
  image(@Param('id') id: string) { return image(this.db, id); }

  @Get('pages')
  @Header('Cache-Control', 'no-store')
  async page(@Query('path') path: unknown) {
    if(typeof path==='string' && path.startsWith('/day/teaching/'))throw new NotFoundException('请到一日生活查看。');
    if (typeof path !== 'string' || !pagePath.test(path)) {
      throw new BadRequestException('请提供有效的页面路径');
    }

    let page: PublishedPage | undefined;
    try {
      const result = await this.db.query<PublishedPage>(
        'SELECT path, title, body, published_at FROM web.servable_page WHERE path = $1',
        [path],
      );
      page = result.rows[0];
    } catch {
      throw new ServiceUnavailableException('暂时无法读取页面');
    }
    if (!page || page.body.blocks.some(b => b.type === 'guide' && b.visible === false)) {
      throw new NotFoundException('页面尚未发布');
    }

    // 白名单输出文字段落。素材有单独的授权和撤回规则，不能直接透传内容块。
    const blocks = page.body.blocks
      .filter((block) => (
        block.type === 'paragraph' && typeof block.text === 'string' && !('source_id' in block)
      ))
      .map((block) => ({ type: 'paragraph', text: block.text }));
    return {
      path: page.path,
      title: page.title,
      body: { blocks },
      publishedAt: page.published_at.toISOString(),
    };
  }
}
