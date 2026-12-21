import test from 'node:test';
import assert from 'node:assert/strict';
import {serveArchive} from '../cloudflare/worker.mjs';
import {readFileSync} from 'node:fs';
const load = name => JSON.parse(readFileSync(new URL('../docs/data/'+name,import.meta.url)));
const index = load('index.json');
const old = {...index,attempted:'2026-12-16T17:51:00+08:00'};
const call = (file,backup=old) => serveArchive(new Request('https://taa.lucianlei.uk/data/'+file),
  {ASSETS:{fetch:async()=>Response.json(backup)}},'/data/'+file);
test('Pages wins over stale snapshot when raw fails',async t=>{
  t.mock.method(globalThis,'fetch',async url=>{
    if(url.includes('raw.')) throw Error('offline');
    return Response.json(index);
  });
  const r=await call('index.json');
  assert.equal(r.headers.get('X-Archive-Source'),'pages');
  assert.equal((await r.json()).attempted,index.attempted);
});
test('offline returns labeled snapshot',async t=>{
  t.mock.method(globalThis,'fetch',async()=>new Response('unavailable',{status:503}));
  assert.equal((await call('index.json')).headers.get('X-Archive-Source'),'snapshot');
});
test('January data wins over wrong month and missing snapshot',async t=>{
  const january=load('2027-01.json');
  t.mock.method(globalThis,'fetch',async url=>Response.json(url.includes('raw.')?january:load('2026-12.json')));
  const r=await call('2027-01.json',{});
  assert.equal(r.headers.get('X-Archive-Source'),'github');
  assert.deepEqual(await r.json(),january);
});
test('all invalid sources report failure',async t=>{
  t.mock.method(globalThis,'fetch',async()=>new Response('not json'));
  assert.equal((await call('index.json',{})).status,503);
});
