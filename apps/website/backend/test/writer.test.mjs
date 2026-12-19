import test from 'node:test';
import assert from 'node:assert/strict';
import { encode, initialHome } from '../dist/content.js';
import { schoolForWriting } from '../dist/geo/stories.js';

test('辅助写作仅使用正式首页园名，演示、缺失或旧格式首页使用部署配置', () => {
  const school = '虚构星河园';
  const home = { ...initialHome(), name:'虚构云端园', questions:[] };
  assert.equal(schoolForWriting(encode({ ...home, badge:'' }), school), home.name);
  const demo = encode({ ...home, badge:'网站演示' });
  assert.equal(schoolForWriting(demo, school), school);
  assert.equal(schoolForWriting(demo, undefined), '本园');
  assert.equal(schoolForWriting(undefined, school), school);
  assert.equal(schoolForWriting({ title:home.name, body:{blocks:[]} }, school), school);
});
