// Only saved attendance rows enter these calculations. A recorded zero is a session.
export const slots = ['12 点前','12–16 点','16–18 点','18 点起','时间未填'];
export const weekdays = ['周一','周二','周三','周四','周五','周六','周日'];
export const weekdayOf = day => (new Date(day + 'T00:00:00Z').getUTCDay() + 6) % 7;
export const courseTitleKey = title => title.normalize('NFKC').toLowerCase().replace(/[\s\p{P}\p{Cf}]/gu,'') || title;
export const slotOf = time => !time ? 4 : time < '12:00' ? 0 : time < '16:00' ? 1 : time < '18:00' ? 2 : 3;
const empty = () => ({sessions:0,total:0,average:null});
function add(group, count) {
  group.sessions++;
  group.total += count;
  group.average = group.total / group.sessions;
}

// Compare exact ratios, keeping ties rather than choosing the first weekday.
export function bestDays(days) {
  const best = [];
  days.forEach((day,i) => {
    if (!day.sessions) return;
    const first = days[best[0]];
    const diff = first ? day.total * first.sessions - first.total * day.sessions : 1;
    if (diff > 0) best.length = 0;
    if (diff >= 0) best.push(i);
  });
  return best;
}

export function attendanceReport(records, {store,from,to,course='',weekday='',slot='',sort='total'}) {
  const titles = new Map();
  const courses = new Map();
  const days = weekdays.map(empty);
  const periods = slots.map(empty);
  const dates = new Set();
  const summary = empty();
  const selected = [];
  for (const row of records) {
    if (row.store !== store) continue;
    const key = courseTitleKey(row.title);
    if (!titles.has(key)) titles.set(key,row.title);
    if ((from && row.day < from) || (to && row.day > to) || (course && key !== course)) continue;
    const day = weekdayOf(row.day);
    const time = slotOf(row.start);
    if (slot !== '' && time !== Number(slot)) continue;
    if (weekday === 'work' ? day >= 5 : weekday === 'weekend' ? day < 5 :
        weekday !== '' && day !== Number(weekday)) continue;
    selected.push(row);
    dates.add(row.day);
    add(summary,row.count);
    add(days[day],row.count);
    add(periods[time],row.count);
    if (!courses.has(key)) courses.set(key,{
      ...empty(),key,title:titles.get(key),days:weekdays.map(empty),peak:row
    });
    const group = courses.get(key);
    add(group,row.count);
    add(group.days[day],row.count);
    if (row.count > group.peak.count || (row.count === group.peak.count &&
        row.day + row.start > group.peak.day + group.peak.start)) group.peak = row;
  }
  const counts = selected.map(row => row.count).sort((a,b) => a-b);
  const mid = Math.floor(counts.length/2);
  const median = !counts.length ? null : counts.length%2 ? counts[mid] : (counts[mid-1]+counts[mid])/2;
  const ranking = [...courses.values()].sort((a,b) => b[sort]-a[sort] || b.total-a.total ||
    b.sessions-a.sessions || a.title.localeCompare(b.title,'zh'));
  return {titles,days,periods,ranking,summary,median,dates:dates.size,zero:counts.filter(n => !n).length};
}
