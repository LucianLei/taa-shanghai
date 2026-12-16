const keys = ['ideas','nodes','plan','attendance','ideaLikes','ideaComments','closings'];
const same = (a,b) => JSON.stringify(a) === JSON.stringify(b);

export class WorkspaceConflict extends Error {}

export function mergeWorkspaces(base, edited, latest) {
  const merged = {};
  for (const name of keys) {
    const before = new Map((base[name] ?? []).map(item => [item.id,item]));
    const draft = new Map((edited[name] ?? []).map(item => [item.id,item]));
    const remote = new Map((latest[name] ?? []).map(item => [item.id,item]));
    const changed = new Set([...before.keys(), ...draft.keys()]);
    for (const id of changed) {
      const previous = before.get(id);
      const next = draft.get(id);
      if (same(previous,next)) continue;
      const current = remote.get(id);
      if (!same(previous,current) && !same(current,next)) throw new WorkspaceConflict('同一条记录已在别处更新。请查看最新版本后再编辑。');
      if (next) remote.set(id,next);
      else remote.delete(id);
    }
    const additions = (edited[name] ?? []).filter(item => !before.has(item.id)).map(item => remote.get(item.id));
    for (const item of additions) remote.delete(item.id);
    merged[name] = [...additions,...remote.values()];
  }
  return merged;
}

export function createCloudWorkspace(scope, validate, nightDate, nightKey) {
  const endpoint = nightDate ? '/night/sync' : '/workspace-api/' + scope;
  async function request(options) {
    const headers = new Headers(options?.headers);
    if (nightDate) {
      if (!/^[0-9a-f]{64}$/.test(nightKey)) throw Error('请使用完整的晚班专属链接。');
      headers.set('X-Closing-Key',nightKey);
    }
    const response = await fetch(endpoint,{cache:'no-store',...options,headers});
    if (response.status === 409) throw new WorkspaceConflict('工作区已有新版本。');
    if (!response.headers.get('Content-Type')?.includes('application/json')) throw Error('请重新登录后再同步。');
    const data = await response.json();
    if (!response.ok) throw Error(data.error || '暂时无法同步，请稍后重试。');
    if (nightDate && data.day !== nightDate) throw Error('已跨日，请刷新页面。');
    if (!Number.isSafeInteger(data.revision) || data.revision < 0) throw Error('无法读取工作区版本。');
    return {...data,workspace:validate(data.workspace)};
  }
  return {
    read: () => request(),
    async save(base, edited, restore = false) {
      let current = base;
      for (let attempt = 0; attempt < 3; attempt++) {
        let next;
        try { next = validate(mergeWorkspaces(base.workspace,edited,current.workspace)); }
        catch (error) {
          if (error instanceof WorkspaceConflict) throw error;
          throw new WorkspaceConflict('这次修改与其他设备的记录冲突。请查看最新数据后重试。');
        }
        try {
          return await request({method:'PUT',headers:{'Content-Type':'application/json'},
            body:JSON.stringify({revision:current.revision,workspace:next,restore})});
        } catch (error) {
          if (!(error instanceof WorkspaceConflict)) throw error;
          current = await request();
        }
      }
      throw new WorkspaceConflict('工作区正在被其他设备更新，请稍后重试。');
    }
  };
}
