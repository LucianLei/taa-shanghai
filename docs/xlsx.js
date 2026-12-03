// Open XML worksheets packed as a standard ZIP, with no external spreadsheet dependency.
const encoder = new TextEncoder();
const xmlHeader = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>';
const spreadsheet = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main';
const documentRelationship = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
const packageRelationship = 'http://schemas.openxmlformats.org/package/2006/relationships';
const contentType = 'application/vnd.openxmlformats-officedocument.spreadsheetml.';
const xmlEscape = value => String(value ?? '').replace(/[\x00-\x08\x0b\x0c\x0e-\x1f\ufffe\uffff]/g,'').replace(/[&<>"']/g, char =>
  ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&apos;'}[char]));
const bytes = str => encoder.encode(str);

const crcTable = Uint32Array.from({length:256}, (_, index) => {
  let value = index;
  for (let bit=0; bit<8; bit++) value = value & 1 ? 0xedb88320 ^ (value >>> 1) : value >>> 1;
  return value;
});

function zip(entries) {
  const records = [];
  const directory = [];
  let offset = 0;
  let directoryLength = 0;
  for (const [path, text] of entries) {
    const name = bytes(path);
    const data = bytes(xmlHeader + text);
    let crc = 0xffffffff;
    for (const byte of data) crc = crcTable[(crc ^ byte) & 255] ^ (crc >>> 8);
    crc ^= 0xffffffff;

    const local = new DataView(new ArrayBuffer(30));
    local.setUint32(0,0x04034b50,true);
    local.setUint16(4,20,true);
    local.setUint16(12,33,true);
    local.setUint32(14,crc,true);
    local.setUint32(18,data.length,true);
    local.setUint32(22,data.length,true);
    local.setUint16(26,name.length,true);
    records.push(local.buffer,name,data);

    const central = new DataView(new ArrayBuffer(46));
    central.setUint32(0,0x02014b50,true);
    central.setUint16(4,20,true);
    central.setUint16(6,20,true);
    central.setUint16(14,33,true);
    central.setUint32(16,crc,true);
    central.setUint32(20,data.length,true);
    central.setUint32(24,data.length,true);
    central.setUint16(28,name.length,true);
    central.setUint32(42,offset,true);
    directory.push(central.buffer,name);
    offset += 30 + name.length + data.length;
    directoryLength += 46 + name.length;
  }
  const end = new DataView(new ArrayBuffer(22));
  end.setUint32(0,0x06054b50,true);
  end.setUint16(8,entries.length,true);
  end.setUint16(10,entries.length,true);
  end.setUint32(12,directoryLength,true);
  end.setUint32(16,offset,true);
  return new Blob([...records,...directory,end.buffer],{type:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'});
}

function sheet(rows, widths) {
  const columns = widths.map((width,i) => `<col min="${i+1}" max="${i+1}" width="${width}" customWidth="1"/>`).join('');
  const body = rows.map((row,r) => `<row r="${r+1}">${row.map((value,c) => {
    const position = String.fromCharCode(65+c) + (r+1);
    return typeof value === 'number' ? `<c r="${position}"><v>${value}</v></c>` :
      `<c r="${position}" t="inlineStr"><is><t xml:space="preserve">${xmlEscape(value)}</t></is></c>`;
  }).join('')}</row>`).join('');
  return `<worksheet xmlns="${spreadsheet}"><cols>${columns}</cols><sheetData>${body}</sheetData></worksheet>`;
}

export function exportPlan(plan) {
  const totals = new Map();
  for (const item of plan) {
    const group = totals.get(item.title) || {count:0,minutes:0};
    group.count += 1;
    group.minutes += item.minutes;
    totals.set(item.title,group);
  }
  const details = [['日期','开始时间','结束时间','课程','时长（分钟）','课程来源','备注'],
    ...plan.map(row => [row.day,row.start,row.end,row.title,row.minutes,row.source,row.note])];
  const summary = [['课程','场次','总时长（分钟）'],...Array.from(totals,([title,row]) => [title,row.count,row.minutes]),
    ['合计',plan.length,plan.reduce((total,row) => total + row.minutes,0)]];
  return zip([
    ['[Content_Types].xml',`<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="${contentType}sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="${contentType}worksheet+xml"/><Override PartName="/xl/worksheets/sheet2.xml" ContentType="${contentType}worksheet+xml"/></Types>`],
    ['_rels/.rels',`<Relationships xmlns="${packageRelationship}"><Relationship Id="rId1" Type="${documentRelationship}/officeDocument" Target="xl/workbook.xml"/></Relationships>`],
    ['xl/workbook.xml',`<workbook xmlns="${spreadsheet}" xmlns:r="${documentRelationship}"><sheets><sheet name="排课明细" sheetId="1" r:id="rId1"/><sheet name="课程统计" sheetId="2" r:id="rId2"/></sheets></workbook>`],
    ['xl/_rels/workbook.xml.rels',`<Relationships xmlns="${packageRelationship}"><Relationship Id="rId1" Type="${documentRelationship}/worksheet" Target="worksheets/sheet1.xml"/><Relationship Id="rId2" Type="${documentRelationship}/worksheet" Target="worksheets/sheet2.xml"/></Relationships>`],
    ['xl/worksheets/sheet1.xml',sheet(details,[14,12,12,52,16,18,36])],
    ['xl/worksheets/sheet2.xml',sheet(summary,[52,12,20])],
  ]);
}
