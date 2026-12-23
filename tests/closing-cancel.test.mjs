import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';
import {sharedClosing} from '../cloudflare/workspace.mjs';
import {attendanceCount} from '../docs/attendance-data.js';

test('cancel, undo, type zero, save and reload a Qibao report without touching other days', async()=>{
  const source=readFileSync(new URL('../docs/app.js',import.meta.url),'utf8');
  const part=(first,last)=>source.slice(source.indexOf(first),source.indexOf(last,source.indexOf(first)));
  const day='2026-12-23',origin='https://example.test';
  const base={store:'R705',title:'Test',start:'15:00',day,source:'manual',note:''};
  const other={...base,store:'R999',id:'other',sessionId:'a',count:5};
  const previous={...base,day:'2026-12-22',sessionId:'prior',id:'prior',count:17};
  const existing={...base,id:'a',sessionId:'a',count:9};
  const empty={ideas:[],nodes:[],plan:[],ideaLikes:[],ideaComments:[],closings:[]};
  let stored={revision:1,payload:JSON.stringify({...empty,attendance:[existing,previous,other]})};
  const env={DB:{prepare:sql=>({bind:(...args)=>({first:async()=>{
    if(sql.startsWith('SELECT'))return stored;
    assert.match(sql,/^UPDATE/);
    stored={revision:stored.revision+1,payload:args[0]};
    return stored;
  }})})}};
  const sessions=Object.fromEntries(['a','b','c','d'].map(k=>[k,{...base,sessionId:k,key:'session-'+k}]));
  const api=async body=>sharedClosing(new Request(origin+'/night/workspace',body?{
    method:'PUT',headers:{Origin:origin,'Content-Type':'application/json'},body:JSON.stringify(body)
  }:{}),env,day,async()=>sessions);
  const handlers={},controls={},preview={},status={};
  const form={id:'closing-form',elements:{namedItem:k=>controls[k]},querySelectorAll:()=>[],querySelector:q=>q.includes('readonly')?preview:status};
  for(const [k,v] of Object.entries({a:'9',b:'',c:'8',d:''})){
    for(const prefix of ['actual-','cancel-']){
      const name=prefix+'session-'+k;
      controls[name]={name,form,value:prefix==='cancel-'?'on':v,checked:false,dataset:{},matches:()=>false};
    }
  }
  const workspace=(await (await api()).json()).workspace;
  const today=Object.values(sessions).map(r=>({...r,record:workspace.attendance.find(x=>x.sessionId===r.sessionId)}));
  const ctx={attendanceCount,workspace,closingDay:day,closingDevices:[],closingDrafts:new Map(),attendanceDrafts:new Map(),
    id:()=>crypto.randomUUID(),archived:()=>true,addDays:()=>day,closingRows:()=>({today,tomorrow:[]}),closingRecord:()=>undefined,
    page:{addEventListener:(k,v)=>handlers[k]=v,querySelector:()=>form},render(){},toast(){},
    navigator:{clipboard:{writeText:async()=>{}}},
    FormData:class {constructor(){return Object.values(controls).filter(i=>!i.disabled && (!i.name.startsWith('cancel')||i.checked)).map(i=>[i.name,i.value])}},
    change:async next=>{const response=await api({revision:1,workspace:next});assert.equal(response.status,200);return true}
  };
  runInNewContext(part('function closingText','function closingPage')+part('function replaceRecord','const ideaDate')+
    part('function updateClosing',"window.addEventListener('beforeunload'"),ctx);
  const box=controls['cancel-session-a'],input=controls['actual-session-a'];
  box.checked=true;handlers.input({target:box});assert.equal(input.disabled,true);
  box.checked=false;handlers.input({target:box});assert.equal(input.value,'9');assert.equal(input.disabled,false);
  box.checked=true;handlers.input({target:box});
  controls['actual-session-b'].value='0';handlers.input({target:controls['actual-session-b']});
  assert.equal(controls['cancel-session-b'].checked,false);
  await handlers.submit({target:form,preventDefault(){}});
  const saved=(await (await api()).json()).workspace;
  assert.deepEqual(Object.fromEntries(saved.attendance.map(r=>[r.sessionId,r.count])),{b:0,c:8});
  assert.deepEqual(JSON.parse(stored.payload).attendance.find(r=>r.id==='prior'),previous);
  assert.match(saved.closings[0].text,/场均参与人数\s+4\.0 人/);
  assert.doesNotMatch(saved.closings[0].text,/已取消/);
  assert.equal(saved.closings[0].fields['cancel-session-a'],'record:a');
  assert.match(saved.closings[0].text,/今日开课数量\s+3 场/);
  assert.match(saved.closings[0].text,/已填 2\/3 场/);
  assert.deepEqual(JSON.parse(stored.payload).attendance.find(r=>r.id==='other'),other);
  assert.equal((await api({revision:1,workspace:saved})).status,409);
  const conflict={...saved,attendance:[...saved.attendance,existing]};
  assert.equal((await api({revision:2,workspace:conflict})).status,403);
  saved.attendance=[];
  assert.equal((await api({revision:2,workspace:saved})).status,200);
  assert.equal((await (await api()).json()).workspace.attendance.length,2);
});
