export const origins = {
  github: 'https://raw.githubusercontent.com/LucianLei/taa-shanghai/main/docs/data/',
  pages: 'https://lucianlei.github.io/taa-shanghai/data/'
};

export function version(file, data) {
  let stamp;
  if (file === 'index.json') {
    if (!Array.isArray(data.months) || !data.months.every(m => /^\d{4}-\d{2}$/.test(m)) ||
        !Array.isArray(data.stores) || !data.stores.length || !data.results) throw Error('无效索引');
    stamp = data.attempted;
  } else {
    const dates = Object.keys(data);
    if (!dates.length || dates.some(day => !day.startsWith(file.slice(0,7)+'-'))) throw Error('月份不符');
    stamp = Object.values(data).flatMap(day => Object.values(day).map(r => {
      if (!r.sessions || !Number.isFinite(Date.parse(r.checked))) throw Error('无效课表');
      return r.checked;
    })).sort().at(-1);
  }
  if (!Number.isFinite(Date.parse(stamp))) throw Error('无效时间');
  return Date.parse(stamp);
}

export async function readArchive(file, source, read, timeout=6000) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeout);
  try {
    const response = await read(controller.signal);
    if (!response.ok) throw Error(String(response.status));
    const data = await response.json();
    const actual = response.headers.get('X-Archive-Source') || source;
    return {data, stamp:version(file,data), source:actual, snapshot:actual==='snapshot'};
  } finally { clearTimeout(timer); }
}

export async function newest(tasks) {
  const results = await Promise.allSettled(tasks);
  const best = results.filter(r=>r.status==='fulfilled').map(r=>r.value).sort((a,b)=>b.stamp-a.stamp)[0];
  if (!best) throw Error('无法读取课表');
  return best;
}
