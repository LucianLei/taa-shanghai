const names = ['ideas','nodes','plan','attendance'];
const empty = () => Object.fromEntries(names.map(key => [key, []]));
export const privateHeaders = {'Cache-Control':'private, no-store','X-Content-Type-Options':'nosniff'};
export const json = (body,status=200) => Response.json(body,{status,headers:privateHeaders});
const recordLimits = {ideas:10000,nodes:10000,plan:10000,attendance:25000};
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
  if (!data.ideas.every(row => title(row.title) && string(row.body,4000) && string(row.updated,40))) return false;
  if (!data.plan.every(row => day(row.day) && time(row.start) && time(row.end) && row.end > row.start &&
    title(row.title) && string(row.source ?? '',300) && string(row.note ?? '',1500))) return false;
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

export async function workspace(request, env, scope) {
  if (request.method === 'GET') {
    const row = await env.DB.prepare('SELECT revision, payload, updated_at FROM workspaces WHERE scope = ?').bind(scope).first();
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
  if (!input || !Number.isSafeInteger(input.revision) || input.revision < 0 || !validRecords(input.workspace)) {
    return json({error:'记录格式有误。'},400);
  }
  const updatedAt = new Date().toISOString();
  const payload = JSON.stringify(input.workspace);
  const saved = input.revision === 0
    ? await env.DB.prepare('INSERT INTO workspaces (scope,revision,payload,updated_at) VALUES (?,1,?,?) ON CONFLICT(scope) DO NOTHING RETURNING revision')
        .bind(scope,payload,updatedAt).first()
    : await env.DB.prepare('UPDATE workspaces SET revision = revision + 1, payload = ?, updated_at = ? WHERE scope = ? AND revision = ? RETURNING revision')
        .bind(payload,updatedAt,scope,input.revision).first();
  return saved ? json({revision:saved.revision,workspace:input.workspace,updatedAt}) : json({error:'工作区已更新。'},409);
}
