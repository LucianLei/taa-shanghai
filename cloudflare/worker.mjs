import { json, workspace, sharedClosing, privateHeaders } from './workspace.mjs';
import { escape, headers as pageHeaders, formErrorPage, formProof, loginPage, loginScript, membersPage, membersScript } from './site/auth-page.mjs';

const cookieName = '__Host-taa_session';
const sessionSeconds = 30 * 24 * 60 * 60;
const encode = new TextEncoder();
const hex = bytes => [...bytes].map(value=>value.toString(16).padStart(2,'0')).join('');
const key = () => hex(crypto.getRandomValues(new Uint8Array(32)));
const hash = async secret => hex(new Uint8Array(await crypto.subtle.digest('SHA-256',encode.encode(secret))));
const validKey = value => typeof value === 'string' && /^[0-9a-f]{64}$/.test(value);
const timestamp = () => Math.floor(Date.now()/1000);
const nameOf = value => typeof value === 'string' ? value.trim().normalize('NFKC').replace(/\s+/g,' ') : '';
const sameOrigin = request => request.headers.get('Origin') === new URL(request.url).origin;
const html = (content,status=200) => new Response(content,{status,headers:pageHeaders});
const cookie = (token,maxAge) => `${cookieName}=${token}; Max-Age=${maxAge}; Path=/; Secure; HttpOnly; SameSite=Strict`;
const home = headers => new Response(null,{status:303,headers:{...privateHeaders,...headers,Location:'/?signedout=1'}});
const recognized = /^(?:\/|\/[a-z0-9-]+\.(?:js|css)|\/data\/(?:index|\d{4}-\d{2})\.json)$/;

function sessionToken(request) {
  const entry = (request.headers.get('Cookie') ?? '').split(/;\s*/).find(item => item.startsWith(cookieName+'='));
  const token = entry?.slice(cookieName.length+1);
  return validKey(token) ? token : null;
}

const sessionProof = request => hash('taa-form-v1:' + sessionToken(request));

async function protectedForm(request, proof) {
  const origin = request.headers.get('Origin');
  const site = request.headers.get('Sec-Fetch-Site');
  if ((origin && origin !== 'null' && !sameOrigin(request)) || site === 'cross-site' || site === 'same-site') return null;
  if (!/^application\/x-www-form-urlencoded(?:;|$)/i.test(request.headers.get('Content-Type') ?? '') ||
      Number(request.headers.get('Content-Length')) > 2048) return null;
  const body = await request.text();
  if (body.length > 2048) return null;
  const form = new URLSearchParams(body);
  const submitted = form.get('csrf');
  if (!validKey(submitted)) return null;
  let difference = 0;
  for (let i=0; i<proof.length; i++) difference |= submitted.charCodeAt(i) ^ proof.charCodeAt(i);
  return difference === 0 ? form : null;
}

async function signedIn(request, env) {
  const token = sessionToken(request);
  if (!token) return null;
  return env.DB.prepare(`SELECT m.id,m.name,m.role,s.expires_at FROM sessions s JOIN members m ON s.member_id=m.id
    WHERE s.token_hash=? AND s.expires_at>? AND m.active=1 AND m.version=s.member_version`)
    .bind(await hash(token),timestamp()).first();
}

async function login(request, env) {
  if (request.method !== 'POST' || !sameOrigin(request)) return json({error:'请求来源有误。'},403);
  // Only the two short login fields are accepted.
  if (!/^application\/json(?:;|$)/i.test(request.headers.get('Content-Type') ?? '') ||
      Number(request.headers.get('Content-Length')) > 1024) return json({error:'请求格式有误。'},400);
  let input;
  try {
    const text = await request.text();
    if (text.length > 1024) return json({error:'请求格式有误。'},400);
    input = JSON.parse(text);
  } catch { return json({error:'请求格式有误。'},400); }
  const name = nameOf(input?.name);
  const invite = input?.invite;
  const denied = () => json({error:'姓名与邀请链接不匹配，或链接已失效。'},403);
  if (!name || name.length > 80 || !validKey(invite)) return denied();
  const lookup = await hash(invite);
  const member = await env.DB.prepare('SELECT id,name,version FROM members WHERE invite_hash=? AND active=1').bind(lookup).first();
  if (!member || name.toLowerCase() !== member.name.toLowerCase()) return denied();
  const token = key();
  await env.DB.prepare('INSERT INTO sessions(token_hash,member_id,member_version,expires_at) VALUES(?,?,?,?)')
    .bind(await hash(token),member.id,member.version,timestamp()+sessionSeconds).run();
  return Response.json({ok:true,name:member.name},{headers:{...privateHeaders,'Set-Cookie':cookie(token,sessionSeconds)}});
}

async function members(request, env, user) {
  if (user.role !== 'owner') return json({error:'此页面仅管理员可用。'},403);
  const proof = await sessionProof(request);
  let invitation = '';
  let message = '';
  if (request.method === 'POST') {
    const form = await protectedForm(request,proof);
    if (!form) return html(formErrorPage('/auth/members','返回成员名单'),403);
    const action = form.get('operation');
    const memberId = form.get('id');
    if (action === 'add') {
      const name = nameOf(form.get('name'));
      if (!name || name.length > 80) return json({error:'请填写名单中的姓名。'},400);
      const invite = key();
      const added = await env.DB.prepare(`INSERT INTO members(id,name,invite_hash,role) VALUES(?,?,?,'member')
        ON CONFLICT(name) DO NOTHING RETURNING id`).bind(crypto.randomUUID(),name,await hash(invite)).first();
      if (added) {
        invitation = new URL(request.url).origin + '/#join=' + invite;
        message = '已添加成员。';
      } else message = '名单里已有同名成员，请为同名同事使用不同显示名。';
    } else if (action === 'rotate') {
      const invite = key();
      const updated = await env.DB.prepare(`UPDATE members SET invite_hash=?,active=1,version=version+1
        WHERE id=? AND role='member' RETURNING id`).bind(await hash(invite),memberId).first();
      if (updated) {
        invitation = new URL(request.url).origin + '/#join=' + invite;
        message = '新链接已生成，旧链接及登录会话已失效。';
      }
    } else if (action === 'disable') {
      await env.DB.prepare("UPDATE members SET active=0,version=version+1 WHERE id=? AND role='member'").bind(memberId).run();
      message = '已停用成员访问。';
    } else return json({error:'不支持此操作。'},400);
  } else if (request.method !== 'GET') return json({error:'不支持此操作。'},405);
  const roster = await env.DB.prepare('SELECT id,name,role,active FROM members ORDER BY role DESC,name').all();
  return html(membersPage(roster.results,proof,invitation,message));
}

// Only public archive paths reach this function. Never forward member cookies.
async function serveArchive(request, env, path) {
  const isIndex = path === '/data/index.json';
  const sources = [
    ['github', 'https://raw.githubusercontent.com/LucianLei/taa-shanghai/main/docs'],
    ['pages', 'https://lucianlei.github.io/taa-shanghai'],
    ['snapshot', null]
  ];
  const candidates = await Promise.all(sources.map(async ([source, origin]) => {
    try {
      const response = origin
        ? await fetch(origin + path, {
          headers: {'User-Agent':'TAA-Shanghai-Archive', Accept:'application/json'},
          redirect:'error', signal:AbortSignal.timeout(5000), cf:{cacheTtl:300}
        })
        : await env.ASSETS.fetch(new URL(path, request.url).href);
      if (!response.ok) return null;
      const body = await response.text();
      const data = JSON.parse(body);
      const stamp = isIndex ? data.attempted : Object.values(data)
        .flatMap(day => Object.values(day).map(record => record.checked)).sort().at(-1);
      if (!Number.isFinite(Date.parse(stamp))) return null;
      if (isIndex && (!Array.isArray(data.months) || !data.stores?.length || !data.results)) return null;
      return {source, body, stamp};
    } catch {
      return null;
    }
  }));
  const latest = candidates.filter(Boolean).sort((a,b) => b.stamp.localeCompare(a.stamp))[0];
  if (!latest) return json({error:'暂时无法读取课表归档。'},503);
  return new Response(request.method === 'HEAD' ? null : latest.body, {headers:{
    ...privateHeaders, 'Content-Type':'application/json;charset=utf-8', 'X-Archive-Source':latest.source
  }});
}

async function appPage(request, env, url, user) {
  if (!['GET','HEAD'].includes(request.method) || !recognized.test(url.pathname)) {
    return new Response('Not found',{status:404,headers:privateHeaders});
  }
  if (url.pathname.startsWith('/data/')) return serveArchive(request,env,url.pathname);
  const asset = await env.ASSETS.fetch(request);
  if (!asset.ok || url.pathname !== '/' || request.method === 'HEAD') return asset;
  const body = await asset.text();
  const extras = `<span class="status-text">${escape(user.name)}</span>${user.role === 'owner' ?
    '<a class="button secondary" href="/auth/members">成员名单</a>' : ''}<form method="post" action="/auth/logout">${formProof(await sessionProof(request))}<button class="button secondary">退出</button></form>`;
  const headers = {...privateHeaders,'Content-Type':'text/html;charset=utf-8','Referrer-Policy':'no-referrer'};
  const now = timestamp();
  if (user.expires_at < now + sessionSeconds - 7 * 24 * 60 * 60) {
    const token = sessionToken(request);
    await env.DB.prepare('UPDATE sessions SET expires_at=? WHERE token_hash=? AND expires_at>?')
      .bind(now+sessionSeconds,await hash(token),now).run();
    headers['Set-Cookie'] = cookie(token,sessionSeconds);
  }
  return new Response(body.replace('</head>', `<meta name="taa-cloud-workspace" content="enabled">
    <meta name="taa-member-id" content="${escape(user.id)}">
    <meta name="taa-member-name" content="${escape(user.name)}">
    </head>`)
    .replace('<div id="workspace-controls"></div>', '<div id="workspace-controls"></div>'+extras),{headers});
}

// A link grants today's Qibao handoff only. No account session is issued.
const nightDigest = '488611b5ed95674a51f8c1b41a523907bd711cd96f32166e05a30a1880e718d8';
const nightDay = () => new Date(Date.now()+28800000).toISOString().slice(0,10);
async function night(request,env,url) {
  const path=url.pathname.slice('/night'.length);
  if(path==='/sync' || path==='/teachers'){
    const token=request.headers.get('X-Closing-Key');
    if(!validKey(token) || await hash(token)!==nightDigest)
      return json({error:'请使用完整的晚班专属链接。'},403);
    if(path==='/teachers') {
      const result=await env.DB.prepare('SELECT name FROM members WHERE active=1 ORDER BY name').all();
      return json(result.results.map(r=>r.name));
    }
    return sharedClosing(request,env,nightDay(),async day=>{
      const archive=await serveArchive(request,env,'/data/'+day.slice(0,7)+'.json');
      return (await archive.json())[day]?.R705?.sessions ?? {};
    });
  }
  if(request.method!=='GET' || !recognized.test(path)) return json({error:'无效地址'},404);
  if(path.startsWith('/data/')) return serveArchive(request,env,path);
  const asset=await env.ASSETS.fetch(new URL(path,url.origin).href);
  if(path!=='/' || !asset.ok) return asset;
  return new Response((await asset.text()).replace('</head>',
    '<meta name="taa-cloud-workspace" content="enabled"><meta name="taa-night" content="'+nightDay()+'"></head>')
    .replace('<body>','<body class="night-only">').replace('TAA 工作台 · 上海','七宝晚班报告'),
    {headers:{...privateHeaders,'Content-Type':'text/html;charset=utf-8','Referrer-Policy':'no-referrer','X-Frame-Options':'DENY','X-Robots-Tag':'noindex'}});
}

export default {
  async fetch(request,env) {
    const url = new URL(request.url);
    try {
      if (url.pathname.startsWith('/night/')) return await night(request,env,url);
      if (url.pathname === '/auth/login') return await login(request,env);
      if (request.method === 'GET' && ['/auth/login.js','/auth/members.js'].includes(url.pathname)) {
        return new Response(url.pathname === '/auth/login.js' ? loginScript : membersScript,
          {headers:{...privateHeaders,'Content-Type':'text/javascript;charset=utf-8'}});
      }
      const user = await signedIn(request,env);
      if (!user) {
        if (url.pathname === '/' && request.method === 'GET') return html(loginPage());
        return json({error:'请从专属邀请链接重新登录。'},401);
      }
      if (url.pathname === '/auth/logout') {
        if (request.method !== 'POST' || !await protectedForm(request,await sessionProof(request))) {
          return html(formErrorPage('/#calendar','返回工作区'),403);
        }
        await env.DB.prepare('DELETE FROM sessions WHERE token_hash=?').bind(await hash(sessionToken(request))).run();
        return home({'Set-Cookie':cookie('',0)});
      }
      if (url.pathname === '/auth/members') return await members(request,env,user);
      if (url.pathname === '/workspace-api/instructors' && request.method === 'GET') {
        const rows = await env.DB.prepare('SELECT name FROM members WHERE active=1 ORDER BY name').all();
        return json(rows.results.map(row => row.name));
      }
      if (url.pathname === '/workspace-api/team') return await workspace(request,env,'team',user);
      if (url.pathname === '/workspace-api/personal') return await workspace(request,env,'user:'+user.id,user);
      return await appPage(request,env,url,user);
    } catch {
      return json({error:'工作区服务暂时不可用，请稍后再试。'},503);
    }
  }
};
