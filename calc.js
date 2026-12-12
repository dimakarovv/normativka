/* Calculation engine: staff + OPR + SOUT + normbase -> matrix rows */

async function loadNormbase() {
  const r = await fetch('data/normbase.json');
  if (!r.ok) throw new Error('Не удалось загрузить нормативный справочник data/normbase.json');
  return r.json();
}

function findProfession(normbase, position) {
  const target = normStr(position);
  let exact = normbase.professions.find(p => p.names.some(n => normStr(n) === target));
  if (exact) return { prof: exact, ambiguous: false };
  const partial = normbase.professions.filter(p =>
    p.names.some(n => {
      const nn = normStr(n);
      return target.includes(nn) || nn.includes(target);
    }));
  if (partial.length > 1) return { candidates: partial, ambiguous: true };
  if (partial.length === 1) return { prof: partial[0], ambiguous: false };
  return null;
}

function findHazardRule(normbase, eventText) {
  const t = normStr(eventText);
  return normbase.hazards.filter(h =>
    h.match === 'all'
      ? h.keywords.every(k => t.includes(normStr(k)))
      : h.keywords.some(k => t.includes(normStr(k))));
}

function cloneItem(it) {
  return {
    app: it.app, point: it.point, group: it.group, type: it.type,
    name: it.name, properties: it.properties || '',
    norm: it.norm, unit: it.unit, period: it.period,
    basis: `Приказ Минтруда России № 767н, прил. ${it.app}, п. ${it.point}`,
    alternatives: it.alternatives ? it.alternatives.map(a => ({ ...a })) : null,
    from: it.from || 'base'
  };
}

function itemKey(it) {
  return [normStr(it.name), normStr(it.properties), it.norm, it.unit, normStr(it.period)].join('|');
}

/* Build matrix rows. Returns rows with items merged (dups removed, basis joined). */
function calculate(state, normbase) {
  const oprByRm = {};
  (state.opr && state.opr.cards || []).forEach(c => { oprByRm[c.rm] = c; });
  const soutByRm = {};
  (state.sout && state.sout.cards || []).forEach(c => { soutByRm[c.rm] = c; });

  const rows = (state.staff.rows || []).map((st, i) => {
    const row = {
      id: i + 1,
      rm: st.rm, dept: st.dept, position: st.position, org: st.org,
      enabled: true,
      items: [],           // resolved siz items (dups merged)
      orGroups: [],        // groups requiring a choice: {id, label, options:[...]}
      hazards: [],         // display info
      needChoice: false,
      unmatched: false,
      matchStatus: 'ok'
    };

    // 1. base norms from app.1
    const match = findProfession(normbase, st.position);
    if (match && match.ambiguous) {
      row.matchStatus = 'ambiguous';
      row.candidates = match.candidates.map(c => c.names[0]);
      row.needChoice = true;
    } else if (match && match.prof) {
      match.prof.base.forEach(b => row.items.push({ ...cloneItem(b), from: 'base' }));
    } else {
      row.matchStatus = 'notfound';
    }

    // 2. hazards from OPR
    const card = oprByRm[st.rm];
    if (card) {
      card.hazards.forEach(h => {
        const sizFlag = normStr(h.siz);
        const entry = {
          danger: h.danger, event: h.event, siz: h.siz,
          state: sizFlag === 'да' ? 'yes' : (sizFlag === 'нет' ? 'no' : 'unknown')
        };
        if (entry.state === 'yes') {
          const rules = findHazardRule(normbase, h.event);
          if (rules.length) {
            entry.state = 'resolved';
            rules.forEach(rule => {
              rule.items.forEach((it, ri) => {
                const cloned = cloneItem(it);
                cloned.from = 'hazard';
                if (cloned.alternatives) {
                  const opts = cloned.alternatives.map(a => ({
                    ...cloned, name: a.name, properties: a.properties, norm: a.norm, unit: a.unit, period: a.period
                  }));
                  row.orGroups.push({
                    key: `or-${row.id}-${row.orGroups.length}`,
                    source: h.event,
                    label: it.name,
                    options: opts,
                    selected: null // index or 'all'
                  });
                  row.needChoice = true;
                } else {
                  row.items.push(cloned);
                }
              });
            });
          } else {
            entry.state = 'unknown'; // no matching event in handbook
          }
        }
        row.hazards.push(entry);
      });
    } else {
      row.noOpr = true;
    }

    // 3. SOUT factors info
    const sout = soutByRm[st.rm];
    row.sout = sout ? sout.factors : [];

    // 4. merge exact duplicates, keep all basis refs
    const merged = {};
    const order = [];
    row.items.forEach(it => {
      const k = itemKey(it);
      if (merged[k]) {
        if (!merged[k].basis.includes(it.basis)) merged[k].basis += '; ' + it.basis;
      } else {
        merged[k] = it;
        order.push(k);
      }
    });
    row.items = order.map(k => merged[k]);

    return row;
  });

  return rows;
}

/* Rows with resolved OR-selections applied -> flat list of issued items per row */
function rowFinalItems(row, choices) {
  // choices: {rowId: {orKey: index|'all'}}
  let items = row.items.slice();
  const ch = (choices && choices[row.id]) || {};
  row.orGroups.forEach(g => {
    const sel = ch[g.key];
    if (sel === 'all') {
      g.options.forEach(o => items.push({ ...o, alternatives: null }));
    } else if (sel !== null && sel !== undefined) {
      items.push({ ...g.options[sel], alternatives: null });
    }
  });
  // re-merge dups after OR resolution
  const merged = {}; const order = [];
  items.forEach(it => {
    const k = itemKey(it);
    if (merged[k]) {
      if (!merged[k].basis.includes(it.basis)) merged[k].basis += '; ' + it.basis;
    } else { merged[k] = it; order.push(k); }
  });
  return order.map(k => merged[k]);
}

function rowNeedsAttention(row, choices) {
  if (!row.enabled) return false;
  if (row.matchStatus === 'ambiguous' && !(choices && choices[row.id] && choices[row.id].profession)) return true;
  if (row.orGroups.some(g => {
    const ch = (choices && choices[row.id]) || {};
    return ch[g.key] === undefined || ch[g.key] === null;
  })) return true;
  return false;
}

/* Final document rows */
function buildDocumentRows(rows, choices) {
  const out = [];
  let n = 0;
  rows.filter(r => r.enabled).forEach(r => {
    rowFinalItems(r, choices).forEach(it => {
      n++;
      out.push({
        n,
        profession: r.position,
        type: it.type,
        name: it.name,
        normText: `${it.norm} ${it.unit}, ${it.period}`,
        basis: it.basis
      });
    });
  });
  return out;
}
