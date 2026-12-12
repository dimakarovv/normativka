/* Нормативка.про — SPA: компании, документы, расчеты и история */

const $ = (sel, root) => (root || document).querySelector(sel);
const app = $('#app');
const emptyDocs = () => ({ staff: null, opr: null, sout: null });
const emptyDocMeta = () => ({ staff: null, opr: null, sout: null });
const uid = () => (crypto.randomUUID ? crypto.randomUUID() : Date.now().toString(36) + Math.random().toString(36).slice(2));
const escHtml = value => String(value ?? '').replace(/[&<>'"]/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', "'": '&#39;', '"': '&quot;' }[ch]));

const state = {
  profile: null,
  normbase: null,
  organizations: [],
  activeOrgId: null,
  calcMode: null,
  calculationId: null,
  calculationSaved: false,
  docs: emptyDocs(),       // parsed data активной организации
  docMeta: emptyDocMeta(), // {fileName, count, uploadedAt}
  rows: null,
  choices: {},             // {rowId: {orKey: idx|'all', profession: idx}}
  resultMeta: null,
  filterAttention: false,
  search: '',
  uploading: null,
  uploadError: null,
  converterOnline: false
};

/* ---------- icons ---------- */
const IC = {
  doc: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><path d="M14 2v6h6"/></svg>',
  grid: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M3 21h18M5 21V5l7-3 7 3v16M9 8h.01M15 8h.01M9 12h.01M15 12h.01M10 21v-5h4v5"/></svg>',
  file: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M3 12a9 9 0 1 0 3-6.7L3 8"/><path d="M3 3v5h5M12 7v5l3 2"/></svg>',
  user: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="8" r="4"/><path d="M4 21c0-4 4-6 8-6s8 2 8 6"/></svg>',
  calc: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><rect x="5" y="2" width="14" height="20" rx="2"/><rect x="8" y="5" width="8" height="3" rx=".5"/><path d="M8 12h2M9 11v2M14 12h2M8 15.5h2M8 17.5h2M14 15l2 2M16 15l-2 2"/></svg>'
};

function toast(msg) {
  let t = $('.toast');
  if (!t) { t = document.createElement('div'); t.className = 'toast'; document.body.appendChild(t); }
  t.textContent = msg;
  t.classList.add('show');
  clearTimeout(t._h);
  t._h = setTimeout(() => t.classList.remove('show'), 3200);
}

/* ---------- boot ---------- */
(async function boot() {
  state.normbase = await loadNormbase();
  state.profile = await DB.get('profile');
  if (state.profile && !state.profile.id) {
    state.profile.id = uid();
    await DB.set('profile', state.profile);
  }
  state.organizations = await DB.get('organizations') || [];
  checkConverter();
  await route();
})();

async function checkConverter() {
  try {
    const r = await fetch('http://localhost:8321/health', { signal: AbortSignal.timeout(5000) });
    state.converterOnline = r.ok;
  } catch { state.converterOnline = false; }
}

function activeOrganization() {
  return state.organizations.find(o => o.id === state.activeOrgId) || null;
}

function organizationById(id) {
  return state.organizations.find(o => o.id === id) || null;
}

async function saveOrganizations(org) {
  if (!org) throw new Error('Не указана организация для сохранения');
  state.organizations = await DB.updateOrg(org);
}

function activateOrganization(id, fresh = false) {
  const org = organizationById(id);
  if (!org) return false;
  const changed = state.activeOrgId !== id || state.calcMode !== 'org';
  state.activeOrgId = id;
  state.calcMode = 'org';
  org.docs = org.docs || emptyDocs();
  org.docMeta = org.docMeta || emptyDocMeta();
  state.docs = org.docs;
  state.docMeta = org.docMeta;
  if (changed || fresh) {
    state.rows = null;
    state.choices = {};
    state.resultMeta = { org: org.name, director: org.director || '', name: org.responsible || '' };
    state.calculationId = uid();
    state.calculationSaved = false;
    state.filterAttention = false;
    state.search = '';
  }
  return true;
}

async function activateStandalone(fresh = false) {
  const changed = state.calcMode !== 'standalone';
  state.activeOrgId = null;
  state.calcMode = 'standalone';
  if (changed || fresh) {
    const saved = fresh ? null : await DB.get('standalone');
    state.docs = saved?.docs || emptyDocs();
    state.docMeta = saved?.docMeta || emptyDocMeta();
    state.rows = null;
    state.choices = saved?.draft?.choices || {};
    state.resultMeta = saved?.resultMeta || { org: '', director: '', name: state.profile?.name || '' };
    state.calculationId = uid();
    state.calculationSaved = false;
    state.filterAttention = false;
    state.search = '';
  }
  if (fresh) await DB.del('standalone');
}

async function saveStandalone() {
  if (state.calcMode !== 'standalone') return;
  const enabledFlags = {};
  (state.rows || []).forEach(row => { enabledFlags[row.id] = row.enabled; });
  await DB.set('standalone', {
    docs: state.docs, docMeta: state.docMeta, resultMeta: state.resultMeta,
    draft: { choices: state.choices, enabledFlags, updatedAt: new Date().toISOString() }
  });
}

function calcPath(step) {
  return `#/${step}${state.activeOrgId ? `/${state.activeOrgId}` : ''}`;
}

async function route() {
  if (!state.profile) return renderRegistration();
  const parts = (location.hash.replace(/^#\/?/, '') || 'docs').split('/');
  const view = parts[0];
  if (view === 'companies') return renderCompanies();
  if (view === 'history') return renderHistory();
  if (view === 'profile') return renderProfilePanel();
  if (view === 'org' && parts[1] === 'new') return renderOrganizationForm();
  if (view === 'org' && parts[1]) {
    const id = parts[1];
    if (!organizationById(id)) { location.hash = '#/companies'; return; }
    if (parts[2] === 'edit') return renderOrganizationForm(id);
    return renderOrganization(id);
  }
  if (['docs', 'matrix', 'result'].includes(view)) {
    const id = parts[1];
    if (id) {
      if (!activateOrganization(id)) { location.hash = '#/companies'; return; }
    } else await activateStandalone();
    if (view === 'docs') return renderDocuments();
    if (view === 'matrix') return renderMatrix();
    return renderResult();
  }
  location.hash = '#/docs';
}
window.addEventListener('hashchange', route);

/* ================= REGISTRATION ================= */
function renderRegistration() {
  app.innerHTML = `
  <div class="reg-screen">
    <div class="reg-left"></div>
    <div class="reg-right">
      <form class="reg-form" id="regForm">
        <img class="reg-mobile-cover" src="assets/registration-cover.webp" alt="" aria-hidden="true">
        <h2>Регистрация</h2>
        <div class="field"><label>Название организации *</label><input name="org" required placeholder='ООО «Механика Невы»'></div>
        <div class="field"><label>ФИО специалиста *</label><input name="name" required placeholder="Иванова Анна Сергеевна"></div>
        <div class="field"><label>Должность *</label><input name="title" required placeholder="Специалист по охране труда"></div>
        <button class="btn" type="submit">Начать работу</button>
        <div class="reg-error" id="regErr"></div>
      </form>
    </div>
  </div>`;
  $('#regForm').onsubmit = async e => {
    e.preventDefault();
    const f = new FormData(e.target);
    const profile = {
      org: f.get('org').trim(), name: f.get('name').trim(), title: f.get('title').trim(),
      id: uid(), createdAt: new Date().toISOString()
    };
    if (!profile.org || !profile.name || !profile.title) {
      $('#regErr').textContent = 'Заполните все три поля.';
      return;
    }
    await DB.set('profile', profile);
    state.profile = profile;
    location.hash = '#/docs';
    route();
  };
}

/* ================= WORKSPACE SHELL ================= */
function shell(active, content) {
  const calculationActive = ['docs', 'matrix', 'result'].includes(active);
  const companiesActive = ['companies', 'org'].includes(active) || (calculationActive && state.calcMode === 'org');
  const standaloneActive = calculationActive && state.calcMode === 'standalone';
  return `
  <div class="workspace">
    <nav class="sidebar" aria-label="Основное меню">
      <img class="side-logo" src="assets/logo.svg?v=54" alt="Нормативка">
      <button class="side-btn ${standaloneActive ? 'active' : ''}" id="standaloneCalc" title="Новый расчет без компании" aria-label="Калькулятор">${IC.calc}</button>
      <button class="side-btn ${companiesActive ? 'active' : ''}" data-go="#/companies" title="Компании" aria-label="Компании">${IC.grid}</button>
      <button class="side-btn ${active === 'history' ? 'active' : ''}" data-go="#/history" title="История расчетов" aria-label="История расчетов">${IC.file}</button>
      <div class="side-spacer"></div>
      <button class="side-btn ${active === 'profile' ? 'active' : ''}" data-go="#/profile" title="Профиль" aria-label="Профиль">${IC.user}</button>
    </nav>
    <div class="main">${content}</div>
  </div>`;
}

function bindShell() {
  document.querySelectorAll('[data-go]').forEach(b => b.onclick = () => {
    location.hash = b.dataset.go;
  });
  const standalone = $('#standaloneCalc');
  if (standalone) standalone.onclick = async () => {
    await activateStandalone(true);
    if (location.hash === '#/docs' || !location.hash) renderDocuments();
    else location.hash = '#/docs';
  };
}

function stepsBar(current) {
  const steps = ['Документы', 'Матрица профессий', 'Итоговый документ'];
  const idx = { docs: 0, matrix: 1, result: 2 }[current] ?? 0;
  return `<div class="steps-bar">${steps.map((s, i) =>
    `<span class="step-chip ${i === idx ? 'active' : i < idx ? 'done' : ''}">${i + 1}. ${s}</span>`).join('')}</div>`;
}

/* ================= COMPANIES ================= */
function docTypes() {
  return [
    { key: 'staff', title: 'Штатное расписание', desc: 'Определим, для каких профессий рассчитать нормы выдачи СИЗ.', accept: '.xlsx' },
    { key: 'opr', title: 'Карты ОПР', desc: 'Учтем опасности на каждом рабочем месте и подберем дополнительные СИЗ.', accept: '.xlsx,.pdf' },
    { key: 'sout', title: 'СОУТ', desc: 'Учтем вредные факторы и класс условий труда при подборе СИЗ.', accept: '.pdf' }
  ];
}

function colorMark(org, className = '') {
  return `<span class="org-color ${className}" aria-hidden="true"></span>`;
}

const emptyContact = () => ({ name: '', position: '', phones: [''], emails: [''], socials: [''] });
const contactLabels = { phones: 'Номера телефонов', emails: 'Email', socials: 'Социальные сети' };
const contactPlaceholders = { phones: '+7 (999) 123-45-67', emails: 'name@company.ru', socials: 'Telegram, VK или ссылка' };
const contactInputTypes = { phones: 'tel', emails: 'email', socials: 'text' };
const contactAddLabels = { phones: 'Добавить телефон', emails: 'Добавить email', socials: 'Добавить соцсеть' };

function organizationContact(org) {
  const contact = { ...emptyContact(), ...(org?.contact || {}) };
  for (const key of ['phones', 'emails', 'socials']) {
    contact[key] = Array.isArray(contact[key]) && contact[key].length ? contact[key] : [''];
  }
  return contact;
}

function contactRowHtml(key, value = '') {
  return `<div class="contact-input-row"><input type="${contactInputTypes[key]}" data-contact="${key}" value="${escHtml(value)}" placeholder="${contactPlaceholders[key]}"><button class="contact-remove" type="button" data-contact-remove="${key}" aria-label="Удалить поле" title="Удалить поле">×</button></div>`;
}

function contactGroupHtml(key, values) {
  return `<div class="contact-group" data-contact-group="${key}"><label>${contactLabels[key]}</label><div class="contact-fields">${values.map(value => contactRowHtml(key, value)).join('')}</div><button class="link-btn contact-add" type="button" data-contact-add="${key}">+ ${contactAddLabels[key]}</button></div>`;
}

function contactCopyHtml(value, emptyText = 'Не указано') {
  if (!value) return `<b>${emptyText}</b>`;
  return `<button class="contact-copy" type="button" data-copy="${escHtml(value)}" title="Нажмите, чтобы скопировать"><b>${escHtml(value)}</b><span class="contact-copy-icon" aria-hidden="true">⧉</span></button>`;
}

async function copyContactValue(button) {
  const value = button.dataset.copy || '';
  try {
    if (navigator.clipboard?.writeText) await navigator.clipboard.writeText(value);
    else {
      const textarea = document.createElement('textarea');
      textarea.value = value;
      textarea.style.position = 'fixed';
      textarea.style.opacity = '0';
      document.body.appendChild(textarea);
      textarea.select();
      if (!document.execCommand('copy')) throw new Error('copy failed');
      textarea.remove();
    }
    button.classList.add('copied');
    const icon = $('.contact-copy-icon', button);
    if (icon) icon.textContent = '✓';
    setTimeout(() => {
      button.classList.remove('copied');
      if (icon) icon.textContent = '⧉';
    }, 1400);
    toast('Скопировано: ' + (value.length > 60 ? value.slice(0, 57) + '…' : value));
  } catch { toast('Не удалось скопировать. Выделите текст вручную.'); }
}

function renderCompanies() {
  const orgs = [...state.organizations].sort((a, b) =>
    (a.order ?? Number.MAX_SAFE_INTEGER) - (b.order ?? Number.MAX_SAFE_INTEGER) ||
    String(a.createdAt || '').localeCompare(String(b.createdAt || '')) || a.name.localeCompare(b.name, 'ru'));
  app.innerHTML = shell('companies', `
    <div class="page-head"><div><h1>Компании</h1><div class="subtitle">Организации, документы и расчеты ваших клиентов.${orgs.length > 1 ? ' Перетаскивайте карточки, чтобы менять их местами.' : ''}</div></div>
      <button class="btn" id="addOrg">Добавить организацию</button></div>
    ${orgs.length ? `<div class="org-grid">${orgs.map(org => `
      <div class="org-card ${org.logo ? '' : 'no-logo'}" draggable="true" data-org-id="${escHtml(org.id)}">
        <span class="org-drag-handle" title="Перетащить компанию" aria-hidden="true">⠿</span>
        <button class="org-card-main" data-org="${escHtml(org.id)}" aria-label="Открыть ${escHtml(org.name)}">
          ${org.logo ? `<span class="org-card-logo"><img src="${escHtml(org.logo)}" alt=""></span>` : ''}
          <span class="org-card-name">${escHtml(org.name)}</span>
        </button>
        <button class="btn small org-card-calc" data-org-calc="${escHtml(org.id)}" aria-label="Начать расчет" title="Расчет">${IC.calc}<span class="org-card-calc-text">Расчет</span></button>
      </div>`).join('')}</div>`
      : '<div class="empty-state"><b>У вас пока нет организаций</b><div>Добавьте первого клиента, чтобы сохранить его документы и расчеты.</div></div>'}
  `);
  bindShell();
  $('#addOrg').onclick = () => location.hash = '#/org/new';
  document.querySelectorAll('[data-org]').forEach(b => b.onclick = () => location.hash = `#/org/${b.dataset.org}`);
  document.querySelectorAll('[data-org-calc]').forEach(b => b.onclick = () => {
    const id = b.dataset.orgCalc;
    activateOrganization(id, true);
    location.hash = `#/docs/${id}`;
  });

  const grid = $('.org-grid');
  if (!grid) return;
  let dragged = null;
  grid.querySelectorAll('.org-card').forEach(card => {
    card.addEventListener('dragstart', e => {
      if (e.target.closest('button')) { e.preventDefault(); return; }
      dragged = card;
      card.classList.add('dragging');
      e.dataTransfer.effectAllowed = 'move';
      e.dataTransfer.setData('text/plain', card.dataset.orgId);
    });
    card.addEventListener('dragend', () => {
      card.classList.remove('dragging');
      grid.querySelectorAll('.drag-over').forEach(item => item.classList.remove('drag-over'));
      dragged = null;
    });
    card.addEventListener('dragover', e => {
      if (!dragged || dragged === card) return;
      e.preventDefault();
      e.dataTransfer.dropEffect = 'move';
      grid.querySelectorAll('.drag-over').forEach(item => item.classList.remove('drag-over'));
      card.classList.add('drag-over');
      const rect = card.getBoundingClientRect();
      const after = window.innerWidth <= 900
        ? e.clientY > rect.top + rect.height / 2
        : e.clientX > rect.left + rect.width / 2;
      grid.insertBefore(dragged, after ? card.nextSibling : card);
    });
    card.addEventListener('dragleave', () => card.classList.remove('drag-over'));
    card.addEventListener('drop', async e => {
      e.preventDefault();
      if (!dragged) return;
      const orderedIds = [...grid.querySelectorAll('.org-card')].map(item => item.dataset.orgId);
      try { state.organizations = await DB.reorderOrgs(orderedIds); }
      catch { toast('Не удалось сохранить порядок компаний'); renderCompanies(); }
    });
  });
}

function renderOrganizationForm(id) {
  const existing = id ? organizationById(id) : null;
  if (id && !existing) { location.hash = '#/companies'; return; }
  let logo = existing?.logo || '';
  const org = existing || { name: '', responsible: '', director: '' };
  const contact = organizationContact(org);
  app.innerHTML = shell('org', `
    <button class="link-btn back-link" data-go="${existing ? `#/org/${existing.id}` : '#/companies'}">← ${existing ? 'Карточка организации' : 'К компаниям'}</button>
    <h1>${existing ? 'Редактировать организацию' : 'Добавить организацию'}</h1>
    <div class="subtitle">Реквизиты будут автоматически подставлены в следующие расчеты.</div>
    <form class="org-form" id="orgForm" novalidate>
      <div class="field"><label for="orgName">Наименование организации *</label><input id="orgName" value="${escHtml(org.name)}" placeholder="ООО «Механика Невы»"><div class="reg-error" id="orgNameErr"></div></div>
      <div class="form-grid">
        <div class="field"><label for="orgResponsible">Ответственное лицо</label><input id="orgResponsible" value="${escHtml(org.responsible || '')}" placeholder="Фамилия Имя Отчество"></div>
        <div class="field"><label for="orgDirector">Генеральный директор</label><input id="orgDirector" value="${escHtml(org.director || '')}" placeholder="Фамилия Имя Отчество"></div>
      </div>
      <fieldset class="contact-editor"><legend>Контактная информация</legend>
        <div class="form-grid">
          <div class="field"><label for="contactName">ФИО контактного лица</label><input id="contactName" value="${escHtml(contact.name)}" placeholder="Фамилия Имя Отчество"></div>
          <div class="field"><label for="contactPosition">Должность</label><input id="contactPosition" value="${escHtml(contact.position)}" placeholder="Менеджер по закупкам"></div>
        </div>
        ${contactGroupHtml('phones', contact.phones)}
        ${contactGroupHtml('emails', contact.emails)}
        ${contactGroupHtml('socials', contact.socials)}
      </fieldset>
      <div class="field"><label for="orgLogo">Фото или логотип</label><input id="orgLogo" type="file" accept="image/*">
        <div class="logo-preview" id="orgLogoPreview">${logo ? `<img src="${escHtml(logo)}" alt="Логотип">` : '<span>Изображение не выбрано</span>'}</div>
        ${logo ? '<button class="link-btn" type="button" id="removeOrgLogo">Убрать изображение</button>' : ''}
      </div>
      <div class="form-actions"><button class="btn" type="submit">Сохранить</button><button class="btn ghost" type="button" id="cancelOrg">Отмена</button></div>
    </form>
  `);
  bindShell();
  $('#cancelOrg').onclick = () => location.hash = existing ? `#/org/${existing.id}` : '#/companies';
  $('#orgForm').addEventListener('click', e => {
    const add = e.target.closest('[data-contact-add]');
    if (add) {
      const key = add.dataset.contactAdd;
      const fields = $(`[data-contact-group="${key}"] .contact-fields`);
      fields.insertAdjacentHTML('beforeend', contactRowHtml(key));
      fields.lastElementChild.querySelector('input').focus();
      return;
    }
    const remove = e.target.closest('[data-contact-remove]');
    if (remove) {
      const fields = remove.closest('.contact-fields');
      if (fields.children.length > 1) remove.closest('.contact-input-row').remove();
      else remove.closest('.contact-input-row').querySelector('input').value = '';
    }
  });
  $('#orgLogo').onchange = async e => {
    const file = e.target.files[0];
    if (!file) return;
    if (!file.type.startsWith('image/')) return toast('Выберите файл изображения');
    if (file.size > 2 * 1024 * 1024) return toast('Размер изображения не должен превышать 2 МБ');
    const submit = $('#orgForm button[type="submit"]');
    submit.disabled = true;
    try {
      logo = await new Promise((resolve, reject) => {
        const reader = new FileReader(); reader.onload = () => resolve(reader.result); reader.onerror = reject; reader.readAsDataURL(file);
      });
      $('#orgLogoPreview').innerHTML = `<img src="${escHtml(logo)}" alt="Логотип">`;
    } catch { toast('Не удалось прочитать изображение'); }
    finally { submit.disabled = false; }
  };
  const remove = $('#removeOrgLogo');
  if (remove) remove.onclick = () => {
    logo = '';
    $('#orgLogoPreview').innerHTML = '<span>Изображение не выбрано</span>';
    remove.remove();
  };
  $('#orgForm').onsubmit = async e => {
    e.preventDefault();
    const name = $('#orgName').value.trim();
    if (!name) { $('#orgNameErr').textContent = 'Укажите наименование организации.'; $('#orgName').focus(); return; }
    const now = new Date().toISOString();
    const savedContact = { name: $('#contactName').value.trim(), position: $('#contactPosition').value.trim() };
    for (const key of ['phones', 'emails', 'socials']) {
      savedContact[key] = [...document.querySelectorAll(`[data-contact="${key}"]`)].map(input => input.value.trim()).filter(Boolean);
    }
    const saved = {
      ...(existing || {}), id: existing?.id || uid(), ownerId: state.profile.id,
      name, responsible: $('#orgResponsible').value.trim(), director: $('#orgDirector').value.trim(), contact: savedContact,
      logo, updatedAt: now,
      createdAt: existing?.createdAt || now, docs: existing?.docs || emptyDocs(), docMeta: existing?.docMeta || emptyDocMeta()
    };
    if (existing) state.organizations[state.organizations.findIndex(o => o.id === id)] = saved;
    else state.organizations.push(saved);
    try {
      await saveOrganizations(saved);
      if (state.activeOrgId === saved.id) activateOrganization(saved.id, true);
      location.hash = `#/org/${saved.id}`;
    } catch (err) { toast('Не удалось сохранить организацию: ' + (err.message || err)); }
  };
}

function calcContext(org) {
  if (!org) return '<div class="calc-context"><div><b>Независимый расчет</b></div><span>Без привязки к компании</span></div>';
  return `<div class="calc-context"><button class="link-btn" data-go="#/org/${escHtml(org.id)}">← Карточка организации</button><div>${colorMark(org)}<b>${escHtml(org.name)}</b></div></div>`;
}

async function renderOrganization(id) {
  const org = organizationById(id);
  if (!org) { location.hash = '#/companies'; return; }
  activateOrganization(id);
  const contact = organizationContact(org);
  const hist = (await DB.get('history') || []).filter(h => h.orgId === id).sort((a, b) => new Date(b.date) - new Date(a.date));
  app.innerHTML = shell('org', `
    <button class="link-btn back-link" data-go="#/companies">← Все компании</button>
    <div class="org-hero">
      ${org.logo ? `<img class="org-hero-logo" src="${escHtml(org.logo)}" alt="">` : colorMark(org, 'org-hero-mark')}
      <div><h1>${escHtml(org.name)}</h1><div class="subtitle">Карточка клиента, документы и история расчетов</div></div>
      <div class="org-hero-actions"><button class="btn" id="newCalculation">Новый расчет</button><button class="btn ghost" id="editOrg">Редактировать</button><button class="btn danger" id="deleteOrg">Удалить</button></div>
    </div>
    <div class="org-details">
      <div><span>Ответственное лицо</span><b>${escHtml(org.responsible || 'Не указано')}</b></div>
      <div><span>Генеральный директор</span><b>${escHtml(org.director || 'Не указан')}</b></div>
    </div>
    <section class="org-section"><div class="section-head"><h2>Контактная информация</h2></div>
      <div class="org-contact-view">
        <div><span>ФИО контактного лица</span>${contactCopyHtml(contact.name)}</div>
        <div><span>Должность</span>${contactCopyHtml(contact.position, 'Не указана')}</div>
        ${['phones', 'emails', 'socials'].map(key => {
          const values = contact[key].filter(Boolean);
          return `<div><span>${contactLabels[key]}</span><div class="contact-values">${values.length ? values.map(value => contactCopyHtml(value)).join('') : '<b>Не указаны</b>'}</div></div>`;
        }).join('')}
      </div>
    </section>
    <section class="org-section"><div class="section-head"><h2>Документы</h2><span>Файлы сохраняются в карточке организации</span></div>
      <div class="org-docs">${docTypes().map(t => {
        const meta = org.docMeta?.[t.key];
        return `<div class="org-doc"><div><b>${t.title}</b><span>${meta ? escHtml(meta.fileName) : 'Файл не загружен'}</span>${meta?.uploadedAt ? `<small>Загружен: ${new Date(meta.uploadedAt).toLocaleString('ru-RU')}</small>` : ''}<div class="upload-status ${state.uploadError?.kind === t.key ? 'err-text' : ''}" data-upload-status="${t.key}">${state.uploadError?.kind === t.key ? `Ошибка: ${escHtml(state.uploadError.message)}. Прежний файл сохранен.` : ''}</div></div>
          <button class="btn ghost small" data-org-upload="${t.key}">${meta ? 'Заменить' : 'Загрузить'}</button><input class="hidden-input" type="file" accept="${t.accept}" data-org-file="${t.key}"></div>`;
      }).join('')}</div>
    </section>
    <section class="org-section"><div class="section-head"><h2>Расчеты компании</h2>${hist.length ? '' : '<button class="link-btn" id="emptyNewCalculation">Новый расчет</button>'}</div>
      ${hist.length ? historyListHtml(hist, false) : '<div class="empty-state compact">Расчетов пока нет</div>'}
    </section>
  `);
  bindShell();
  $('#editOrg').onclick = () => location.hash = `#/org/${id}/edit`;
  $('#deleteOrg').onclick = async () => {
    if (!confirm(`Удалить «${org.name}»? Документы и все расчеты этой компании также будут удалены. Действие нельзя отменить.`)) return;
    const button = $('#deleteOrg');
    button.disabled = true;
    try {
      const result = await DB.deleteOrg(id);
      state.organizations = result.organizations;
      if (state.activeOrgId === id) state.activeOrgId = null;
      location.hash = '#/companies';
      toast('Компания удалена');
    } catch (err) {
      button.disabled = false;
      toast('Не удалось удалить компанию: ' + (err.message || err));
    }
  };
  const start = () => { activateOrganization(id, true); location.hash = `#/docs/${id}`; };
  $('#newCalculation').onclick = start;
  const emptyStart = $('#emptyNewCalculation'); if (emptyStart) emptyStart.onclick = start;
  document.querySelectorAll('[data-org-upload]').forEach(b => b.onclick = () => $(`[data-org-file="${b.dataset.orgUpload}"]`).click());
  document.querySelectorAll('[data-org-file]').forEach(inp => inp.onchange = () => {
    const file = inp.files[0]; if (file) handleFile(inp.dataset.orgFile, file, 'org'); inp.value = '';
  });
  document.querySelectorAll('[data-copy]').forEach(button => button.onclick = () => copyContactValue(button));
  bindHistoryActions(hist);
}

/* ================= DOCUMENTS ================= */
function renderDocuments() {
  const org = activeOrganization();
  const tiles = docTypes();
  const ready = allDocsReady();
  app.innerHTML = shell('docs', `
    ${calcContext(org)}
    ${stepsBar('docs')}
    <h1>Документы</h1>
    <div class="tiles">
      ${tiles.map(t => tileHtml(t)).join('')}
    </div>
    <div class="document-actions" style="display:flex;justify-content:space-between;align-items:center;margin-top:22px;gap:10px;flex-wrap:wrap">
      <button class="btn ghost" id="loadDemo">Загрузить демо-комплект (Механика Невы)</button>
      <button class="btn" id="toCalc" ${ready ? '' : 'disabled'}>Перейти к расчету</button>
    </div>
  `);
  bindShell();
  tiles.forEach(bindTile);
  $('#toCalc').onclick = () => { location.hash = calcPath('matrix'); };
  $('#loadDemo').onclick = loadDemo;
}

function tileHtml(t) {
  const meta = state.docMeta[t.key];
  const status = meta ? (meta.error
    ? `<span class="err-text">${escHtml(meta.error)}</span>`
    : `<span class="ok-text">${escHtml(meta.fileName)} — распознано позиций: ${meta.count}</span>`)
    : '<span class="pos-sub">Документ не загружен. Добавьте его для продолжения.</span>';
  const uploadError = state.uploadError?.kind === t.key
    ? `<span class="err-text">Не удалось заменить файл: ${escHtml(state.uploadError.message)}. Прежний файл сохранен.</span>` : '';
  const cls = meta ? (meta.error ? 'err' : 'ok') : '';
  return `
  <div class="tile ${cls}" data-tile="${t.key}">
    <h3>${t.title}</h3>
    <div class="tile-desc">${t.desc}</div>
    <div class="dropzone" data-drop="${t.key}">
      <b>Перетащите файл сюда</b>
      или нажмите для выбора (${t.accept})
    </div>
    <input type="file" class="hidden-input" data-input="${t.key}" accept="${t.accept}">
    <div class="tile-status">${state.uploading === t.key ? '<span>Загрузка и обработка файла…</span>' : ''}${status}${uploadError}</div>
  </div>`;
}

function docSummaryText() {
  const parts = [];
  if (state.docs.staff) parts.push(`профессий: ${state.docs.staff.rows.length}`);
  if (state.docs.opr) parts.push(`карт ОПР: ${state.docs.opr.cards.length}${state.docs.opr.partial ? ' (PDF — частично)' : ''}`);
  if (state.docs.sout) parts.push(`карт СОУТ: ${state.docs.sout.cards.length}`);
  if (!parts.length) return 'Документы еще не загружены.';
  let txt = 'Загружено: ' + parts.join(' · ');
  if (state.docs.staff && state.docs.opr) {
    const rmsStaff = new Set(state.docs.staff.rows.map(r => r.rm));
    const rmsOpr = new Set(state.docs.opr.cards.map(c => c.rm));
    const missing = [...rmsStaff].filter(r => !rmsOpr.has(r));
    if (missing.length) txt += `. Внимание: для рабочих мест ${missing.join(', ')} нет карт ОПР.`;
  }
  return txt;
}

function allDocsReady() {
  return state.docs.staff && state.docs.opr && state.docs.sout &&
    !state.docMeta.staff?.error && !state.docMeta.opr?.error && !state.docMeta.sout?.error;
}

function bindTile(t) {
  const tile = document.querySelector(`[data-tile="${t.key}"]`);
  const dz = tile.querySelector('[data-drop]');
  const inp = tile.querySelector('[data-input]');
  dz.onclick = () => inp.click();
  dz.ondragover = e => { e.preventDefault(); tile.classList.add('dragover'); };
  dz.ondragleave = () => tile.classList.remove('dragover');
  dz.ondrop = e => {
    e.preventDefault(); tile.classList.remove('dragover');
    if (e.dataTransfer.files[0]) handleFile(t.key, e.dataTransfer.files[0]);
  };
  inp.onchange = () => { if (inp.files[0]) handleFile(t.key, inp.files[0]); inp.value = ''; };
}

async function handleFile(kind, file, destination = 'docs') {
  const org = activeOrganization();
  const previousMeta = state.docMeta[kind];
  const previousParsed = state.docs[kind];
  state.uploading = kind;
  state.uploadError = null;
  const uploadStatus = $(`[data-upload-status="${kind}"]`);
  if (uploadStatus) uploadStatus.textContent = 'Загрузка и обработка файла…';
  try {
    const buf = await file.arrayBuffer();
    let parsed;
    const meta = { fileName: file.name, count: 0, error: null, uploadedAt: new Date().toISOString() };
    if (kind === 'staff') {
      parsed = parseStaffXlsx(buf);
      meta.count = parsed.rows.length;
    } else if (kind === 'opr') {
      parsed = file.name.toLowerCase().endsWith('.pdf') ? await parseOprPdf(buf) : parseOprXlsx(buf);
      meta.count = parsed.cards.length;
    } else {
      parsed = await parseSoutPdf(buf);
      meta.count = parsed.cards.length;
    }
    state.docs[kind] = parsed;
    state.docMeta[kind] = meta;
    state.rows = null;
    if (org) {
      org.docs = state.docs;
      org.docMeta = state.docMeta;
      org.updatedAt = new Date().toISOString();
      await saveOrganizations(org);
    } else await saveStandalone();
  } catch (err) {
    state.docs[kind] = previousParsed;
    state.docMeta[kind] = previousMeta;
    state.uploadError = { kind, message: err.message || String(err) };
  }
  state.uploading = null;
  if (destination === 'org') await renderOrganization(org.id);
  else renderDocuments();
}

async function loadDemo() {
  const org = activeOrganization();
  const [staff, opr, sout] = await Promise.all([
    fetch('data/demo-staff.json').then(r => r.json()),
    fetch('data/demo-opr.json').then(r => r.json()),
    fetch('data/demo-sout.json').then(r => r.json())
  ]);
  const uploadedAt = new Date().toISOString();
  state.docs = { staff, opr, sout };
  state.docMeta = {
    staff: { fileName: '01-Staff.xlsx (демо)', count: staff.rows.length, error: null, uploadedAt },
    opr: { fileName: '02-OPR.xlsx (демо)', count: opr.cards.length, error: null, uploadedAt },
    sout: { fileName: '03-SOUT.pdf (демо)', count: sout.cards.length, error: null, uploadedAt }
  };
  state.rows = null;
  if (org) {
    org.docs = state.docs; org.docMeta = state.docMeta;
    await saveOrganizations(org);
  } else await saveStandalone();
  toast('Демо-комплект загружен: 5 профессий');
  renderDocuments();
}

/* ================= MATRIX ================= */
function ensureRows() {
  if (!state.rows) {
    state.rows = calculate(state.docs, state.normbase);
  }
  return state.rows;
}

function renderMatrix() {
  const org = activeOrganization();
  if (!allDocsReady()) { location.hash = calcPath('docs'); return toast('Сначала загрузите все три документа'); }
  ensureRows();
  const rows = state.rows;
  const attentionCount = rows.filter(r => rowNeedsAttention(r, state.choices)).length;

  app.innerHTML = shell('matrix', `
    ${calcContext(org)}
    ${stepsBar('matrix')}
    <h1>Матрица профессий</h1>
    <div class="subtitle">Проверьте сопоставление, разрешите выборы «ИЛИ» и отключите лишние строки. Желтая строка требует решения.</div>
    <div class="matrix-toolbar">
      <input type="search" id="mSearch" placeholder="Поиск по профессии, подразделению, № РМ" value="${state.search}">
      <button class="filter-chip ${state.filterAttention ? 'on' : ''}" id="mFilter">Требуют уточнения (${attentionCount})</button>
      <button class="btn ghost small" id="allOn">Включить все</button>
      <button class="btn ghost small" id="allOff">Выключить все</button>
    </div>
    <div class="matrix-wrap"><table class="matrix">
      <thead><tr>
        <th style="width:44px"></th>
        <th style="width:44px">№</th><th>Профессия</th>
        <th style="width:220px">Присвоенные СИЗ</th>
        <th>Найденные опасности</th>
      </tr></thead>
      <tbody>${rows.map(matrixRowHtml).join('')}</tbody>
    </table></div>
    <div class="matrix-next" style="display:flex;justify-content:flex-end;margin-top:18px">
      <button class="btn" id="toDoc" ${canBuild() ? '' : 'disabled'}>Сформировать документ</button>
    </div>
    <div class="overlay" id="overlay"><aside class="panel" id="panel"></aside></div>
  `);
  bindShell();
  bindMatrix();
}

function matrixRowHtml(r) {
  const need = rowNeedsAttention(r, state.choices);
  const q = normStr(state.search);
  const hay = normStr(`${r.position} ${r.dept} ${r.rm}`);
  if (q && !hay.includes(q)) return '';
  if (state.filterAttention && !need && r.enabled) return '';

  const matchBadge = r.matchStatus === 'notfound'
    ? ' <span class="or-badge" style="background:#c0392b">нет в справочнике</span>' : '';

  const sizCount = r.items.length + r.orGroups.reduce((s, g) => s + g.options.length, 0);

  return `<tr class="mrow ${need ? 'needs' : ''} ${r.enabled ? '' : 'off'}" data-row="${r.id}">
    <td><input type="checkbox" class="rowChk" data-chk="${r.id}" ${r.enabled ? 'checked' : ''}></td>
    <td>${r.id}</td>
    <td><div class="pos-name">${r.position}${matchBadge}</div>
        ${r.matchStatus === 'ambiguous' ? ambiguousHtml(r) : ''}</td>
    <td><button class="siz-btn" data-siz="${r.id}">Посмотреть СИЗ</button>
        <div class="pos-sub">${sizCount} СИЗ</div></td>
    <td>${r.hazards.length ? r.hazards.map(h =>
        `<span class="hazard-pill ${h.state === 'no' ? 'no-siz' : ''}" title="${h.event}">${h.danger} · ${h.state === 'yes' ? 'СИЗ: да' : h.state === 'no' ? 'СИЗ: нет' : h.state === 'resolved' ? 'учтено' : 'не распознано'}</span>`).join('')
        : '<span class="pos-sub">нет данных</span>'}
    </td>
  </tr>`;
}

function ambiguousHtml(r) {
  const sel = state.choices[r.id] && state.choices[r.id].profession;
  return `<div class="or-choose">${r.candidates.map((c, i) =>
    `<label class="${sel === i ? 'picked' : ''}"><input type="radio" name="prof${r.id}" data-profrow="${r.id}" data-prof="${i}" ${sel === i ? 'checked' : ''}> ${c}</label>`).join('')}
  </div>`;
}

function canBuild() {
  const rows = state.rows || [];
  return rows.some(r => r.enabled) &&
    rows.filter(r => r.enabled).every(r => !rowNeedsAttention(r, state.choices));
}

function rerenderMatrixPreservingScroll(panelRowId = null) {
  const main = $('.main');
  const panelBody = $('.panel-body');
  const mainScrollTop = main ? main.scrollTop : 0;
  const panelScrollTop = panelBody ? panelBody.scrollTop : 0;
  renderMatrix();
  const nextMain = $('.main');
  if (nextMain) nextMain.scrollTop = mainScrollTop;
  if (panelRowId !== null) {
    openSizPanel(panelRowId);
    const nextPanelBody = $('.panel-body');
    if (nextPanelBody) nextPanelBody.scrollTop = panelScrollTop;
  }
}

function bindMatrix() {
  const rows = state.rows;
  $('#mSearch').oninput = e => { state.search = e.target.value; refreshTbody(); };
  $('#mFilter').onclick = () => { state.filterAttention = !state.filterAttention; rerenderMatrixPreservingScroll(); };
  $('#allOn').onclick = () => { rows.forEach(r => r.enabled = true); saveRows(); rerenderMatrixPreservingScroll(); };
  $('#allOff').onclick = () => { rows.forEach(r => r.enabled = false); saveRows(); rerenderMatrixPreservingScroll(); };
  document.querySelectorAll('[data-chk]').forEach(c => c.onchange = () => {
    const r = rows.find(x => x.id == c.dataset.chk);
    r.enabled = c.checked; saveRows(); rerenderMatrixPreservingScroll();
  });
  document.querySelectorAll('[data-profrow]').forEach(rad => rad.onchange = () => {
    const rid = +rad.dataset.profrow;
    state.choices[rid] = state.choices[rid] || {};
    state.choices[rid].profession = +rad.dataset.prof;
    saveDraft();
    // apply chosen profession base norms
    const row = rows.find(x => x.id === rid);
    const prof = state.normbase.professions.filter(p =>
      p.names.some(n => { const nn = normStr(n); const t = normStr(row.position); return t.includes(nn) || nn.includes(t); })
    )[+rad.dataset.prof];
    row.matchStatus = 'ok';
    row.items = prof.base.map(b => ({ ...cloneItem(b), from: 'base' }));
    rerenderMatrixPreservingScroll();
  });
  document.querySelectorAll('[data-siz]').forEach(b => b.onclick = () => openSizPanel(+b.dataset.siz));
  $('#toDoc').onclick = () => { location.hash = calcPath('result'); };
}

function refreshTbody() {
  document.querySelector('table.matrix tbody').innerHTML = state.rows.map(matrixRowHtml).join('');
  bindMatrix();
}

async function saveRows() {
  await saveDraft();
}

async function saveDraft() {
  const org = activeOrganization();
  if (!org) return saveStandalone();
  const flags = {};
  (state.rows || []).forEach(r => flags[r.id] = r.enabled);
  org.draft = { choices: state.choices, enabledFlags: flags, updatedAt: new Date().toISOString() };
  await saveOrganizations(org);
}

/* ---- side panel: assigned SIZ ---- */
const BODY_ORDER = ['Голова', 'Органы слуха', 'Одежда', 'Руки', 'Обувь'];
const groupRank = g => { const i = BODY_ORDER.indexOf(g); return i < 0 ? BODY_ORDER.length : i; };

function openSizPanel(rowId) {
  const r = state.rows.find(x => x.id === rowId);
  const groups = {};
  const ensure = g => groups[g] || (groups[g] = { items: [], ors: [] });
  r.items.forEach(it => ensure(it.group).items.push(it));
  r.orGroups.forEach(g => ensure(g.options[0].group).ors.push(g));

  $('#panel').innerHTML = `
    <div class="panel-head">
      <div><h3>${r.position}</h3></div>
      <button class="panel-close" id="pClose">✕</button>
    </div>
    <div class="panel-body">
      ${Object.keys(groups).sort((a, b) => groupRank(a) - groupRank(b)).map(g => `
        <div class="siz-group"><h4>${g}</h4>
          ${groups[g].items.map(it => `
            <div class="siz-item">
              <div class="siz-name">${it.name}</div>
              <div class="siz-meta">${it.properties ? it.properties + ' · ' : ''}${it.norm} ${it.unit}, ${it.period}</div>
              <div class="siz-basis">${it.basis}</div>
            </div>`).join('')}
          ${groups[g].ors.map(g2 => orBlockHtml(r, g2)).join('')}
        </div>`).join('')}
      ${!Object.keys(groups).length ? '<div class="pos-sub">Позиций не найдено.</div>' : ''}
    </div>`;
  $('#overlay').classList.add('open');
  $('#panel').classList.add('open');
  $('#pClose').onclick = closePanel;
  $('#overlay').onclick = closePanel;
  document.querySelectorAll('[data-or]').forEach(inp => inp.onchange = () => {
    const rid = +inp.dataset.row, key = inp.dataset.or;
    state.choices[rid] = state.choices[rid] || {};
    state.choices[rid][key] = inp.value === 'all' ? 'all' : +inp.value;
    saveDraft();
    rerenderMatrixPreservingScroll(rid);
  });
}

function orBlockHtml(r, g) {
  const sel = (state.choices[r.id] || {})[g.key];
  const first = g.options[0];
  return `<div class="siz-item or-item">
    <div class="siz-name">${g.label}</div>
    <div class="siz-meta">${first.properties ? first.properties + ' · ' : ''}${first.norm} ${first.unit}, ${first.period}</div>
    <div class="siz-basis">${first.basis}</div>
    <div class="or-choose">Варианты «или» (событие: ${g.source}):
      ${g.options.map((o, i) =>
        `<label class="${sel === i ? 'picked' : ''}"><input type="radio" name="${g.key}" data-or="${g.key}" data-row="${r.id}" value="${i}" ${sel === i ? 'checked' : ''}> ${o.name}</label>`).join('')}
      <label class="${sel === 'all' ? 'picked' : ''}"><input type="radio" name="${g.key}" data-or="${g.key}" data-row="${r.id}" value="all" ${sel === 'all' ? 'checked' : ''}> Выбрать все</label>
    </div>
  </div>`;
}

function closePanel() {
  $('#overlay').classList.remove('open');
  $('#panel').classList.remove('open');
}

/* ================= RESULT ================= */
function renderResult() {
  const org = activeOrganization();
  if (!allDocsReady()) { location.hash = calcPath('docs'); return; }
  ensureRows();
  if (!canBuild()) { location.hash = calcPath('matrix'); return toast('Сначала разрешите выборы в матрице'); }
  const docRows = buildDocumentRows(state.rows, state.choices);

  state.resultMeta = state.resultMeta || { org: org?.name || '', director: org?.director || '', name: org?.responsible || state.profile?.name || '' };
  app.innerHTML = shell('result', `
    ${calcContext(org)}
    ${stepsBar('result')}
    <div class="doc-actions">
      <button class="btn ghost" id="backMatrix">← Назад</button>
      <div class="field" style="margin:0;flex:1;max-width:340px">
        <input id="fOrg" value="${escHtml(state.resultMeta.org)}" placeholder="Наименование организации">
      </div>
      <div class="field" style="margin:0;flex:1;max-width:340px">
        <input id="fDir" value="${escHtml(state.resultMeta.director || '')}" placeholder="Должность и ФИО руководителя организации">
      </div>
      <div class="field" style="margin:0;flex:1;max-width:340px">
        <input id="fName" value="${escHtml(state.resultMeta.name)}" placeholder="ФИО ответственного">
      </div>
    </div>
    <iframe class="pdf-frame" id="preview"></iframe>
    <div class="result-actions" style="display:flex;justify-content:space-between;align-items:center;margin-top:18px;gap:10px;flex-wrap:wrap">
      <div class="result-downloads" style="display:flex;gap:10px">
        <button class="btn ghost" id="dlWord">Скачать Word</button>
        <button class="btn ghost" id="printBtn">Распечатать</button>
      </div>
      <button class="btn" id="finishBtn">Завершить расчет</button>
    </div>
    <div class="print-area" id="printArea"></div>
  `);
  bindShell();
  $('#backMatrix').onclick = () => location.hash = calcPath('matrix');
  $('#dlWord').onclick = async () => {
    const blob = await generateDocx(docRows, { ...state.resultMeta, date: new Date() });
    downloadBlob(blob, `Нормы выдачи СИЗ — ${state.resultMeta.org || 'документ'}.docx`);
  };
  function printPdfBlob(blob) {
    const url = URL.createObjectURL(blob);
    const f = document.createElement('iframe');
    f.style.position = 'fixed';
    f.style.right = '0'; f.style.bottom = '0';
    f.style.width = '1px'; f.style.height = '1px';
    f.style.border = '0'; f.style.opacity = '0'; f.style.pointerEvents = 'none';
    f.src = url;
    document.body.appendChild(f);
    f.onload = () => {
      setTimeout(() => {
        try { f.contentWindow.focus(); f.contentWindow.print(); } catch { window.print(); }
        setTimeout(() => { f.remove(); URL.revokeObjectURL(url); }, 60000);
      }, 700);
    };
  }
  $('#printBtn').onclick = async () => {
    const btn = $('#printBtn');
    state.resultMeta = { org: $('#fOrg').value.trim(), director: $('#fDir').value.trim(), name: $('#fName').value.trim() };
    if (state.converterOnline) {
      try {
        btn.disabled = true;
        const blob = await generateDocx(docRows, { ...state.resultMeta, date: new Date() });
        const fd = new FormData();
        fd.append('file', blob, 'normy.docx');
        const r = await fetch('http://localhost:8321/convert', { method: 'POST', body: fd });
        if (r.ok) {
          printPdfBlob(await r.blob());
          return;
        }
      } catch {} finally { btn.disabled = false; }
    }
    try {
      if (window.pdfMake && window.NORMY_FONTS && typeof makeNormyPdf === 'function') {
        printPdfBlob(await makeNormyPdf(docRows, previewMeta()));
        return;
      }
    } catch {}
    window.print();
  };
  $('#finishBtn').onclick = finishCalculation;

  // preview: the exact DOCX converted to PDF; fields edits regenerate it
  let previewTimer = null;
  async function refreshPreview() {
    state.resultMeta = { org: $('#fOrg').value.trim(), director: $('#fDir').value.trim(), name: $('#fName').value.trim() };
    const pa = $('#printArea');
    if (pa) pa.innerHTML = previewHtml(docRows, true, previewMeta());
    if (state.converterOnline) {
      try {
        const blob = await generateDocx(docRows, { ...state.resultMeta, date: new Date() });
        const fd = new FormData();
        fd.append('file', blob, 'normy.docx');
        const r = await fetch('http://localhost:8321/convert', { method: 'POST', body: fd });
        if (r.ok) {
          const pdf = await r.blob();
          const frame = $('#preview');
          if (frame.dataset.url) URL.revokeObjectURL(frame.dataset.url);
          const url = URL.createObjectURL(pdf);
          frame.dataset.url = url;
          frame.src = url;
          return;
        }
      } catch {}
    }
    $('#preview').srcdoc = previewHtml(docRows, false, previewMeta());
  }
  function previewMeta() {
    return {
      org: state.resultMeta.org,
      orgPlain: String(state.resultMeta.org || '').replace(/[«»]/g, '').trim(),
      director: state.resultMeta.director || '',
      initials: initials(state.resultMeta.name),
      dateText: ruDate(new Date())
    };
  }
  $('#fOrg').oninput = $('#fDir').oninput = $('#fName').oninput = () => {
    clearTimeout(previewTimer);
    previewTimer = setTimeout(refreshPreview, 500);
  };
  refreshPreview();

  $('#printArea').innerHTML = previewHtml(docRows, true, previewMeta());
}

function previewHtml(docRows, forPrint, meta) {
  meta = meta || {};
  const esc = s => String(s == null ? '' : s);
  const orgQ = meta.orgPlain ? '«' + meta.orgPlain + '»' : '';
  const title = meta.orgPlain
    ? 'Нормы выдачи средств индивидуальной защиты и смывающих средств работникам «' + meta.orgPlain + '»'
    : 'НОРМЫ ВЫДАЧИ СИЗ';
  let appr;
  if (meta.director) {
    const d = splitDirector(meta.director);
    appr = `<div class="appr"><div class="appr-r">УТВЕРЖДАЮ<br>${esc(d.position ? d.position + ' ' : '')}${orgQ}<br>___________ ${esc(fioShort(d.fio))}<br>${esc(meta.dateText || '')}</div></div>`;
  } else {
    appr = `<div class="appr"><table class="appr-t"><tr>
      <td class="ac1"></td>
      <td class="ac2">УТВЕРЖДАЮ<br>Руководитель организации</td>
      <td class="ac3">${orgQ || '«___»'}</td>
      <td class="ac4">${esc(meta.dateText || '«___» ________ 20__ г.')}</td>
    </tr></table></div>`;
  }
  return `<!DOCTYPE html><html><head><meta charset="utf-8"><style>
    @page{size:A4;margin:20mm 15mm 20mm 30mm;}
    html,body{margin:0;padding:0;}
    body{font-family:'Times New Roman','Liberation Serif',serif;font-size:12pt;color:#000;}
    .sheet{width:210mm;min-height:297mm;box-sizing:border-box;padding:20mm 15mm 20mm 30mm;background:#fff;margin:0 auto;}
    .hdr{text-align:right;margin:0 0 4pt 0;line-height:1.15;font-style:italic;}
    .title{text-align:center;font-weight:bold;font-size:18pt;margin:16pt 0 12pt 0;line-height:1.2;}
    .appr{margin:0 0 8pt 0;}
    .appr-r{text-align:right;line-height:1.3;}
    table.appr-t{border-collapse:collapse;margin:0 auto;font-size:12pt;}
    table.appr-t td{padding:0;vertical-align:top;line-height:1.3;}
    table.appr-t .ac1{width:4mm;}
    table.appr-t .ac2{width:38mm;text-align:center;}
    table.appr-t .ac3{width:38mm;text-align:center;}
    table.appr-t .ac4{width:78mm;}
    table.norms{width:160mm;border-collapse:collapse;table-layout:fixed;margin:6pt auto 0 auto;}
    table.norms th,table.norms td{border:1px solid #000;padding:2pt 4pt;vertical-align:top;font-size:12pt;line-height:1.15;overflow-wrap:break-word;}
    table.norms th{text-align:center;font-weight:normal;}
    col.c-n{width:9.5mm;} col.c-prof{width:30mm;} col.c-type{width:23mm;} col.c-name{width:38mm;} col.c-norm{width:27mm;} col.c-basis{width:32.5mm;}
    table.sig{border-collapse:collapse;margin:26pt auto 0 auto;font-size:12pt;width:160mm;table-layout:fixed;}
    table.sig td{padding:0;line-height:1.2;}
    tr.sig-r0 td{vertical-align:bottom;height:14pt;}
    td.sig-lab{width:auto;text-align:left;}
    td.sig-box1{width:26mm;border-bottom:1px solid #000;}
    td.sig-gap{width:4.5mm;border:none !important;}
    td.sig-box2{width:42mm;border-bottom:1px solid #000;}
    div.sig-init{text-align:center;}
    div.sig-cap{text-align:center;font-size:12pt;padding-top:2pt;}
    @media print{.sheet{padding:0 !important;width:auto !important;min-height:auto !important;box-shadow:none !important;margin:0 !important;}}
    </style></head><body>
    <div class="sheet">
    <p class="hdr">Приложение N 1<br>к Правилам обеспечения<br>работников средствами<br>индивидуальной защиты<br>и смывающими средствами,<br>утвержденным приказом<br>Минтруда России<br>от 29 октября 2021 г. N 766н</p>
    <p class="title">${esc(title)}</p>
    ${appr}
    <table class="norms">
      <colgroup><col class="c-n"><col class="c-prof"><col class="c-type"><col class="c-name"><col class="c-norm"><col class="c-basis"></colgroup>
      <thead><tr>
      <th>N п/п</th><th>Наименование профессии (должности)</th><th>Тип СИЗ</th>
      <th>Наименование СИЗ (с указанием конкретных данных о конструкции, классе защиты, категориях эффективности и/или эксплуатационных уровнях)</th>
      <th>Нормы выдачи с указанием периодичности выдачи, количества на период, единицы измерения (штуки, пары, комплекты, г, мл.)</th>
      <th>Основание выдачи СИЗ (пункты Единых типовых норм, правил по охране труда и иных документов)</th>
    </tr></thead><tbody>
    ${docRows.map(r => `<tr><td style="text-align:center">${esc(r.n)}</td><td>${esc(r.profession)}</td><td>${esc(r.type)}</td><td>${esc(r.name)}</td><td>${esc(r.normText)}</td><td>${esc(r.basis)}</td></tr>`).join('')}
    </tbody></table>
    <table class="sig">
      <tr class="sig-r0">
      <td class="sig-lab">Ответственное лицо</td>
      <td class="sig-box1"></td>
      <td class="sig-gap"></td>
      <td class="sig-box2"><div class="sig-init">${esc(meta.initials || '')}</div></td>
      <td class="sig-gap"></td>
      </tr>
      <tr>
      <td></td>
      <td><div class="sig-cap">(подпись)</div></td>
      <td></td>
      <td><div class="sig-cap">(фамилия, инициалы)</div></td>
      <td></td>
      </tr>
    </table>
    </div>
  </body></html>`;
}

async function finishCalculation() {
  if (state.calculationSaved) {
    location.hash = '#/companies';
    return;
  }
  const button = $('#finishBtn');
  if (button) button.disabled = true;
  try {
    const org = activeOrganization();
    const now = new Date();
    const calculationId = state.calculationId || (state.calculationId = uid());
    const docRows = buildDocumentRows(state.rows, state.choices);
    const meta = { ...(state.resultMeta || {}), date: now };
    const docxBlob = await generateDocx(docRows, meta);
    const pdfMeta = {
      org: state.resultMeta?.org || org?.name || '',
      orgPlain: String(state.resultMeta?.org || org?.name || '').replace(/[«»]/g, '').trim(),
      director: state.resultMeta?.director || '', initials: initials(state.resultMeta?.name || ''), dateText: ruDate(now)
    };
    const pdfBlob = await makeNormyPdf(docRows, pdfMeta);
    const [docxBuffer, pdfBuffer] = await Promise.all([docxBlob.arrayBuffer(), pdfBlob.arrayBuffer()]);
    await DB.addHistory({
      id: calculationId, ownerId: state.profile.id, orgId: org?.id || null,
      org: state.resultMeta?.org || org?.name || 'Компания не указана',
      title: `Нормы выдачи СИЗ — ${state.resultMeta?.org || org?.name || 'документ'}`,
      date: now.toISOString(), professions: state.rows.filter(r => r.enabled).length,
      rows: docRows.length, docx: Array.from(new Uint8Array(docxBuffer)),
      pdf: Array.from(new Uint8Array(pdfBuffer)), docRows, resultMeta: state.resultMeta,
      sourceDocuments: JSON.parse(JSON.stringify(state.docMeta))
    });
    state.calculationSaved = true;
    toast('Расчет сохранен в истории');
    location.hash = '#/companies';
  } catch (err) {
    toast('Не удалось сохранить расчет: ' + (err.message || err) + '. Повторите попытку.');
    if (button) button.disabled = false;
  }
}

/* ================= HISTORY ================= */
function historyListHtml(hist, showCompany) {
  return `<div class="history-list">${hist.map((h, i) => {
    const company = h.orgId ? h.org : 'Компания не указана';
    const title = h.title || `Нормы выдачи СИЗ — ${h.org || 'документ'}`;
    return `<div class="history-item">
      <div><b>${escHtml(title)}</b>
        <div class="h-date">${showCompany ? `${escHtml(company)} · ` : ''}${new Date(h.date).toLocaleString('ru-RU')} · профессий: ${h.professions} · позиций СИЗ: ${h.rows}</div></div>
      <div class="history-actions"><button class="btn ghost small" data-hopen="${i}">Открыть</button><button class="btn ghost small" data-hword="${i}">Скачать</button></div>
    </div>`;
  }).join('')}</div>`;
}

function bindHistoryActions(hist) {
  document.querySelectorAll('[data-hword]').forEach(b => b.onclick = () => {
    const h = hist[+b.dataset.hword];
    const blob = new Blob([new Uint8Array(h.docx)], { type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' });
    downloadBlob(blob, `Нормы выдачи СИЗ — ${h.org || 'документ'}.docx`);
  });
  document.querySelectorAll('[data-hopen]').forEach(b => b.onclick = () => {
    const h = hist[+b.dataset.hopen];
    if (h.pdf) {
      const url = URL.createObjectURL(new Blob([new Uint8Array(h.pdf)], { type: 'application/pdf' }));
      window.open(url, '_blank', 'noopener');
      setTimeout(() => URL.revokeObjectURL(url), 60000);
    } else {
      const blob = new Blob([new Uint8Array(h.docx)], { type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' });
      downloadBlob(blob, `Нормы выдачи СИЗ — ${h.org || 'документ'}.docx`);
    }
  });
}

async function renderHistory() {
  const hist = (await DB.get('history') || []).sort((a, b) => new Date(b.date) - new Date(a.date));
  app.innerHTML = shell('history', `
    <h1>История расчетов</h1>
    <div class="subtitle">Все завершенные расчеты. Документы сохраняют реквизиты на момент формирования.</div>
    ${hist.length ? historyListHtml(hist, true) : '<div class="empty-state">Расчетов пока нет</div>'}
  `);
  bindShell();
  bindHistoryActions(hist);
}

/* ================= PROFILE PANEL ================= */
async function renderProfilePanel() {
  const p = state.profile;
  app.innerHTML = shell('profile', `
    <h1>Профиль</h1>
    <div class="subtitle">Реквизиты специалиста и локальные данные приложения.</div>
    <div class="tile" style="max-width:520px;border-style:solid">
      <div class="field"><label for="pOrg">Название организации специалиста</label><input id="pOrg" value="${escHtml(p.org)}"></div>
      <div class="field"><label for="pName">ФИО</label><input id="pName" value="${escHtml(p.name)}"></div>
      <div class="field"><label for="pTitle">Должность</label><input id="pTitle" value="${escHtml(p.title)}"></div>
      <div class="profile-actions"><button class="btn" id="pSave">Сохранить</button><button class="btn profile-logout" id="pLogout">Выйти</button></div>
    </div>
  `);
  bindShell();
  $('#pSave').onclick = async () => {
    state.profile = { ...p, org: $('#pOrg').value.trim(), name: $('#pName').value.trim(), title: $('#pTitle').value.trim() };
    await DB.set('profile', state.profile);
    toast('Профиль сохранен');
  };
  $('#pLogout').onclick = async () => {
    await DB.del('profile');
    state.profile = null;
    state.activeOrgId = null;
    state.calcMode = null;
    location.hash = '';
    location.reload();
  };
}
