-- 一园一库。教师名册不授予登录权限，公开页面不引用名册或私有原文。
CREATE SCHEMA education;

CREATE TABLE education.teacher (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL CHECK (length(btrim(name)) BETWEEN 1 AND 40),
  class_label text NOT NULL CHECK (length(btrim(class_label)) BETWEEN 1 AND 40)
);
CREATE TABLE education.child (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL CHECK (length(btrim(name)) BETWEEN 1 AND 40),
  class_label text NOT NULL CHECK (length(btrim(class_label)) BETWEEN 1 AND 40),
  alias text NOT NULL DEFAULT '' CHECK (length(alias) <= 24)
);
-- 同班同名也允许，实际归属由 id 确定。解除带班不删除既有观察。
CREATE TABLE education.teaching (
  teacher_id uuid NOT NULL REFERENCES education.teacher,
  child_id uuid NOT NULL REFERENCES education.child,
  active boolean NOT NULL DEFAULT true,
  PRIMARY KEY (teacher_id,child_id)
);
CREATE INDEX teaching_by_child ON education.teaching(child_id,teacher_id);

CREATE TABLE education.lesson (
  id uuid PRIMARY KEY,
  teacher_id uuid NOT NULL REFERENCES education.teacher,
  topic text NOT NULL CHECK (length(btrim(topic)) BETWEEN 1 AND 100),
  occurred date NOT NULL,
  clips jsonb NOT NULL CHECK (jsonb_typeof(clips)='array' AND jsonb_array_length(clips)<=100),
  archived boolean NOT NULL DEFAULT false,
  version integer NOT NULL DEFAULT 1 CHECK (version>0),
  editor_id uuid NOT NULL REFERENCES core.member,
  updated timestamptz NOT NULL DEFAULT now(),
  display_title text NOT NULL DEFAULT '' CHECK (length(display_title)<=80),
  display_text text NOT NULL DEFAULT '' CHECK (length(display_text)<=3000),
  display_key uuid UNIQUE NOT NULL DEFAULT gen_random_uuid(),
  UNIQUE(id,teacher_id)
);
CREATE INDEX lesson_by_update ON education.lesson(updated DESC,id);
CREATE TABLE education.observation (
  lesson_id uuid NOT NULL,
  teacher_id uuid NOT NULL,
  child_id uuid NOT NULL,
  behavior text NOT NULL CHECK (length(behavior)<=1600),
  feedback text NOT NULL CHECK (length(feedback)<=1600),
  note text NOT NULL CHECK (length(note)<=3000),
  checked boolean NOT NULL,
  PRIMARY KEY(lesson_id,child_id),
  FOREIGN KEY(lesson_id,teacher_id) REFERENCES education.lesson(id,teacher_id),
  FOREIGN KEY(teacher_id,child_id) REFERENCES education.teaching(teacher_id,child_id)
);
CREATE INDEX observation_history ON education.observation(child_id,lesson_id);
