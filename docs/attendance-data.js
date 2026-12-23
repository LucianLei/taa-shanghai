const headers = ['门店','日期','开始时间','课程','人数','备注'];
const aliases = [
  ['门店','店铺','零售店','store'],
  ['日期','上课日期','date'],
  ['开始时间','开课时间','时间','start','starttime'],
  ['课程','课程名称','课名','课程标题','title','course'],
  ['人数','参加人数','参与人数','到课人数','实际人数','attendees','aa','count'],
  ['备注','说明','note','notes'],
];
const normalize = value => value.normalize('NFKC').toLowerCase().replace(/[\p{P}\p{Z}\p{Cf}]/gu, '');
export const attendanceIdentity = row => JSON.stringify([row.store, row.day, row.sessionId ? ['session', row.sessionId] : [row.start, normalize(row.title)]]);

export function attendanceCount(value) {
  const text = String(value ?? '').trim().normalize('NFKC');
  if (!/^\d+$/.test(text) || Number(text) > 1000000) return null;
  return Number(text);
}

function datestring(value) {
  const match = /^(\d{4})\s*(?:[-/.]|年)\s*(\d{1,2})\s*(?:[-/.]|月)\s*(\d{1,2})\s*日?$/.exec(value);
  if (!match) return '';
  const day = match[1] + '-' + match[2].padStart(2,'0') + '-' + match[3].padStart(2,'0');
  const date = new Date(day + 'T00:00:00Z');
  return Number.isFinite(+date) && date.toISOString().slice(0,10) === day ? day : '';
}

function timestring(value) {
  const match = /^(\d{1,2}):([0-5]\d)(?::[0-5]\d)?(?:\s*[–—-]\s*\d{1,2}:[0-5]\d)?$/.exec(value);
  return match && Number(match[1]) < 24 ? match[1].padStart(2,'0') + ':' + match[2] : '';
}

function cells(source, separator) {
  const rows = [];
  let row = [];
  let cell = '';
  let quoted = false;
  for (let i = 0; i < source.length; i++) {
    const char = source[i];
    if (char === '"' && (quoted || !cell)) {
      if (quoted && source[i + 1] === '"') { cell += '"'; i++; }
      else quoted = !quoted;
    } else if (!quoted && char === separator) {
      row.push(cell);
      cell = '';
    } else if (!quoted && (char === '\r' || char === '\n')) {
      if (char === '\r' && source[i + 1] === '\n') i++;
      rows.push([...row, cell]);
      row = [];
      cell = '';
    } else cell += char;
  }
  if (quoted) throw Error('有一格的引号没有闭合，请检查原表。');
  if (row.length || cell) rows.push([...row, cell]);
  return rows.filter(values => values.some(value => value.trim()));
}

export function parseAttendance(text, stores, defaultStore) {
  const source = text.replace(/^\ufeff/, '').trim();
  if (!source) throw Error('请上传 CSV 或粘贴带表头的数据。');
  if (source.length > 1000000) throw Error('文件内容太大，请按批次导入。');
  const [first, ...rows] = cells(source, source.split(/\r?\n/,1)[0].includes('\t') ? '\t' : ',');
  if (!first || !rows.length) throw Error('表格还没有记录。');
  const normalized = first.map(value => normalize(value.trim()));
  const columns = aliases.map(names => normalized.findIndex(value => names.includes(value)));
  if ([1,3,4].some(index => columns[index] === -1)) throw Error('表头至少需要「日期」「课程」「人数」三列。');
  if (rows.length > 500) throw Error('每批最多导入 500 条。');
  const output = rows.flatMap((row,index) => {
    const [location, date, time, title, amount, note] = columns.map(column => (row[column] ?? '').trim().normalize('NFKC'));
    if (!amount) return []; // The template includes unfilled scheduled courses.
    const store = location ? stores.find(item => [item.id,item.name,'Apple '+item.name].some(value => normalize(value) === normalize(location)))?.id : defaultStore;
    const day = datestring(date);
    const start = timestring(time);
    const count = attendanceCount(amount);
    const problem = !store ? '无法识别门店' : !day ? '日期格式有误' : time && !start ? '开始时间有误' :
      !title || title.length > 300 ? '课程名称无效' : count === null ? '人数须为非负整数' :
      note.length > 1500 ? '备注超过 1500 字' : '';
    return [{line:index+2,store,day,start,title,count,note,problem}];
  });
  if (!output.length) throw Error('还没有填写人数。填写 0 可记录无人到课。');
  return output;
}

export function matchAttendance(row, sessions) {
  const sameTitle = sessions.filter(session => normalize(session.title) === normalize(row.title));
  const options = row.start ? sameTitle.filter(session => session.start === row.start) : sameTitle;
  if (options.length === 1) return {mode:'matched', options};
  if (options.length > 1) return {mode:'choose', options};
  return {mode:'historical',options:sessions};
}

export function makeAttendanceTemplate(storeName, courses) {
  const csv = value => '"' + String(value).replace(/"/g,'""') + '"';
  const rows = [headers, ...courses.map(course => [storeName,course.day,course.start,course.title,'',''])];
  return new Blob(['\ufeff' + rows.map(row => row.map(csv).join(',')).join('\r\n') + '\r\n'],
    {type:'text/csv;charset=utf-8'});
}

// Restrict supplemental entry to 24-hour clock values, even on 12-hour devices.
export function manualTime(value) {
  const text = value.trim().normalize('NFKC');
  if (!text) return '';
  const match = /^(\d{1,2}):?([0-5]\d)$/.exec(text);
  if (!match || Number(match[1]) >= 24) return null;
  return match[1].padStart(2,'0') + ':' + match[2];
}

export function suggestTitles(titles,query) {
  const unique = new Map();
  const term = normalize(query);
  const words = query.trim().split(/\s+/).map(normalize).filter(Boolean);
  for (const title of titles) {
    const key = normalize(title);
    if (!key || unique.has(key)) continue;
    let rank = 0;
    if (term && key !== term) {
      if (key.includes(term)) rank = 1;
      else if (words.length > 1 && words.every(word => key.includes(word))) rank = 2;
      else {
        // Allow gaps, e.g. “拍照片” in “拍出更精彩的照片”.
        let cursor = 0;
        for (const char of term) {
          cursor = key.indexOf(char,cursor) + 1;
          if (!cursor) break;
        }
        if (!cursor) continue;
        rank = 3;
      }
    }
    unique.set(key,{title,rank});
  }
  return [...unique.values()].sort((a,b) => a.rank-b.rank || a.title.localeCompare(b.title,'zh')).map(item => item.title);
}

// A concurrent save or later import must not recreate a cancelled session.
export function hasCancelledAttendance(records,closings) {
  const days=new Map(closings.map(row=>[row.id,row.fields]));
  return records.some(row=>row.store==='R705' && row.sessionId &&
    days.get(row.day)?.['cancel-session-'+row.sessionId]);
}
