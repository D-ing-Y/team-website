export type Person = {id:string; name:string; group:string};
export type Child = Person & {alias:string};
export type Link = {teacherId:string; childId:string};
export type Roster = {
  teachers:Person[]; children:Child[]; links:Link[];
  models:{observation:boolean; showcase:boolean};
};
export type RosterEdit =
  | ({kind:'teacher'|'child'; id?:string; name:string; group:string; alias?:string; teacherId?:string})
  | ({kind:'link'; active:boolean} & Link);
export type Speaker = 'teacher'|'child'|'other'|'unknown';
export type Clip = {speaker:Speaker; text:string; childId:string|null; skip:boolean; verified:boolean};
export type Observation = {childId:string; behavior:string; feedback:string; note:string; checked:boolean};
export type Display = {title:string; text:string};
export type Lesson = {
  teacherId:string; date:string; topic:string; clips:Clip[]; observations:Observation[]; display:Display;
};
export type LessonRecord = {id:string; version:number; archived:boolean; live:boolean; value:Lesson};
export type ChangeLesson = {base:number; reviewed?:boolean} & (
  | {action:'draft'|'archive'; value:Lesson}
  | {action:'publish'; display:Display}
  | {action:'withdraw'}
);
export type LessonSummary = {
  id:string; date:string; topic:string; teacher:string; archived:boolean; live:boolean;
  note?:string; behavior?:string; feedback?:string;
};
export type Lessons = {items:LessonSummary[]; more:boolean};
export type ComposeLesson = {kind:'observation'|'showcase'; text:string; reviewed:boolean};
