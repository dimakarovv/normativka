/* Parsers: staff XLSX, OPR XLSX/PDF, SOUT PDF */

function sheetRows(workbook) {
  // merge all sheets into array-of-arrays with sheet name
  const out = [];
  workbook.SheetNames.forEach(name => {
    const ws = workbook.Sheets[name];
    if (!ws) return;
    XLSX.utils.sheet_to_json(ws, { header: 1, defval: '' })
      .forEach(row => out.push({ sheet: name, row }));
  });
  return out;
}

function normStr(s) {
  return String(s || '')
    .replace(/ё/g, 'е').replace(/Ё/g, 'Е')
    .replace(/\s+/g, ' ').trim().toLowerCase();
}

/* ---- staff ---- */
function parseStaffXlsx(data) {
  const wb = XLSX.read(data, { type: 'array' });
  const rows = sheetRows(wb);
  const hdr = rows.findIndex(r => r.row.some(c => normStr(c) === 'номер рм'));
  if (hdr < 0) throw new Error('Не найдена строка заголовков с колонкой «Номер РМ»');
  const header = rows[hdr].row.map(c => normStr(c));
  const idx = {
    rm: header.indexOf('номер рм'),
    dept: header.indexOf('подразделение'),
    pos: header.indexOf('должность'),
    org: header.indexOf('организация')
  };
  if (idx.rm < 0 || idx.pos < 0) throw new Error('В штатном расписании не хватает колонок «Номер РМ» / «Должность»');
  const items = [];
  for (let i = hdr + 1; i < rows.length; i++) {
    const r = rows[i].row;
    if (rows[i].sheet !== rows[hdr].sheet) continue;
    const rm = String(r[idx.rm] || '').trim();
    if (!/^\d+$/.test(rm)) continue;
    items.push({
      rm,
      dept: idx.dept >= 0 ? String(r[idx.dept]).trim() : '',
      position: String(r[idx.pos]).trim(),
      org: idx.org >= 0 ? String(r[idx.org]).trim() : ''
    });
  }
  if (!items.length) throw new Error('Не распознано ни одной строки штатного расписания');
  return { rows: items, org: items[0].org || '' };
}

/* ---- OPR ---- */
function parseOprXlsx(data) {
  const wb = XLSX.read(data, { type: 'array' });
  const cards = [];
  wb.SheetNames.forEach(name => {
    const ws = wb.Sheets[name];
    const rows = XLSX.utils.sheet_to_json(ws, { header: 1, defval: '' });
    const hdr = rows.findIndex(r => r.some(c => normStr(c) === 'номер рм'));
    if (hdr < 0) return;
    const header = rows[hdr].map(c => normStr(c));
    const col = label => header.indexOf(label);
    const c = {
      rm: '', dept: '', position: '', org: '',
      hazards: []
    };
    for (let i = hdr + 1; i < rows.length; i++) {
      const r = rows[i];
      const rm = String(r[col('номер рм')] || '').trim();
      if (!/^\d+$/.test(rm)) continue;
      c.rm = rm;
      if (col('подразделение') >= 0) c.dept = String(r[col('подразделение')]).trim();
      if (col('должность') >= 0) c.position = String(r[col('должность')]).trim();
      if (col('организация') >= 0) c.org = String(r[col('организация')]).trim();
      c.hazards.push({
        danger: col('опасность') >= 0 ? String(r[col('опасность')]).trim() : '',
        event: col('опасное событие') >= 0 ? String(r[col('опасное событие')]).trim() : '',
        siz: col('выдача сиз') >= 0 ? String(r[col('выдача сиз')]).trim() : ''
      });
    }
    if (c.hazards.length) cards.push(c);
  });
  if (!cards.length) throw new Error('Не распознано ни одной карты ОПР (ожидается XLSX с листами по рабочим местам и колонкой «Номер РМ»)');
  return { cards, org: cards[0].org || '' };
}

/* ---- SOUT PDF (browser, pdf.js) ---- */
async function parseSoutPdf(arrayBuffer) {
  pdfjsLib.GlobalWorkerOptions.workerSrc = 'js/lib/pdf.worker.min.js';
  const pdf = await pdfjsLib.getDocument({ data: arrayBuffer }).promise;
  const cards = [];
  for (let p = 1; p <= pdf.numPages; p++) {
    const page = await pdf.getPage(p);
    const tc = await page.getTextContent();
    const text = tc.items.map(i => i.str).join('\n');
    const m = text.match(/Карта СОУТ №\s*(\d+)/);
    if (!m) continue;
    const posM = text.match(/Карта СОУТ №\s*\d+\n([^\n]+)/);
    const card = { rm: m[1], position: posM ? posM[1].trim() : '', factors: [] };
    // factor rows: "Шум   83 дБА   Экв. уровень звука   3.1"
    const lines = text.split('\n');
    for (let li = 0; li < lines.length; li++) {
      const L = lines[li].trim();
      if (/^(строка|фактор|итоговый|основание|комиссия)/i.test(L) || !L) continue;
      const klassM = L.match(/(\d(?:\.\d)?)\s*$/);
      if (!klassM) continue;
      // need factor name at start of line
      const factorM = L.match(/^([А-Яа-я][А-Яа-я\s\-]{2,}?)\s{2,}(\S.*?)\s{2,}(\S.*?)\s{2,}(\d(?:\.\d)?)\s*$/);
      if (factorM) {
        card.factors.push({
          factor: factorM[1].trim(),
          value: factorM[2].trim(),
          indicator: factorM[3].trim(),
          klass: factorM[4].trim()
        });
      }
    }
    cards.push(card);
  }
  if (!cards.length) throw new Error('Не распознано ни одной карты СОУТ. Поддерживается текстовый PDF формы из образца.');
  return { cards, org: '' };
}

/* ---- OPR PDF (experimental, form from templates) ---- */
async function parseOprPdf(arrayBuffer) {
  pdfjsLib.GlobalWorkerOptions.workerSrc = 'js/lib/pdf.worker.min.js';
  const pdf = await pdfjsLib.getDocument({ data: arrayBuffer }).promise;
  const cards = [];
  for (let p = 1; p <= pdf.numPages; p++) {
    const page = await pdf.getPage(p);
    const tc = await page.getTextContent();
    const text = tc.items.map(i => i.str).join(' ');
    if (!/оценки профессиональных рисков/i.test(text)) continue;
    const card = { rm: '', dept: '', position: '', org: '', hazards: [] };
    const deptM = text.match(/подразделения:\s*([^.,]+)/i);
    if (deptM) card.dept = deptM[1].trim();
    const posM = text.match(/наименование профессии \(должности\) работника\s*(.+?)\s*Код ОК/i);
    if (posM) card.position = posM[1].trim();
    if (card.position && !cards.some(c => c.position === card.position)) cards.push(card);
  }
  if (!cards.length) throw new Error('PDF-форма ОПР прочитана частично: опасные события из этой верстки не извлекаются. Рекомендуется XLSX.');
  return { cards, org: '', partial: true };
}
