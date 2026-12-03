export const escape = value => String(value ?? '').replace(/[&<>"']/g, character =>
  ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[character]));
export const headers = {
  'Content-Type':'text/html;charset=utf-8','Cache-Control':'private, no-store',
  'Referrer-Policy':'no-referrer','X-Content-Type-Options':'nosniff',
  'Content-Security-Policy':"default-src 'none'; style-src 'unsafe-inline'; script-src 'self'; connect-src 'self'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'"
};
const style = `
  :root{font:16px system-ui,sans-serif;color:#20213a;background:#f6f7fb}body{margin:0;padding:36px 16px}
  main{max-width:620px;margin:auto;padding:24px;border:1px solid #e1e4ef;background:white;border-radius:16px}
  h1{margin:0 0 12px}p,li{line-height:1.55}a{color:#5439bd}form{margin:16px 0}label{display:grid;gap:6px}
  input,button{font:inherit;border-radius:8px;padding:9px 11px}input{border:1px solid #aeb0c2;width:100%;box-sizing:border-box}button{background:#5439bd;color:white;border:0;cursor:pointer;margin-top:8px}button:disabled{opacity:.5}
  .quiet{background:#eeebfb;color:#372887}.entry{display:flex;gap:8px;align-items:center;justify-content:space-between;flex-wrap:wrap;border-top:1px solid #e1e4ef}.entry form{margin:4px 0}.entry button{margin:0}.muted{color:#5a6177}.error{color:#a1193b}
`;

export function page(title,content,script='') {
  return `<!doctype html><html lang="zh-CN"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
  <title>${escape(title)} · TAA 工作台</title><style>${style}</style><main>${content}</main>${script}</html>`;
}

export const loginScript = `
  const form = document.querySelector('form');
  const invite = new URLSearchParams(location.hash.slice(1)).get('join') || '';
  if (invite) history.replaceState(null,'',location.pathname);
  const button = form.querySelector('button');
  button.disabled = !invite;
  if (!invite) {
    document.querySelector('#login-status').textContent = '请用管理员发给你的个人邀请链接打开。';
  }
  form.addEventListener('submit', async event => {
    event.preventDefault();
    if (!invite) return;
    button.disabled = true;
    const status = document.querySelector('#login-status');
    status.textContent = '正在进入…';
    try {
      const result = await fetch('/auth/login',{method:'POST',headers:{'Content-Type':'application/json'},
        body:JSON.stringify({name:form.elements.name.value,invite})});
      if (!result.ok) throw Error((await result.json()).error || '暂时无法进入。');
      location.replace('/#attendance');
    } catch (error) {
      status.textContent = error.message || '暂时无法进入，请重试。';
      button.disabled = false;
    }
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
  return page('成员名单', `<h1>成员名单</h1><a href="/#attendance">返回工作区</a>
    ${message ? `<p role="status">${escape(message)}</p>` : ''}
    ${invite ? `<label>专属邀请链接 <input readonly value="${escape(invite)}" dir="ltr" aria-label="专属邀请链接"></label>
      <p class="muted">把这条链接单独发给对应的同事。换设备时仍可使用这条链接。</p>` : ''}
    <form action="/auth/members" method="post">${formProof(proof)}<label>同事姓名<input name="name" required maxlength="80"></label>
      <button name="operation" value="add">添加并生成邀请</button></form>
    ${members.map(row=>`<div class="entry"><p><strong>${escape(row.name)}</strong> · ${row.role === 'owner' ? '管理员' : row.active ? '已启用' : '已停用'}</p>
      ${row.role === 'owner' ? '' : `<form action="/auth/members" method="post">${formProof(proof)}<input type="hidden" name="id" value="${escape(row.id)}">
        <button class="quiet" name="operation" value="rotate">生成新链接</button>
        ${row.active ? '<button class="quiet" name="operation" value="disable">停用</button>' : ''}
      </form>`}</div>`).join('')}`);
}
