import { hasCancelledAttendance } from '../docs/attendance-data.js';
import { validIdeaDiscussion } from '../docs/idea-discussion.js';

const names = ['ideas','nodes','plan','attendance','ideaLikes','ideaComments','closings'];
const empty = () => Object.fromEntries(names.map(key => [key, []]));
export const privateHeaders = {'Cache-Control':'private, no-store','X-Content-Type-Options':'nosniff'};
export const json = (body,status=200) => Response.json(body,{status,headers:privateHeaders});
const recordLimits = {ideas:10000,nodes:10000,plan:10000,attendance:25000,ideaLikes:25000,ideaComments:25000,closings:3000};
const maxBytes = 700000;

function isWorkspace(payload) {
  return payload && typeof payload === 'object' && !Array.isArray(payload) &&
    Object.keys(payload).length === names.length && names.every(name => {
      const rows = payload[name];
      return Array.isArray(rows) && rows.length <= recordLimits[name] && rows.every(row =>
        row && typeof row === 'object' && typeof row.id === 'string' && row.id.length > 0 && row.id.length <= 100
      ) && new Set(rows.map(row=>row.id)).size === rows.length;
    });
}

const string = (value,max) => typeof value === 'string' && value.length <= max;
const title = value => string(value,300) && Boolean(value.trim());
const time = value => typeof value === 'string' && /^(?:[01]\d|2[0-3]):[0-5]\d$/.test(value);
const day = value => {
  if (typeof value !== 'string' || !/^\d{4}-\d\d-\d\d$/.test(value)) return false;
  const date = new Date(value + 'T00:00:00Z');
  return Number.isFinite(+date) && date.toISOString().slice(0,10) === value;
};
function validRecords(data) {
  if (!isWorkspace(data)) return false;
  if (!data.closings.every(row => day(row.id) && row.fields && typeof row.fields === 'object' &&
    !Array.isArray(row.fields) && Object.values(row.fields).every(v => string(v,2000)) &&
    string(row.text,20000))) return false;
  const nodes = new Map(data.nodes.map(row => [row.id,row]));
  if (!data.nodes.every(row => {
    if (!title(row.title) || !string(row.note,1500)) return false;
    let current = row;
    for (let depth = 1; depth <= 3; depth++) {
      if (current.parent === null) return true;
      current = nodes.get(current.parent);
      if (!current) return false;
    }
    return false;
  })) return false;
  if (!data.ideas.every(row => title(row.title) && string(row.body,4000) && string(row.updated,40)) || !validIdeaDiscussion(data)) return false;
  if (!data.plan.every(row => day(row.day) && time(row.start) && time(row.end) && row.end > row.start &&
    title(row.title) && string(row.source ?? '',300) && string(row.note ?? '',1500))) return false;
  if (hasCancelledAttendance(data.attendance,data.closings)) return false;
  const attendanceIds = new Set();
  return data.attendance.every(row => {
    if (!title(row.title) || !/^R\d+$/.test(row.store) || !day(row.day) || (row.start !== '' && !time(row.start)) ||
        (row.sessionId !== null && !(string(row.sessionId,100) && row.sessionId)) ||
        !Number.isSafeInteger(row.count) || row.count < 0 || row.count > 1000000 ||
        !string(row.note,1500) || !['manual','import'].includes(row.source)) return false;
    const normalized = row.title.normalize('NFKC').toLowerCase().replace(/[\p{P}\p{Z}\p{Cf}]/gu,'');
    const id = JSON.stringify([row.store,row.day,row.sessionId ? ['session',row.sessionId] : [row.start,normalized]]);
    if (attendanceIds.has(id)) return false;
    attendanceIds.add(id);
    return true;
  });
}

const readWorkspace = (env,scope) => env.DB.prepare('SELECT revision, payload, updated_at FROM workspaces WHERE scope = ?').bind(scope).first();

function attributeIdeas(previous, current, actor, restoreAuthors) {
  const posts = new Map(previous.ideas.map(row => [row.id,row]));
  const identity = {authorId:actor.id,author:actor.name};
  current.ideas = current.ideas.map(row => {
    const original = posts.get(row.id);
    const {author,authorId,...unattributed} = row;
    if (!original) return restoreAuthors && authorId ? row : {...unattributed,...identity};
    return original.authorId ? {...unattributed,authorId:original.authorId,author:original.author} : unattributed;
  });
  const retained = new Set(current.ideas.map(row=>row.id));
  for (const type of ['ideaLikes','ideaComments']) {
    const originals = (previous[type] ?? []).filter(row => retained.has(row.ideaId));
    const existing = new Map(originals.map(row => [row.id,row]));
    if (current[type] === undefined) { current[type] = originals; continue; }
    const incoming = new Map(current[type].map(row => [row.id,row]));
    for (const row of originals) {
      const next = incoming.get(row.id);
      if (!next && row.authorId === actor.id && type === 'ideaLikes') continue;
      if (!next || Object.keys(next).length !== Object.keys(row).length ||
          Object.entries(row).some(([key,value]) => next[key] !== value)) return false;
    }
    current[type] = current[type].map(row => existing.get(row.id) ?? (restoreAuthors ? row : {...row,...identity}));
  }
  return true;
}

export async function workspace(request, env, scope, actor) {
  if (request.method === 'GET') {
    const row = await readWorkspace(env,scope);
    return row ? json({revision:row.revision,workspace:JSON.parse(row.payload),updatedAt:row.updated_at}) :
      json({revision:0,workspace:empty(),updatedAt:null});
  }
  if (request.method !== 'PUT') return json({error:'不支持此操作。'},405);
  if (request.headers.get('Origin') !== new URL(request.url).origin ||
      !/^application\/json(?:;|$)/i.test(request.headers.get('Content-Type') ?? '')) return json({error:'请求来源不符合要求。'},403);
  if (Number(request.headers.get('Content-Length')) > maxBytes) return json({error:'工作区数据超过保存上限。'},413);
  const body = await request.text();
  if (new TextEncoder().encode(body).byteLength > maxBytes) return json({error:'工作区数据超过保存上限。'},413);
  let input;
  try { input = JSON.parse(body); }
  catch { return json({error:'记录格式有误。'},400); }
  if (!input?.workspace || !Number.isSafeInteger(input.revision) || input.revision < 0 || typeof input.workspace !== 'object') {
    return json({error:'记录格式有误。'},400);
  }
  const data = input.workspace;
  const complete = {...data,closings:data.closings ?? [],ideaLikes:data.ideaLikes ?? [],ideaComments:data.ideaComments ?? []};
  if (!validRecords(complete)) return json({error:'记录格式有误。'},400);
  const current = await readWorkspace(env,scope);
  if ((current?.revision ?? 0) !== input.revision) return json({error:'工作区已更新。'},409);
  const previous = current ? JSON.parse(current.payload) : empty();
  if (data.closings === undefined) data.closings = previous.closings ?? [];
  if (!attributeIdeas(previous,data,actor,input.restore === true && (scope !== 'team' || actor.role === 'owner'))) return json({error:'无法修改该成员的点赞或评论。'},403);
  if (!validRecords(data)) return json({error:'记录格式有误。'},400);
  const updatedAt = new Date().toISOString();
  const payload = JSON.stringify(data);
  if (new TextEncoder().encode(payload).byteLength > maxBytes) return json({error:'工作区数据超过保存上限。'},413);
  const saved = input.revision === 0
    ? await env.DB.prepare('INSERT INTO workspaces (scope,revision,payload,updated_at) VALUES (?,1,?,?) ON CONFLICT(scope) DO NOTHING RETURNING revision')
        .bind(scope,payload,updatedAt).first()
    : await env.DB.prepare('UPDATE workspaces SET revision = revision + 1, payload = ?, updated_at = ? WHERE scope = ? AND revision = ? RETURNING revision')
        .bind(payload,updatedAt,scope,input.revision).first();
  return saved ? json({revision:saved.revision,workspace:data,updatedAt}) : json({error:'工作区已更新。'},409);
}

export async function sharedClosing(request,env,today,getSessions) {
  const stored=await readWorkspace(env,'team');
  const data=stored ? JSON.parse(stored.payload) : empty();
  const revision=stored?.revision ?? 0;
  const visible = row=>row.day===today && row.store==='R705';
  const rows=data.attendance.filter(visible);
  const view=rev=>json({revision:rev,day:today,workspace:{...empty(),
    attendance:data.attendance.filter(visible).map(r=>({...r,note:''})),
    closings:(data.closings??[]).filter(r=>r.id===today)}});
  if(request.method==='GET') return view(revision);
  const denied=()=>json({error:'仅可填写七宝当日晚班报告。'},403);
  if(request.method!=='PUT' || request.headers.get('Origin')!==new URL(request.url).origin ||
      !request.headers.get('Content-Type')?.startsWith('application/json')) return denied();
  const raw=await request.text();
  if(raw.length>60000) return denied();
  let input;
  try {input=JSON.parse(raw);} catch {return denied();}
  if(input?.revision!==revision) return json({error:'已有更新，请刷新。'},409);
  const next=input.workspace;
  if(!next || !validRecords(next) || next.closings.length!==1 || next.closings[0].id!==today ||
    next.closings[0].text.length>10000 || next.attendance.length>80 ||
    ['ideas','nodes','plan','ideaLikes','ideaComments'].some(k=>next[k].length)) return denied();
  const known=new Map(rows.map(row=>[row.id,row]));
  let sessions;
  for(const row of next.attendance){
    if(!visible(row)) return denied();
    const existing=known.get(row.id);
    if(existing){existing.count=row.count;continue;}
    sessions ??= await getSessions(today);
    const course=sessions[row.sessionId];
    if(!course || course.removed || course.start!==row.start || course.title!==row.title) return denied();
    data.attendance.push({id:row.id,title:course.title,day:today,start:course.start,store:'R705',
      count:row.count,sessionId:row.sessionId,source:'manual',note:''});
  }
  const {fields,text}=next.closings[0];
  // Omission alone never deletes a record. Require an explicit cancellation
  // naming the saved row, scoped to the same store and Shanghai date.
  const retained=new Set(next.attendance.map(row=>row.id));
  const removed=new Set();
  for(const [key,value] of Object.entries(fields)){
    if(!/^cancel-(session|record)-/.test(key) || !value.startsWith('record:')) continue;
    const row=known.get(value.slice(7));
    if(!row) continue;
    if(retained.has(row.id)) return denied();
    if(key!=='cancel-record-'+row.id && row.sessionId && key!=='cancel-session-'+row.sessionId) return denied();
    removed.add(row.id);
  }
  data.attendance=data.attendance.filter(row=>!visible(row) || !removed.has(row.id));
  data.closings=[{id:today,fields,text},...(data.closings??[]).filter(r=>r.id!==today)];
  data.ideaLikes??=[];data.ideaComments??=[];
  if(!validRecords(data)) return denied();
  const payload=JSON.stringify(data);
  if(new TextEncoder().encode(payload).length>maxBytes) return json({error:'团队工作区已满。'},413);
  const time=new Date().toISOString();
  const saved=revision===0 ?
    await env.DB.prepare('INSERT INTO workspaces (scope,revision,payload,updated_at) VALUES (?,1,?,?) ON CONFLICT(scope) DO NOTHING RETURNING revision').bind('team',payload,time).first() :
    await env.DB.prepare('UPDATE workspaces SET revision=revision+1,payload=?,updated_at=? WHERE scope=? AND revision=? RETURNING revision').bind(payload,time,'team',revision).first();
  return saved ? view(saved.revision) : json({error:'工作区已更新。'},409);
}
