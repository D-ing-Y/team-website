import { BadRequestException, Body, Controller, Get, Header, Inject, Param, Put, Query, Req, UseGuards } from '@nestjs/common';
import type { ChangeLesson, ComposeLesson, RosterEdit } from '../../../shared/classroom.js';
import { field } from '../content.js';
import { Editor, EditorGuard, type EditorRequest } from '../editor.js';
import { GeoAdminGuard } from './auth.js';
import { assertAnonymous, changeLesson, editRoster, lesson, lessons, privateNames, roster } from './classroom.js';
import { composeLesson, modelState } from './classroom-generation.js';
import { pageIndex } from './stories.js';

@Controller('api/geo/writer/classroom')
@UseGuards(EditorGuard,GeoAdminGuard)
export class ClassroomController {
  constructor(@Inject(Editor) private readonly editor:Editor){}

  @Get()
  @Header('Cache-Control','private, no-store')
  async directory(){
    const models=await modelState();
    return this.editor.transaction(async db=>({...await roster(db),models}));
  }

  @Put('roster')
  @Header('Cache-Control','private, no-store')
  async update(@Req() req:EditorRequest,@Body() input:RosterEdit){
    const models=await modelState();
    return this.editor.transaction(async db=>{
      await this.editor.writer(db,req);
      const id=await editRoster(db,input);
      return {id,roster:{...await roster(db),models}};
    });
  }

  @Get('lessons')
  @Header('Cache-Control','private, no-store')
  list(@Query('page') page?:string,@Query('childId') childId?:string){
    return this.editor.transaction(db=>lessons(db,pageIndex(page),childId));
  }

  @Get('lessons/:id')
  @Header('Cache-Control','private, no-store')
  read(@Param('id') id:string){
    return this.editor.transaction(db=>lesson(db,id));
  }

  @Put('lessons/:id')
  @Header('Cache-Control','private, no-store')
  save(@Req() req:EditorRequest,@Param('id') id:string,@Body() input:ChangeLesson){
    return this.editor.transaction(async db=>changeLesson(db,(await this.editor.writer(db,req)).id,id,input));
  }

  @Put('compose')
  @Header('Cache-Control','private, no-store')
  async compose(@Req() req:EditorRequest,@Body() input:ComposeLesson){
    if(input?.reviewed!==true||!['observation','showcase'].includes(input.kind))
      throw new BadRequestException('请核对脱敏材料和用途。');
    const check=(text:string)=>this.editor.transaction(async db=>{
      await this.editor.writer(db,req);
      assertAnonymous(text,await privateNames(db));
    });
    const source=field(input.text,'脱敏材料',8000);
    await check(source);
    const text=await composeLesson(input.kind,source);
    await check(text);
    return {text};
  }
}
