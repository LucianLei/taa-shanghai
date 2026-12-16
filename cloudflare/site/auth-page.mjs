export const escape = value => String(value ?? '').replace(/[&<>"']/g, character =>
  ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[character]));
export const headers = {
  'Content-Type':'text/html;charset=utf-8','Cache-Control':'private, no-store',
  'Referrer-Policy':'no-referrer','X-Content-Type-Options':'nosniff',
  'Content-Security-Policy':"default-src 'none'; style-src 'unsafe-inline'; script-src 'self'; connect-src 'self'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'"
};
const style = `
  :root{font:16px system-ui,sans-serif;color:#172436;background:#eef6ff}body{margin:0;padding:clamp(36px,10vh,100px) 16px;min-height:100vh;box-sizing:border-box;
    background:radial-gradient(ellipse at 12% 12%,#97ccff,transparent 52%),radial-gradient(ellipse at 90% 52%,#b3edff,transparent 51%),linear-gradient(145deg,#edf8ff,#dfeaff)}
  main{box-shadow:0 16px 52px #103f7814,inset 0 1px 1px white}
  button:not(.quiet){background:linear-gradient(#007aff,#0061ca);box-shadow:0 2px 6px #006ccb26}
  :focus-visible{outline:3px solid #3598ff;outline-offset:3px}
  main{max-width:620px;margin:auto;padding:24px;border:1px solid #ffffffee;background:white;border-radius:22px}
  @supports ((backdrop-filter:blur(1px)) or (-webkit-backdrop-filter:blur(1px))){
    main{background:linear-gradient(140deg,#ffffffdf,#ffffffa8);-webkit-backdrop-filter:blur(26px) saturate(155%);backdrop-filter:blur(26px) saturate(155%)}
  }
  @media(prefers-reduced-transparency:reduce){main{background:white;-webkit-backdrop-filter:none;backdrop-filter:none}}
  h1{margin:0 0 12px}p,li{line-height:1.55}a{color:#0064ce}form{margin:16px 0}label{display:grid;gap:6px}
  input,button{font:inherit;border-radius:8px;padding:9px 11px}input{border:1px solid #aeb0c2;width:100%;box-sizing:border-box}button{background:#0064ce;color:white;border:0;cursor:pointer;margin-top:8px}button:disabled{opacity:.5}
  .invite-copy{display:flex;gap:8px;align-items:end}.invite-copy label{min-width:0;flex:1}.invite-copy button{white-space:nowrap;min-height:44px}
  @media(max-width:560px){body{padding:18px 10px}main{padding:17px}input,button{min-height:44px}.entry{padding:6px 0}}
  .quiet{background:#deefff;color:#004d9e}.entry{display:flex;gap:8px;align-items:center;justify-content:space-between;flex-wrap:wrap;border-top:1px solid #e1e4ef}.entry form{margin:4px 0}.entry button{margin:0}.muted{color:#506178}.error{color:#a1193b}
  @media(prefers-color-scheme:dark){
    :root{color-scheme:dark;color:#f5f8ff;background:#0e1622}
    body{background:radial-gradient(ellipse at 0 0,#203e5d,transparent 60%),#0e1622}
    main{background:#192637;border-color:#42566e;box-shadow:0 12px 45px #0003}
    input,select,textarea{color:#f5f8ff;background:#25384e;border-color:#7087a3}
    input::placeholder,.muted{color:#c9d7e8;opacity:1}
    .entry{border-color:#42566e}
    a{color:#91cdff}
    .quiet{background:#174572;color:#fff}
    button:not(.quiet){background:#0062ca}
    button:disabled,button:not(.quiet):disabled{background:#303e50;color:#c3d1e0;opacity:1}
    .error{color:#ffb6c1}
  }
`;

export function page(title,content,script='') {
  return `<!doctype html><html lang="zh-CN"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
  <title>${escape(title)} · TAA 工作台</title><style>${style}</style><main>${content}</main>${script}</html>`;
}

export const loginScript = `
  const form = document.querySelector('form');
  const invite = new URLSearchParams(location.hash.slice(1)).get('join') || '';
  const rememberKey = 'taa-remembered-member-v1';
  const status = document.querySelector('#login-status');
  const button = form.querySelector('button');
  if (new URLSearchParams(location.search).has('signedout')) {
    try { localStorage.removeItem(rememberKey); } catch {}
  }
  if (location.search) history.replaceState(null,'',location.pathname + location.hash);
  button.disabled = !invite;
  if (!invite) status.textContent = '请用管理员发给你的个人邀请链接打开。';
  window.addEventListener('hashchange', () => {
    const nextInvite = new URLSearchParams(location.hash.slice(1)).get('join') || '';
    if (nextInvite !== invite) location.reload();
  });

  async function invitationFingerprint() {
    const digest = await crypto.subtle.digest('SHA-256',new TextEncoder().encode(invite));
    return Array.from(new Uint8Array(digest),byte=>byte.toString(16).padStart(2,'0')).join('');
  }

  async function enter(name,fingerprint) {
    button.disabled = true;
    status.textContent = '正在登录…';
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(),12000);
    try {
      const result = await fetch('/auth/login',{method:'POST',headers:{'Content-Type':'application/json'},signal:controller.signal,
        body:JSON.stringify({name,invite})});
      const data = await result.json();
      if (!result.ok) throw Error(data.error || '暂时无法进入。');
      try {
        if (fingerprint) localStorage.setItem(rememberKey,JSON.stringify({name:data.name || name,fingerprint}));
      } catch {}
      // A new query forces the browser to load the authenticated document.
      location.replace('/?signedin=1#calendar');
    } catch (error) {
      status.textContent = error.name === 'AbortError' ? '登录超时，请再试一次。' : error.message || '暂时无法进入，请重试。';
      button.disabled = false;
    } finally {
      clearTimeout(timeout);
    }
  }

  const fingerprint = invite ? invitationFingerprint().catch(()=>null) : Promise.resolve(null);
  form.addEventListener('submit', async event => {
    event.preventDefault();
    if (invite && !button.disabled) await enter(form.elements.name.value,await fingerprint);
  });
  if (invite) fingerprint.then(value => {
    if (!value || button.disabled || form.elements.name.value) return;
    try {
      const remembered = JSON.parse(localStorage.getItem(rememberKey));
      if (remembered?.fingerprint === value && remembered.name) {
        form.elements.name.value = remembered.name;
        enter(remembered.name,value);
      }
    } catch {}
  });
`;

export const membersScript = `
  document.querySelector('#copy-invite')?.addEventListener('click', async () => {
    const field = document.querySelector('#invite-link');
    const status = document.querySelector('#copy-status');
    try {
      await navigator.clipboard.writeText(field.value);
    } catch {
      field.focus();
      field.select();
      field.setSelectionRange(0,field.value.length);
      let copied = false;
      try { copied = document.execCommand('copy'); } catch {}
      if (!copied) {
        status.textContent = '链接已选中，可以手动复制。';
        return;
      }
    }
    status.textContent = '已复制。对方用这个链接打开网页，即可登录并访问团队工作看板。';
  });
`;

export function loginPage() {
  return page('加入工作区', `<h1>TAA 团队工作区</h1><p>使用专属邀请链接打开后，填写名单上的姓名。</p>
    <form method="post" action="/auth/login"><label>姓名<input name="name" autocomplete="name" required maxlength="80"></label>
    <button type="submit" disabled>进入工作区</button></form>
    <p id="login-status" class="error" role="status"></p>`, '<script src="/auth/login.js" defer></script>');
}

export const formProof = proof => `<input type="hidden" name="csrf" value="${escape(proof)}">`;

export function formErrorPage(path,label) {
  return page('请重新提交', `<h1>请重新提交</h1><p>页面状态已失效。请返回后再操作一次。</p>
    <a href="${escape(path)}">${escape(label)}</a>`);
}

export function membersPage(members,proof,invite='',message='') {
  return page('成员名单', `<h1>成员名单</h1><a href="/#calendar">返回工作区</a>
    ${message ? `<p role="status">${escape(message)}</p>` : ''}
    ${invite ? `<div class="invite-copy"><label>专属邀请链接 <input id="invite-link" readonly value="${escape(invite)}" dir="ltr" aria-label="专属邀请链接"></label>
      <button type="button" id="copy-invite">复制链接</button></div>
      <p id="copy-status" class="muted" role="status">把链接单独发给对应的同事，用于登录和访问团队工作看板。</p>` : ''}
    <form action="/auth/members" method="post">${formProof(proof)}<label>同事姓名<input name="name" required maxlength="80"></label>
      <button name="operation" value="add">添加并生成邀请</button></form>
    ${members.map(row=>`<div class="entry"><p><strong>${escape(row.name)}</strong> · ${row.role === 'owner' ? '管理员' : row.active ? '已启用' : '已停用'}</p>
      ${row.role === 'owner' ? '' : `<form action="/auth/members" method="post">${formProof(proof)}<input type="hidden" name="id" value="${escape(row.id)}">
        <button class="quiet" name="operation" value="rotate">生成新链接</button>
        ${row.active ? '<button class="quiet" name="operation" value="disable">停用</button>' : ''}
      </form>`}</div>`).join('')}`, invite ? '<script src="/auth/members.js" defer></script>' : '');
}
