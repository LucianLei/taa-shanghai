export const origins = {
  github: 'https://raw.githubusercontent.com/LucianLei/taa-shanghai/main/docs/data/',
  pages: 'https://lucianlei.github.io/taa-shanghai/data/'
};

// Share a short cache window for automatic checks. A click always revalidates.
export function archiveQuery(manual) {
  return '?v=' + (manual ? Date.now() : Math.floor(Date.now() / 300000));
}

const isMap = value => value && typeof value === 'object' && !Array.isArray(value);
const validTime = value => typeof value === 'string' && Number.isFinite(Date.parse(value));
const clock = /^(?:[01]\d|2[0-3]):[0-5]\d$/;

export function version(file, data) {
  if (!isMap(data)) throw Error('无效归档');
  if (file === 'index.json') {
    if (!Array.isArray(data.months) || !data.months.every(m => /^\d{4}-(?:0[1-9]|1[0-2])$/.test(m)) ||
        !Array.isArray(data.stores) || !data.stores.length || !isMap(data.results) || !validTime(data.attempted))
      throw Error('无效索引');
    for (const store of data.stores) {
      const result = data.results[store.id];
      if (!/^R\d+$/.test(store.id) || !store.name || !store.url?.startsWith('https://www.apple.com.cn/') ||
          !isMap(result) || !(validTime(result.lastSuccess) || (result.lastSuccess == null && result.error))) throw Error('无效门店');
    }
    if (!data.months.length && data.stores.some(s => data.results[s.id].lastSuccess)) throw Error('索引缺少月份');
    return Date.parse(data.attempted);
  }

  let stamp = -Infinity;
  for (const [day, stores] of Object.entries(data)) {
    if (!day.startsWith(file.slice(0,7)+'-') || !isMap(stores) || !Object.keys(stores).length ||
        new Date(day).toISOString().slice(0,10) !== day) throw Error('月份不符');
    for (const [store, record] of Object.entries(stores)) {
      if (!/^R\d+$/.test(store) || !isMap(record.sessions) || !validTime(record.checked)) throw Error('无效课表');
      for (const item of Object.values(record.sessions)) {
        if (typeof item.title !== 'string' || !clock.test(item.start) || !clock.test(item.end) ||
            !Number.isFinite(item.minutes)) throw Error('无效场次');
      }
      stamp = Math.max(stamp, Date.parse(record.checked));
    }
  }
  if (!Number.isFinite(stamp)) throw Error('无效时间');
  return stamp;
}

export async function readArchive(file, source, read, timeout=6000) {
  const controller = new AbortController();
  let timer;
  const deadline = new Promise((_, reject) => {
    timer = setTimeout(() => {
      reject(Error('课表读取超时'));
      controller.abort();
    }, timeout);
  });
  async function readData() {
    const response = await read(controller.signal);
    if (!response.ok) throw Error(String(response.status));
    const data = await response.json();
    const actual = response.headers.get('X-Archive-Source') || source;
    return {data, stamp:version(file,data), source:actual, snapshot:actual==='snapshot'};
  }
  // ASSETS and some response streams may ignore AbortSignal.
  try { return await Promise.race([readData(), deadline]); }
  finally { clearTimeout(timer); }
}

export async function newest(tasks) {
  const results = await Promise.allSettled(tasks);
  const best = results.filter(r=>r.status==='fulfilled').map(r=>r.value).sort((a,b)=>b.stamp-a.stamp)[0];
  if (!best) throw Error('无法读取课表');
  return best;
}

// Input is the chronological selection. Never present holes as covered dates.
export function coverageRanges(days) {
  const ranges = [];
  for (const day of days) {
    const last = ranges.at(-1);
    if (last && Date.parse(day) - Date.parse(last.end) === 86400000) last.end = day;
    else ranges.push({start:day,end:day});
  }
  return ranges.map(({start,end}) => start === end ? start : start + ' 至 ' + end).join('、');
}
