import test from 'node:test';
import assert from 'node:assert/strict';
import worker, {serveArchive} from '../cloudflare/worker.mjs';
import {archiveQuery,coverageRanges,readArchive,newest} from '../docs/archive.js';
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


test('a stale but reachable primary cannot mask a newer Pages index',async t=>{
  t.mock.method(globalThis,'fetch',async url=>Response.json(url.includes('raw.')?old:index));
  const r=await call('index.json');
  assert.equal(r.headers.get('X-Archive-Source'),'pages');
  assert.equal(r.headers.get('Cache-Control'),'private, no-store');
});
test('reject incomplete metadata and malformed sessions before choosing the newest source', async t=>{
  const broken = {...index,results:{}};
  const month = load('2027-01.json');
  const badMonth = structuredClone(month);
  badMonth['2027-01-01'].R705.sessions = [];
  t.mock.method(globalThis,'fetch',async url=>{
    const primary=url.includes('raw.');
    return Response.json(url.includes('index.json')?(primary?broken:old):(primary?badMonth:month));
  });
  for(const file of ['index.json','2027-01.json'])
    assert.equal((await call(file,{})).headers.get('X-Archive-Source'),'pages');
});
test('a source ignoring cancellation cannot block a working alternative',async()=>{
  const slow = readArchive('index.json','github',()=>new Promise(()=>{}),15);
  const pages = readArchive('index.json','pages',()=>Response.json(index));
  assert.equal((await newest([slow,pages])).source,'pages');
});
test('manual check bypasses the time bucket and forwards no private parameters or headers',async t=>{
  t.mock.method(Date,'now',()=>1800000000000);
  const urls=[];
  t.mock.method(globalThis,'fetch',async (url,opts)=>{
    urls.push(url);
    assert.equal(new Headers(opts.headers).has('Cookie'),false);
    return Response.json(index);
  });
  const req=new Request('https://taa.lucianlei.uk/night/data/index.json?refresh=1&scope=team',{headers:{Cookie:'session=private'}});
  const response=await worker.fetch(req,{ASSETS:{fetch:async()=>Response.json(old)}});
  assert.equal(response.status,200);
  assert.equal(urls.length,2);
  for(const url of urls) assert.equal(new URL(url).search,'?v=1800000000000');
  assert.notEqual(archiveQuery(false),archiveQuery(true));
});
test('coverage spans month boundaries but excludes missing days',()=>{
  assert.equal(coverageRanges(['2026-12-31','2027-01-01','2027-01-03']),'2026-12-31 至 2027-01-01、2027-01-03');
  assert.equal(coverageRanges([]),'');
});
