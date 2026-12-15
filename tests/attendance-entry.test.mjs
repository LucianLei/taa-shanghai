import {test} from 'node:test';
import assert from 'node:assert/strict';
import {manualTime,suggestTitles} from '../docs/attendance-data.js';

test('supplemental course list supports arbitrary fragments, gaps, case, reordered words and duplicates',()=>{
  const photo = '工作坊：用 iPhone 拍出更精彩的照片';
  const art = '工作坊：在 iPad 上用 Apple Pencil 绘画';
  const names = [photo,art,'工作坊:在iPad上用Apple Pencil绘画'];
  assert.equal(suggestTitles(names,'').length,2);
  for (const term of ['更精彩','拍照片','照片 iphone','IPHONＥ']) {
    assert.deepEqual(suggestTitles(names,term),[photo]);
  }
  assert.deepEqual(suggestTitles(names,'pencil'),[art]);
  assert.deepEqual(suggestTitles(names,'另一门新课'),[]);
});

test('optional 24-hour time supports full-width and compact entry and rejects out-of-range times',()=>{
  for (const [value,time] of [['',''],['930','09:30'],['9:30','09:30'],['１９：３０','19:30'],['1930','19:30'],['0000','00:00'],['2359','23:59']]) {
    assert.equal(manualTime(value),time);
  }
  for(const value of ['2400','12:60','7:30 PM','-1','13:4']) assert.equal(manualTime(value),null);
});
