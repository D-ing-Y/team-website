import {
  BadRequestException, Body, ConflictException, Controller, Delete, ForbiddenException, Get, Header, HttpCode, Inject, Param, Post, Put,
  Req, Res, UploadedFile, UseGuards, UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { document, Editor, EditorGuard, save, type Change, type EditorRequest } from './editor.js';
import type { Section } from './content.js';
import { keys, schema } from './guide.js';
import { image, images, upload, withdraw } from './images.js';
import { accountList, disable, invite, loginId, loginName, subject, temporaryUntil, username } from './accounts.js';

@Controller('api/admin/session')
export class SessionController {
  constructor(@Inject(Editor) private readonly editor: Editor) {}

  @Post()
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  login(@Req() req: IncomingMessage, @Res({ passthrough: true }) res: ServerResponse,
        @Body() input: { username: unknown; password: unknown }) {
    return this.editor.login(req, res, input);
  }

  @Delete()
  @HttpCode(204)
  logout(@Req() req: IncomingMessage, @Res({ passthrough: true }) res: ServerResponse) {
    this.editor.logout(req, res);
  }
}

@Controller('api/admin')
@UseGuards(EditorGuard)
export class AdminController {
  constructor(@Inject(Editor) private readonly editor: Editor) {}

  @Put('password')
  password(@Req() req: EditorRequest, @Res({ passthrough: true }) res: ServerResponse,
           @Body() input: { current: unknown; password: unknown }) {
    return this.editor.password(req, res, input);
  }

  @Get('accounts')
  accounts(@Req() req: EditorRequest) {
    if (req.session.username !== 'admin') throw new ForbiddenException('仅主管理员可管理账号。');
    return accountList();
  }

  @Post('accounts')
  @HttpCode(200)
  async manage(@Req() req: EditorRequest, @Body() input: { username: unknown; action: string }) {
    if (req.session.username !== 'admin') throw new ForbiddenException('仅主管理员可管理账号。');
    const name = username(input?.username);
    if (name === 'admin' || loginId(name) === 'admin') throw new BadRequestException('请使用修改密码功能管理自己的账号。');
    if (input.action === 'disable') return disable(name);
    if (!['invite', 'reset'].includes(input.action)) throw new BadRequestException('未知的账号操作。');
    await this.editor.transaction(async db => {
      await this.editor.writer(db, req);
      await db.query('INSERT INTO core.member(auth_subject,display_name) VALUES($1,$2) ON CONFLICT(auth_subject) DO NOTHING',
        [subject(name), name]);
      await this.editor.active(db, name);
    });
    return invite(name, input.action === 'reset');
  }

  @Get('workspace')
  workspace(@Req() req: EditorRequest) {
    return this.editor.transaction(async db => {
      const info: Record<string, Awaited<ReturnType<typeof document>>> = {};
      for (const key of keys) {
        try {
          info[key] = await document(db, key);
        } catch (error) {
          // 一个栏目被新版工具写入未知格式时，仅暂停该栏编辑。保存接口依旧无条件核对原稿。
          if (!(error instanceof ConflictException)) throw error;
          info[key] = { unavailable: error.message, version: 0, live: null, history: [],
            value: { title: schema[key].name, paragraphs: [] } };
        }
      }
      return {
        editor: req.member.name,
        username: loginName(req.session.username),
        canManageAccounts: req.session.username === 'admin',
        temporaryUntil: temporaryUntil(req.session.username),
        home: await document(db, 'home'),
        schema, ...info,
        images: await images(db),
      };
    });
  }

  @Put('pages/:key')
  save(@Req() req: EditorRequest, @Param('key') key: Section, @Body() input: Change) {
    return this.editor.transaction(async db => save(db, await this.editor.writer(db, req), key, input));
  }

  @Post('images')
  @UseInterceptors(FileInterceptor('file', {
    limits: { fileSize: 5 * 1024 * 1024, files: 1, fields: 3, fieldSize: 1024 },
  }))
  upload(@Req() req: EditorRequest, @UploadedFile() file: { buffer: Buffer } | undefined, @Body() fields: Record<string, string>) {
    return upload(this.editor, req, file?.buffer, fields);
  }

  @Get('images/:id')
  @Header('X-Content-Type-Options', 'nosniff')
  preview(@Param('id') id: string) {
    return this.editor.transaction(db => image(db, id, true));
  }

  @Delete('images/:id')
  @HttpCode(204)
  withdraw(@Req() req: EditorRequest, @Param('id') id: string) {
    return this.editor.transaction(async db => {
      await this.editor.writer(db, req);
      await withdraw(db, id);
    });
  }
}

@Controller('api/admin/activate')
export class ActivationController {
  constructor(@Inject(Editor) private readonly editor: Editor) {}

  @Post()
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  activate(@Req() req: IncomingMessage, @Res({ passthrough: true }) res: ServerResponse,
           @Body() input: { username: unknown; password: unknown; token: unknown }) {
    return this.editor.activate(req, res, input);
  }
}
