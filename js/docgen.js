/* DOCX generation: fill templates/Normy.docx structure via JSZip string ops */

function xmlEscape(s) {
  return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function runsXml(text, rPr) {
  const lines = String(text).split('\n');
  let out = '';
  lines.forEach((ln, i) => {
    out += `<w:r>${rPr}<w:t xml:space="preserve">${xmlEscape(ln)}</w:t></w:r>`;
    if (i < lines.length - 1) out += `<w:r>${rPr}<w:br/></w:r>`;
  });
  return out;
}

function initials(fio) {
  const parts = String(fio || '').trim().split(/\s+/).filter(Boolean);
  if (!parts.length) return '';
  return parts[0] + (parts[1] ? ' ' + parts[1][0].toUpperCase() + '.' : '') + (parts[2] ? parts[2][0].toUpperCase() + '.' : '');
}

// "Банат Бєлан Бєланатович" -> "Банат Б.Б."; "Иванов И.И." stays as typed
function fioShort(fio) {
  const s = String(fio || '').trim();
  if (!s) return '';
  return s.includes('.') ? s : initials(s);
}

// split "Генеральный директор Иванов И.И." / "Генеральный директор И.И. Иванов" into position + fio
function splitDirector(s) {
  const tokens = String(s || '').trim().split(/\s+/).filter(Boolean);
  if (tokens.length < 2) return tokens.length ? { position: '', fio: tokens[0] } : null;
  let cut = -1;
  for (let i = tokens.length - 1; i >= 0; i--) {
    if (tokens[i].includes('.')) { cut = i; break; }
  }
  if (cut >= 0) {
    // ФИО стоит в конце: "Фамилия И.О." (cut = len-1) или "И.О. Фамилия" (cut = len-2)
    if (cut >= tokens.length - 2 && cut >= 1) {
      return { position: tokens.slice(0, -2).join(' '), fio: tokens.slice(-2).join(' ') };
    }
    return { position: tokens.slice(0, cut).join(' '), fio: tokens.slice(cut).join(' ') };
  }
  if (tokens.length >= 4) return { position: tokens.slice(0, -3).join(' '), fio: tokens.slice(-3).join(' ') };
  return { position: tokens.slice(0, -1).join(' '), fio: tokens[tokens.length - 1] };
}

const MONTHS_RU = ['января', 'февраля', 'марта', 'апреля', 'мая', 'июня', 'июля', 'августа', 'сентября', 'октября', 'ноября', 'декабря'];
function ruDate(d) {
  d = d || new Date();
  return `«${String(d.getDate()).padStart(2, '0')}» ${MONTHS_RU[d.getMonth()]} ${d.getFullYear()} г.`;
}

async function generateDocx(docRows, meta) {
  meta = meta || {};
  const tpl = await fetch('assets/Normy.docx');
  const tplBuf = await tpl.arrayBuffer();
  const zip = await JSZip.loadAsync(tplBuf);
  let xml = await zip.file('word/document.xml').async('string');

  // find main table: contains 'N п/п'
  const tblRe = /<w:tbl>(?:(?!<\/?w:tbl[ >]).)*?<\/w:tbl>/gs;
  let mainTbl = null, m;
  while ((m = tblRe.exec(xml)) !== null) {
    if (m[0].includes('N п/п')) { mainTbl = m[0]; break; }
  }
  if (!mainTbl) throw new Error('В шаблоне не найдена основная таблица норм');

  const rowRe = /<w:tr[ >](?:(?!<\/w:tr>).)*?<\/w:tr>/gs;
  const tRows = mainTbl.match(rowRe);
  if (!tRows || tRows.length < 2) throw new Error('В таблице шаблона нет строк для заполнения');
  const headerRow = tRows[0];
  const emptyRow = tRows[1];

  // split empty row into cells
  const cellRe = /<w:tc>(?:(?!<\/w:tc>).)*?<\/w:tc>/gs;
  const tplCells = emptyRow.match(cellRe);

  // build one data row
  function makeRow(values) {
    return tplCells.map((cell, i) => {
      const tcPrM = cell.match(/<w:tcPr>(?:(?!<\/w:tcPr>).)*?<\/w:tcPr>/s);
      const tcPr = tcPrM ? tcPrM[0] : '';
      const borders = (tcPrM && tcPrM[0].includes('single')) ? tcPrM[0]
        .replace(/<w:tcBorders>(?:(?!<\/w:tcBorders>).)*?<\/w:tcBorders>/s,
          '<w:tcBorders><w:top w:val="single" w:sz="4" w:space="0" w:color="auto"/><w:left w:val="single" w:sz="4" w:space="0" w:color="auto"/><w:bottom w:val="single" w:sz="4" w:space="0" w:color="auto"/><w:right w:val="single" w:sz="4" w:space="0" w:color="auto"/></w:tcBorders>')
        : '';
      const b = borders || tcPr;
      const rPr = '<w:rPr><w:rFonts w:ascii="Times New Roman" w:hAnsi="Times New Roman"/><w:sz w:val="20"/><w:szCs w:val="20"/></w:rPr>';
      const pPr = '<w:pPr><w:spacing w:after="40" w:line="240" w:lineRule="auto"/></w:pPr>';
      const val = values[i] !== undefined ? values[i] : '';
      return `<w:tc>${b}<w:p>${pPr}${runsXml(val, rPr)}</w:p></w:tc>`;
    }).join('');
  }

  const dataRows = docRows.map(r =>
    `<w:tr>${makeRow([String(r.n), r.profession, r.type, r.name, r.normText, r.basis])}</w:tr>`
  ).join('');

  const headEnd = mainTbl.indexOf(headerRow) + headerRow.length;
  const newTbl = mainTbl.slice(0, headEnd) + dataRows + '</w:tbl>';

  xml = xml.replace(mainTbl, newTbl);

  // ---- title: org goes into the full title text ----
  const orgCleanQ = String(meta.org || '').replace(/[«»]/g, '').trim();
  if (orgCleanQ) {
    xml = xml.replace(/<w:t([^>]*)>НОРМЫ ВЫДАЧИ СИЗ<\/w:t>/,
      `<w:t>Нормы выдачи средств индивидуальной защиты и смывающих средств работникам «${xmlEscape(orgCleanQ)}»</w:t>`);
  }

  // ---- drop "Рекомендуемый образец" line ----
  xml = xml.replace(/<w:p [^>]*>(?:(?!<\/w:p>).)*?Рекомендуемый образец(?:(?!<\/w:p>).)*?<\/w:p>/s, '');

  // ---- header block: approval with director, or template table with org quotes ----
  const dirParts = splitDirector(meta.director);
  const rPrQ = '<w:rPr><w:rFonts w:ascii="Times New Roman" w:hAnsi="Times New Roman"/><w:sz w:val="24"/><w:szCs w:val="24"/></w:rPr>';
  if (dirParts && dirParts.fio) {
    const apprIdx = xml.indexOf('УТВЕРЖДАЮ');
    if (apprIdx >= 0) {
      const tblStart = xml.lastIndexOf('<w:tbl>', apprIdx);
      const tblEnd = xml.indexOf('</w:tbl>', apprIdx) + '</w:tbl>'.length;
      const pRight = `<w:pPr><w:widowControl w:val="0"/><w:autoSpaceDE w:val="0"/><w:autoSpaceDN w:val="0"/><w:adjustRightInd w:val="0"/><w:spacing w:after="0" w:line="240" w:lineRule="auto"/><w:jc w:val="right"/>${rPrQ}</w:pPr>`;
      const orgQ = orgCleanQ ? '«' + orgCleanQ + '»' : '';
      const line2 = [dirParts.position, orgQ].filter(Boolean).join(' ');
      const appr = `<w:p>${pRight}<w:r>${rPrQ}<w:t>УТВЕРЖДАЮ</w:t></w:r></w:p>` +
        (line2 ? `<w:p>${pRight}<w:r>${rPrQ}<w:t xml:space="preserve">${xmlEscape(line2)}</w:t></w:r></w:p>` : '') +
        `<w:p>${pRight}<w:r>${rPrQ}<w:t xml:space="preserve">___________ ${xmlEscape(fioShort(dirParts.fio))}</w:t></w:r></w:p>` +
        `<w:p>${pRight}<w:r>${rPrQ}<w:t xml:space="preserve">${xmlEscape(ruDate(meta.date))}</w:t></w:r></w:p>`;
      xml = xml.slice(0, tblStart) + appr + xml.slice(tblEnd);
    }
  } else {
    const dirIdx = xml.indexOf('Руководитель организации');
    if (dirIdx >= 0) {
      const rowStart = xml.indexOf('<w:tr', dirIdx);
      const rowEnd = xml.indexOf('</w:tr>', rowStart) + '</w:tr>'.length;
      const row = xml.slice(rowStart, rowEnd);
      const cells = row.match(/<w:tc>(?:(?!<\/w:tc>).)*?<\/w:tc>/gs);
      if (cells && cells.length === 4) {
        const prefix = row.slice(0, row.indexOf('<w:tc>'));
        const orgTextQ = orgCleanQ ? '«' + orgCleanQ + '»' : '« »';
        // adaptive widths: col2 grows with the org name, col3 shrinks, date column stays put
        const w2 = Math.max(2188, Math.min(4200, orgTextQ.length * 170 + 300));
        const w3 = 4376 - w2;
        const nilBorders = '<w:tcBorders><w:top w:val="nil"/><w:left w:val="nil"/><w:bottom w:val="nil"/><w:right w:val="nil"/></w:tcBorders>';
        const mkCell = (w, text) =>
          `<w:tc><w:tcPr><w:tcW w:w="${w}" w:type="dxa"/>${nilBorders}</w:tcPr>` +
          `<w:p><w:pPr><w:widowControl w:val="0"/><w:autoSpaceDE w:val="0"/><w:autoSpaceDN w:val="0"/><w:adjustRightInd w:val="0"/><w:spacing w:after="0" w:line="240" w:lineRule="auto"/>${rPrQ}</w:pPr>` +
          `<w:r>${rPrQ}<w:t xml:space="preserve">${xmlEscape(text)}</w:t></w:r></w:p></w:tc>`;
        const newRow = prefix + cells[0] + mkCell(w2, orgTextQ) + mkCell(w3, ' ') + cells[3] + '</w:tr>';
        xml = xml.slice(0, rowStart) + newRow + xml.slice(rowEnd);
        // sync the table grid so LibreOffice honours the widths
        const tblStart = xml.lastIndexOf('<w:tbl>', dirIdx);
        const gridRe = /<w:tblGrid><w:gridCol w:w="\d+"\/><w:gridCol w:w="\d+"\/><w:gridCol w:w="\d+"\/><w:gridCol w:w="\d+"\/><\/w:tblGrid>/;
        const gridNew = `<w:tblGrid><w:gridCol w:w="250"/><w:gridCol w:w="${w2}"/><w:gridCol w:w="${w3}"/><w:gridCol w:w="4374"/></w:tblGrid>`;
        xml = xml.slice(0, tblStart) + xml.slice(tblStart).replace(gridRe, gridNew);
      }
    }
    // ---- approval date (template table mode) ----
    xml = xml.replace(/_{5,}\s*20__\s*г\./, xmlEscape(ruDate(meta.date)));
  }

  // ---- signature: initials into the surname-line cell (row0, above '(фамилия, инициалы)') ----
  const init = initials(meta.name);
  if (init) {
    const sigIdx = xml.indexOf('Ответственное лицо');
    if (sigIdx >= 0) {
      const sigEnd = xml.indexOf('</w:tbl>', sigIdx);
      const sigBlock = xml.slice(sigIdx, sigEnd);
      const cellRe = /<w:tc>((?:(?!<\/w:tc>).)*?)<w:tcW w:w="2375"((?:(?!<\/w:tc>).)*?)<w:t[^>]*>\s*(?:&nbsp;|\u00a0)?\s*<\/w:t>/;
      const newSig = sigBlock.replace(cellRe, (m, a, b) => {
        // center the initials within the surname cell (above its bottom-border line)
        const b2 = b.replace(/<w:pPr>((?:(?!<\/w:pPr>).)*)<\/w:pPr>/, (pm, inner) =>
          /<w:jc w:val=/.test(inner) ? pm : `<w:pPr>${inner.replace(/<w:rPr>/, '<w:jc w:val="center"/><w:rPr>')}</w:pPr>`);
        return `<w:tc>${a}<w:tcW w:w="2375"${b2}<w:t xml:space="preserve">${xmlEscape(init)}</w:t>`;
      });
      xml = xml.slice(0, sigIdx) + newSig + xml.slice(sigEnd);
    }
  }

  // ---- shrink trailing paragraph so it never spills onto a blank page ----
  xml = xml.replace(/<w:p [^>]*?\/>\s*<w:sectPr/, '<w:sectPr');

  zip.file('word/document.xml', xml);
  return zip.generateAsync({ type: 'blob', mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' });
}

function downloadBlob(blob, filename) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 500);
}
