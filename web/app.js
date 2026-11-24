(function () {
  'use strict';

  // ===== Utilities =====
  const $ = (sel) => document.querySelector(sel);
  const $$ = (sel) => Array.from(document.querySelectorAll(sel));

  function debounce(fn, ms) {
    let t;
    return function (...args) {
      clearTimeout(t);
      t = setTimeout(() => fn.apply(this, args), ms);
    };
  }

  function escapeHtml(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({
      '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
    }[c]));
  }

  function formatDate(ts) {
    if (!ts) return '';
    const d = new Date(ts);
    const now = new Date();
    if (d.toDateString() === now.toDateString()) {
      return d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
    }
    const sameYear = d.getFullYear() === now.getFullYear();
    return d.toLocaleDateString([], sameYear ? { month: 'short', day: 'numeric' }
      : { year: 'numeric', month: 'short', day: 'numeric' });
  }

  function toast(msg, type) {
    const el = document.createElement('div');
    el.className = 'toast ' + (type || '');
    el.textContent = msg;
    $('#toasts').appendChild(el);
    setTimeout(() => el.remove(), 2600);
  }

  // ===== State =====
  const state = {
    allNotes: [],
    notes: [],
    currentId: null,
    filter: 'all',
    query: '',
    tag: null,
    view: 'split',
    settings: { theme: 'dark', accent: 'indigo', defaultView: 'split', autosaveDelay: 800 },
    username: '',
    saveTimer: null,
    dirty: false,
  };

  const $gate = $('#gate');
  const $app = $('#app');
  const $share = $('#share-view');

  // ===== API =====
  async function api(path, opts) {
    const res = await fetch('/api' + path, Object.assign({
      headers: { 'Content-Type': 'application/json' },
    }, opts || {}));
    if (res.status === 401) {
      const err = new Error('unauthorized');
      err.unauthorized = true;
      throw err;
    }
    let data = {};
    try { data = await res.json(); } catch (e) { /* no body */ }
    if (!res.ok) {
      const err = new Error(data.error || ('Request failed (' + res.status + ')'));
      err.status = res.status;
      throw err;
    }
    return data;
  }

  const apiGet = (p) => api(p);
  const apiPost = (p, body) => api(p, { method: 'POST', body: JSON.stringify(body || {}) });
  const apiPut = (p, body) => api(p, { method: 'PUT', body: JSON.stringify(body) });
  const apiPatch = (p, body) => api(p, { method: 'PATCH', body: JSON.stringify(body) });
  const apiDelete = (p) => api(p, { method: 'DELETE' });

  function handleError(e) {
    if (e && e.unauthorized) { showLogin(); return; }
    toast(e && e.message ? e.message : 'Something went wrong', 'error');
  }

  // ===== Boot / auth =====
  async function boot() {
    const m = location.pathname.match(/^\/share\/([A-Za-z0-9_-]+)\/?$/);
    if (m) { showShare(m[1]); return; }

    $share.classList.add('hidden');
    try {
      const status = await apiGet('/status');
      if (status.configured) {
        try {
          await initApp();
        } catch (e) {
          showLogin();
        }
      } else {
        showSetup();
      }
    } catch (e) {
      showLogin();
    }
  }

  function showLogin() {
    $gate.classList.remove('hidden');
    $app.classList.add('hidden');
    $share.classList.add('hidden');
    $('#setup-form').classList.add('hidden');
    $('#login-form').classList.remove('hidden');
    $('#gate-error').classList.add('hidden');
    setTimeout(() => { const el = $('#li-user'); if (el) el.focus(); }, 50);
  }

  function showSetup() {
    $gate.classList.remove('hidden');
    $app.classList.add('hidden');
    $share.classList.add('hidden');
    $('#login-form').classList.add('hidden');
    $('#setup-form').classList.remove('hidden');
    $('#gate-error').classList.add('hidden');
    setTimeout(() => { const el = $('#su-user'); if (el) el.focus(); }, 50);
  }

  function showGateError(msg) {
    const el = $('#gate-error');
    el.textContent = msg || 'Something went wrong';
    el.classList.remove('hidden');
  }

  function applyTheme(theme) {
    state.settings.theme = theme;
    document.documentElement.setAttribute('data-theme', theme === 'light' ? 'light' : 'dark');
  }

  function applyAccent(accent) {
    state.settings.accent = accent || 'indigo';
    document.documentElement.setAttribute('data-accent', state.settings.accent);
  }

  function setView(v) {
    state.view = v;
    $('#editor-body').setAttribute('data-view', v);
    $$('.tab').forEach((t) => t.classList.toggle('active', t.dataset.view === v));
  }

  async function initApp() {
    const me = await apiGet('/me');
    state.username = me.username || '';
    state.settings = Object.assign(state.settings, me.settings || {});
    applyTheme(state.settings.theme);
    applyAccent(state.settings.accent);
    state.view = state.settings.defaultView || 'split';
    $gate.classList.add('hidden');
    $share.classList.add('hidden');
    $app.classList.remove('hidden');
    setView(state.view);
    $('#list-title').textContent = 'All notes';
    $$('.nav-item').forEach((b) => b.classList.toggle('active', b.dataset.filter === 'all'));
    await loadNotes();
  }

  // ===== Notes: load / filter / render =====
  async function loadNotes() {
    state.allNotes = await apiGet('/notes');
    applyFilter();
  }

  function visibleNotes() {
    const f = state.filter;
    let list = state.allNotes.filter((n) => {
      if (f === 'pinned' && !n.pinned) return false;
      if (f === 'archived' && !n.archived) return false;
      if (f !== 'archived' && n.archived) return false;
      return true;
    });
    if (state.tag) {
      const tag = state.tag.toLowerCase();
      list = list.filter((n) => (n.tags || []).some((t) => t.toLowerCase() === tag));
    }
    if (state.query) {
      const q = state.query.toLowerCase();
      list = list.filter((n) =>
        ((n.title || '') + '\n' + (n.content || '') + '\n' + (n.tags || []).join(' ')).toLowerCase().includes(q));
    }
    list.sort((a, b) => (b.pinned - a.pinned) || (b.updatedAt - a.updatedAt));
    return list;
  }

  function applyFilter() {
    state.notes = visibleNotes();
    renderList();
    renderTags();
    updateCounts();
  }

  function renderList() {
    const listEl = $('#note-list');
    listEl.innerHTML = '';
    const notes = state.notes;
    $('#list-empty').classList.toggle('hidden', notes.length > 0);
    $('#list-count').textContent = notes.length ? (notes.length + ' note' + (notes.length > 1 ? 's' : '')) : '';
    notes.forEach((n) => {
      const el = document.createElement('div');
      el.className = 'note-item' + (n.id === state.currentId ? ' active' : '');
      el.dataset.id = n.id;
      const snippet = (n.content || '').replace(/\s+/g, ' ').slice(0, 120);
      const tags = (n.tags || []).slice(0, 3).map((t) => '<span class="ni-tag">' + escapeHtml(t) + '</span>').join('');
      el.innerHTML =
        '<div class="ni-top"><span class="ni-title">' + escapeHtml(n.title || 'Untitled') + '</span>' +
        (n.pinned ? '<span class="ni-pin">📌</span>' : '') + '</div>' +
        '<div class="ni-snippet">' + escapeHtml(snippet) + '</div>' +
        '<div class="ni-meta">' + tags + '<span class="ni-date">' + formatDate(n.updatedAt) + '</span></div>';
      el.addEventListener('click', () => openNote(n.id));
      listEl.appendChild(el);
    });
  }

  function renderTags() {
    const counts = {};
    state.allNotes.forEach((n) => (n.tags || []).forEach((t) => {
      const k = t.toLowerCase();
      counts[k] = (counts[k] || 0) + 1;
    }));
    const listEl = $('#tag-list');
    listEl.innerHTML = '';
    const keys = Object.keys(counts).sort();
    if (keys.length === 0) {
      listEl.innerHTML = '<div class="sidebar-heading" style="text-transform:none;letter-spacing:0">No tags yet</div>';
      return;
    }
    keys.forEach((k) => {
      const el = document.createElement('button');
      el.className = 'tag-item' + (state.tag === k ? ' active' : '');
      el.innerHTML = '<span class="tag-dot">#</span><span>' + escapeHtml(k) + '</span><span class="count">' + counts[k] + '</span>';
      el.addEventListener('click', () => {
        state.tag = (state.tag === k ? null : k);
        applyFilter();
      });
      listEl.appendChild(el);
    });
  }

  function updateCounts() {
    const all = state.allNotes;
    $('#count-all').textContent = all.filter((n) => !n.archived).length;
    $('#count-pinned').textContent = all.filter((n) => n.pinned && !n.archived).length;
    $('#count-archived').textContent = all.filter((n) => n.archived).length;
  }

  // ===== Editor =====
  function currentNote() {
    return state.allNotes.find((n) => n.id === state.currentId) || null;
  }

  function parseTags(str) {
    return (str || '').split(',').map((t) => t.trim()).filter(Boolean);
  }

  function openNote(id) {
    flushSave();
    state.currentId = id;
    const n = currentNote();
    if (!n) { closeEditor(); return; }
    showEditor(n);
    renderList();
  }

  function closeEditor() {
    state.currentId = null;
    $('#editor-empty').classList.remove('hidden');
    $('#editor').classList.add('hidden');
    $app.classList.remove('editor-open');
  }

  function showEditor(n) {
    $('#editor-empty').classList.add('hidden');
    $('#editor').classList.remove('hidden');
    $('#title-input').value = n.title || '';
    $('#content-input').value = n.content || '';
    $('#tags-input').value = (n.tags || []).join(', ');
    updateToolbar();
    updatePreview();
    updateWordCount();
    setSaveStatus('saved');
    if (window.innerWidth <= 860) $app.classList.add('editor-open');
  }

  function updateToolbar() {
    const n = currentNote();
    if (!n) return;
    $('#btn-pin').classList.toggle('active', !!n.pinned);
    $('#btn-archive').classList.toggle('active', !!n.archived);
    $('#btn-publish').classList.toggle('active', !!n.published);
  }

  async function newNote() {
    flushSave();
    state.currentId = null;
    try {
      const n = await apiPost('/notes', { title: '', content: '', tags: [] });
      state.allNotes.push(n);
      state.filter = 'all';
      state.query = '';
      state.tag = null;
      $('#search-input').value = '';
      $$('.nav-item').forEach((b) => b.classList.toggle('active', b.dataset.filter === 'all'));
      $('#list-title').textContent = 'All notes';
      applyFilter();
      state.currentId = n.id;
      showEditor(n);
      renderList();
      setTimeout(() => { const el = $('#title-input'); if (el) el.focus(); }, 50);
    } catch (e) { handleError(e); }
  }

  function onEdit() {
    const n = currentNote();
    if (!n) return;
    n.title = $('#title-input').value;
    n.content = $('#content-input').value;
    n.tags = parseTags($('#tags-input').value);
    n.updatedAt = Date.now();
    state.dirty = true;
    setSaveStatus('saving');
    scheduleSave();
    updatePreview();
    updateWordCount();
    scheduleListRefresh();
  }

  const scheduleListRefresh = debounce(() => renderList(), 350);

  function scheduleSave() {
    clearTimeout(state.saveTimer);
    state.saveTimer = setTimeout(() => saveNow(), state.settings.autosaveDelay || 800);
  }

  function flushSave() {
    if (state.dirty && state.currentId) saveNow();
  }

  async function saveNow() {
    clearTimeout(state.saveTimer);
    const n = currentNote();
    if (!n || !state.dirty) return;
    const snapshot = Object.assign({}, n, { tags: (n.tags || []).slice() });
    try {
      const saved = await apiPut('/notes/' + snapshot.id, snapshot);
      Object.assign(n, saved);
      state.dirty = false;
      setSaveStatus('saved');
      renderList();
      renderTags();
      updateCounts();
    } catch (e) {
      setSaveStatus('error');
      handleError(e);
    }
  }

  function setSaveStatus(s) {
    const el = $('#save-status');
    el.className = 'save-status ' + s;
    el.textContent = { saving: 'Saving…', saved: 'Saved', error: 'Save failed' }[s] || s;
  }

  function updatePreview() {
    const md = window.LeafnoteMarkdown;
    const html = md.render($('#content-input').value);
    $('#preview').innerHTML = html || '<p class="muted">Nothing to preview.</p>';
  }

  function updateWordCount() {
    const text = $('#content-input').value;
    const words = (text.trim().match(/\S+/g) || []).length;
    $('#word-count').textContent = words + ' words · ' + text.length + ' chars';
  }

  // ===== Note actions =====
  async function deleteNote() {
    const n = currentNote();
    if (!n) return;
    if (!window.confirm('Delete "' + (n.title || 'Untitled') + '"?')) return;
    clearTimeout(state.saveTimer);
    state.dirty = false;
    try {
      await apiDelete('/notes/' + n.id);
      state.allNotes = state.allNotes.filter((x) => x.id !== n.id);
      state.currentId = null;
      applyFilter();
      closeEditor();
      toast('Note deleted');
    } catch (e) { handleError(e); }
  }

  async function setFlag(field, value) {
    const n = currentNote();
    if (!n) return;
    try {
      const body = {};
      body[field] = value;
      const saved = await apiPatch('/notes/' + n.id, body);
      Object.assign(n, saved);
      if (field === 'published' && value) {
        const url = location.origin + '/share/' + saved.shareToken;
        try {
          await navigator.clipboard.writeText(url);
          toast('Share link copied to clipboard', 'success');
        } catch (e) {
          window.prompt('Share link (copy manually):', url);
        }
      }
      applyFilter();
      updateToolbar();
    } catch (e) { handleError(e); }
  }

  function togglePin() { const n = currentNote(); if (n) setFlag('pinned', !n.pinned); }
  function toggleArchive() { const n = currentNote(); if (n) setFlag('archived', !n.archived); }
  function togglePublish() { const n = currentNote(); if (n) setFlag('published', !n.published); }
  function toggleTheme() {
    const next = state.settings.theme === 'light' ? 'dark' : 'light';
    applyTheme(next);
    apiPut('/settings', { theme: next }).catch(() => {});
  }

  async function logout() {
    try { await apiPost('/logout'); } catch (e) { /* ignore */ }
    state.username = '';
    state.currentId = null;
    state.allNotes = [];
    showLogin();
  }

  // ===== Settings modal =====
  function accentColor(a) {
    return { indigo: '#6366f1', blue: '#3b82f6', green: '#22c55e', teal: '#14b8a6',
      violet: '#8b5cf6', pink: '#ec4899', orange: '#f97316', red: '#ef4444' }[a] || '#6366f1';
  }

  function closeModal() {
    const m = $('#modal-root');
    if (m) m.innerHTML = '';
  }

  function openSettings() {
    const s = state.settings;
    const accents = ['indigo', 'blue', 'green', 'teal', 'violet', 'pink', 'orange', 'red'];
    const modal = document.createElement('div');
    modal.className = 'modal-backdrop';
    modal.innerHTML =
      '<div class="modal"><h3>Settings</h3><div class="modal-body">' +
      '<div class="option-row"><label>Theme</label><select id="set-theme">' +
        '<option value="dark"' + (s.theme !== 'light' ? ' selected' : '') + '>Dark</option>' +
        '<option value="light"' + (s.theme === 'light' ? ' selected' : '') + '>Light</option>' +
      '</select></div>' +
      '<div class="option-row"><label>Accent color</label></div>' +
      '<div class="accent-swatches" id="set-accent">' +
        accents.map((a) => '<button type="button" class="swatch' + (s.accent === a ? ' selected' : '') + '" data-accent="' + a + '" style="background:' + accentColor(a) + '"></button>').join('') +
      '</div>' +
      '<div class="option-row"><label>Default view</label><select id="set-view">' +
        ['split', 'edit', 'preview'].map((v) => '<option value="' + v + '"' + (s.defaultView === v ? ' selected' : '') + '>' + v[0].toUpperCase() + v.slice(1) + '</option>').join('') +
      '</select></div>' +
      '<div class="option-row"><label>Autosave delay (ms)</label><input id="set-delay" type="number" min="200" step="100" value="' + (s.autosaveDelay || 800) + '"></div>' +
      '<hr style="border:none;border-top:1px solid var(--border-soft)">' +
      '<div class="option-row"><label>Change password</label></div>' +
      '<div class="field"><input id="set-current" type="password" placeholder="Current password" autocomplete="current-password"></div>' +
      '<div class="field"><input id="set-new" type="password" placeholder="New password (min 8)" autocomplete="new-password"></div>' +
      '</div><div class="modal-actions">' +
      '<button class="btn" id="set-cancel">Cancel</button>' +
      '<button class="btn primary" id="set-save">Save</button>' +
      '</div></div>';
    document.getElementById('modal-root').appendChild(modal);
    modal.addEventListener('click', (e) => { if (e.target === modal) closeModal(); });
    $('#set-cancel').addEventListener('click', closeModal);
    $('#set-save').addEventListener('click', saveSettings);
    modal.querySelectorAll('.swatch').forEach((b) => b.addEventListener('click', () => {
      modal.querySelectorAll('.swatch').forEach((x) => x.classList.remove('selected'));
      b.classList.add('selected');
    }));
  }

  async function saveSettings() {
    const theme = $('#set-theme').value;
    const accent = $('#set-accent .swatch.selected').dataset.accent;
    const view = $('#set-view').value;
    const delay = parseInt($('#set-delay').value, 10) || 800;
    const current = $('#set-current').value;
    const next = $('#set-new').value;
    if ((current && !next) || (!current && next)) {
      toast('Enter both current and new password', 'error');
      return;
    }
    try {
      await apiPut('/settings', { theme, accent, defaultView: view, autosaveDelay: delay });
      state.settings = { theme, accent, defaultView: view, autosaveDelay: delay };
      applyTheme(theme);
      applyAccent(accent);
      setView(view);
      if (current && next) {
        await apiPost('/change-password', { currentPassword: current, newPassword: next });
      }
      closeModal();
      toast('Settings saved', 'success');
    } catch (e) { handleError(e); }
  }

  // ===== Export / import =====
  function openExport() {
    const modal = document.createElement('div');
    modal.className = 'modal-backdrop';
    modal.innerHTML =
      '<div class="modal"><h3>Export / backup</h3><div class="modal-body">' +
      '<p class="muted small">Download your notes as a portable backup.</p>' +
      '<button class="btn" id="exp-json">⬇ JSON backup (restore later)</button>' +
      '<button class="btn" id="exp-md">📦 Markdown (.zip)</button>' +
      '</div><div class="modal-actions"><button class="btn" id="exp-cancel">Close</button></div></div>';
    document.getElementById('modal-root').appendChild(modal);
    modal.addEventListener('click', (e) => { if (e.target === modal) closeModal(); });
    $('#exp-cancel').addEventListener('click', closeModal);
    $('#exp-json').addEventListener('click', () => { window.location.href = '/api/export?format=json'; });
    $('#exp-md').addEventListener('click', () => { window.location.href = '/api/export?format=markdown'; });
  }

  function openImport() {
    const modal = document.createElement('div');
    modal.className = 'modal-backdrop';
    modal.innerHTML =
      '<div class="modal"><h3>Import notes</h3><div class="modal-body">' +
      '<p class="muted small">Choose a <code>.json</code> backup (from Export → JSON). Notes are merged by ID.</p>' +
      '<label class="field"><input id="import-file" type="file" accept=".json,application/json"></label>' +
      '<label class="option-row"><span style="font-size:14px;color:var(--text-muted)">Replace all existing notes</span><input id="import-replace" type="checkbox"></label>' +
      '</div><div class="modal-actions"><button class="btn" id="import-cancel">Cancel</button><button class="btn primary" id="import-go">Import</button></div></div>';
    document.getElementById('modal-root').appendChild(modal);
    modal.addEventListener('click', (e) => { if (e.target === modal) closeModal(); });
    $('#import-cancel').addEventListener('click', closeModal);
    $('#import-go').addEventListener('click', async () => {
      const file = $('#import-file').files[0];
      if (!file) { toast('Choose a file first', 'error'); return; }
      let text;
      try { text = await file.text(); } catch (e) { toast('Could not read file', 'error'); return; }
      const replace = $('#import-replace').checked;
      try {
        const res = await api('/import' + (replace ? '?mode=replace' : ''), { method: 'POST', body: text });
        closeModal();
        toast('Imported ' + res.added + ' new, ' + res.updated + ' updated', 'success');
        await loadNotes();
      } catch (e) { handleError(e); }
    });
  }

  // ===== Public share view =====
  async function showShare(token) {
    try {
      const n = await apiGet('/share/' + token);
      $gate.classList.add('hidden');
      $app.classList.add('hidden');
      $share.classList.remove('hidden');
      const md = window.LeafnoteMarkdown;
      document.getElementById('share-content').innerHTML =
        '<h1>' + escapeHtml(n.title || 'Untitled') + '</h1>' +
        (n.tags && n.tags.length ? '<p class="muted">#' + n.tags.map(escapeHtml).join(' · #') + '</p>' : '') +
        (md.render(n.content) || '');
      document.title = (n.title || 'Untitled') + ' — Leafnote';
    } catch (e) {
      $gate.classList.add('hidden');
      $app.classList.add('hidden');
      $share.classList.remove('hidden');
      document.getElementById('share-content').innerHTML =
        '<h1>Note not found</h1><p class="muted">This note is private or has been removed.</p>';
    }
  }

  // ===== Command palette =====
  const commands = [
    { id: 'new', icon: '＋', label: 'New note', kbd: 'Ctrl+N', run: newNote },
    { id: 'search', icon: '🔍', label: 'Focus search', kbd: 'Ctrl+F', run: () => $('#search-input').focus() },
    { id: 'save', icon: '💾', label: 'Save now', kbd: 'Ctrl+S', run: () => { if (state.dirty) saveNow(); else toast('Already saved'); } },
    { id: 'view-split', icon: '◫', label: 'View: Split', run: () => setView('split') },
    { id: 'view-edit', icon: '✎', label: 'View: Edit only', run: () => setView('edit') },
    { id: 'view-preview', icon: '👁', label: 'View: Preview', run: () => setView('preview') },
    { id: 'pin', icon: '📌', label: 'Toggle pin', run: togglePin },
    { id: 'publish', icon: '🔗', label: 'Publish / unpublish', run: togglePublish },
    { id: 'archive', icon: '🗂', label: 'Archive / unarchive', run: toggleArchive },
    { id: 'delete', icon: '🗑', label: 'Delete note', run: deleteNote },
    { id: 'theme', icon: '🌓', label: 'Toggle dark / light', run: toggleTheme },
    { id: 'export', icon: '⬇', label: 'Export / backup', run: openExport },
    { id: 'import', icon: '⬆', label: 'Import notes', run: openImport },
    { id: 'settings', icon: '⚙', label: 'Settings', run: openSettings },
    { id: 'logout', icon: '⏻', label: 'Sign out', run: logout },
  ];

  let paletteOpen = false;
  let paletteIndex = 0;

  function openPalette() {
    paletteOpen = true;
    $('#palette').classList.remove('hidden');
    $('#palette-input').value = '';
    $('#palette-input').focus();
    renderPalette('');
  }

  function closePalette() {
    paletteOpen = false;
    $('#palette').classList.add('hidden');
  }

  function renderPalette(q) {
    const query = (q || '').toLowerCase().trim();
    const items = commands.filter((c) => !query || c.label.toLowerCase().includes(query) || c.id.includes(query));
    const listEl = $('#palette-list');
    listEl.innerHTML = '';
    paletteIndex = 0;
    if (items.length === 0) {
      listEl.innerHTML = '<div class="muted small" style="padding:12px">No matching commands</div>';
      return;
    }
    items.forEach((c, i) => {
      const el = document.createElement('button');
      el.className = 'palette-item' + (i === 0 ? ' selected' : '');
      el.innerHTML = '<span class="pi-left"><span class="pi-icon">' + c.icon + '</span>' + escapeHtml(c.label) + '</span>' +
        (c.kbd ? '<span class="pi-kbd">' + c.kbd + '</span>' : '');
      el.addEventListener('click', () => { closePalette(); c.run(); });
      el.addEventListener('mousemove', () => { paletteIndex = i; highlightPalette(); });
      listEl.appendChild(el);
    });
  }

  function highlightPalette() {
    $$('#palette-list .palette-item').forEach((el, i) => el.classList.toggle('selected', i === paletteIndex));
  }

  function runPaletteSelection() {
    const items = $$('#palette-list .palette-item');
    if (items[paletteIndex]) items[paletteIndex].click();
  }

  // ===== Event binding =====
  function bindEvents() {
    // Back button for small screens
    const toolbar = document.querySelector('.editor-toolbar');
    const backBtn = document.createElement('button');
    backBtn.className = 'tb-btn back-btn';
    backBtn.innerHTML = '←';
    backBtn.title = 'Back to list';
    backBtn.addEventListener('click', closeEditor);
    toolbar.insertBefore(backBtn, toolbar.firstChild);

    // Gate forms
    $('#setup-form').addEventListener('submit', async (e) => {
      e.preventDefault();
      $('#gate-error').classList.add('hidden');
      const username = $('#su-user').value.trim();
      const password = $('#su-pass').value;
      const token = $('#su-token').value.trim();
      if (!username || !password || !token) return;
      try {
        await apiPost('/setup', { username, password, token });
        await initApp();
      } catch (e) { showGateError(e.message); }
    });
    $('#login-form').addEventListener('submit', async (e) => {
      e.preventDefault();
      $('#gate-error').classList.add('hidden');
      const username = $('#li-user').value.trim();
      const password = $('#li-pass').value;
      if (!username || !password) return;
      try {
        await apiPost('/login', { username, password });
        await initApp();
      } catch (e) { showGateError(e.message); }
    });

    // Sidebar
    $('#btn-new').addEventListener('click', newNote);
    $('#btn-logout').addEventListener('click', logout);
    $('#btn-export').addEventListener('click', openExport);
    $('#btn-import').addEventListener('click', openImport);
    $('#btn-settings').addEventListener('click', openSettings);
    $('#search-input').addEventListener('input', debounce((e) => { state.query = e.target.value; applyFilter(); }, 150));
    $$('.nav-item').forEach((b) => b.addEventListener('click', () => {
      state.filter = b.dataset.filter;
      $$('.nav-item').forEach((x) => x.classList.toggle('active', x === b));
      $('#list-title').textContent = { all: 'All notes', pinned: 'Pinned', archived: 'Archived' }[state.filter] || 'Notes';
      applyFilter();
    }));

    // Editor
    $('#title-input').addEventListener('input', onEdit);
    $('#content-input').addEventListener('input', onEdit);
    $('#tags-input').addEventListener('input', onEdit);
    $('#btn-pin').addEventListener('click', togglePin);
    $('#btn-archive').addEventListener('click', toggleArchive);
    $('#btn-publish').addEventListener('click', togglePublish);
    $('#btn-delete').addEventListener('click', deleteNote);
    $$('.tab').forEach((t) => t.addEventListener('click', () => setView(t.dataset.view)));

    // Palette
    $('#palette-input').addEventListener('input', (e) => renderPalette(e.target.value));
    $('#palette').addEventListener('click', (e) => { if (e.target === $('#palette')) closePalette(); });

    // Code copy buttons
    document.addEventListener('click', (e) => {
      const t = e.target;
      const btn = t && t.closest ? t.closest('.code-copy') : null;
      if (btn) {
        const pre = btn.closest('.code-block').querySelector('pre');
        navigator.clipboard.writeText(pre ? pre.innerText : '').then(() => {
          btn.textContent = 'Copied';
          setTimeout(() => { btn.textContent = 'Copy'; }, 1200);
        }).catch(() => {});
      }
    });

    // Global keyboard
    document.addEventListener('keydown', onKeydown);

    // Warn on unsaved changes
    window.addEventListener('beforeunload', (e) => {
      if (state.dirty) { e.preventDefault(); e.returnValue = ''; }
    });
  }

  function onKeydown(e) {
    const mod = e.ctrlKey || e.metaKey;
    const key = e.key.toLowerCase();

    if (mod && key === 'k') { e.preventDefault(); paletteOpen ? closePalette() : openPalette(); return; }

    if (paletteOpen) {
      if (e.key === 'ArrowDown') { e.preventDefault(); paletteIndex = Math.min(paletteIndex + 1, $$('#palette-list .palette-item').length - 1); highlightPalette(); return; }
      if (e.key === 'ArrowUp') { e.preventDefault(); paletteIndex = Math.max(paletteIndex - 1, 0); highlightPalette(); return; }
      if (e.key === 'Enter') { e.preventDefault(); runPaletteSelection(); return; }
      if (e.key === 'Escape') { closePalette(); return; }
      return;
    }

    if (mod && key === 'n') { e.preventDefault(); newNote(); return; }
    if (mod && key === 's') { e.preventDefault(); if (state.dirty) saveNow(); return; }
    if (mod && key === 'f') { e.preventDefault(); const el = $('#search-input'); if (el) el.focus(); return; }
    if (e.key === 'Escape') {
      if (state.currentId && window.innerWidth <= 860) closeEditor();
    }
  }

  // ===== Start =====
  bindEvents();
  boot();
})();
