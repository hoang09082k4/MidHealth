const utf8 = new TextEncoder();
const xmlHeader = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>';
const sheets = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main';
const relations = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
const packageRelations = 'http://schemas.openxmlformats.org/package/2006/relationships';

function escapeXml(value) {
  return String(value ?? '').replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '')
    .replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
}

function csvCell(value) {
  let text = String(value ?? '');
  if (typeof value !== 'number' && /^\s*[=+@\-]/.test(text)) text = "'" + text;
  return '"' + text.replaceAll('"', '""') + '"';
}

function crc32(bytes) {
  let crc = -1;
  for (const byte of bytes) {
    crc ^= byte;
    for (let bit = 0; bit < 8; bit++) crc = (crc >>> 1) ^ (0xEDB88320 & -(crc & 1));
  }
  return (crc ^ -1) >>> 0;
}

// A report has one worksheet. A ZIP archive with uncompressed entries keeps
// the workbook readable in Excel without a third-party spreadsheet runtime.
function zipFiles(entries) {
  const files = [];
  const directory = [];
  let offset = 0;
  let directoryLength = 0;
  for (const [path, content] of entries) {
    const name = utf8.encode(path);
    const bytes = utf8.encode(content);
    const checksum = crc32(bytes);
    const local = new DataView(new ArrayBuffer(30));
    local.setUint32(0, 0x04034B50, true);
    local.setUint16(4, 20, true);
    local.setUint16(12, 33, true);
    local.setUint32(14, checksum, true);
    local.setUint32(18, bytes.length, true);
    local.setUint32(22, bytes.length, true);
    local.setUint16(26, name.length, true);
    files.push(local.buffer, name, bytes);
    const index = new DataView(new ArrayBuffer(46));
    index.setUint32(0, 0x02014B50, true);
    index.setUint16(4, 20, true);
    index.setUint16(6, 20, true);
    index.setUint16(14, 33, true);
    index.setUint32(16, checksum, true);
    index.setUint32(20, bytes.length, true);
    index.setUint32(24, bytes.length, true);
    index.setUint16(28, name.length, true);
    index.setUint32(42, offset, true);
    directory.push(index.buffer, name);
    offset += 30 + name.length + bytes.length;
    directoryLength += 46 + name.length;
  }
  const end = new DataView(new ArrayBuffer(22));
  end.setUint32(0, 0x06054B50, true);
  end.setUint16(8, entries.length, true);
  end.setUint16(10, entries.length, true);
  end.setUint32(12, directoryLength, true);
  end.setUint32(16, offset, true);
  return new Blob([...files, ...directory, end.buffer], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
}

export function reportWorkbook(rows) {
  const sheetData = rows.map((row, index) => '<row r="' + (index + 1) + '">' + row.map(value => {
    if (typeof value === 'number' && Number.isFinite(value)) return '<c><v>' + value + '</v></c>';
    return '<c t="inlineStr"><is><t xml:space="preserve">' + escapeXml(value) + '</t></is></c>';
  }).join('') + '</row>').join('');
  return zipFiles([
    ['[Content_Types].xml', xmlHeader + '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">'
      + '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>'
      + '<Default Extension="xml" ContentType="application/xml"/>'
      + '<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>'
      + '<Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/></Types>'],
    ['_rels/.rels', xmlHeader + `<Relationships xmlns="${packageRelations}"><Relationship Id="rId1" Type="${relations}/officeDocument" Target="xl/workbook.xml"/></Relationships>`],
    ['xl/workbook.xml', xmlHeader + `<workbook xmlns="${sheets}" xmlns:r="${relations}"><sheets><sheet name="Báo cáo" sheetId="1" r:id="rId1"/></sheets></workbook>`],
    ['xl/_rels/workbook.xml.rels', xmlHeader + `<Relationships xmlns="${packageRelations}"><Relationship Id="rId1" Type="${relations}/worksheet" Target="worksheets/sheet1.xml"/></Relationships>`],
    ['xl/worksheets/sheet1.xml', xmlHeader + `<worksheet xmlns="${sheets}"><sheetData>${sheetData}</sheetData></worksheet>`],
  ]);
}

export function downloadReport(rows, filename, format) {
  const file = format === 'xlsx' ? reportWorkbook(rows) : new Blob(
    ['\uFEFF', rows.map(row => row.map(csvCell).join(',')).join('\r\n')], { type: 'text/csv;charset=utf-8' },
  );
  const url = URL.createObjectURL(file);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename + '.' + format;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
