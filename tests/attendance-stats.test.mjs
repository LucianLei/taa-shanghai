import { test } from 'node:test';
import assert from 'node:assert/strict';
import { attendanceReport, bestDays, slotOf, courseTitleKey } from '../docs/attendance-stats.js';

const store = 'R705';
const rows = [
  ['2026-12-14','11:30',0,'轻松入门：iPad'],
  ['2026-12-14','12:00',10,'轻松入门: iPad'],
  ['2026-12-15','16:00',8,'轻松入门：iPad'],
  ['2026-12-19','18:00',15,'用 iPhone 拍视频'],
  ['2026-12-20','',1,'用 iPhone 拍视频'],
  ['2026-12-21','12:00',14,'轻松入门：iPad']
].map(([day,start,count,title]) => ({day,start,count,title,store}));
rows.push({...rows[0],store:'R678',count:99});
const week = {store,from:'2026-12-14',to:'2026-12-20'};

test('one store, inclusive dates, zero, missing days and medians', () => {
  const stats = attendanceReport(rows,week);
  assert.deepEqual(stats.summary,{sessions:5,total:34,average:6.8});
  assert.equal(stats.dates,4);
  assert.equal(stats.median,8);
  assert.equal(stats.zero,1);
  assert.deepEqual(stats.days.map(day => day.sessions),[2,1,0,0,0,1,1]);
  assert.equal(stats.days[2].average,null);
  assert.equal(attendanceReport(rows,{store}).median,9);
  assert.equal(attendanceReport(rows,{...week,slot:'0'}).summary.average,0);
  assert.equal(attendanceReport(rows,{...week,store:'R999'}).summary.average,null);
});

test('compare weekday averages, independent from total, and keep ties', () => {
  const stats = attendanceReport(rows,week);
  assert.equal(stats.ranking.length,2);
  assert.equal(stats.ranking[0].total,18);
  assert.deepEqual(bestDays(stats.ranking[0].days),[1]);
  assert.equal(stats.ranking[0].peak.count,10);
  const all = attendanceReport(rows,{store});
  assert.deepEqual(bestDays(all.ranking[0].days),[0,1]);
  const byMean = attendanceReport(rows,{...week,sort:'average'});
  assert.equal(byMean.ranking[0].title,'用 iPhone 拍视频');
  assert.equal(byMean.ranking[0].average,8);
});

test('time boundaries, unknown time, weekend and course filters', () => {
  assert.deepEqual(['11:59','12:00','15:59','16:00','17:59','18:00',''].map(slotOf),[0,1,1,2,2,3,4]);
  assert.deepEqual(attendanceReport(rows,week).periods.map(group => group.total),[0,10,8,15,1]);
  assert.equal(attendanceReport(rows,{...week,weekday:'weekend',slot:'4'}).summary.total,1);
  const course = courseTitleKey('轻松入门：iPad');
  assert.equal(attendanceReport(rows,{...week,course,weekday:'0',slot:'1'}).summary.total,10);
  assert.equal(attendanceReport(rows,{...week,course,weekday:'weekend'}).ranking.length,0);
  assert.equal(attendanceReport(rows,{...week,weekday:'work'}).summary.sessions,3);
});
