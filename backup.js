'use strict';

// Fichiers de sauvegarde (« mémoire ») : export et import des devoirs, matières et réglages.
// Aucune dépendance à Electron, pour pouvoir tester ce module seul.

const { normalizeSettings } = require('./notifier');

const APP_ID = 'mes-devoirs';
const FORMAT = 1;
const MAX_FILE_BYTES = 20 * 1024 * 1024;
const MAX_HOMEWORK = 20000;
const MAX_SUBJECTS = 200;
const MAX_NOTES = 1000;

const THEMES = ['light', 'dark', 'auto', 'time'];
const ACCENTS = ['indigo', 'violet', 'rose', 'rouge', 'orange', 'vert', 'turquoise', 'bleu'];
const SORTS = ['date', 'priority', 'subject', 'created', 'custom'];
const FILTERS = ['today', 'todo', 'late', 'week', 'done', 'all'];
const COLOR = /^#[0-9a-f]{6}$/i;
const DATE = /^\d{4}-\d{2}-\d{2}$/;

const str = (v, max) => (typeof v === 'string' ? v.trim().slice(0, max) : '');
const num = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : null);
const key = (s) => String(s || '').trim().toLowerCase();
const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 8);

// ---------- Nettoyage (le fichier vient de l'extérieur : on ne lui fait pas confiance) ----------
const KINDS = ['controle', 'expose'];
const REPEATS = ['daily', 'weekly', 'monthly'];

function sanitizeTags(list) {
  const out = [];
  (Array.isArray(list) ? list : []).forEach((t) => {
    const name = str(t, 30).replace(/^#+/, '').trim();
    if (name && out.length < 10 && !out.some((x) => key(x) === key(name))) out.push(name);
  });
  return out;
}

function sanitizeSubtasks(list) {
  const out = [];
  (Array.isArray(list) ? list : []).slice(0, 50).forEach((s) => {
    if (!s || typeof s !== 'object') return;
    const text = str(s.text, 200);
    if (text) out.push({ id: str(s.id, 64) || uid(), text, done: !!s.done });
  });
  return out;
}

// Fichiers joints : simples liens vers un fichier de l'ordinateur (le chemin n'est utile que sur la même machine)
function sanitizeAttachments(list) {
  const out = [];
  (Array.isArray(list) ? list : []).slice(0, 10).forEach((a) => {
    if (!a || typeof a !== 'object') return;
    const path = str(a.path, 1000);
    const name = str(a.name, 200);
    if (path && name) out.push({ name, path });
  });
  return out;
}

function sanitizeHomework(list) {
  const out = [];
  const ids = new Set();
  (Array.isArray(list) ? list : []).slice(0, MAX_HOMEWORK).forEach((h) => {
    if (!h || typeof h !== 'object') return;
    const title = str(h.title, 500);
    if (!title) return;
    let id = str(h.id, 64);
    if (!id || ids.has(id)) id = uid();
    ids.add(id);
    const p = Number(h.priority);
    const date = typeof h.date === 'string' && DATE.test(h.date) ? h.date : '';
    const item = {
      id,
      title,
      subject: str(h.subject, 60),
      date,
      notes: str(h.notes, 5000),
      priority: p === 2 || p === 3 ? p : 1,
      done: !!h.done,
      doneAt: h.done ? num(h.doneAt) : null,
      created: num(h.created) || Date.now(),
      order: Number.isFinite(Number(h.order)) && h.order !== null ? Number(h.order) : undefined,
    };
    // Champs ajoutés plus tard : on ne les écrit que s'ils sont utilisés (fichiers plus légers, anciens fichiers inchangés)
    if (KINDS.includes(h.kind)) item.kind = h.kind;
    // Suivi des modifications (synchronisation), corbeille et archive
    ['updatedAt', 'deletedAt', 'archivedAt', 'restoredAt'].forEach((f) => { const t = num(h[f]); if (t !== null && t > 0) item[f] = t; });
    if (h.purged === true) item.purged = true; // supprimé définitivement : trace gardée pour que la synchro le sache
    const minutes = Math.round(Number(h.minutes));
    if (minutes > 0) item.minutes = Math.min(minutes, 1440);
    if (date && REPEATS.includes(h.repeat)) item.repeat = h.repeat;
    const spawned = str(h.spawned, 64);
    if (spawned) item.spawned = spawned;
    const tags = sanitizeTags(h.tags);
    if (tags.length) item.tags = tags;
    const subtasks = sanitizeSubtasks(h.subtasks);
    if (subtasks.length) item.subtasks = subtasks;
    const attachments = sanitizeAttachments(h.attachments);
    if (attachments.length) item.attachments = attachments;
    // Note (contrôles et exposés) : sur combien et coefficient
    const grade = num(h.grade);
    if (grade !== null && grade >= 0 && grade <= 1000) {
      item.grade = Math.round(grade * 100) / 100;
      const max = num(h.gradeMax);
      item.gradeMax = max !== null && max > 0 && max <= 1000 ? Math.round(max * 100) / 100 : 20;
      const coef = num(h.coef);
      item.coef = coef !== null && coef > 0 && coef <= 100 ? Math.round(coef * 100) / 100 : 1;
    }
    out.push(item);
  });
  return out;
}

function sanitizeSubjects(list) {
  const out = [];
  const seen = new Set();
  (Array.isArray(list) ? list : []).slice(0, MAX_SUBJECTS).forEach((s) => {
    if (!s || typeof s !== 'object') return;
    const name = str(s.name, 60).replace(/\s+/g, ' ');
    if (!name || seen.has(key(name))) return;
    seen.add(key(name));
    const item = {
      id: str(s.id, 64) || uid(),
      name,
      color: typeof s.color === 'string' && COLOR.test(s.color) ? s.color : '#8b93a7',
    };
    // Jours de cours (1 = lundi … 7 = dimanche) : emploi du temps
    const days = [...new Set((Array.isArray(s.days) ? s.days : []).map(Number).filter((d) => Number.isInteger(d) && d >= 1 && d <= 7))].sort();
    if (days.length) item.days = days;
    out.push(item);
  });
  return out;
}

// Modèles de devoirs (sous-tâches toutes prêtes)
function sanitizeTemplates(list) {
  const out = [];
  const ids = new Set();
  (Array.isArray(list) ? list : []).slice(0, 50).forEach((t) => {
    if (!t || typeof t !== 'object') return;
    const name = str(t.name, 60);
    if (!name) return;
    let id = str(t.id, 64);
    if (!id || ids.has(id)) id = uid();
    ids.add(id);
    const p = Number(t.priority);
    const item = { id, name, title: str(t.title, 500), subject: str(t.subject, 60), priority: p === 2 || p === 3 ? p : 1 };
    if (KINDS.includes(t.kind)) item.kind = t.kind;
    const minutes = Math.round(Number(t.minutes));
    if (minutes > 0) item.minutes = Math.min(minutes, 1440);
    const notes = str(t.notes, 5000);
    if (notes) item.notes = notes;
    const tags = sanitizeTags(t.tags);
    if (tags.length) item.tags = tags;
    const subtasks = (Array.isArray(t.subtasks) ? t.subtasks : []).map((x) => str(typeof x === 'object' && x ? x.text : x, 200)).filter(Boolean).slice(0, 30);
    if (subtasks.length) item.subtasks = subtasks;
    out.push(item);
  });
  return out;
}

// Notes libres (onglet Notes) : titre + texte
function sanitizeNotes(list) {
  const out = [];
  const ids = new Set();
  (Array.isArray(list) ? list : []).slice(0, MAX_NOTES).forEach((n) => {
    if (!n || typeof n !== 'object') return;
    const title = str(n.title, 120);
    const text = typeof n.text === 'string' ? n.text.slice(0, 20000) : '';
    if (!title && !text.trim()) return;
    let id = str(n.id, 64);
    if (!id || ids.has(id)) id = uid();
    ids.add(id);
    const c = num(n.created);
    const created = c !== null && c > 0 ? c : Date.now();
    const m = num(n.modified);
    out.push({ id, title, text, created, modified: m !== null && m > 0 ? m : created });
  });
  return out;
}

// Réglages qu'on accepte d'importer. Volontairement absents : le dépôt de mises à jour et le tag de version
// (un fichier piégé pourrait sinon pointer vers un autre dépôt et faire installer un programme étranger).
function sanitizeSettings(raw) {
  const s = raw && typeof raw === 'object' ? raw : {};
  const out = {};
  if (THEMES.includes(s.theme)) out.theme = s.theme;
  if (ACCENTS.includes(s.accent)) out.accent = s.accent;
  if (SORTS.includes(s.sort)) out.sort = s.sort;
  if (FILTERS.includes(s.startFilter)) out.startFilter = s.startFilter;
  if (['1', '2', '3'].includes(String(s.defaultPriority))) out.defaultPriority = String(s.defaultPriority);
  if (typeof s.confirmDelete === 'boolean') out.confirmDelete = s.confirmDelete;
  if (s.view === 'list' || s.view === 'calendar') out.view = s.view;
  if ([90, 100, 115, 130].includes(Number(s.fontScale))) out.fontScale = Number(s.fontScale);
  if (typeof s.compact === 'boolean') out.compact = s.compact;
  if (s.calMode === 'month' || s.calMode === 'week') out.calMode = s.calMode;
  if (s.language === 'fr' || s.language === 'en') out.language = s.language;
  if ([0, 3, 6, 12, 24].includes(Number(s.archiveMonths))) out.archiveMonths = Number(s.archiveMonths);
  if (typeof s.autoBackup === 'boolean') out.autoBackup = s.autoBackup;
  if (typeof s.globalShortcut === 'boolean') out.globalShortcut = s.globalShortcut;
  if ([0, 120, 180, 240, 300].includes(Number(s.overloadMinutes))) out.overloadMinutes = Number(s.overloadMinutes);
  if (s.goals && typeof s.goals === 'object' && !Array.isArray(s.goals)) {
    const goals = {};
    Object.keys(s.goals).slice(0, MAX_SUBJECTS).forEach((k) => {
      const v = Number(s.goals[k]);
      if (k.length <= 60 && Number.isFinite(v) && v > 0 && v <= 20) goals[k] = Math.round(v * 100) / 100;
    });
    out.goals = goals;
  }
  if (Array.isArray(s.templates)) out.templates = sanitizeTemplates(s.templates);
  if (Array.isArray(s.notes)) out.notes = sanitizeNotes(s.notes);
  if (s.notifications && typeof s.notifications === 'object') out.notifications = normalizeSettings(s.notifications);
  return out;
}

// ---------- Export ----------
// parts : { homework, subjects, settings } (booleans)
function buildBackup(data, parts, appVersion, now = new Date()) {
  const p = Object.assign({ homework: true, subjects: true, settings: true }, parts);
  const settings = (data && data.settings) || {};
  const file = { app: APP_ID, format: FORMAT, exportedAt: now.toISOString(), appVersion: String(appVersion || '') };
  if (p.homework) {
    file.homework = sanitizeHomework(data && data.homework);
    const archive = sanitizeHomework(data && data.archive);
    if (archive.length) file.archive = archive;
  }
  if (p.subjects) file.subjects = sanitizeSubjects(settings.subjects);
  if (p.settings) file.settings = sanitizeSettings(settings);
  return file;
}

function defaultFileName(now = new Date()) {
  const d = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
  return `MesDevoirs-sauvegarde-${d}.json`;
}

// ---------- Import ----------
// Lit le texte d'un fichier. Accepte aussi l'ancien fichier de données de l'appli (devoirs.json),
// où les matières sont rangées dans les réglages.
function parseBackup(text) {
  let raw;
  try { raw = JSON.parse(text); } catch (e) { return { ok: false, reason: 'json' }; }
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return { ok: false, reason: 'format' };
  if (raw.app !== undefined && raw.app !== APP_ID) return { ok: false, reason: 'other-app' };
  if (raw.format !== undefined && (!Number.isInteger(raw.format) || raw.format > FORMAT)) return { ok: false, reason: 'too-new' };

  const hasHomework = Array.isArray(raw.homework);
  const rawSubjects = Array.isArray(raw.subjects) ? raw.subjects : (raw.settings && raw.settings.subjects);
  const hasSubjects = Array.isArray(rawSubjects);
  const hasSettings = !!raw.settings && typeof raw.settings === 'object' && !Array.isArray(raw.settings);
  if (!hasHomework && !hasSubjects && !hasSettings) return { ok: false, reason: 'empty' };

  const data = {
    homework: hasHomework ? sanitizeHomework(raw.homework) : null,
    subjects: hasSubjects ? sanitizeSubjects(rawSubjects) : null,
    settings: hasSettings ? sanitizeSettings(raw.settings) : null,
    archive: hasHomework && Array.isArray(raw.archive) ? sanitizeHomework(raw.archive) : [],
  };
  const exportedAt = typeof raw.exportedAt === 'string' && !Number.isNaN(Date.parse(raw.exportedAt)) ? raw.exportedAt : null;
  return {
    ok: true,
    data,
    exportedAt,
    counts: {
      homework: data.homework ? data.homework.length : null,
      subjects: data.subjects ? data.subjects.length : null,
      settings: data.settings ? Object.keys(data.settings).length : null,
    },
  };
}

function homeworkSignature(h) {
  return [key(h.title), key(h.subject), h.date || '', key(h.notes)].join('\u0001');
}

// current : { homework, settings } (état actuel de l'appli)
// data    : résultat de parseBackup().data
// options : { mode: 'merge' | 'replace', homework, subjects, settings } (ce qu'on importe)
// Renvoie le nouvel état + un compte rendu.
function applyImport(current, data, options) {
  const o = Object.assign({ mode: 'merge', homework: true, subjects: true, settings: true }, options);
  const replace = o.mode === 'replace';
  const cur = {
    homework: Array.isArray(current && current.homework) ? current.homework.slice() : [],
    archive: Array.isArray(current && current.archive) ? current.archive.slice() : [],
    settings: Object.assign({}, current && current.settings),
  };
  cur.settings.subjects = Array.isArray(cur.settings.subjects) ? cur.settings.subjects.slice() : [];
  const report = { homeworkAdded: 0, homeworkSkipped: 0, subjectsAdded: 0, settingsApplied: false, replaced: replace };

  if (o.homework && data.homework) {
    if (replace) {
      cur.homework = data.homework.slice();
      cur.archive = (data.archive || []).slice();
      report.homeworkAdded = data.homework.length;
    } else {
      const ids = new Set(cur.homework.map((h) => h.id));
      const sigs = new Set(cur.homework.map(homeworkSignature));
      data.homework.forEach((h) => {
        const sig = homeworkSignature(h);
        // même contenu = déjà là (même s'il a un autre identifiant)
        if (sigs.has(sig)) { report.homeworkSkipped++; return; }
        // un devoir différent qui porte un identifiant déjà pris reçoit un nouvel identifiant (rien n'est écrasé)
        let id = h.id;
        while (ids.has(id)) id = uid();
        ids.add(id);
        sigs.add(sig);
        cur.homework.push(id === h.id ? h : Object.assign({}, h, { id }));
        report.homeworkAdded++;
      });
      (data.archive || []).forEach((h) => {
        const sig = homeworkSignature(h);
        if (sigs.has(sig)) return;
        sigs.add(sig);
        let id = h.id;
        while (ids.has(id)) id = uid();
        ids.add(id);
        cur.archive.push(id === h.id ? h : Object.assign({}, h, { id }));
      });
    }
  }

  if (o.subjects && data.subjects) {
    if (replace) {
      cur.settings.subjects = data.subjects.slice();
      report.subjectsAdded = data.subjects.length;
    } else {
      const names = new Set(cur.settings.subjects.map((s) => key(s.name)));
      data.subjects.forEach((s) => {
        if (names.has(key(s.name))) return;
        names.add(key(s.name));
        cur.settings.subjects.push(s);
        report.subjectsAdded++;
      });
    }
  }

  if (o.settings && data.settings) {
    const { notifications, notes, ...rest } = data.settings;
    Object.assign(cur.settings, rest);
    if (notifications) cur.settings.notifications = notifications;
    // Les notes ne sont jamais remplacées : celles du fichier s'ajoutent aux tiennes (la plus récente gagne si c'est la même note)
    if (notes) {
      const mine = Array.isArray(cur.settings.notes) ? cur.settings.notes.slice() : [];
      const sigOf = (n) => `${key(n.title)}\u0001${n.text}`;
      const sigs = new Set(mine.map(sigOf));
      notes.forEach((n) => {
        const i = mine.findIndex((x) => x.id === n.id);
        if (i >= 0) { if ((n.modified || 0) > (mine[i].modified || 0)) mine[i] = n; return; }
        if (sigs.has(sigOf(n))) return;
        sigs.add(sigOf(n));
        mine.push(n);
      });
      cur.settings.notes = mine;
    }
    report.settingsApplied = Object.keys(data.settings).length > 0;
  }

  return { state: cur, report };
}

module.exports = {
  APP_ID, FORMAT, MAX_FILE_BYTES,
  sanitizeHomework, sanitizeSubjects, sanitizeSettings, sanitizeTemplates, sanitizeNotes,
  buildBackup, defaultFileName, parseBackup, applyImport,
};
