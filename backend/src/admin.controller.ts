import {
  Body, Controller, Delete, Get, Header, HttpCode, Inject, Param, Post, Put,
  Req, Res, UploadedFile, UseGuards, UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { document, Editor, EditorGuard, save, type Change, type EditorRequest } from './editor.js';
import type { Section } from './content.js';
import { image, images, upload, withdraw } from './images.js';

@Controller('api/admin/session')
export class SessionController {
  constructor(@Inject(Editor) private readonly editor: Editor) {}

  @Post()
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  login(@Req() req: IncomingMessage, @Res({ passthrough: true }) res: ServerResponse,
        @Body('password') password: unknown) {
    return this.editor.login(req, res, password);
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

  @Get('workspace')
  workspace(@Req() req: EditorRequest) {
    return this.editor.transaction(async db => ({
      editor: req.member.name,
      home: await document(db, 'home'),
      admissions: await document(db, 'admissions'),
      images: await images(db),
    }));
  }

  @Put('pages/:key')
  save(@Param('key') key: Section, @Body() input: Change) {
    return this.editor.transaction(async db => save(db, await this.editor.active(db), key, input));
  }

  @Post('images')
  @UseInterceptors(FileInterceptor('file', {
    limits: { fileSize: 5 * 1024 * 1024, files: 1, fields: 3, fieldSize: 1024 },
  }))
  upload(@UploadedFile() file: { buffer: Buffer } | undefined, @Body() fields: Record<string, string>) {
    return upload(this.editor, file?.buffer, fields);
  }

  @Get('images/:id')
  @Header('X-Content-Type-Options', 'nosniff')
  preview(@Param('id') id: string) {
    return this.editor.transaction(db => image(db, id, true));
  }

  @Delete('images/:id')
  @HttpCode(204)
  withdraw(@Param('id') id: string) {
    return this.editor.transaction(async db => {
      await this.editor.active(db);
      await withdraw(db, id);
    });
  }
}
