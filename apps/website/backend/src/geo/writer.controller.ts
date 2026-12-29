import { Body, Controller, Get, HttpCode, Inject, Param, Post, Put, Query, Req, UseGuards } from '@nestjs/common';
import type { WritingInput } from '../../../shared/site.js';
import { Editor, EditorGuard, type EditorRequest } from '../editor.js';
import { images } from '../images.js';
import type { Body as PageBody } from '../content.js';
import { GeoAdminGuard } from './auth.js';
import { generate, material, ready } from './generate.js';
import { assertAnonymous, privateNames } from './classroom.js';
import { authorized, changeStory, manuscripts, pageIndex, schoolForWriting } from './stories.js';

@Controller('api/geo/writer')
@UseGuards(EditorGuard, GeoAdminGuard)
export class WriterController {
  constructor(@Inject(Editor) private readonly editor: Editor) {}

  @Get()
  async desk(@Query('page') page?: string) {
    const index = pageIndex(page);
    const available = await ready();
    return this.editor.transaction(async db => ({
      ready:available, images:await images(db), ...await manuscripts(db,index),
    }));
  }

  @Post('generate')
  @HttpCode(200)
  async compose(@Req() req: EditorRequest, @Body() input: WritingInput) {
    const source = material(input);
    const check = () => this.editor.transaction(async db => {
      await this.editor.writer(db,req);
      await authorized(db,source.ids);
      if (source.audioEvidence) assertAnonymous(source.audioEvidence,await privateNames(db));
    });
    await check();
    // 模型推理期间不占用数据库连接或持有行锁。只取已发布且非演示的首页园名。
    const school = await this.editor.transaction(async db => {
      const { rows } = await db.query<{title:string; body:PageBody}>(`SELECT r.title, r.body FROM web.page p
        JOIN content.revision r ON r.id=p.live_revision_id WHERE p.path='/'`);
      return schoolForWriting(rows[0], process.env.SITE_NAME);
    });
    const result = await generate(school,source);
    await check();
    return result;
  }

  @Put('articles/:id')
  change(@Req() req: EditorRequest, @Param('id') id: string, @Body() change: Parameters<typeof changeStory>[3]) {
    return this.editor.transaction(async db => changeStory(db,(await this.editor.writer(db,req)).id,id,change));
  }
}
