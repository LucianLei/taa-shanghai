export const POSTER_WIDTH = 1920;
export const POSTER_HEIGHT = 1080;
const designWidth = 1182;
const designHeight = 665;
const fontStack = '-apple-system, BlinkMacSystemFont, "PingFang SC", "Noto Sans CJK SC", "Microsoft YaHei", sans-serif';
const blue = '#075fb4';
const minutesOf = time => Number(time.slice(0, 2)) * 60 + Number(time.slice(3));
const showTime = minutes => [Math.floor(minutes / 60), minutes % 60].map(value => String(value).padStart(2, '0')).join(':');
const englishDate = new Intl.DateTimeFormat('en-US', {
  weekday: 'long', year: 'numeric', month: 'long', day: 'numeric', timeZone: 'UTC'
});

function text(ctx, value, x, y, size, color, weight = 500, align = 'left') {
  ctx.font = `${weight} ${size}px ${fontStack}`;
  ctx.fillStyle = color;
  ctx.textAlign = align;
  ctx.textBaseline = 'middle';
  ctx.fillText(value, x, y);
}

function background(ctx) {
  ctx.fillStyle = '#b7d8f7';
  ctx.fillRect(0, 0, designWidth, designHeight);
  const colors = [
    [16, 0, 630, '#fff2ad'], [35, 360, 570, '#d6ecc0'],
    [435, 250, 650, '#9feafa'], [1000, 110, 580, '#c4bff4'],
    [1180, 650, 770, '#ffd0e7']
  ];
  for (const [x, y, radius, color] of colors) {
    const gradient = ctx.createRadialGradient(x, y, 0, x, y, radius);
    gradient.addColorStop(0, color);
    gradient.addColorStop(1, color + '00');
    ctx.fillStyle = gradient;
    ctx.fillRect(0, 0, designWidth, designHeight);
  }
}

function timeline(ctx, sessions, left) {
  const right = 1015;
  const y = 88;
  const times = [...new Set(sessions.map(item => item.start))];
  const first = Math.min(600, ...times.map(time => Math.floor(minutesOf(time) / 60) * 60));
  const last = Math.max(1320, ...times.map(time => Math.ceil(minutesOf(time) / 60) * 60));
  const position = time => left + (minutesOf(time) - first) / (last - first) * (right - left);
  ctx.strokeStyle = '#253d5e2d';
  ctx.lineWidth = 3;
  ctx.beginPath();
  ctx.moveTo(left, y);
  ctx.lineTo(right, y);
  ctx.stroke();
  const previousLabels = [-Infinity, -Infinity, -Infinity];
  for (const time of times) {
    const x = position(time);
    ctx.fillStyle = blue;
    ctx.beginPath();
    ctx.arc(x, y, 6.7, 0, Math.PI * 2);
    ctx.fill();
    const level = previousLabels.findIndex(value => x - value >= 48);
    if (level < 0) continue; // The course card always contains the full time.
    previousLabels[level] = x;
    text(ctx, time, x, y + 23 + level * 13, 14, '#064287', 700, 'center');
  }
  if (times.every(time => position(time) >= left + 29)) text(ctx, showTime(first), left, y + 26, 12, '#42506c', 500, 'center');
  if (times.every(time => position(time) <= right - 29)) text(ctx, showTime(last), right, y + 26, 12, '#42506c', 500, 'center');
}

function wrap(ctx, value, width) {
  const lines = [];
  let line = '';
  for (const char of value) {
    if (line && ctx.measureText(line + char).width > width) {
      lines.push(line.trimEnd());
      line = char.trimStart();
    } else line += char;
  }
  if (line) lines.push(line.trimEnd());
  return lines;
}

function drawCourse(ctx, item, x, y, width, height) {
  ctx.shadowColor = '#2b587017';
  ctx.shadowBlur = 24;
  ctx.shadowOffsetY = 9;
  ctx.fillStyle = '#ffffffc9';
  ctx.beginPath();
  ctx.roundRect(x, y, width, height, 17);
  ctx.fill();
  ctx.shadowColor = 'transparent';
  ctx.shadowBlur = 0;
  ctx.shadowOffsetY = 0;

  const center = y + height / 2;
  const titleWidth = width - 146;
  let size = Math.min(24, height * .27);
  ctx.font = `700 ${size}px ${fontStack}`;
  let lines = wrap(ctx, item.title, titleWidth);
  while (lines.length * size * 1.27 > height - 13 && size > 8) {
    size -= 1;
    ctx.font = `700 ${size}px ${fontStack}`;
    lines = wrap(ctx, item.title, titleWidth);
  }
  lines.forEach((line, i) => text(ctx, line, x + 19, center + (i - (lines.length - 1) / 2) * size * 1.27, size, '#0c151c', 700));
  text(ctx, item.start, x + width - 19, center - Math.min(8, height * .14), Math.min(27, height * .39), blue, 750, 'right');
  text(ctx, `${item.minutes} 分钟`, x + width - 19, center + Math.min(20, height * .25), Math.min(14, height * .24), '#485462', 500, 'right');
}

export function drawPoster(canvas, storeName, day, sessions) {
  canvas.width = POSTER_WIDTH;
  canvas.height = POSTER_HEIGHT;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw Error('此浏览器无法生成课表图片。');
  ctx.scale(POSTER_WIDTH / designWidth, POSTER_HEIGHT / designHeight);
  background(ctx);

  const title = 'Apple ' + storeName;
  text(ctx, title, 53, 77, title.length > 14 ? 29 : 40, '#0b1718', 750);
  const axisStart = Math.max(365, 85 + ctx.measureText(title).width);
  text(ctx, englishDate.format(new Date(day + 'T00:00:00Z')), 53, 124, 22, '#43534f', 500);
  timeline(ctx, sessions, axisStart);
  text(ctx, `${sessions.length} 节课程`, 1127, 94, 17, '#474969', 500, 'right');

  const left = 53;
  const top = 153;
  const gap = 12;
  const width = (designWidth - 2 * left - gap) / 2;
  const rowCount = Math.ceil(sessions.length / 2);
  const height = Math.min(110, (600 - top - Math.max(0, rowCount - 1) * gap) / Math.max(1, rowCount));
  sessions.forEach((item, i) => {
    drawCourse(ctx, item, left + (i % 2) * (width + gap), top + Math.floor(i / 2) * (height + gap), width, height);
  });
  if (!sessions.length) text(ctx, '该日暂无可导出的公开课程', designWidth / 2, 300, 24, '#42506c', 650, 'center');
  text(ctx, 'Today at Apple', designWidth / 2, 629, 15, '#46566d', 500, 'center');
}

export function posterBlob(canvas) {
  return new Promise((resolve, reject) => canvas.toBlob(blob => {
    if (blob) resolve(blob);
    else reject(Error('无法生成 PNG，请重试。'));
  }, 'image/png'));
}
