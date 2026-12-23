import { origins, readArchive, newest, archiveQuery, coverageRanges } from './archive.js?v=archive23';
import { attendanceReport, bestDays, slots, weekdays, weekdayOf, courseTitleKey } from './attendance-stats.js';
import { validIdeaDiscussion } from './idea-discussion.js';
import { createCloudWorkspace, mergeWorkspaces, WorkspaceConflict } from './cloud-workspace.js?v=night';
import { attendanceCount, attendanceIdentity, makeAttendanceTemplate, matchAttendance, parseAttendance, manualTime, suggestTitles } from './attendance-data.js?v=course-picker';
import { exportPlan } from './xlsx.js';
import { drawPoster, posterBlob } from './schedule-poster.js';
import { packZip } from './zip.js';

const page = document.querySelector('#page');
const dialog = document.querySelector('#dialog');
const status = document.querySelector('#notice');
const storageKey = 'taa-shanghai-workspace-v1';
const sharedWorkspaceUrl = 'https://taa.lucianlei.uk/';
const cloudEnabled = document.querySelector('meta[name="taa-cloud-workspace"]') !== null;
const memberId = document.querySelector('meta[name="taa-member-id"]')?.content;
const memberName = document.querySelector('meta[name="taa-member-name"]')?.content;
const cloudScope = new URLSearchParams(location.search).get('scope') === 'personal' ? 'personal' : 'team';
const nightDate = document.querySelector('meta[name="taa-night"]')?.content;
const nightKey = nightDate ? location.hash.slice(1) : '';
const cloud = cloudEnabled ? createCloudWorkspace(cloudScope, validateBackup,nightDate,nightKey) : null;
let cloudSnapshot;
let cloudReading = false;
let cloudWriting = false;
let cloudProblem = '';
const member = cloud && memberId && memberName ? {authorId:memberId, author:memberName} : null;
const teamDiscussion = cloudScope === 'team' && Boolean(member);
const phonePlanner = matchMedia('(max-width: 680px), (pointer: coarse) and (max-width: 950px) and (max-height: 550px)');
const workspaceLabel = cloudScope === 'personal' ? '个人工作区' : '团队工作区';
const root = new URL('./data/', location.href);
const colors = ['#007aff','#007875','#aa4e18','#3165ab','#a93672','#35672b','#8b5818','#685597'];
const tints = ['#dceeff','#ddf4ed','#ffebdc','#e3efff','#f9e2ef','#e9f4dc','#faf0d6','#ece7fa'];
const shiftGuides = [
  {start:'09:45',end:'18:45'},
  {start:'11:00',end:'20:00'},
  {start:'12:00',end:'21:00'},
];
const mealStartMinutes = 4 * 60;
const mealEndMinutes = 5 * 60;
const blank = () => ({ideas: [], nodes: [], plan: [], attendance: [], ideaLikes: [], ideaComments: [], closings: []});
const shanghaiDate = () => new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Shanghai' }).format(new Date());
const addDays = (day, n) => new Date(Date.parse(day + 'T00:00:00Z') + n * 86400000).toISOString().slice(0, 10);
const monday = day => addDays(day, -((new Date(day + 'T00:00:00Z').getUTCDay() + 6) % 7));
const parseTime = value => Number(value.slice(0, 2)) * 60 + Number(value.slice(3));
const clock = mins => [Math.floor(mins / 60), mins % 60].map(x => String(x).padStart(2, '0')).join(':');
const duration = item => parseTime(item.end) - parseTime(item.start);
const shortDate = date => date.slice(5).replace('-', '/');
const isFocusedCourse = item => focusedCourse && !item.removed && item.store === focusedCourse.store &&
  courseTitleKey(item.title) === focusedCourse.titleKey;
const displayDate = value => value.replace('T', ' ').slice(0, 16);
const id = () => crypto.randomUUID();
const html = value => String(value ?? '').replace(/[&<>"']/g, char => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[char]));
const dateValid = value => typeof value === 'string' && /^\d{4}-\d\d-\d\d$/.test(value) && Number.isFinite(Date.parse(value)) && addDays(value, 0) === value;
const timeValid = value => typeof value === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(value);
const sortEvents = (a,b) => a.day.localeCompare(b.day) || a.start.localeCompare(b.start) || a.end.localeCompare(b.end);
const heading = (title, subtitle, action = '') => `<header class="heading"><div><h1>${title}</h1><p class="subtitle">${subtitle}</p></div>${action}</header>`;
const button = (label, action, kind = 'secondary', attrs = '') => `<button type="button" class="button ${kind}" data-action="${action}" ${attrs}>${label}</button>`;
const chip = (label, action, selected, attrs = '') => `<button type="button" class="chip" data-action="${action}" aria-pressed="${selected}" ${attrs}>${label}</button>`;
const empty = message => `<p class="empty">${message}</p>`;

let workspace = blank();
let loadProblem = '';
try {
  const previous = localStorage.getItem(storageKey);
  if (!cloud && previous) workspace = validateBackup(JSON.parse(previous));
} catch { loadProblem = '无法读取本机工作区。可以通过「数据备份」恢复此前导出的文件。'; }
let index;
let archiveError = '';
let checkingArchive = false;
let lastArchiveCheck = 0;
const months = new Map();
const compare = { day: monday(shanghaiDate()), span: 14, stores: ['R705', 'R678'], layout: 'side' };
const planner = { day: monday(shanghaiDate()), span: 7 };
const attendance = {day: [shanghaiDate(), '2026-12-04'].sort().at(-1), store: 'R705'};
const attendanceDrafts = new Map();
const attendanceScope = () => attendance.store + '/' + attendance.day;
let savingAttendance = null;
const saveTimers = new Map();
const attendanceStatus = new Map();

function scheduleAttendance(scope,delay=1500) {
  clearTimeout(saveTimers.get(scope));
  saveTimers.delete(scope);
  if (attendanceDrafts.has(scope)) saveTimers.set(scope,setTimeout(() => saveCounts(scope),delay));
}
window.addEventListener('online',() => {
  for (const scope of attendanceDrafts.keys()) scheduleAttendance(scope,0);
});
document.addEventListener('visibilitychange',() => {
  if (document.hidden) for (const scope of [...saveTimers.keys()]) saveCounts(scope);
});
let flowMode = 'list';
let ideaFilter = '';
let catalogFilter = '';
let activeSessions = new Map();
let focusedCourse = null;
let mobileCalendarDay = shanghaiDate();
let drag = null;
let dropPreview = null;
let selectedCourse = null;
const plannerTip = '把课程拖到日历时间格，松手即保存。也可以先点课程，再点时间格。';
let toastTimer;

function toast(message) {
  status.textContent = message;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { status.textContent = ''; }, 5000);
}

function change(next, message, restore = false) {
  if (cloud) return saveCloud(next,message,restore);
  try {
    localStorage.setItem(storageKey, JSON.stringify(next));
    workspace = next;
    loadProblem = '';
    render();
    toast(message);
    return true;
  } catch {
    toast('浏览器无法保存，工作区没有被覆盖。');
    return false;
  }
}

function workspaceControls() {
  const controls = document.querySelector('#workspace-controls');
  if (nightDate) {
    controls.textContent = cloudWriting ? '正在保存…' : cloudProblem || (cloudSnapshot ? '七宝 · 团队共享' : '正在连接…');
    return;
  }
  if (!cloud) {
    controls.innerHTML = `<a class="button secondary" href="${sharedWorkspaceUrl}#calendar" target="_blank" rel="noopener">云端工作区</a>`;
    return;
  }
  const switchScope = cloudScope === 'personal' ? 'team' : 'personal';
  const switchLabel = cloudScope === 'personal' ? '团队工作区' : '个人工作区';
  const switchUrl = `?scope=${switchScope}${location.hash}`;
  const label = cloudWriting ? '正在保存…' : cloudProblem ? '同步暂不可用' : cloudSnapshot ? '云端同步已连接' : '正在连接云端…';
  controls.innerHTML = `<span class="workspace-status" role="status">${workspaceLabel} · ${label}</span>
    <a class="button secondary" href="${html(switchUrl)}">${switchLabel}</a>`;
}

async function readCloud(quiet = false) {
  if (cloudReading || cloudWriting) return;
  if (nightDate && nightDate !== shanghaiDate() && !closingDrafts.size && cloudSnapshot) {
    location.reload();
    return;
  }
  cloudReading = true;
  try {
    const next = await cloud.read();
    if (cloudWriting || (cloudSnapshot && next.revision < cloudSnapshot.revision) || (quiet && dialog.open)) return;
    const changed = cloudSnapshot?.revision !== next.revision;
    cloudSnapshot = next;
    cloudProblem = '';
    if (changed) {
      workspace = next.workspace;
      render();
    }
  } catch (error) {
    cloudProblem = error.message;
    if (!cloudSnapshot) render();
  } finally {
    cloudReading = false;
    workspaceControls();
  }
}

async function saveCloud(next, message, restore) {
  if (cloudWriting || !cloudSnapshot) {
    toast(cloudWriting ? '上一条记录还在保存，请稍后再试。' : '云端工作区还未连接。');
    return false;
  }
  cloudWriting = true;
  workspaceControls();
  try {
    cloudSnapshot = await cloud.save(cloudSnapshot,next,restore);
    workspace = cloudSnapshot.workspace;
    cloudProblem = '';
    render();
    toast(message);
    return true;
  } catch (error) {
    if (error instanceof WorkspaceConflict) {
      if (dialog.open) dialog.close();
      cloudWriting = false;
      await readCloud();
    } else cloudProblem = error.message;
    toast(error.message || '暂未保存，请稍后重试。');
    return false;
  } finally {
    cloudWriting = false;
    workspaceControls();
  }
}

function validateBackup(data) {
  const text = (value, max = 300) => typeof value === 'string' && value.length <= max;
  const unique = rows => new Set(rows.map(row => row.id)).size === rows.length;
  if (!data || !['ideas','nodes','plan'].every(key => Array.isArray(data[key]) && data[key].length <= 10000 && data[key].every(row => row && text(row.id, 100) && row.id) && unique(data[key]))) throw Error('备份文件结构不正确。');
  if (!data.ideas.every(row => text(row.title) && row.title.trim() && text(row.body, 4000) && text(row.updated, 40))) throw Error('备份中的想法格式不正确。');
  if (!data.plan.every(row => text(row.title) && row.title.trim() && dateValid(row.day) && timeValid(row.start) && timeValid(row.end) && duration(row) > 0 && text(row.source ?? '') && text(row.note ?? '', 1500))) throw Error('备份中的课程格式不正确。');
  if (!data.nodes.every(row => text(row.title) && row.title.trim() && text(row.note, 1500) && (row.parent === null || text(row.parent, 100)))) throw Error('备份中的流程格式不正确。');
  for (const node of data.nodes) {
    let current = node;
    for (let level = 1; current.parent !== null; level++) {
      if (level === 3) throw Error('推进流程最多三级。');
      current = data.nodes.find(row => row.id === current.parent);
      if (!current) throw Error('备份中的上级流程缺失。');
    }
  }
  const records = data.attendance ?? [];
  if (!Array.isArray(records) || records.length > 25000 || !records.every(row =>
    row && text(row.id, 100) && row.id && /^R\d+$/.test(row.store) && dateValid(row.day) &&
    (row.start === '' || timeValid(row.start)) && text(row.title) && row.title.trim() &&
    (row.sessionId === null || text(row.sessionId, 100) && row.sessionId) &&
    Number.isSafeInteger(row.count) && row.count >= 0 && row.count <= 1000000 &&
    text(row.note, 1500) && ['manual','import'].includes(row.source)) ||
    !unique(records) || new Set(records.map(attendanceIdentity)).size !== records.length) throw Error('备份中的到课记录格式不正确。');
  if (!validIdeaDiscussion(data)) throw Error('备份中的想法署名、点赞或评论格式不正确。');
  const closings = data.closings ?? [];
  if (!Array.isArray(closings) || !closings.every(row => row && dateValid(row.id) && text(row.text,20000) &&
    row.fields && typeof row.fields === 'object' && !Array.isArray(row.fields) &&
    Object.values(row.fields).every(v => text(v,2000))) || !unique(closings)) throw Error('晚班报告格式有误。');
  return {closings,ideas:data.ideas,nodes:data.nodes,plan:data.plan,attendance:records,ideaLikes:data.ideaLikes ?? [],ideaComments:data.ideaComments ?? []};
}

let syncedAt = '';
const sourceLabel = name => ({github:'GitHub',pages:'GitHub Pages',snapshot:'部署备用课表',site:'本站'})[name] || '本站';
const shanghaiTime = () => new Date(Date.now()+28800000).toISOString().slice(0,19).replace('T',' ');
async function getJSON(file, manual) {
  const query = archiveQuery(manual);
  const pagesSite = root.href === origins.pages;
  const localUrl = new URL(file,root);
  localUrl.search = cloudEnabled ? (manual ? '?refresh=1' : '') : query;
  const local = readArchive(file, pagesSite?'pages':'site',signal =>
    fetch(localUrl,{cache:'no-store',signal}),9000);
  if (!cloudEnabled && !pagesSite) return local;
  // Public JSON only. Never forward credentials, URL fragments or workspace identifiers.
  const direct = Object.entries(origins).filter(([,base])=>base!==root.href).map(([name,base]) =>
    readArchive(file,name,signal => fetch(base+file+query,{
      signal,credentials:'omit',referrerPolicy:'no-referrer',cache:'no-store'
    })));
  return newest([...direct,local]);
}

async function loadIndex(mode = 'initial') {
  if (checkingArchive) return;
  const manual = mode === 'manual';
  checkingArchive = true;
  lastArchiveCheck = Date.now();
  if (manual) { archiveError = ''; render(); }
  let feedback;
  try {
    const result = await getJSON('index.json',manual);
    const {data,snapshot,source,stamp} = result;
    if (index && (stamp < index.stamp || index.months.some(m=>!data.months.includes(m))))
      throw Error('归档版本较旧');
    const updated = stamp !== index?.stamp;
    index = {...data,snapshot,source,stamp};
    archiveError = '';
    for (const entry of months.values()) {
      if (updated || manual || entry.error || entry.snapshot || entry.stale) entry.reload = true;
    }
    const entries = await refreshData(manual);
    if (entries.some(entry=>entry.error || entry.stale)) {
      feedback = '部分月份未能同步，请查看课表提示。';
    } else {
      syncedAt = shanghaiTime();
      feedback = snapshot || entries.some(entry=>entry.snapshot) ? '已载入部署备用课表。' :
        updated ? '已载入新归档。' : '检查完成，归档时间未变化。';
    }
  } catch {
    archiveError = index ? '未能同步最新课表，已保留上次可用记录。' : '未能同步最新课表，请稍后重试。';
    feedback = archiveError;
  } finally {
    checkingArchive = false;
    render();
    if (manual) toast(feedback);
  }
}

function fetchMonth(month, manual = false) {
  const old = months.get(month);
  if (!old || old.reload) {
    const entry = {data:old?.data || null, source:old?.source, stamp:old?.stamp, snapshot:old?.snapshot, loading:true};
    months.set(month, entry);
    entry.ready = getJSON(month + '.json',manual).then(result => {
      if (result.stamp < old?.stamp) throw Error('月份版本较旧');
      Object.assign(entry,result);
      const expected = index.stores.map(store=>index.results[store.id].lastSuccess).filter(Boolean).sort().at(-1);
      entry.stale = !!expected && month >= expected.slice(0,7) && entry.stamp < Date.parse(expected);
    }).catch(() => { entry.error = true; }).finally(()=>{ entry.loading=false; render(); });
  }
  return months.get(month).ready;
}

function dates(state) { return Array.from({length: state.span}, (_, offset) => addDays(state.day, offset)); }

async function refreshData(manual = false) {
  if (!index) return [];
  const listed = [...dates(compare), attendance.day, closingDay, addDays(closingDay,1)].map(day => day.slice(0, 7));
  const currentMonth = shanghaiDate().slice(0, 7);
  listed.push(currentMonth, addDays(shanghaiDate(), 14).slice(0, 7));
  const needed = [...new Set(listed)].filter(month => index.months.includes(month));
  await Promise.all(needed.map(month=>fetchMonth(month,manual)));
  return needed.map(month=>months.get(month));
}

function storeOf(number) {
  return index?.stores.find(store => store.id === number) || {id: number, name: number};
}
function tone(number) {
  const position = index?.stores.findIndex(store => store.id === number) ?? -1;
  const i = Math.max(position, 0);
  return `--color:${colors[i]};--tint:${tints[i]}`;
}
function storeLabel(number, name = storeOf(number).name) {
  return `<span class="store-dot" data-store="${html(number)}" style="${tone(number)}" aria-hidden="true"></span>${html(name)}`;
}
function archived(day, store) { return months.get(day.slice(0, 7))?.data?.[day]?.[store]; }

function sessionRows(dayList, numbers) {
  return dayList.flatMap(day => numbers.flatMap(store => Object.entries(archived(day, store)?.sessions ?? {})
    .map(([sessionId, item]) => ({...item, id: sessionId, day, store}))));
}
function rangeControls(state, target) {
  const changed = target === 'compare' ? 'compare-date' : 'plan-date';
  return `<div class="controls">
    ${button('‹', 'shift', 'secondary small', `aria-label="上一时段" data-target="${target}" data-value="-1"`)}
    <input aria-label="选择起始周" class="date-control" type="date" value="${state.day}" data-field="${changed}">
    ${button('›', 'shift', 'secondary small', `aria-label="下一时段" data-target="${target}" data-value="1"`)}
    ${button('本周', 'today', 'secondary small', `data-target="${target}"`)}
    ${[7,14].map(n => chip(n === 7 ? '一周' : '两周', 'span', state.span === n, `data-target="${target}" data-value="${n}"`)).join('')}
  </div>`;
}

function overlapLayout(items) {
  // A group ends when the next start no longer overlaps any active event.
  const blocks = [];
  const ends = [];
  let boundary = -1;
  let first = 0;
  const sizeGroup = () => {
    for (let i = first; i < blocks.length; i++) blocks[i].columns = ends.length;
    first = blocks.length;
    ends.length = 0;
  };
  for (const item of [...items].sort(sortEvents)) {
    const start = parseTime(item.start);
    const end = start + (item.minutes ?? duration(item));
    if (start >= boundary) { sizeGroup(); boundary = -1; }
    let column = ends.findIndex(value => value <= start);
    if (column < 0) column = ends.length;
    ends[column] = end;
    boundary = Math.max(boundary, end);
    blocks.push({item, start, end, column});
  }
  sizeGroup();
  return blocks;
}

function shiftLabel(shift) {
  const start = parseTime(shift.start);
  return `${shift.start}–${shift.end} 班次 · 可能用餐 ${clock(start + mealStartMinutes)}–${clock(start + mealEndMinutes)}`;
}

function shiftMarkers(earliest, hourHeight) {
  return shiftGuides.map((shift, index) => {
    const start = parseTime(shift.start);
    const top = (start / 60 - earliest) * hourHeight;
    const height = (parseTime(shift.end) - start) / 60 * hourHeight;
    const label = shiftLabel(shift);
    return `<button type="button" class="shift-marker shift-marker-${index + 1}" data-action="shift-guide" data-key="${index}"
      style="--shift-top:${top}px;--shift-height:${height}px;--meal-top:${mealStartMinutes / 60 * hourHeight}px;--meal-bottom:${mealEndMinutes / 60 * hourHeight}px"
      aria-label="${html(label)}" title="${html(label)}"></button>`;
  }).join('');
}

function grid(dayList, lanes, rows, editable = false) {
  const earliest = Math.floor(Math.min(...shiftGuides.map(shift => parseTime(shift.start)), ...rows.map(item => parseTime(item.start))) / 60);
  const latest = Math.min(24, Math.max(22, ...rows.map(item => Math.ceil((parseTime(item.start) + (item.minutes ?? duration(item))) / 60))));
  const hour = 62;
  const height = (latest - earliest) * hour;
  const labels = Array.from({length: latest - earliest}, (_, i) => `<span class="time-tick" style="top:${i * hour}px">${clock((earliest + i) * 60)}</span>`).join('');
  const heads = dayList.map(day => `<div class="day-head ${weekdayOf(day) > 4 ? 'weekend' : ''} ${day === shanghaiDate() ? 'today' : ''}">
    ${weekdays[weekdayOf(day)]}<b>${shortDate(day)}</b>
    ${editable ? button('＋ 排课', 'add-plan', 'quiet small', `data-day="${day}" aria-label="${shortDate(day)} 排课"`) : `<div class="lane-names">${lanes.map(n => `<span>${lanes.length > 1 ? html(storeOf(n).name) : ''}</span>`).join('')}</div>`}</div>`).join('');
  const cells = dayList.map(day => `<div class="lanes">${lanes.map(store => {
    const events = overlapLayout(rows.filter(item => item.day === day && (editable || item.store === store)));
    const record = !editable && archived(day, store);
    return `<div class="lane" data-lane="${day}" data-editable="${editable}" data-grid-start="${earliest * 60}" data-grid-end="${latest * 60}"
      title="${editable ? '' : record ? html(storeOf(store).name) + ' · ' + displayDate(record.checked) : '无抓取记录'}">
      ${events.map(({item,start,end,column,columns}) => {
        const key = editable ? item.id : `${store}/${item.id}`;
        if (!editable) activeSessions.set(key, item);
        const pos = `--top:${(start / 60 - earliest) * hour}px;--height:${Math.max(15, Math.min((end - start) / 60 * hour, (latest - start/60) * hour))}px;--left:calc(${column / columns * 100}% + 2px);--width:calc(${100 / columns}% - 4px)`;
        const highlighted = !editable && Boolean(isFocusedCourse(item));
        const focusClass = editable || !focusedCourse ? '' : highlighted ? ' course-focus' : ' course-muted';
        const pressed = editable ? '' : `aria-pressed="${highlighted}"`;
        return `<button type="button" class="event ${item.removed ? 'removed' : ''}${focusClass}" style="${tone(store)};${pos}" ${pressed} data-action="${editable ? 'edit-plan' : 'session'}" data-store="${editable ? '' : store}" data-key="${html(key)}" draggable="${editable}" aria-label="${html(`${day} ${item.start} 至 ${item.end} ${item.title}${item.removed ? ' · 官网已下架' : ''}`)}"><time>${item.start}</time><span>${html(item.title)}</span></button>`;
      }).join('')}</div>`;
  }).join('')}</div>`).join('');
  return `<div class="scroll" tabindex="0" role="region" aria-label="课程时间表，可横向滚动" data-calendar-scroll="${dayList[0]}/${lanes.join('-')}/${editable ? 'plan' : dayList.length}"><div class="calendar" style="--days:${dayList.length};--lanes:${lanes.length};--day-min:${Math.max(118, lanes.length * 82)}px;--hour-height:${hour}px;--grid-height:${height}px"><div class="corner">时间</div>${heads}<div class="time-axis">${labels}<div class="shift-markers" role="group" aria-label="班次与可能用餐时段">${shiftMarkers(earliest,hour)}</div></div>${cells}</div></div>`;
}

function coverage(dayList, stores) {
  const failures = index.stores.filter(store => index.results[store.id]?.error);
  return `<details class="coverage"><summary>数据覆盖与官网来源</summary><p>已抓取的日期可能包含零场。日期未归档时无法判断该店是否排课。公开课表只反映已公布的场次。</p>
  ${failures.length ? `<p>最近抓取有失败门店。已有记录仍可查看。</p>` : ''}
  <ul>${stores.map(number => {
    const store = storeOf(number);
    const result = index.results[number];
    const count = dayList.filter(day => archived(day, number)).length;
    return `<li><a href="${html(store.url)}" target="_blank" rel="noopener">${html(store.name)}官网课表</a> · 当前时段已检查 ${count}/${dayList.length} 天 · ${result?.lastSuccess ? '最近成功 ' + displayDate(result.lastSuccess) : '暂无成功抓取'}${result?.error ? ' · 最近抓取失败（' + html(result.error) + '）' : ''}</li>`;
  }).join('')}</ul><p>商务排课、团队实际参与人数及从未抓到的历史场次不会出现在公开课表统计中。</p></details>`;
}

function summarize(rows, headingText, extra = '') {
  if (!rows.length) return `<section class="panel"><div class="panel-head"><h2>${headingText}</h2></div>${empty('当前时段暂无可统计的课程。')}</section>`;
  const groups = new Map();
  for (const row of rows) {
    const group = groups.get(row.title) ?? {count: 0, minutes: 0};
    group.count++;
    group.minutes += row.minutes ?? duration(row);
    groups.set(row.title, group);
  }
  return `<section class="panel"><div class="panel-head"><h2>${headingText}</h2><span class="status-text">${rows.length} 场 · ${[...groups.values()].reduce((sum,x) => sum + x.minutes,0)} 分钟</span></div>
    <div class="scroll" tabindex="0" role="region" aria-label="${headingText}"><table class="table"><thead><tr><th scope="col">课程</th><th scope="col">场次</th><th scope="col">总时长（分钟）</th></tr></thead>
    <tbody>${[...groups].sort((a,b) => b[1].count-a[1].count || a[0].localeCompare(b[0],'zh')).map(([title, info]) => `<tr><td>${html(title)}</td><td>${info.count}</td><td>${info.minutes}</td></tr>`).join('')}</tbody></table></div>${extra}</section>`;
}

function weeklyCourseChart(week, stores, sessions) {
  const totals = new Map(week.map(day => [day, new Map(stores.map(store => [
    store, archived(day, store) ? 0 : null,
  ]))]));
  for (const session of sessions) {
    const counts = totals.get(session.day);
    if (counts) counts.set(session.store, (counts.get(session.store) ?? 0) + 1);
  }
  const highest = Math.max(1, ...[...totals.values()].flatMap(counts => [...counts.values()]));
  const bars = week.map((day, i) => `<div class="weekly-day" role="group" aria-label="${weekdays[i]} ${shortDate(day)}"><div class="weekly-bars">
    ${stores.map(store => {
      const count = totals.get(day).get(store);
      const label = `${html(storeOf(store).name)} · ${count === null ? '未归档' : count + ' 场'}`;
      return `<div class="weekly-slot" title="${label}">
        <span class="weekly-bar ${count === null ? 'unavailable' : ''}" data-store="${store}" role="img" aria-label="${label}"
          style="${tone(store)};--bar:${(count ?? 0) / highest * 100}%"><span aria-hidden="true">${count ?? '—'}</span></span>
      </div>`;
    }).join('')}</div><span>${weekdays[i]} <small>${shortDate(day)}</small></span></div>`).join('');
  return `<section class="panel"><div class="panel-head"><div><h2>每日排课场次</h2><p class="status-text">${week[0]} 至 ${week[6]} · — 表示未归档</p></div>
    <div class="chips" aria-label="门店图例">${stores.map(store => `<span class="chart-legend">${storeLabel(store)}</span>`).join('')}</div></div>
    <div class="scroll" tabindex="0" role="region" aria-label="每日排课场次条形图，可横向滚动">
      <div class="weekly-chart">${bars}</div>
    </div></section>`;
}

function periodStatistics(items, known) {
  const periods = [
    ['12 点前', items.filter(item => item.start < '12:00').length],
    ['12–16 点', items.filter(item => item.start >= '12:00' && item.start < '16:00').length],
    ['18 点起', items.filter(item => item.start >= '18:00').length],
  ];
  const lateAfternoon = items.length - periods.reduce((total, [, count]) => total + count, 0);
  return `<ul class="period-rings" aria-label="按开课时间统计">${periods.map(([label, count]) => {
    const angle = items.length ? count / items.length * 360 : 0;
    return `<li><span class="period-ring" style="--fill:${angle}deg">${known ? count : '–'}</span><span>${label}</span></li>`;
  }).join('')}</ul><small>16–18 点 ${known ? lateAfternoon + ' 场' : '—'}</small>`;
}

function focusedCourseSummary(rows, dayList, loading) {
  if (!focusedCourse) return '';
  const matches = rows.filter(isFocusedCourse);
  const store = focusedCourse.store;
  const coverageDays = dayList.filter(day => archived(day,store)).length;
  return `<section class="panel course-match-panel" aria-label="当前高亮课程">
    <div class="panel-head"><div><h2>${html(focusedCourse.title)}</h2>
      <p class="status-text">${storeLabel(store)} · ${shortDate(dayList[0])} 至 ${shortDate(dayList.at(-1))} ·
        <strong>${matches.length} 场</strong>${loading ? ' · 正在加载课表' : coverageDays < dayList.length ? ` · 已归档 ${coverageDays}/${dayList.length} 天` : ''}</p></div>
      ${button('清除高亮','course-clear','secondary small')}</div>
      ${matches.length ? `<ul class="course-match-list" aria-label="开课时间">${matches.map(item => `<li>${button(
        `${shortDate(item.day)} ${weekdays[weekdayOf(item.day)]} <b>${item.start}–${item.end}</b>`,
        'session-details','secondary small',`data-key="${html(item.store+'/'+item.id)}"`)} </li>`).join('')}</ul>`
        : empty(loading ? '正在查询该课程。' : '这个时段没有该店这门课的已归档场次。')}
    </section>`;
}

function mobileCalendar(dayList, rows) {
  const day = dayList.includes(mobileCalendarDay) ? mobileCalendarDay : dayList[0];
  return `<section class="panel mobile-calendar" aria-label="按天查看课表">
    <div class="panel-head"><h2>按天查看</h2><span class="status-text">北京时间</span></div>
    <div class="mobile-calendar-days" data-calendar-scroll="mobile-days" role="group" aria-label="选择日期">
      ${dayList.map(date => chip(`${weekdays[weekdayOf(date)]} <b>${shortDate(date)}</b>`,'calendar-day',day === date,
        `data-value="${date}" aria-label="${date} ${weekdays[weekdayOf(date)]}"`)).join('')}
    </div>
    ${grid([day],compare.stores,rows.filter(item => item.day === day))}
    ${coverage([day],compare.stores)}
  </section>`;
}

function calendarPage() {
  activeSessions = new Map();
  const intro = heading('上海门店课表', '查看七宝及其他上海门店的公开场次，比较排课时段和课程组合。',
    index ? button('导出未来一周', 'schedule-export', 'primary') : '');
  if (!index) return intro + `<div class="panel">${empty(archiveError || '正在加载公开课表…')}${archiveError ? button('重新加载', 'retry') : ''}</div>`;
  const dayList = dates(compare);
  const all = sessionRows(dayList, compare.stores).sort(sortEvents);
  const rows = all.filter(item => !item.removed);
  const monthEntries = [...new Set(dayList.map(day => day.slice(0,7)))].filter(month => index.months.includes(month)).map(month => months.get(month));
  const loading = monthEntries.some(entry => !entry || (!entry.data && !entry.error));
  const error = monthEntries.some(entry => entry?.error);
  const failedStores = index.stores.filter(store => index.results[store.id].error);
  const busy = checkingArchive || monthEntries.some(e=>e?.loading);
  const covered = dayList.filter(day=>compare.stores.every(id=>archived(day,id)));
  const coverageText = (coverageRanges(covered) || '暂无') + '（'+covered.length+'/'+dayList.length+' 天）';
  const sources = [...new Set([index.source,...monthEntries.map(e=>e?.source)].filter(Boolean).map(sourceLabel))];
  const usingSnapshot = index.snapshot || monthEntries.some(entry => entry?.snapshot);
  const delayed = Date.now() - index.stamp > 6 * 60 * 60 * 1000;
  const warning = [archiveError,usingSnapshot && '正在使用部署备用课表。',
    delayed && '已超过 6 小时未收到新归档。', failedStores.length && failedStores.map(s=>s.name).join('、')+'抓取失败，已有记录仍可查看。',
    error && '部分月份同步失败，已保留可用记录。',monthEntries.some(e=>e?.stale) && '月度课表落后于最新索引。',
    !busy && covered.length < dayList.length && '所选日期未全部归档，空白不代表没有课程。'].filter(Boolean).join(' ');
  return intro + `<section class="panel filters" aria-label="课表筛选">
    <div class="filter-row"><span class="filter-label">选择门店</span><div class="chips">${index.stores.map(store => chip(storeLabel(store.id), 'store', compare.stores.includes(store.id), `data-value="${store.id}" style="${tone(store.id)}"`)).join('')}</div><span class="status-text">已选 ${compare.stores.length}/3</span></div>
    <div class="filter-row"><span class="filter-label">查看时段</span>${rangeControls(compare,'compare')}<div class="chips">${chip('同周并排','layout',compare.layout === 'side','data-value="side"')}${chip('按店分行','layout',compare.layout === 'stack','data-value="stack"')}</div></div>
    <div class="filter-row archive-status" aria-live="polite" aria-busy="${busy}">
      <div class="status-text">
        <p><strong>最近同步 ${syncedAt || (busy?'正在同步…':'暂无')}</strong> · 数据源 ${html(sources.join(' / '))}</p>
        <p>最近抓取 ${html(displayDate(index.attempted))} · ${index.stores.length - failedStores.length}/${index.stores.length} 家成功 · 每 3 小时一次（上海时间）</p>
        <p>所选门店共同覆盖 · ${busy?'正在核对…':coverageText}</p>
      </div>
      ${button(busy?'正在刷新…':'刷新课表','retry','secondary',busy?'disabled':'')}
    </div>
    ${warning ? `<p class="archive-warning" role="status">${html(warning)}</p>` : ''}
  </section>
  ${focusedCourseSummary(rows,dayList,loading)}
  ${mobileCalendar(dayList,all)}
  <div class="metrics">${compare.stores.map(number => {
    const items = rows.filter(item => item.store === number);
    const known = dayList.filter(day => archived(day, number)).length;
    return `<div class="metric"><div class="metric-top"><p>${storeLabel(number)}</p>
      ${button('导出课表', 'schedule-export', 'quiet small', `data-key="${number}" aria-label="导出${html(storeOf(number).name)}未来一周课表"`)}</div>
      <strong>${known ? items.length + ' 场' : '暂无数据'}</strong>
      ${periodStatistics(items, known)}<small>已归档 ${known}/${dayList.length} 天</small></div>`;
  }).join('')}</div>
  ${Array.from({length: compare.span / 7}, (_, i) =>
    weeklyCourseChart(dayList.slice(i * 7, i * 7 + 7), compare.stores, rows)).join('')}
  ${loading ? `<div class="panel">${empty('正在加载该时段…')}</div>` : ''}
  ${error ? `<div class="panel">${empty('部分课表加载失败。')}${button('重试', 'retry')}</div>` : ''}
  ${(!loading && !all.length) ? `<div class="panel">${empty('这个时段没有可显示的公开场次。请查看各店的归档覆盖。')}${coverage(dayList,compare.stores)}</div>` : ''}
  <div class="desktop-calendars">${Array.from({length: compare.span / 7}, (_, i) => {
    const week = dayList.slice(i * 7, i * 7 + 7);
    const groups = compare.layout === 'stack' ? compare.stores.map(number => [number]) : [compare.stores];
    return groups.map(numbers => `<section class="panel"><div class="panel-head"><h2>${week[0]} 至 ${week[6]} ${groups.length > 1 ? ' · ' + html(storeOf(numbers[0]).name) : ''}</h2></div>${grid(week,numbers,all.filter(item => week.includes(item.day) && numbers.includes(item.store)))}${coverage(week,numbers)}</section>`).join('');
  }).join('')}</div>
  ${summarize(rows,'所选门店课程分布')}`;
}

function attendanceCourses(day, store, includeRemoved = false) {
  return sessionRows([day], [store]).filter(row => includeRemoved || !row.removed).sort(sortEvents);
}

function setAttendanceDay(day) {
  attendance.day = day;
  report.anchor = '';
  render();
  refreshData();
}

function linkedRecord(records, row) {
  const identity = attendanceIdentity(row);
  const historical = attendanceIdentity({...row, sessionId:null});
  return records.find(record => attendanceIdentity(record) === identity) ??
    records.find(record => (!row.sessionId || !record.sessionId) &&
      attendanceIdentity({...record, sessionId:null}) === historical);
}

function dailyAttendanceRows({day,store} = attendance) {
  const saved = workspace.attendance.filter(row => row.day === day && row.store === store);
  const shown = new Set();
  const rows = attendanceCourses(day,store,true).flatMap(course => {
    const record = linkedRecord(saved.filter(row => !shown.has(row.id)), {...course, sessionId:course.id});
    if (course.removed && !record) return [];
    if (record) shown.add(record.id);
    return [{...course, sessionId:course.id, key:'session-'+course.id, record}];
  });
  for (const record of saved) {
    if (!shown.has(record.id)) rows.push({...record, key:'record-'+record.id, record});
  }
  return rows.sort((a,b) => (a.start || '99:99').localeCompare(b.start || '99:99') || a.title.localeCompare(b.title,'zh'));
}

const reportDefaults = () => ({
  period:'week',anchor:'',from:'',to:'',course:'',weekday:'',slot:'',metric:'average',sort:'average',view:'rank'
});
const report = reportDefaults();
const metrics = [['average','场均人数'],['total','到课人次'],['sessions','已登记场次']];
const fmt = n => n.toLocaleString('zh-CN');
function reportRange() {
  const anchor = report.anchor || attendance.day;
  if (report.period === 'all') return {from:'',to:''};
  if (report.period === 'custom') return {from:report.from,to:report.to};
  if (report.period === 'month') {
    const from = anchor.slice(0,7) + '-01';
    return {from,to:addDays(addDays(from,32).slice(0,7)+'-01',-1)};
  }
  const from = monday(anchor);
  return {from,to:addDays(from,6)};
}

function reportSelect(field,label,options) {
  return `<label>${label}<select class="date-control" data-report="${field}">${options.map(([value,name]) =>
    `<option value="${html(value)}" ${report[field] === value ? 'selected' : ''}>${html(name)}</option>`).join('')}</select></label>`;
}

function reportChips(action,selected,choices) {
  return `<div class="chips">${choices.map(([value,label]) =>
    chip(label,action,selected === value,`data-value="${value}"`)).join('')}</div>`;
}

function reportCharts(stats,from) {
  const {metric,period} = report;
  const name = metrics.find(([key]) => key === metric)[1];
  const value = group => !group.sessions ? '—' : metric === 'average' ? group.average.toFixed(1) : fmt(group[metric]);
  const scale = list => Math.max(1,...list.map(group => group[metric] ?? 0));
  const height = (group,maximum) => group[metric] > 0 ? Math.max(1,100*group[metric]/maximum) : 0;
  const detail = group => group.sessions ? `${group.sessions} 场 · ${fmt(group.total)} 人次 · 场均 ${group.average.toFixed(1)} 人` : '无符合条件的记录';
  const dailyMax = scale(stats.days);
  const timeMax = scale(stats.periods);
  const dayBars = stats.days.map((group,i) => {
    const date = period === 'week' ? shortDate(addDays(from,i)) : '';
    const tooltip = weekdays[i]+' '+date+' · '+detail(group);
    return `<div class="aa-day" role="img" aria-label="${tooltip}" title="${tooltip}">
      <div class="aa-plot"><div class="aa-bar" style="height:${height(group,dailyMax)}%"><b>${value(group)}</b></div></div>
      <strong>${weekdays[i]}</strong>${date ? `<small>${date}</small>` : ''}
      <small>${group.sessions ? group.sessions+' 场' : '—'}</small></div>`;
  }).join('');
  const timeBars = stats.periods.map((group,i) => {
    if (i === 4 && !group.sessions) return '';
    const tooltip = slots[i]+' · '+detail(group);
    return `<div class="aa-slot" role="img" aria-label="${tooltip}" title="${tooltip}">
      <span>${slots[i]}</span><div><i style="width:${height(group,timeMax)}%"></i></div>
      <b>${value(group)}</b><small>${group.sessions ? group.sessions+' 场' : '—'}</small></div>`;
  }).join('');
  return `<div class="aa-chart-head"><h3>到课分布</h3>${reportChips('report-metric',metric,metrics)}</div>
    <div class="aa-charts">
      <section><h3>${period === 'week' ? '每日' : '按星期汇总'} · ${name}</h3>
        <div class="aa-week">${dayBars}</div></section>
      <section><h3>按开课时段 · ${name}</h3><div class="aa-times">${timeBars}</div></section>
    </div>
    <p class="aa-note">仅统计已保存的场次。已取消课程不计入开课数和场均，— 表示没有符合条件的记录。时段按开课时间划分，包含起点、不含终点。</p>`;
}

function reportRanking(ranking) {
  const matrix = report.view === 'matrix';
  const max = Math.max(1,...ranking.map(row => Math.max(...row.days.map(day => day.average ?? 0))));
  const columns = matrix ? weekdays.map(label => `<th scope="col">${label}</th>`).join('') :
    '<th scope="col">已登记</th><th scope="col">到课人次</th><th scope="col">场均</th><th scope="col">场均最高的星期</th><th scope="col">单场最高</th>';
  const rows = ranking.map(group => {
    const best = bestDays(group.days);
    const observed = group.days.filter(day => day.sessions).length;
    const peak = group.peak;
    const name = `<th scope="row"><button type="button" class="aa-title" data-action="report-course"
      data-key="${html(group.key)}" aria-pressed="${report.course === group.key}">${html(group.title)}</button></th>`;
    if (matrix) {
      return `<tr>${name}${group.days.map(day => day.sessions ?
        `<td><div class="aa-heat" style="--density:${(day.average / max * 0.27).toFixed(3)}">${day.average.toFixed(1)}
          <small>${day.sessions} 场</small></div></td>` : '<td>—</td>').join('')}</tr>`;
    }
    const lead = observed === 1 ? '仅'+weekdays[best[0]]+'有记录' :
      best.length === observed ? '各日持平' : best.map(day => weekdays[day]).join('、');
    const samples = best.reduce((sum,i) => sum + group.days[i].sessions,0);
    return `<tr>${name}<td>${group.sessions} 场</td><td>${fmt(group.total)}</td><td>${group.average.toFixed(1)}</td>
      <td class="aa-best"><strong>${lead}</strong><small>场均 ${group.days[best[0]].average.toFixed(1)} 人 · ${best.length>1 ? '合计 ' : ''}${samples} 场</small></td>
      <td>${fmt(peak.count)} 人<small>${peak.day} ${weekdays[weekdayOf(peak.day)]} ${peak.start}</small></td></tr>`;
  }).join('');
  return `<div class="aa-chart-head">${reportChips('report-view',report.view,[['rank','课程排行'],['matrix','星期热力图']])}
    ${reportSelect('sort','排序',metrics.map(([key,label]) => [key,label+'从高到低']))}</div>
    <p class="aa-note">${matrix ? '每格上方是场均人数，下方是登记场次。颜色越深，场均越高。' :
      '最受欢迎的星期按同一课程的场均人数比较。仅有一两场时，建议扩大日期范围。单场最高并列时显示最近一次。'}点击课程名可单独分析。</p>
    <div class="scroll" role="region" tabindex="0" aria-label="${matrix ? '课程星期热力图' : '课程到课排行'}">
      <table class="table aa-table ${matrix ? 'aa-matrix' : ''}"><thead><tr><th scope="col">课程</th>${columns}</tr></thead>
      <tbody>${rows}</tbody></table></div>`;
}

function isCancelled(row) {
  if(row.count===0) return true;
  if(row.store!=='R705') return false;
  const fields=workspace.closings.find(r=>r.id===row.day)?.fields;
  return Boolean(fields?.['skip-session-'+row.sessionId] || fields?.['skip-record-'+row.id]);
}

function attendanceSummary() {
  const {store} = attendance;
  const {from,to} = reportRange();
  const stats = attendanceReport(workspace.attendance.filter(r=>!isCancelled(r)),{...report,from,to,store});
  const {summary,ranking,titles} = stats;
  const courses = [...titles].sort((a,b) => a[1].localeCompare(b[1],'zh'));
  if (report.course && !titles.has(report.course)) courses.push([report.course,'此课程暂无记录']);
  const when = report.period === 'custom' ?
    `<label>开始日期<input type="date" class="date-control" data-report="from" value="${from}"></label>
     <label>结束日期<input type="date" class="date-control" data-report="to" value="${to}"></label>` :
    !from ? '<span>全部日期</span>' :
    `${button('‹','report-shift','secondary small','aria-label="上个统计周期" data-value="-1"')}
      <span>${from} 至 ${to}</span>
      ${button('›','report-shift','secondary small','aria-label="下个统计周期" data-value="1"')}`;
  const cards = [
    ['场均人数',summary.average?.toFixed(1),'人','中位数 '+(stats.median ?? '—')+' 人'],
    ['到课人次',fmt(summary.total),'人次',ranking.length+' 门课程'],
    ['已登记场次',fmt(summary.sessions),'场',stats.dates+' 天有记录'],
    ['已取消',attendanceReport(workspace.attendance.filter(isCancelled),{...report,from,to,store}).summary.sessions,'场','不计入开课数和场均']
  ];
  return `<section class="panel aa-report" id="aa-report" tabindex="-1">
    <div class="panel-head"><h2>到课人数汇总 <span>${storeLabel(store)}</span></h2>
      ${reportChips('attendance-period',report.period,[['week','按周'],['month','按月'],['all','全部'],['custom','自定义']])}</div>
    <div class="aa-range">${when}${button('重置筛选','report-reset','quiet small')}</div>
    <div class="aa-filters">
      ${reportSelect('course','课程',[['','全部课程'],...courses])}
      ${reportSelect('weekday','星期',[['','全部日期类型'],['work','周一至周五'],['weekend','周末'],...weekdays.map((label,i) => [String(i),label])])}
      ${reportSelect('slot','开课时段',[['','全部时段'],...slots.map((label,i) => [String(i),label])])}
    </div>
    ${!summary.sessions ? empty(from > to ? '开始日期应早于或等于结束日期。' :
      '当前筛选下没有已登记的场次。可以切换到「全部」或重置筛选。') :
      `<div class="aa-kpis">${cards.map(([label,value,unit,note]) => `<div><span>${label}</span><strong>${value}<em>${unit}</em></strong><small>${note}</small></div>`).join('')}</div>
        ${reportCharts(stats,from)}${reportRanking(ranking)}`}
  </section>`;
}

function showReport() {
  const section = document.getElementById('aa-report');
  section?.focus({preventScroll:true});
  section?.scrollIntoView({block:'start'});
}

function attendancePage() {
  const {day,store} = attendance;
  const intro = heading('课程统计','填写或粘贴到课人数，停止输入 1.5 秒后自动保存。',`<div class="chips">
    ${button('查看分析 ↓','report-open')}${button('下载 CSV 模板','attendance-template')}${button('导入历史记录','attendance-import','primary')}</div>`);
  const rows = dailyAttendanceRows();
  const drafts = attendanceDrafts.get(attendanceScope());
  const month = day.slice(0,7);
  const choices = index?.stores ?? [{id:'R705',name:'七宝'}];
  const loadMessage = archiveError || (index?.months.includes(month) && !months.get(month)?.data ?
    months.get(month)?.error ? '课表加载失败，可以重试或手动补录。' : '正在加载当日课表…' :
    index && archived(day,store) ? '当天暂无可选公开场次。' : '当天暂无课表归档，可以手动补录。');
  return intro + `<section class="panel"><div class="panel-head"><h2>每日到课记录</h2><div class="controls attendance-controls">
    <label class="attendance-filter">Apple Store
    <select class="date-control" data-field="attendance-store">${choices.map(item => `<option value="${item.id}" ${item.id === store ? 'selected' : ''}>${html(item.name)}</option>`).join('')}</select></label>
    <div class="attendance-day">
    ${button('‹','attendance-shift','secondary small','aria-label="前一天" data-value="-1"')}
    <input type="date" class="date-control" aria-label="到课记录日期" value="${day}" data-field="attendance-date">
    ${button('›','attendance-shift','secondary small','aria-label="后一天" data-value="1"')}
    </div>
    ${button('补录课程','attendance-manual','secondary small')}</div></div>
    ${rows.length ? `<form id="attendance-entry" class="attendance-entry" data-scope="${attendanceScope()}">
    <p class="entry-tip">按回车填下一行，也可粘贴一行或一列人数。留空保留原记录，填 0 表示已取消。</p>
    <table class="table attendance-table">
      <thead><tr><th scope="col">开始</th><th scope="col">课程</th><th scope="col">到课人数</th></tr></thead>
      <tbody>${rows.map(row => {
        const record = row.record;
        const cancelled = record && isCancelled(record);
        const locked = cancelled && record.store==='R705' && workspace.closings.find(r=>r.id===record.day)?.fields?.['skip-'+row.key];
        const label = cancelled ? '已取消' : !record ? '待填写' : record.source === 'import' ? record.sessionId ? '历史导入 · 已匹配' : '历史导入 · 补录' : record.sessionId ? '已登记' : '手动补录';
        return `<tr><td>${row.start || '—'}</td><td>${html(row.title)}
          ${record?.note ? `<small class="record-note">${html(record.note)}</small>` : ''}</td>
          <td><input class="entry-count" ${locked?'disabled':''} inputmode="numeric" enterkeyhint="next" autocomplete="off"
            aria-label="${html([row.start,row.title,'到课人数'].join(' '))}" data-key="${html(row.key)}"
            data-saved="${record?.count ?? ''}" value="${html(drafts?.get(row.key)?.value ?? record?.count ?? '')}" placeholder="—">
            <small data-label="${label}">${label}</small></td></tr>`;
      }).join('')}</tbody>
    </table>
    <div class="entry-footer">
      <p class="form-error" role="alert"></p>
      <span role="status"></span>
      ${button('撤销修改','attendance-reset','quiet small','disabled')}
      <button type="submit" class="button" disabled>立即保存</button>
    </div></form>` : empty(loadMessage) + (archiveError || months.get(month)?.error ? button('重新加载课表','retry','quiet') : '')}</section>${attendanceSummary()}`;
}

function updateAttendanceBatch(form) {
  const scope = form.dataset.scope;
  const saving = savingAttendance?.scope === scope;
  const drafts = attendanceDrafts.get(scope);
  let pending = 0;
  let invalid = false;
  for (const input of form.querySelectorAll('.entry-count')) {
    const edit = drafts?.get(input.dataset.key);
    const label = input.nextElementSibling;
    const conflict = edit && edit.original !== input.dataset.saved;
    const bad = input.value.trim() && attendanceCount(input.value) === null;
    if (edit) pending++;
    if (bad || conflict) invalid = true;
    input.setAttribute('aria-invalid',String(Boolean(bad || conflict)));
    input.closest('tr').classList.toggle('modified',Boolean(edit));
    label.textContent = conflict ? '已更新为 ' + (input.dataset.saved || '空') : bad ? '人数无效' :
      edit ? '待保存' : label.dataset.label;
  }
  const missing = pending !== (drafts?.size ?? 0);
  form.querySelector('.form-error').textContent = missing ? '有课程已变更，请核对课表后撤销修改并重新填写。' :
    invalid ? '请检查标红的行。人数应为 0 至 1000000 的整数。若记录有更新，请核对后重新输入。' : '';
  form.querySelector('[role="status"]').textContent = saving ? '正在保存…' :
    invalid || missing ? '请核对后再保存' : attendanceStatus.get(scope) ||
    (pending ? pending + ' 节待自动保存' : '已开启自动保存');
  form.querySelector('[data-action="attendance-reset"]').disabled = saving || !drafts?.size;
  const submit = form.querySelector('[type="submit"]');
  submit.disabled = saving || invalid || missing || !pending;
  submit.textContent = saving ? '正在保存…' : '立即保存';
}

function draftCount(input) {
  const scope = input.form.dataset.scope;
  const drafts = attendanceDrafts.get(scope) ?? new Map();
  const {key,saved} = input.dataset;
  const value = input.value.trim();
  attendanceStatus.delete(scope);
  const sending = savingAttendance?.scope === scope && savingAttendance.drafts.has(key);
  if (!value || (!sending && String(attendanceCount(value)) === saved)) drafts.delete(key);
  else drafts.set(key,{value,original:saved});
  if (drafts.size) attendanceDrafts.set(scope,drafts);
  else attendanceDrafts.delete(scope);
  scheduleAttendance(scope);
}

window.addEventListener('beforeunload', event => {
  if (attendanceDrafts.size || savingAttendance) {
    event.preventDefault();
    event.returnValue = true;
  }
});

function setupCoursePicker(row) {
  const box = row.querySelector('.course-picker');
  const input = box.querySelector('input');
  const toggle = box.querySelector('button');
  const list = box.querySelector('[role=listbox]');
  const start = row.querySelector('[name=start]');
  let active = -1;
  let results = [];
  function close() {
    list.hidden = true;
    input.setAttribute('aria-expanded','false');
    input.removeAttribute('aria-activedescendant');
    active = -1;
  }
  function show(query = input.value) {
    const titles = [...courseCatalog(), ...workspace.attendance, ...workspace.plan].map(row => row.title);
    results = suggestTitles(titles,query);
    active = -1;
    input.removeAttribute('aria-activedescendant');
    input.setAttribute('aria-expanded','true');
    list.innerHTML = results.length ? results.map((title,i) =>
      `<div role="option" id="${list.id}-${i}" data-index="${i}" aria-selected="false">${html(title)}</div>`).join('') :
      '<div class="course-empty">没有匹配的课程，可以直接使用输入的名称。</div>';
    list.hidden = false;
    list.scrollTop = 0;
  }
  function choose(i) {
    input.value = results[i];
    close();
    start.focus();
  }
  input.addEventListener('click',() => show());
  input.addEventListener('input',event => { if (!event.isComposing) show(); });
  input.addEventListener('compositionend',() => show());
  input.addEventListener('keydown',event => {
    if (event.isComposing || event.keyCode === 229) return;
    if (event.key === 'Escape' && !list.hidden) {
      event.preventDefault();
      close();
    } else if (event.key === 'Enter' && !list.hidden && results.length) {
      event.preventDefault();
      choose(active < 0 ? 0 : active);
    } else if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      if (list.hidden) show();
      if (!results.length) return;
      if (active !== -1) list.children[active].setAttribute('aria-selected','false');
      active = event.key === 'ArrowDown' ? (active+1)%results.length :
        (active <= 0 ? results.length : active)-1;
      const option = list.children[active];
      option.setAttribute('aria-selected','true');
      input.setAttribute('aria-activedescendant',option.id);
      option.scrollIntoView({block:'nearest'});
    }
  });
  toggle.addEventListener('mousedown',event => event.preventDefault());
  toggle.addEventListener('click',() => {
    input.focus();
    if (list.hidden) show('');
    else close();
  });
  list.addEventListener('mousedown',event => event.preventDefault());
  list.addEventListener('click',event => {
    const option = event.target.closest('[role=option]');
    if (option) choose(Number(option.dataset.index));
  });
  box.addEventListener('focusout',event => {
    if (!box.contains(event.relatedTarget)) close();
  });
  box.closest('form').addEventListener('pointerdown',event => {
    if (!box.contains(event.target)) close();
  });
  start.addEventListener('blur',() => {
    const value = manualTime(start.value);
    if (value !== null) start.value = value;
  });
  // Refresh an already open picker if the course archive is still arriving.
  Promise.all([...months.values()].map(entry => entry.ready)).then(() => {
    if (box.isConnected && !list.hidden && active < 0) show();
  });
}

function manualAttendance() {
  const {day,store} = attendance;
  let serial = 0;
  function rowMarkup() {
    const key = ++serial;
    return `<div class="extra-course">
      <div class="field course-picker">
        <label for="course-${key}">课程名称</label>
        <div class="course-name-box">
          <input id="course-${key}" name="title" maxlength="300" autocomplete="off"
            role="combobox" aria-expanded="false" aria-autocomplete="list" aria-controls="names-${key}"
            placeholder="选择课程或输入关键词">
          <button type="button" tabindex="-1" aria-label="展开或收起课程列表" aria-controls="names-${key}">⌄</button>
          <div id="names-${key}" class="course-names" role="listbox" aria-label="已有课程" hidden></div>
        </div>
      </div>
      ${field('开始时间','start','','text','inputmode="numeric" autocomplete="off" placeholder="19:30"')}
      ${field('到课人数','count','','number','min="0" max="1000000" step="1" inputmode="numeric"')}
      ${field('备注','note','','text','maxlength="1500" placeholder="可留空"')}
      <button type="button" class="button quiet remove-extra">移除</button>
    </div>`;
  }
  openDialog('批量补录课程',`<p class="status-text">${html(storeOf(store).name)} · ${day} · 24 小时制，时间可留空。同名课程请填写不同的开始时间。</p>
    <div class="extra-rows">${rowMarkup()}${rowMarkup()}${rowMarkup()}</div>
    <button type="button" class="button secondary add-extra">＋ 添加一节</button>`,data => {
    const entries = [];
    const courses = attendanceCourses(day,store);
    const titles = data.getAll('title');
    const times = data.getAll('start');
    const counts = data.getAll('count');
    const notes = data.getAll('note');
    for (const [i,name] of titles.entries()) {
      const title = name.trim();
      const note = notes[i].trim();
      if (!title && !times[i].trim() && !counts[i] && !note) continue;
      const start = manualTime(times[i]);
      const count = attendanceCount(counts[i]);
      const prefix = `第 ${i+1} 行，`;
      if (!title || count === null) throw Error(prefix+'请填写课程名称和到课人数。');
      if (start === null) throw Error(prefix+'请输入 24 小时制时间，例如 19:30。');
      const record = {id:id(),day,store,title,start,count,note,sessionId:null,source:'manual'};
      if (matchAttendance(record,courses).mode !== 'historical' || linkedRecord(workspace.attendance,record))
        throw Error(prefix+'已有该场次，请在每日到课记录中修改。');
      if (entries.some(item => courseTitleKey(item.title) === courseTitleKey(title) &&
          (!start || !item.start || item.start === start))) throw Error(prefix+'与前面的课程重复，请核对开始时间。');
      entries.push(record);
    }
    if (!entries.length) throw Error('请至少填写一节课。');
    return change({...workspace,attendance:[...entries,...workspace.attendance]},`已补录 ${entries.length} 节课`);
  },null,'一起保存');
  const rows = dialog.querySelector('.extra-rows');
  rows.querySelectorAll('.extra-course').forEach(setupCoursePicker);
  rows.onclick = event => {
    if (event.target.matches('.remove-extra')) event.target.closest('.extra-course').remove();
  };
  dialog.querySelector('.add-extra').onclick = () => {
    rows.insertAdjacentHTML('beforeend',rowMarkup());
    setupCoursePicker(rows.lastElementChild);
    rows.lastElementChild.querySelector('input').focus();
  };
}

function importAttendance() {
  const intro = '<p>上传 CSV，或从 Numbers 复制带表头的单元格。至少需要日期、课程、人数三列。门店留空时使用当前门店。同一天有同名课程时，填写开始时间可以提高匹配准确度。</p>';
  openDialog('导入历史记录', intro +
    field('选择 CSV 或 TSV 文件','file','','file','accept=".csv,.tsv,.txt,text/csv,text/tab-separated-values"') +
    textarea('或粘贴表格','paste','',1000000), async data => {
      const file = data.get('file');
      if (file?.size > 3000000) throw Error('文件太大，请拆分后导入。');
      const source = file?.size ? await file.text() : data.get('paste');
      const stores = index?.stores ?? [{id:'R705',name:'七宝'}];
      const parsed = parseAttendance(source,stores,attendance.store);
      const listed = [...new Set(parsed.filter(row => !row.problem).map(row => row.day.slice(0,7)))];
      await Promise.all(listed.filter(month => index?.months.includes(month)).map(month => {
        if (months.get(month)?.error) months.get(month).reload = true;
        return fetchMonth(month);
      }));
      if (dialog.open && dialog.querySelector('[name="paste"]') === formPaste) reviewAttendance(parsed);
      return false;
    }, null, '识别并预览');
  const formPaste = dialog.querySelector('[name="paste"]');
}

function reviewAttendance(parsed) {
  const items = parsed.map(row => ({row, match:row.problem ? null :
    matchAttendance(row,attendanceCourses(row.day,row.store,true))}));
  const rows = items.map(({row,match}, i) => {
    const state = !match ? row.problem : match.mode === 'matched' ? '已匹配 · ' + match.options[0].start :
      match.mode === 'choose' ? '同名多场 · 请选择' :
      archived(row.day,row.store) ? '未匹配 · 按历史补录' : '无可用归档 · 按历史补录';
    const picker = match && match.mode !== 'matched' ? `<label class="import-choice"><span class="sr-only">第 ${row.line} 行匹配场次</span>
      <select class="date-control" name="match-${i}">
        ${match.mode === 'choose' ? '<option value="" selected>请选择场次</option>' : ''}
        <option value="historical">按历史补录</option>
        ${match.options.map(session => `<option value="${html(session.id)}">${session.start} · ${html(session.title)}</option>`).join('')}
      </select></label>` : '';
    return `<tr><td>${row.line}</td><td>${html(row.day || '—')}<br>${html(row.store ? storeOf(row.store).name : '—')}</td>
      <td>${html(row.title)}${row.start ? `<small class="record-note">${row.start}</small>` : ''}</td>
      <td>${row.count ?? '—'}</td><td>${html(state)}${picker}</td></tr>`;
  });
  openDialog('核对导入结果', `<p>确认后保存已匹配和历史补录的行。异常行或尚未选择场次的行会跳过。</p>
    <div class="scroll import-preview" tabindex="0" role="region" aria-label="导入匹配结果"><table class="table attendance-table">
    <thead><tr><th>行</th><th>日期与门店</th><th>课程</th><th>人数</th><th>匹配状态</th></tr></thead>
    <tbody>${rows.join('')}</tbody></table></div>
    <label class="attendance-overwrite"><input type="checkbox" name="overwrite"> 覆盖已有场次的人数和备注</label>`, data => {
      const next = [...workspace.attendance];
      const seen = new Set();
      let saved = 0;
      let skipped = 0;
      for (const [i,{row,match}] of items.entries()) {
        const selected = data.get('match-'+i);
        if (!match || (match.mode === 'choose' && !selected)) { skipped++; continue; }
        const course = match.mode === 'matched' ? match.options[0] : match.options.find(item => item.id === selected);
        const record = {store:row.store,day:row.day,start:course?.start ?? row.start,title:course?.title ?? row.title,
          sessionId:course?.id ?? null,count:row.count,note:row.note,source:'import'};
        const existing = linkedRecord(next,record);
        if (existing && (!data.has('overwrite') || seen.has(existing.id))) { skipped++; continue; }
        record.id = existing?.id ?? id();
        seen.add(record.id);
        if (existing) next[next.indexOf(existing)] = record;
        else next.push(record);
        saved++;
      }
      if (!saved) throw Error('没有可保存的记录。请核对匹配状态或检查是否已登记。');
      return change({...workspace,attendance:next},`已导入 ${saved} 条，跳过 ${skipped} 条。`);
    }, null, '确认导入');
  dialog.classList.add('poster-dialog','attendance-review');
}

function visibleIdeas() {
  const needle = ideaFilter.toLowerCase();
  return workspace.ideas.filter(item => [item.title,item.author,item.body].join(' ').toLowerCase().includes(needle));
}

function ideasPage() {
  const subtitle = teamDiscussion ? '团队成员可以查看、点赞和评论。' :
    cloud ? '这里的想法保存在个人工作区。' : '这里的想法保存在当前浏览器。';
  return heading('想法收集',subtitle,button('＋ 记录想法','new-idea','primary')) +
    `<section class="panel filters"><label class="filter-row">搜索想法 <input type="search" class="date-control" data-field="idea-filter" value="${html(ideaFilter)}"></label></section><div id="idea-results">${ideaCards(visibleIdeas())}</div>`;
}

function ideaCards(items) {
  if (!items.length) return `<div class="panel">${empty(ideaFilter ? '没有匹配的想法。' : '还没有想法。点击「记录想法」开始。')}</div>`;
  return `<div class="cards idea-cards">${items.map(item => {
    const key = `data-key="${html(item.id)}"`;
    const likes = workspace.ideaLikes.filter(row => row.ideaId === item.id);
    const comments = workspace.ideaComments.filter(row => row.ideaId === item.id);
    const liked = teamDiscussion && likes.some(row => row.authorId === member.authorId);
    return `<article class="card"><h2>${html(item.title)}</h2>
      <small><strong>${html(item.author || '未署名')}</strong> · ${html(displayDate(item.updated))}</small>
      <p>${html(item.body)}</p>
      <div class="card-actions">
        ${teamDiscussion ? `${chip(`点赞 ${likes.length}`,'idea-like',liked,key)}${button(`评论 ${comments.length}`,'idea-comment','secondary small',key)}` : ''}
        ${button('编辑','edit-idea','secondary small',key)}
      </div>
      ${comments.length ? `<ul class="idea-comments" aria-label="评论">${comments.map(comment => `<li>
        <small><strong>${html(comment.author)}</strong> · ${html(displayDate(comment.created))}</small>
        <p>${html(comment.body)}</p></li>`).join('')}</ul>` : ''}
    </article>`;
  }).join('')}</div>`;
}

function toggleIdeaLike(item) {
  if (!teamDiscussion || !item) return;
  const previous = workspace.ideaLikes.find(row => row.ideaId === item.id && row.authorId === member.authorId);
  const ideaLikes = previous ? workspace.ideaLikes.filter(row => row.id !== previous.id) :
    [...workspace.ideaLikes,{id:id(),ideaId:item.id,...member}];
  return change({...workspace,ideaLikes},previous ? '已取消点赞' : '已点赞');
}

function commentOnIdea(item) {
  if (!teamDiscussion || !item) return;
  openDialog('添加评论', `<p>${html(item.title)}</p>` + textarea('评论','body','',2000), data => {
    const body = required(data,'body','请输入评论。');
    const comment = {id:id(),ideaId:item.id,...member,body,created:ideaDate()};
    return change({...workspace,ideaComments:[...workspace.ideaComments,comment]},'评论已发表');
  },null,'发表评论');
}

function nodeDepth(node) {
  return node.parent === null ? 1 : nodeDepth(workspace.nodes.find(item => item.id === node.parent)) + 1;
}
function treeChildren(parent, level = 1) {
  const nodes = workspace.nodes.filter(item => item.parent === parent);
  if (!nodes.length) return '';
  if (flowMode === 'map') return nodes.map(item => {
    const children = treeChildren(item.id, level + 1);
    return `<div class="branch">${button(html(item.title),'edit-node',`secondary node level-${level}`,`data-key="${html(item.id)}"`)}${children ? `<div class="children">${children}</div>` : ''}</div>`;
  }).join('');
  return `<ul>${nodes.map(item => `<li><div class="tree-row"><small>${['','一级','二级','三级'][level]}</small><strong>${html(item.title)}</strong>${button('编辑','edit-node','secondary small',`data-key="${html(item.id)}"`)}${level < 3 ? button('添加子项','new-node','quiet small',`data-key="${html(item.id)}"`) : ''}</div>${item.note ? `<p class="muted">${html(item.note)}</p>` : ''}${treeChildren(item.id,level+1)}</li>`).join('')}</ul>`;
}
function roadmapPage() {
  return heading('推进流程','把七宝的参与度目标拆成最多三级的行动，并随时在列表或思维导图中查看。',button('＋ 新建一级事项','new-node','primary')) +
    `<section class="panel"><div class="panel-head"><h2>行动结构</h2><div class="chips">${chip('列表','flow-mode',flowMode === 'list','data-value="list"')}${chip('思维导图','flow-mode',flowMode === 'map','data-value="map"')}</div></div>
    ${workspace.nodes.length ? `<div class="${flowMode === 'map' ? 'scroll' : 'tree-list'}" ${flowMode === 'map' ? 'tabindex="0" role="region" aria-label="推进流程思维导图"' : ''}>${flowMode === 'map' ? `<div class="map">${treeChildren(null)}</div>` : treeChildren(null)}</div>` : empty('先创建一个一级事项，再展开二级和三级行动。')}</section>`;
}

function courseCatalog() {
  const catalog = new Map();
  if (index) {
    for (const month of months.values()) {
      for (const stores of Object.values(month.data ?? {})) {
        for (const [number, record] of Object.entries(stores)) {
          for (const item of Object.values(record.sessions)) {
            if (!item.removed && (!catalog.has(item.title) || number === 'R705')) catalog.set(item.title, {...item, store: number});
          }
        }
      }
    }
  }
  return [...catalog.values()].sort((a,b) => a.title.localeCompare(b.title,'zh'));
}

function catalogItems() {
  const visible = courseCatalog().filter(item => item.title.toLowerCase().includes(catalogFilter.toLowerCase()));
  return visible.length ? visible.map(item => `<li>${button(html(item.title),'catalog-plan','secondary small',`data-title="${html(item.title)}" data-minutes="${item.minutes}" data-source="${html(storeOf(item.store).name)}" aria-pressed="${selectedCourse?.title === item.title}" draggable="true"`)}</li>`).join('') : '<li class="muted">暂无匹配课程。也可以手动新增。</li>';
}

function plannerPage() {
  if (phonePlanner.matches) return `<header class="heading"><h1>课程编排</h1></header>
    <section class="panel planner-device"><h2>请使用电脑访问</h2><p>请在电脑上打开工作台进行课程编排。</p>
      <a href="#calendar" class="button secondary">返回课表分析</a></section>`;
  const dayList = dates(planner);
  const rows = workspace.plan.filter(item => dayList.includes(item.day)).sort(sortEvents);
  return heading('课程编排','用官网课程或自定义课程，排出七宝的试行课表。',button('导出 Numbers 可打开的 XLSX','export','primary',rows.length ? '' : 'disabled')) +
    `<div class="panel filters"><div class="filter-row"><span class="filter-label">模板时段</span>${rangeControls(planner,'planner')}${button('＋ 排课','add-plan')}</div></div>
    <div class="planner ${selectedCourse ? 'placing-course' : ''}"><aside class="panel catalog"><h2>官网课程库</h2><label>搜索课程 <input type="search" data-field="catalog-filter" value="${html(catalogFilter)}"></label><p class="status-text" id="planner-tip" aria-live="polite">${selectedCourse ? html(placementTip()) : plannerTip}</p><ul class="catalog-list" id="catalog-results">${catalogItems()}</ul></aside>
    <div>${Array.from({length:planner.span / 7}, (_, i) => {
      const week = dayList.slice(i*7,i*7+7);
      return `<section class="panel"><div class="panel-head"><h2>${week[0]} 至 ${week[6]}</h2><span class="status-text">北京时间</span></div>${grid(week,['R705'],rows.filter(item => week.includes(item.day)),true)}</section>`;
    }).join('')}</div></div>${summarize(rows,'编排课程汇总')}
    ${rows.length ? `<section class="panel"><div class="panel-head"><h2>场次明细</h2></div><div class="scroll" tabindex="0"><table class="table"><thead><tr><th>课程</th><th>日期</th><th>时间</th><th>时长</th><th>操作</th></tr></thead><tbody>${rows.map(item => `<tr><td>${html(item.title)}</td><td>${item.day}</td><td>${item.start}–${item.end}</td><td>${duration(item)} 分钟</td><td>${button('编辑','edit-plan','secondary small',`data-key="${html(item.id)}" aria-label="${html('编辑 ' + item.title)}"`)}</td></tr>`).join('')}</tbody></table></div></section>` : ''}`;
}

let closingDay = nightDate || shanghaiDate();
const closingDrafts = new Map();
let instructors = [];
if (cloud) fetch(nightDate?'/night/teachers':'/workspace-api/instructors',{cache:'no-store',headers:nightDate?{'X-Closing-Key':nightKey}:{}}).then(r=>r.json()).then(names=>{
  if (!Array.isArray(names)) return;
  instructors = names;
  for(const select of document.querySelectorAll('.lead-picker')){
    if(select.value!=='__manual') select.innerHTML=teacherOptions(select.value);
    else for(const name of instructors) if(!Array.from(select.options).some(o=>o.value===name))
      select.add(new window.Option(name,name),select.options.length-1);
  }
}).catch(()=>{});
function teacherOptions(value=''){
  const names=new Set([...instructors,...workspace.closings.flatMap(r =>
    Object.entries(r.fields).filter(([key])=>key.startsWith('lead-')).map(([,v])=>v).filter(Boolean)),value]);
  names.delete('');
  return '<option value="">选择主讲</option>'+[...names].map(n=>
    `<option value="${html(n)}" ${n===value?'selected':''}>${html(n)}</option>`).join('')+
    '<option value="__manual">其他 · 手动输入</option>';
}
const closingRecord = () => workspace.closings.find(r=>r.id===closingDay);
function closingRows() {
  const rows = day => dailyAttendanceRows({day,store:'R705'});
  return {today:rows(closingDay),tomorrow:rows(addDays(closingDay,1))};
}
function supportWindow(row,fields) {
  const duration = row.minutes || 60;
  const length = Math.min(duration,Number(fields['length-'+row.key] || 30));
  const max = duration-length;
  const offset = Math.max(0,Math.min(max,Number(fields['offset-'+row.key] || 0)));
  const start = parseTime(row.start || '00:00')+offset;
  const label = !max ? '全程' : offset===0 ? '前'+length+'分钟' : offset===max ? '后'+length+'分钟' :
    offset===max/2 ? '中间'+length+'分钟' : length+'分钟';
  const range = row.start && row.minutes ? ' · '+clock(start)+'–'+clock(start+length) : '';
  const custom=Object.hasOwn(fields,'custom-'+row.key);
  return {length,max,offset,custom,label:custom ? fields['custom-'+row.key].trim() || '时段待定' : label+range};
}
function selectedWindow(w) {
  if(w.custom) return 4;
  if (!w.max) return 3;
  if (w.offset===0) return 0;
  if (w.offset===w.max) return 2;
  return w.offset===Math.floor(w.max/2) ? 1 : -1;
}
const closingDevices = ['iPhone','Apple Watch','iPad','Mac'];
function reportTime(time){
  const [hour,minute]=time.split(':').map(Number);
  return (hour<12?'上午':hour===12?'中午':'下午')+(hour%12||12)+':'+String(minute).padStart(2,'0');
}
function reportSupport(r,fields,name){
  const w=supportWindow(r,fields);
  let label=w.custom?w.label:['前30','中30','后30','全程'][selectedWindow(w)] || w.label.split(' · ')[0];
  let offset=w.offset,length=w.length;
  if(!r.minutes || !r.start) return ['辅助 '+name+' 时段待定'];
  if(w.custom){
    const match=label.match(/^(前|中间|中|后)\s*(\d+)\s*(?:分钟|分)?$/);
    if(!match || !Number(match[2]) || Number(match[2])>r.minutes) return ['辅助 '+name,label];
    length=Number(match[2]);
    offset=match[1]==='前'?0:match[1]==='后'?r.minutes-length:Math.floor((r.minutes-length)/2);
  }
  const start=parseTime(r.start)+offset;
  return ['辅助 '+name+' '+label,reportTime(clock(start))+'-'+reportTime(clock(start+length))];
}
function reportNumber(n){
  const digits='零一二三四五六七八九';
  if(n===2) return '两';
  if(n<10) return digits[n];
  if(n>=100) return String(n);
  return (n<20?'':digits[Math.floor(n/10)])+'十'+(n%10?digits[n%10]:'');
}
function closingText(fields,today,tomorrow) {
  const actual=r=>fields['actual-'+r.key] ?? r.record?.count;
  const cancelled=today.filter(r=>fields['skip-'+r.key] || attendanceCount(actual(r) ?? '')===0).length;
  const held=today.filter(r=>!fields['skip-'+r.key] && attendanceCount(actual(r))>0);
  const now=new Date().toLocaleTimeString('en-GB',{timeZone:'Asia/Shanghai',hour:'2-digit',minute:'2-digit'});
  const date=new Date(closingDay+'T00:00:00Z');
  const lines=['🌈 Today at Apple · 七宝',
    `${date.getUTCMonth()+1}月${date.getUTCDate()}日 星期${'日一二三四五六'[date.getUTCDay()]}｜${now}`,
    '━━━━━━━━━━━━━━'];
  const values=held.map(r=>fields['actual-'+r.key] ?? r.record?.count).filter(v=>v!=='' && v!=null);
  const total=values.reduce((sum,n)=>sum+Number(n),0);
  const count=today.length || archived(closingDay,'R705') ? held.length+' 场':'暂无课表';
  const pending=today.length-cancelled-held.length;
  const goal=8;
  const average=values.length?(total/values.length).toFixed(1):'—';
  lines.push('🎯 场均参与人数　'+average+' 人','👥 实际参与人数　'+(values.length || cancelled?total:'—')+' 人','📚 今日开课数量　'+count);
  if(cancelled) lines.push('已取消　'+cancelled+' 场');
  if(pending) lines.push(`（还有 ${pending} 场待填写）`);
  if(values.length){
    const ratio=total/(values.length*goal);
    const filled=Math.min(10,Math.round(ratio*10));
    lines.push('','目标达成率 '+Math.round(ratio*100)+'%','🟦'.repeat(filled)+'⬜'.repeat(10-filled),average+' / '+goal);
  }
  lines.push('',fields.ok?'设备均已充电，无差异！✅':'设备盘点：'+(fields.issue?.trim() || '待确认'),'','✨明日课程预告：');
  if(!tomorrow.length) lines.push(archived(addDays(closingDay,1),'R705')?'暂无课程':'课表暂未归档');
  for(const r of tomorrow){
    const support=fields['support-'+r.key]?.trim();
    lines.push('',r.title,r.start?reportTime(r.start)+(r.end?'-'+reportTime(r.end):''):'时间待定',
      '分配给 '+(fields['lead-'+r.key]?.trim() || '待分配'));
    if(support) lines.push(...reportSupport(r,fields,support));
  }
  const units={iPhone:'台手机','Apple Watch':'块手表',iPad:'台 iPad',Mac:'台 Mac'};
  const equipment=closingDevices.filter(k=>Number(fields[k])>0).map(k=>reportNumber(Number(fields[k]))+units[k]);
  if(equipment.length || fields.note?.trim()){
    lines.push('',...equipment);
    if(fields.note?.trim()) lines.push(fields.note.trim());
    if(!fields.note?.includes('早班')) lines.push('👆明天早班同事看一下下');
  }
  return lines.concat('','明天也要加油鸭🦆！').join('\n');
}
function closingPage() {
  if(nightDate && !/^[0-9a-f]{64}$/.test(nightKey)) return empty('请使用完整的晚班专属链接。');
  const {today,tomorrow} = closingRows();
  const saved = closingRecord();
  const fields = {...(closingDrafts.get(closingDay)?.fields || saved?.fields || {})};
  for(const r of today){
    const key='actual-'+r.key;
    if(attendanceCount(fields[key] ?? r.record?.count ?? '')===0) fields['skip-'+r.key]='on';
    if(fields['skip-'+r.key]) fields[key]='0';
  }
  const input = (key,label,value='',number=false,attrs='') => `<label class="field">${label}<input name="${html(key)}" value="${html(fields[key] ?? value)}" ${number?'type="number" min="0" max="1000000" step="1" inputmode="numeric"':'maxlength="80"'} ${attrs}></label>`;
  const title = r=>`<span class="course-hour">${r.start || '时间待定'}${r.end?'–'+r.end:''}</span><strong>${html(r.title)}</strong>`;
  const missing = day=>archived(day,'R705')?'暂无课程':'暂无归档，请检查课表加载情况';
  return heading('晚班报告','Apple 七宝 · 北京时间',`<input class="date-control" aria-label="报告日期" type="date" id="closing-date" ${nightDate?"disabled":""} value="${closingDay}">`) +
    `<form id="closing-form"><div><section class="panel"><h2>今日课程 · ${shortDate(closingDay)}</h2>
    <p class="status-text">因系统原因取消的课程请勾选「已取消」，自动记为 0 人，不计入开课数和场均。填写 0 也表示已取消。未填写的课程不计入开课数和场均。</p>
    ${today.map(r=>`<article>${title(r)}<div class="closing-grid">
      ${input('actual-'+r.key,'实际参与人数',r.record?.count ?? '',true,fields['skip-'+r.key]?'readonly':r.record?'required':'')}
      <label><input type="checkbox" name="skip-${html(r.key)}" ${fields['skip-'+r.key]?'checked':''}> 已取消</label></div></article>`).join('') || missing(closingDay)}</section>
    <section class="panel"><h2>设备盘点</h2>
      <label><input type="checkbox" name="ok" ${fields.ok?'checked':''}> 已全部充电，核对无差异</label>
      <div class="closing-grid">${closingDevices.map(k=>input(k,k+' 待跟进','',true)).join('')}</div>
      ${input('issue','盘点情况','',false,'placeholder="如有差异，请注明设备和数量"')}
      ${textarea('早班交接','note',fields.note || '',1000)}</section>
    <section class="panel"><h2>明日课程 · ${shortDate(addDays(closingDay,1))}</h2>

    ${tomorrow.map((r,i)=>{
      const w=supportWindow(r,fields);
      return `<article data-shift="${i}">${title(r)}
      <div class="closing-grid"><div class="field"><label>主讲<select class="lead-picker">${teacherOptions(fields['lead-'+r.key])}</select></label>
      <input hidden class="lead-name" name="lead-${html(r.key)}" aria-label="手动输入主讲" maxlength="80" placeholder="输入姓名" value="${html(fields['lead-'+r.key])}"></div>
      ${input('support-'+r.key,'支持同事','','','placeholder="可留空"')}</div>
      ${r.minutes ? `<div class="chips windows" role="group" aria-label="支持时段">${['前 30 分钟','中间 30 分钟','后 30 分钟','全程','其他'].map((v,n)=>r.minutes<=30 && n<3 ? '' : `<button type="button" class="chip" aria-pressed="${selectedWindow(w)===n}" data-window="${n}">${v}</button>`).join('')}</div>
      <input type="hidden" name="length-${html(r.key)}" value="${w.length}">
      <input type="hidden" value="${w.offset}" name="offset-${html(r.key)}">
      <input class="custom-window" name="custom-${html(r.key)}" aria-label="其他支持时段" placeholder="如 14:20–14:45 或前 20 分钟" maxlength="80" value="${html(fields['custom-'+r.key])}" ${w.custom?'':'hidden disabled'}>
      <output ${w.custom?'hidden':''}>${html(w.label)}</output>`:'时间未归档，请在交接中补充安排'}</article>`;
    }).join('') || missing(addDays(closingDay,1))}</section></div>
    <section class="panel closing-preview"><h2>报告预览</h2>
    <textarea readonly aria-label="晚班报告文本">${html(closingText(fields,today,tomorrow))}</textarea>
    <div class="closing-footer"><p role="status">${closingDrafts.has(closingDay)?'复制时自动保存更改':saved?'已有保存记录':'复制时自动保存'}</p>
    <div class="chips closing-actions"><button type="submit" class="button" id="copy-closing">复制报告</button></div></div>
    ${saved?`<details><summary>上次保存的原文</summary><pre>${html(saved.text)}</pre></details>`:''}</section></form>`;
}
function updateClosing(form) {
  const fields=Object.fromEntries(new FormData(form));
  const {today,tomorrow}=closingRows();
  for (const article of form.querySelectorAll('[data-shift]')) {
    const row=tomorrow[article.dataset.shift];
    if (!row?.minutes) continue;
    const w=supportWindow(row,fields);
    const custom=article.querySelector('.custom-window');
    custom.setCustomValidity(w.custom && fields['support-'+row.key]?.trim() && !custom.value.trim()?'请填写支持时段':'');
    for(const button of article.querySelectorAll('[data-window]')) button.setAttribute('aria-pressed',String(Number(button.dataset.window)===selectedWindow(w)));
    article.querySelector('output').textContent=w.label;
  }
  const old=closingDrafts.get(closingDay);
  closingDrafts.set(closingDay,{fields,base:old?.base ?? JSON.stringify([closingRecord(),today.map(r=>r.record)])});
  form.querySelector('textarea[readonly]').value=closingText(fields,today,tomorrow);
  form.querySelector('[role=status]').textContent='复制时自动保存更改';
}
page.addEventListener('input',e=>{
  if(e.target.form?.id==='closing-form') {
    if(e.target.matches('.lead-picker')) return;
    if(e.target.name.startsWith('actual-') && attendanceCount(e.target.value)===0){
      const box=e.target.form.elements.namedItem('skip-'+e.target.name.slice(7));
      box.checked=true;
      e.target.readOnly=true;
      e.target.dataset.previous='';
    }
    if(e.target.name.startsWith('skip-')){
      const input=e.target.form.elements.namedItem('actual-'+e.target.name.slice(5));
      input.readOnly=e.target.checked;
      if(e.target.checked){
        input.dataset.previous=input.value;
        input.value='0';
      }else{
        input.value=input.dataset.previous ?? '';
        input.required=true;
      }
    }
    if(e.target.name==='issue' && e.target.value.trim()) e.target.form.elements.ok.checked=false;
    if(e.target.name==='ok' && e.target.checked && e.target.form.elements.issue.value.trim()){
      e.target.checked=false;toast('请先核对已填写的盘点情况。');
    }
    updateClosing(e.target.form);
  }
});
page.addEventListener('change',e=>{
  if(e.target.matches('.lead-picker')){
    const name=e.target.closest('.field').querySelector('.lead-name');
    name.hidden=e.target.value!=='__manual';
    name.value=name.hidden?e.target.value:'';
    if(!name.hidden) name.focus();
    updateClosing(e.target.form);
  }
  if(e.target.id==='closing-date' && dateValid(e.target.value)){
    closingDay=e.target.value;
    render(); refreshData();
  }
});
page.addEventListener('click',async e=>{
  const b=e.target;
  if(b.form?.id!=='closing-form') return;
  const form=b.form;
  if(b.dataset.window!==undefined){
    const article=b.closest('article');
    const row=closingRows().tomorrow[article.dataset.shift];
    const custom=article.querySelector('.custom-window');
    custom.hidden=custom.disabled=b.dataset.window!=='4';
    article.querySelector('output').hidden=!custom.hidden;
    if(!custom.hidden){
      updateClosing(form);
      custom.focus();
      return;
    }
    const len=b.dataset.window==='3'?row.minutes:Math.min(30,row.minutes);
    const max=row.minutes-len;
    form.elements.namedItem('length-'+row.key).value=len;
    form.elements.namedItem('offset-'+row.key).value=[0,Math.floor(max/2),max,0][b.dataset.window];
    updateClosing(form);
  }
});
let closingBusy=false;
async function copyClosing(text){
  try {await navigator.clipboard.writeText(text);return true;}
  catch {return false;}
}
page.addEventListener('submit',async e=>{
  const form=e.target;
  if(form.id!=='closing-form') return;
  e.preventDefault();
  if(closingBusy) return;
  updateClosing(form);
  const day=closingDay;
  const {today,tomorrow}=closingRows();
  const draft=closingDrafts.get(day);
  const fields={...draft.fields};
  if(draft.base!==JSON.stringify([closingRecord(),today.map(r=>r.record)]) || attendanceDrafts.has('R705/'+day)){
    toast('当天记录有变动，未保存。请手动复制预览，刷新后核对。');return;
  }
  let records=workspace.attendance;
  const text=closingText(fields,today,tomorrow);
  for(const r of today){
    const count=fields['skip-'+r.key]?0:attendanceCount(fields['actual-'+r.key]);
    if(count===0) fields['skip-'+r.key]='on';
    delete fields['actual-'+r.key];
    if(count===null || count===r.record?.count) continue;
    records=replaceRecord(records,r.record,r.record?{...r.record,count}:
      {id:id(),sessionId:r.sessionId,day,store:'R705',title:r.title,start:r.start,count,note:'',source:'manual'});
  }
  for(const key of Object.keys(fields)) if(!fields[key]) delete fields[key];
  const next={id:day,fields,text};
  const closings=replaceRecord(workspace.closings,closingRecord(),next);
  closingBusy=true;
  const copying=copyClosing(text);
  form.inert=true;
  form.querySelector('[role=status]').textContent='正在复制并保存…';
  let saved=false;
  try {
    saved=await change({...workspace,attendance:records,closings},'报告已保存');
    if(saved){
      if(closingDrafts.get(day)===draft) closingDrafts.delete(day);
      render();
    }
  } finally {
    form.inert=false;
    closingBusy=false;
  }
  const copied=await copying;
  const current=page.querySelector('#closing-form');
  const result=(copied?'已复制':'未能自动复制')+(saved?'，已保存':'，未保存');
  if(current && day===closingDay && (!saved || !closingDrafts.has(day))){
    current.querySelector('[role=status]').textContent=result+(copied?'':'，请手动复制预览');
    if(!copied){
      const preview=current.querySelector('textarea[readonly]');
      preview.value=text;
      preview.focus();
      preview.select();
    }
  }
  if(saved) toast(copied?'报告已复制并保存':'报告已保存，请手动复制预览');
});
window.addEventListener('beforeunload',e=>{if(closingDrafts.size){e.preventDefault();e.returnValue=true;}});

const pages = {closing:closingPage, calendar: calendarPage, attendance: attendancePage, ideas: ideasPage, roadmap: roadmapPage, planner: plannerPage};
function render() {
  const name = location.hash.slice(1);
  const active = nightDate ? 'closing' : Object.hasOwn(pages,name) ? name : 'calendar';
  for (const link of document.querySelectorAll('nav a')) {
    if (link.dataset.page === active) link.setAttribute('aria-current','page');
    else link.removeAttribute('aria-current');
  }
  const current = document.activeElement;
  const action = current?.dataset.action;
  const value = current?.dataset.value;
  const key = current?.dataset.key;
  const focusedCount = current?.matches('.entry-count') && current.form.dataset.scope === attendanceScope();
  const scrollPositions = new Map([...page.querySelectorAll('[data-calendar-scroll]')].map(element =>
    [element.dataset.calendarScroll,element.scrollLeft]));
  workspaceControls();
  page.innerHTML = cloud && !cloudSnapshot && active !== 'calendar' && !(active === 'planner' && phonePlanner.matches)
    ? `<div class="panel">${empty(html(cloudProblem || '正在读取' + workspaceLabel + '…'))}
        ${cloudProblem ? button('重新连接','cloud-retry','quiet') : ''}</div>`
    : pages[active]();
  for (const element of page.querySelectorAll('[data-calendar-scroll]')) {
    const saved = scrollPositions.get(element.dataset.calendarScroll);
    if (saved !== undefined) element.scrollLeft = saved;
  }
  const form = page.querySelector('#attendance-entry');
  if (form) {
    updateAttendanceBatch(form);
    if (focusedCount) {
      const input = [...form.querySelectorAll('.entry-count')].find(item => item.dataset.key === key);
      input?.focus({preventScroll:true});
      input?.setSelectionRange(current.selectionStart,current.selectionEnd);
    }
  }
  if (action && !dialog.open) {
    const match = [...page.querySelectorAll('[data-action]')].find(element => element.getClientRects().length &&
      element.dataset.action === action && element.dataset.value === value && element.dataset.key === key && element.dataset.target === current.dataset.target);
    match?.focus({preventScroll:true});
  }
}

const field = (label, name, value, type = 'text', attrs = '') => `<label class="field">${label}<input name="${name}" type="${type}" value="${html(value)}" ${attrs}></label>`;
const textarea = (label, name, value, max) => `<label class="field">${label}<textarea name="${name}" rows="4" maxlength="${max}">${html(value)}</textarea></label>`;
function openDialog(title, content, save, remove, confirmLabel = '保存') {
  if (dialog.open) dialog.close();
  dialog.classList.remove('poster-dialog','attendance-review');
  dialog.innerHTML = `<form><h2 id="dialog-title">${title}</h2>${content}
    <div class="form-error" role="alert"></div><div class="dialog-actions">
    ${remove ? button('删除','delete','danger') : ''}${button(save ? '取消' : '关闭','close')}
    ${save ? `<button class="button" type="submit">${confirmLabel}</button>` : ''}</div></form>`;
  const form = dialog.querySelector('form');
  const error = form.querySelector('.form-error');
  form.onsubmit = async event => {
    event.preventDefault();
    if (!save) { dialog.close(); return; }
    const submit = form.querySelector('button[type=submit]');
    submit.disabled = true;
    error.textContent = '';
    try {
      if (await save(new FormData(form))) dialog.close();
    } catch (exception) { error.textContent = exception.message; }
    finally { submit.disabled = false; }
  };
  form.querySelector('[data-action="close"]').onclick = () => dialog.close();
  if (remove) form.querySelector('[data-action="delete"]').onclick = () => {
    openDialog('确认删除', '<p>确认删除这条记录？</p>', () => remove(), null, '确认删除');
  };
  dialog.showModal();
}

function required(data, name, message) {
  const text = data.get(name).trim();
  if (!text) throw Error(message);
  return text;
}
function replaceRecord(records, existing, next) {
  return existing ? records.map(item => item.id === existing.id ? next : item) : [next, ...records];
}

const ideaDate = () => new Intl.DateTimeFormat('sv-SE',{dateStyle:'short',timeStyle:'short',timeZone:'Asia/Shanghai'}).format(new Date());

function editIdea(item) {
  openDialog(item ? '编辑想法' : '记录想法', field('标题','title',item?.title,'text','required maxlength="300" autofocus') + textarea('内容','body',item?.body,4000),
    data => {
      const row = {...(item || member),id:item?.id ?? id(),title:required(data,'title','请填写想法标题。'),body:data.get('body').trim(),updated:ideaDate()};
      return change({...workspace, ideas: replaceRecord(workspace.ideas,item,row)},'想法已保存');
    }, item && (() => change({...workspace,ideas:workspace.ideas.filter(row => row.id !== item.id),
      ideaLikes:workspace.ideaLikes.filter(row => row.ideaId !== item.id),
      ideaComments:workspace.ideaComments.filter(row => row.ideaId !== item.id)},'想法已删除')));
}

function editNode(item, parent = null) {
  parent = item?.parent ?? parent;
  const level = parent ? nodeDepth(workspace.nodes.find(row => row.id === parent)) + 1 : 1;
  if (level > 3) return;
  const hasChildren = item && workspace.nodes.some(row => row.parent === item.id);
  openDialog((item ? '编辑' : '新建') + ['','一级','二级','三级'][level] + '事项',
    field('事项','title',item?.title,'text','required maxlength="300" autofocus') + textarea('说明','note',item?.note,1500) +
      (item && level < 3 ? button('＋ 添加子项','new-node','secondary',`data-key="${html(item.id)}"`) : '') +
      (hasChildren ? '<p class="status-text">有子项的事项需在移除子项后删除。</p>' : ''),
    data => change({...workspace, nodes: replaceRecord(workspace.nodes,item,{id:item?.id ?? id(),parent,
      title:required(data,'title','请填写事项标题。'),note:data.get('note').trim()})},'事项已保存'),
    item && !hasChildren && (() => change({...workspace,nodes:workspace.nodes.filter(row => row.id !== item.id)},'事项已删除')));
}

async function savePlan(next, item, action = item ? '已更新场次' : '已排课') {
  if (!dateValid(next.day) || !timeValid(next.start) || !timeValid(next.end)) throw Error('请填写有效的日期和时间。');
  if (duration(next) <= 0) throw Error('结束时间必须晚于开始时间。');
  const conflict = workspace.plan.some(row => row.id !== next.id && row.day === next.day && row.start < next.end && row.end > next.start);
  const summary = `${action} · ${shortDate(next.day)} ${next.start}–${next.end}`;
  const saved = await change({...workspace,plan:replaceRecord(workspace.plan,item,next)}, conflict ? summary + ' · 与其他场次重叠' : summary);
  if (saved && !dates(planner).includes(next.day)) {
    planner.day = monday(next.day);
    render();
  }
  return saved;
}

function editPlan(item, seed = {}) {
  const initial = item ?? seed;
  const start = initial.start || '13:00';
  const end = initial.end || clock(Math.min(parseTime(start) + (initial.minutes || 60), 1439));
  openDialog(item ? '编辑场次' : '添加场次',
    field('课程名称','title',initial.title,'text','required maxlength="300" autofocus') +
    field('日期','day',initial.day || (planner.day === monday(shanghaiDate()) ? shanghaiDate() : planner.day),'date','required') +
    `<div class="form-row">${field('开始','start',start,'time','required')}${field('结束','end',end,'time','required')}</div>` +
    (initial.source ? `<p class="status-text">课程来源 · ${html(initial.source)}</p>` : '') + textarea('备注','note',initial.note,1500),
    data => {
      const next = {id: item?.id ?? id(),title:required(data,'title','请填写课程名称。'),day:data.get('day'),
        start:data.get('start'),end:data.get('end'),source:initial.source || '',note:data.get('note').trim()};
      return savePlan(next,item);
    }, item && (() => change({...workspace,plan:workspace.plan.filter(row => row.id !== item.id)},'场次已删除')));
}

function viewSession(item) {
  if (!item) return;
  const store = storeOf(item.store);
  openDialog('官网场次', `<p><strong>${html(item.title)}</strong></p>
    <p>${html(store.name)} · ${item.day} · ${item.start}–${item.end} · ${item.minutes} 分钟</p>
    ${item.removed ? '<p>此场次曾被归档，随后从官网课表移除。</p>' : ''}
    <p><a href="${html(store.url)}" target="_blank" rel="noopener">官网课表</a></p>
    ${button('用这门课排课','from-session','primary',`data-key="${html(item.store + '/' + item.id)}"`)}`);
}

function backupDialog() {
  if (cloud && !cloudSnapshot) return toast('请等云端工作区连接后再备份。');
  const guidance = cloud
    ? `这份备份包含${workspaceLabel}的到课记录、想法、推进流程和排课草稿。导入会合并到${workspaceLabel}。遇到同一条记录的不同版本时，导入会暂停。`
    : '导出备份包含当前浏览器中的到课人数、想法、推进流程和排课草稿。可在其他设备恢复，也可以导入到云端个人或团队工作区。在当前浏览器恢复会替换已有记录。';
  openDialog('数据备份', `<p>${guidance}</p>` +
    button('下载 JSON 备份','get-backup') + field('选择备份文件','backup','','file','accept=".json,application/json" required'),
    async data => {
      const file = data.get('backup');
      if (!file.size || file.size > 12_000_000) throw Error('请选择有效的 JSON 备份文件。');
      let imported;
      try { imported = JSON.parse(await file.text()); }
      catch { throw Error('备份无法解析为 JSON。'); }
      if (imported.version !== 1) throw Error('不支持这个备份版本。');
      const records = validateBackup(imported);
      const next = cloud ? validateBackup(mergeWorkspaces(blank(),records,workspace)) : records;
      return change(next, cloud ? `已导入${workspaceLabel}` : '工作区已恢复',true);
    }, null, cloud ? `合并到${workspaceLabel}` : '替换并恢复');
}

function scheduleExport(initialStore) {
  const days = dates({day: shanghaiDate(), span: 7});
  let selected = days[0];
  let loading = true;
  const archiveMonths = [...new Set(days.map(day => day.slice(0, 7)))].filter(month => index.months.includes(month));
  const options = index.stores.map(store => `<option value="${store.id}" ${store.id === initialStore ? 'selected' : ''}>Apple ${html(store.name)}</option>`).join('');
  openDialog('导出未来一周', `<div class="poster-toolbar"><label class="field">选择门店<select name="store">${options}</select></label>
    <p class="status-text">${days[0]} 至 ${days.at(-1)} · 北京时间</p></div>
    <div class="poster-days chips" role="group" aria-label="选择海报日期"></div>
    <p class="status-text poster-status" role="status"></p>
    <div class="poster-downloads">
      ${button('下载当天 PNG','poster-day','secondary','disabled')}
      ${button('下载整周 ZIP','poster-week','primary','disabled')}
    </div>
    <canvas class="poster-preview" role="img" hidden></canvas>`);
  dialog.classList.add('poster-dialog');
  const form = dialog.querySelector('form');
  const stores = form.elements.store;
  const datesBar = form.querySelector('.poster-days');
  const message = form.querySelector('.poster-status');
  const canvas = form.querySelector('canvas');
  const dayButton = form.querySelector('[data-action="poster-day"]');
  const weekButton = form.querySelector('[data-action="poster-week"]');
  const error = form.querySelector('.form-error');
  const storeDays = () => days.filter(day => archived(day, stores.value));
  const sessionsOn = day => sessionRows([day], [stores.value]).filter(item => !item.removed).sort(sortEvents);
  const pngName = (name, day) => `TAA-课表-${name}-${day}.png`;
  let downloading = false;

  function preview() {
    if (!form.isConnected || !dialog.open) return;
    const known = storeDays();
    for (const button of datesBar.querySelectorAll('button')) {
      button.setAttribute('aria-pressed', String(button.dataset.day === selected));
    }
    const available = !loading && known.includes(selected);
    const failed = archiveMonths.some(month => months.get(month)?.error);
    const lastSuccess = index.results[stores.value]?.lastSuccess;
    message.textContent = loading ? '正在加载未来一周课表…' :
      [`本周已归档 ${known.length}/7 天`, lastSuccess ? `门店最近更新 ${displayDate(lastSuccess)}` : '',
        available ? '' : '所选日期暂无归档', failed ? '部分课表加载失败，请关闭导出窗口后重试' : ''].filter(Boolean).join(' · ');
    canvas.hidden = !available;
    dayButton.disabled = !available || downloading;
    weekButton.disabled = loading || !known.length || downloading;
    if (!available) return;
    const rows = sessionsOn(selected);
    const store = storeOf(stores.value);
    drawPoster(canvas, store.name, selected, rows);
    canvas.setAttribute('aria-label', `Apple ${store.name} ${selected}，${rows.length} 节课程` +
      rows.map(item => `，${item.start} ${item.title} ${item.minutes} 分钟`).join(''));
  }

  datesBar.innerHTML = days.map(day => {
    const weekday = weekdays[(new Date(day + 'T00:00:00Z').getUTCDay() + 6) % 7];
    return `<button type="button" class="chip" data-day="${day}" aria-pressed="false">${shortDate(day)} ${weekday}</button>`;
  }).join('');
  datesBar.onclick = event => {
    const choice = event.target.closest('button[data-day]');
    if (!choice) return;
    selected = choice.dataset.day;
    preview();
  };
  stores.onchange = preview;
  dayButton.onclick = async () => {
    const day = selected;
    const name = storeOf(stores.value).name;
    downloading = true;
    error.textContent = '';
    dayButton.disabled = weekButton.disabled = true;
    try {
      download(await posterBlob(canvas), pngName(name, day));
    } catch (exception) {
      error.textContent = exception.message;
    } finally {
      downloading = false;
      preview();
    }
  };
  weekButton.onclick = async () => {
    const name = storeOf(stores.value).name;
    const week = storeDays().map(day => [day, sessionsOn(day)]);
    downloading = true;
    error.textContent = '';
    dayButton.disabled = weekButton.disabled = true;
    weekButton.textContent = '正在打包…';
    const entries = [];
    try {
      const output = document.createElement('canvas');
      for (const [day, rows] of week) {
        drawPoster(output, name, day, rows);
        const image = await posterBlob(output);
        entries.push([pngName(name, day), new Uint8Array(await image.arrayBuffer())]);
      }
      download(packZip(entries), `TAA-一周课表-${name}-${days[0]}_${days.at(-1)}.zip`);
    } catch (exception) {
      error.textContent = exception.message;
    } finally {
      downloading = false;
      weekButton.textContent = '下载整周 ZIP';
      preview();
    }
  };

  preview();
  Promise.all(archiveMonths.map(month => {
    if (months.get(month)?.error) months.get(month).reload = true;
    return fetchMonth(month);
  })).then(() => {
    loading = false;
    if (!sessionsOn(selected).length) {
      const known = storeDays();
      selected = known.find(day => sessionsOn(day).length) ?? known[0] ?? selected;
    }
    preview();
  });
}

function download(file, name) {
  const url = URL.createObjectURL(file);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = name;
  anchor.click();
  setTimeout(() => URL.revokeObjectURL(url),10000);
}

function useSession(seed) {
  location.hash = 'planner';
  if (!phonePlanner.matches) editPlan(null,seed);
}

document.querySelector('#quick-idea').onclick = () => editIdea();
document.querySelector('#backup').onclick = backupDialog;

document.addEventListener('click', event => {
  const target = event.target.closest('[data-action]');
  if (!target) {
    const lane = event.target.closest('.lane[data-editable="true"]');
    if (lane && selectedCourse) commitPlacement(lane,event.clientY,selectedCourse);
    if (focusedCourse && document.querySelector('[data-page="calendar"][aria-current="page"]') &&
        event.target.closest('#content') && !event.target.closest('button, a, input, select, textarea, label, summary')) {
      focusedCourse = null;
      render();
    }
    return;
  }
  if (target.disabled) return;
  const {action, value, key, day} = target.dataset;
  const current = target.dataset.target === 'compare' ? compare : planner;
  const navigate = () => { render(); refreshData(); };
  switch (action) {
    case 'cloud-retry': readCloud(); break;
    case 'retry':
      loadIndex('manual');
      break;
    case 'shift': current.day = addDays(current.day, current.span * Number(value)); navigate(); break;
    case 'today': current.day = monday(shanghaiDate()); navigate(); break;
    case 'span':
      current.span = Number(value);
      if (current === compare && current.span === 7) focusedCourse = null;
      navigate();
      break;
    case 'layout': compare.layout = value; render(); break;
    case 'store':
      if (compare.stores.includes(value)) {
        if (compare.stores.length === 1) return toast('至少保留一家门店。');
        compare.stores = compare.stores.filter(number => number !== value);
        if (focusedCourse?.store === value) focusedCourse = null;
      } else {
        if (compare.stores.length === 3) return toast('最多同时选择三家门店。');
        compare.stores.push(value);
      }
      render();
      break;
    case 'schedule-export': scheduleExport(key ?? compare.stores[0]); break;
    case 'shift-guide': toast(shiftLabel(shiftGuides[Number(key)])); break;
    case 'attendance-shift': setAttendanceDay(addDays(attendance.day, Number(value))); break;
    case 'report-open': showReport(); break;
    case 'attendance-period': {
      const {from,to} = reportRange();
      if (value === 'custom' && !report.from) {
        report.from = from || monday(attendance.day);
        report.to = to || addDays(report.from,6);
      }
      report.period = value;
      render();
      break;
    }
    case 'report-shift': {
      const {from,to} = reportRange();
      report.anchor = Number(value) < 0 ? addDays(from,-1) : addDays(to,1);
      render();
      break;
    }
    case 'report-reset': Object.assign(report,reportDefaults()); render(); break;
    case 'report-metric': report.metric = value; render(); break;
    case 'report-view': report.view = value; render(); break;
    case 'report-course':
      report.course = report.course === key ? '' : key;
      render();
      showReport();
      break;
    case 'attendance-reset':
      if (confirm('撤销当前门店当天尚未保存的人数修改？')) {
        attendanceDrafts.delete(attendanceScope());
        attendanceStatus.delete(attendanceScope());
        scheduleAttendance(attendanceScope());
        render();
      }
      break;
    case 'attendance-manual': manualAttendance(); break;
    case 'attendance-import': importAttendance(); break;
    case 'attendance-template': {
      const name = storeOf(attendance.store).name;
      download(makeAttendanceTemplate(name, attendanceCourses(attendance.day, attendance.store)), `TAA-到课人数模板-${name}-${attendance.day}.csv`);
      break;
    }
    case 'calendar-day': mobileCalendarDay = value; render(); break;
    case 'course-clear': focusedCourse = null; render(); break;
    case 'session-details': viewSession(activeSessions.get(key)); break;
    case 'session': {
      const item = activeSessions.get(key);
      if (!item || item.removed) { viewSession(item); break; }
      focusedCourse = {store:item.store,title:item.title,titleKey:courseTitleKey(item.title)};
      mobileCalendarDay = item.day;
      compare.span = 14;
      navigate();
      break;
    }
    case 'from-session': {
      const item = activeSessions.get(key);
      if (item) useSession({title:item.title,day:item.day,start:item.start,minutes:item.minutes,source:storeOf(item.store).name});
      break;
    }
    case 'new-idea': editIdea(); break;
    case 'idea-like': toggleIdeaLike(workspace.ideas.find(row => row.id === key)); break;
    case 'idea-comment': commentOnIdea(workspace.ideas.find(row => row.id === key)); break;
    case 'edit-idea': editIdea(workspace.ideas.find(row => row.id === key)); break;
    case 'flow-mode': flowMode = value; render(); break;
    case 'new-node': editNode(null,key || null); break;
    case 'edit-node': editNode(workspace.nodes.find(row => row.id === key)); break;
    case 'add-plan': editPlan(null,{day}); break;
    case 'edit-plan': editPlan(workspace.plan.find(row => row.id === key)); break;
    case 'catalog-plan':
      stageCourse(selectedCourse?.title === target.dataset.title ? null : catalogDrag(target));
      break;
    case 'get-backup':
      download(new Blob([JSON.stringify({version:1,...workspace},null,2)],{type:'application/json'}), `taa-workspace-${shanghaiDate()}.json`);
      break;
    case 'export': {
      const dayList = dates(planner);
      const rows = workspace.plan.filter(row => dayList.includes(row.day)).sort(sortEvents).map(row => ({...row,minutes:duration(row)}));
      if (rows.length) download(exportPlan(rows),`TAA-Qibao-${dayList[0]}_${dayList.at(-1)}.xlsx`);
      break;
    }
  }
});

page.addEventListener('input', event => {
  if (!event.target.matches('.entry-count')) return;
  draftCount(event.target);
  updateAttendanceBatch(event.target.form);
});

page.addEventListener('focusout', event => {
  const input = event.target;
  if (input.matches('.entry-count') && !input.value.trim()) input.value = input.dataset.saved;
});

page.addEventListener('keydown', event => {
  const input = event.target;
  if (!input.matches('.entry-count') || event.key !== 'Enter' || event.isComposing) return;
  event.preventDefault();
  const fields = [...input.form.querySelectorAll('.entry-count')];
  const next = fields[fields.indexOf(input) + (event.shiftKey ? -1 : 1)];
  if (next) { next.focus(); next.select(); }
  else if (!event.shiftKey) input.form.querySelector('[type="submit"]').focus();
});

page.addEventListener('paste', event => {
  const input = event.target;
  if (!input.matches('.entry-count') || !event.clipboardData) return;
  const text = event.clipboardData.getData('text/plain').normalize('NFKC').replace(/\r\n?/g,'\n').replace(/\n$/,'');
  event.preventDefault();
  const fields = [...input.form.querySelectorAll('.entry-count')];
  const start = fields.indexOf(input);
  const values = text.includes('\n') ? text.split('\n') : /[\t,、]/.test(text) ? text.split(/[\t,、]/) : text.trim().split(/ +/);
  const error = input.form.querySelector('.form-error');
  if (values.length > fields.length - start) {
    error.textContent = '粘贴的人数超过剩余课程行数，请检查起始位置。';
    return;
  }
  if(values.some((v,i)=>fields[start+i].disabled && v.trim() && attendanceCount(v)!==0)){
    error.textContent='已取消的课程只能填 0 或留空。此次粘贴未生效。';return;
  }
  if (values.some(value => value.trim() && attendanceCount(value) === null)) {
    error.textContent = '请只粘贴一行或一列非负整数。此次粘贴未生效。';
    return;
  }
  values.forEach((value, i) => {
    if (!value.trim()) return;
    const field = fields[start+i];
    if(field.disabled) return;
    field.value = value.trim();
    draftCount(field);
  });
  updateAttendanceBatch(input.form);
});

document.addEventListener('submit', event => {
  if (event.target.id !== 'attendance-entry') return;
  event.preventDefault();
  saveCounts(event.target.dataset.scope);
});

async function saveCounts(scope) {
  clearTimeout(saveTimers.get(scope));
  saveTimers.delete(scope);
  if (!attendanceDrafts.has(scope)) return;
  if (savingAttendance || cloudWriting) return scheduleAttendance(scope,350);
  const [store,day] = scope.split('/');
  const drafts = new Map(attendanceDrafts.get(scope));
  const rows = new Map(dailyAttendanceRows({store,day}).map(row => [row.key,row]));
  if ([...drafts.values()].some(edit => attendanceCount(edit.value) === null)) return;
  let next = workspace.attendance;
  for (const [key,edit] of drafts) {
    const row = rows.get(key);
    if (!row || String(row.record?.count ?? '') !== edit.original) {
      render();
      toast('课表或人数有变化，请核对后重试。');
      return;
    }
    const record = {id:row.record?.id ?? id(),day,store,
      title:row.title,start:row.start,sessionId:row.sessionId,count:attendanceCount(edit.value),
      note:row.record?.note ?? '',source:row.record?.source ?? 'manual'};
    next = replaceRecord(next,row.record,record);
  }
  savingAttendance = {scope,drafts};
  const form = page.querySelector('#attendance-entry');
  if (form) updateAttendanceBatch(form);
  try {
    if (await change({...workspace,attendance:next},day+' · 已保存 '+drafts.size+' 节课')) {
      const current = attendanceDrafts.get(scope);
      for (const [key,edit] of drafts) {
        const newer = current?.get(key);
        if (!newer) continue;
        if (attendanceCount(newer.value) === attendanceCount(edit.value)) current.delete(key);
        else newer.original = String(attendanceCount(edit.value));
      }
      if (!current?.size) {
        attendanceDrafts.delete(scope);
        attendanceStatus.set(scope,cloud ? '已保存到云端' : '已保存到本机');
      }
    } else {
      attendanceStatus.set(scope,'未保存，请重试');
    }
  } finally {
    savingAttendance = null;
    if (page.querySelector('#attendance-entry')) render();
  }
}

document.addEventListener('change', event => {
  const {field: changed,report:filter} = event.target.dataset;
  if (filter && Object.hasOwn(report,filter)) {
    const value = event.target.value;
    if (event.target.type === 'date' && !dateValid(value)) {
      event.target.value = report[filter];
      return;
    }
    report[filter] = value;
    render();
    page.querySelector('[data-report="' + filter + '"]')?.focus({preventScroll:true});
    return;
  }
  if (changed === 'attendance-date' && dateValid(event.target.value)) setAttendanceDay(event.target.value);
  if (changed === 'attendance-store') {
    attendance.store = event.target.value;
    report.course = '';
    render();
  }
  if ((changed === 'compare-date' || changed === 'plan-date') && dateValid(event.target.value)) {
    (changed === 'compare-date' ? compare : planner).day = monday(event.target.value);
    render();
    refreshData();
  }
});
document.addEventListener('input', event => {
  const {field: changed} = event.target.dataset;
  if (changed === 'idea-filter') {
    ideaFilter = event.target.value;
    document.querySelector('#idea-results').innerHTML = ideaCards(visibleIdeas());
  }
  if (changed === 'catalog-filter') {
    catalogFilter = event.target.value;
    document.querySelector('#catalog-results').innerHTML = catalogItems();
  }
});

function catalogDrag(button) {
  const {title,minutes,source} = button.dataset;
  return {title,minutes:Number(minutes),source,offset:0};
}

function placementTip() {
  return `已选「${selectedCourse.title}」，点日历时间格即可排课。`;
}

function stageCourse(course) {
  selectedCourse = course;
  page.querySelector('.planner')?.classList.toggle('placing-course', Boolean(course));
  const tip = page.querySelector('#planner-tip');
  if (tip) tip.textContent = course ? placementTip() : plannerTip;
  for (const option of page.querySelectorAll('[data-action="catalog-plan"]')) {
    option.setAttribute('aria-pressed', String(course?.title === option.dataset.title));
  }
}

function plannerPlacement(lane, clientY, source) {
  const existing = source.id ? workspace.plan.find(row => row.id === source.id) : null;
  if (source.id && !existing) return null;
  const length = existing ? duration(existing) : source.minutes;
  if (!Number.isInteger(length) || length <= 0) return null;
  const gridStart = Number(lane.dataset.gridStart);
  const gridEnd = Number(lane.dataset.gridEnd);
  const height = lane.getBoundingClientRect().height;
  const step = 15;
  const maximum = Math.floor(Math.min(gridEnd - step, 1439 - length) / step) * step;
  if (!height || maximum < gridStart) return null;
  const minutes = (clientY - lane.getBoundingClientRect().top) * (gridEnd - gridStart) / height - source.offset;
  const start = Math.max(gridStart, Math.min(maximum, gridStart + Math.round(minutes / step) * step));
  return {existing,length,start,top:(start - gridStart) / (gridEnd - gridStart) * 100};
}

function clearDropPreview() {
  dropPreview?.remove();
  dropPreview = null;
}

function commitPlacement(lane, clientY, source) {
  clearDropPreview();
  const position = plannerPlacement(lane,clientY,source);
  if (!position) return toast('此处无法容纳这节课，请选择更早的时间。');
  const {existing,start,length} = position;
  const day = lane.dataset.lane;
  const begin = clock(start);
  const end = clock(start + length);
  if (existing?.day === day && existing.start === begin && existing.end === end) return;
  if (selectedCourse) stageCourse(null);
  const next = {...(existing ?? {id:id(),title:source.title,source:source.source,note:''}),day,start:begin,end};
  savePlan(next,existing,existing ? '已移动场次' : '已排课').catch(error => toast(error.message));
}

document.addEventListener('dragstart', event => {
  const target = event.target.closest('[draggable="true"][data-action]');
  if (!target || !event.dataTransfer) return;
  const {action,key} = target.dataset;
  if (action === 'edit-plan') {
    const item = workspace.plan.find(row => row.id === key);
    const bounds = target.getBoundingClientRect();
    const lane = target.closest('.lane');
    if (!item || !lane || !bounds.height) return;
    const range = Number(lane.dataset.gridEnd) - Number(lane.dataset.gridStart);
    const offset = (event.clientY - bounds.top) * range / lane.getBoundingClientRect().height;
    drag = {id:key,offset:Math.max(0, Math.min(duration(item), offset))};
  } else if (action === 'catalog-plan') {
    drag = catalogDrag(target);
  } else return;
  event.dataTransfer.setData('text/plain','TAA');
  event.dataTransfer.effectAllowed = drag.id ? 'move' : 'copy';
});

document.addEventListener('dragover', event => {
  if (!drag) return;
  const lane = event.target.closest('.lane[data-editable="true"]');
  const position = lane && plannerPlacement(lane,event.clientY,drag);
  if (!position) { clearDropPreview(); return; }
  event.preventDefault();
  event.dataTransfer.dropEffect = drag.id ? 'move' : 'copy';
  if (dropPreview?.parentElement !== lane) {
    clearDropPreview();
    dropPreview = document.createElement('div');
    dropPreview.className = 'planner-drop-preview';
    dropPreview.setAttribute('aria-hidden','true');
    lane.append(dropPreview);
  }
  const {existing,start,length,top} = position;
  const visibleMinutes = Number(lane.dataset.gridEnd) - Number(lane.dataset.gridStart);
  dropPreview.style.top = top + '%';
  dropPreview.style.height = Math.min(length / visibleMinutes * 100,100 - top) + '%';
  dropPreview.textContent = `${clock(start)}–${clock(start + length)} · ${existing?.title ?? drag.title}`;
});

document.addEventListener('dragleave', event => {
  const lane = dropPreview?.parentElement;
  if (lane && lane.contains(event.target) && !lane.contains(event.relatedTarget)) clearDropPreview();
});

document.addEventListener('dragend', () => {
  drag = null;
  clearDropPreview();
});

document.addEventListener('drop', event => {
  const lane = event.target.closest('.lane[data-editable="true"]');
  if (!lane || !drag) return;
  event.preventDefault();
  const source = drag;
  drag = null;
  commitPlacement(lane,event.clientY,source);
});

document.addEventListener('keydown', event => {
  if (event.key === 'Escape' && selectedCourse && !dialog.open) stageCourse(null);
});

window.addEventListener('hashchange', () => {
  selectedCourse = null;
  render();
  refreshArchive();
  document.querySelector('main').focus({preventScroll:true});
});
phonePlanner.addEventListener('change',() => {
  if (location.hash === '#planner') {
    selectedCourse = null;
    if (phonePlanner.matches && dialog.open) dialog.close();
    render();
  }
});
window.addEventListener('storage', event => {
  if (cloud || event.key !== storageKey) return;
  try { workspace = event.newValue ? validateBackup(JSON.parse(event.newValue)) : blank(); render(); }
  catch { toast('其他标签页发送了无法读取的工作区。'); }
});
render();
loadIndex();
function refreshArchive() {
  if (document.hidden || dialog.open || drag || Date.now() - lastArchiveCheck < 5 * 60 * 1000) return;
  if (document.querySelector('[data-page="calendar"][aria-current="page"]')) loadIndex('background');
}
window.addEventListener('pageshow',refreshArchive);
window.addEventListener('online',()=>{ lastArchiveCheck = 0; refreshArchive(); });
document.addEventListener('visibilitychange',refreshArchive);
setInterval(refreshArchive, 5 * 60 * 1000);
if (cloud) {
  readCloud();
  const refresh = () => {
    if (!document.hidden && !dialog.open && !drag) readCloud(true);
  };
  setInterval(refresh,15000);
  window.addEventListener('focus',refresh);
}
if (loadProblem) toast(loadProblem);
