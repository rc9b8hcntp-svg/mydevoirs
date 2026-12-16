const http = require('http');
const { app, BrowserWindow, ipcMain, Menu, shell, Notification, Tray, nativeImage, dialog, screen, globalShortcut } = require('electron');
const path = require('path');
const fs = require('fs');
const os = require('os');
const { checkForUpdate, listReleases } = require('./updater');
const { downloadFile } = require('./downloader');
const {
  normalizeSettings, buildDigest, isDue, ymd, isPaused, isDueAt, buildMorning, buildReminder,
  dueTomorrow, actionUrl, parseActionUrl, buildToastXml, daysUntil,
} = require('./notifier');
const backup = require('./backup');
const sync = require('./sync');
const { parseSchedule } = require('./schedule-import');
const i18n = require('./src/i18n');

// Dépôt GitHub des mises à jour : fixe, l'interface ne peut pas le changer
const UPDATE_REPO = 'rc9b8hcntp-svg/mydevoirs';

// Langue de l'interface (aussi pour les notifications et les menus) : « fr » ou « en »
let uiLang = 'fr';
const T = (text) => i18n.tr(text, uiLang);

// Nécessaire pour que Windows affiche correctement les notifications de l'appli
app.setAppUserModelId('fr.maxence.mesdevoirs');

const ICON_PATH = path.join(__dirname, 'build', 'icon.png');
const dataFile = () => path.join(app.getPath('userData'), 'devoirs.json');
const notifStateFile = () => path.join(app.getPath('userData'), 'notifications-state.json');

let mainWindow = null;
let tray = null;
let isQuitting = false;
let lastAsset = null;   // installeur (.msi ou .dmg) correspondant à ce PC, trouvé par la dernière recherche de mise à jour
let downloading = false;
const ASSET_URL = /^https:\/\/github\.com\/[\w.-]+\/[\w.-]+\/releases\/download\/[^/\s]+\/[\w.+-]+\.(msi|dmg)$/i;
const liveNotifications = new Set(); // évite que Windows/Electron les « oublie » avant le clic

// ---------- Données ----------
function readData() {
  try {
    const raw = fs.readFileSync(dataFile(), 'utf8');
    const parsed = JSON.parse(raw);
    const data = {
      homework: Array.isArray(parsed.homework) ? parsed.homework : [],
      trash: Array.isArray(parsed.trash) ? parsed.trash : [],
      archive: Array.isArray(parsed.archive) ? parsed.archive : [],
      settings: parsed.settings && typeof parsed.settings === 'object' ? parsed.settings : {},
    };
    uiLang = data.settings.language === 'en' ? 'en' : 'fr';
    return data;
  } catch (e) {
    return { homework: [], trash: [], archive: [], settings: {} };
  }
}

function writeJson(file, data) {
  const tmp = file + '.tmp';
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(tmp, JSON.stringify(data, null, 2), 'utf8');
  fs.renameSync(tmp, file);
}

function writeData(data) {
  writeJson(dataFile(), {
    homework: Array.isArray(data.homework) ? data.homework : [],
    trash: Array.isArray(data.trash) ? data.trash : [],
    archive: Array.isArray(data.archive) ? data.archive : [],
    settings: data.settings && typeof data.settings === 'object' ? data.settings : {},
  });
  uiLang = data.settings && data.settings.language === 'en' ? 'en' : 'fr';
}

// État interne des notifications (dernier rappel envoyé…), séparé des données de l'utilisateur
function readNotifState() {
  try {
    const s = JSON.parse(fs.readFileSync(notifStateFile(), 'utf8'));
    return s && typeof s === 'object' ? s : {};
  } catch (e) {
    return {};
  }
}

function writeNotifState(state) {
  try { writeJson(notifStateFile(), state); } catch (e) { /* pas grave */ }
}

function notifSettings() {
  return normalizeSettings(readData().settings.notifications);
}

// ---------- Fenêtre ----------
function createWindow(startHidden) {
  const win = new BrowserWindow({
    width: 980,
    height: 700,
    minWidth: 420,
    minHeight: 420,
    title: 'Mes Devoirs',
    backgroundColor: '#f5f6fa',
    icon: ICON_PATH,
    show: !startHidden,
    // macOS : barre de titre fondue dans l'interface (les 3 boutons restent visibles dans le menu)
    ...(process.platform === 'darwin' ? { titleBarStyle: 'hiddenInset', trafficLightPosition: { x: 18, y: 18 } } : {}),
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });
  win.loadFile(path.join(__dirname, 'src', 'index.html'));
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  win.webContents.on('will-navigate', (e) => e.preventDefault());

  // Fermer la fenêtre avec l'option « rester en arrière-plan » : on laisse la fenêtre se fermer vraiment
  // (l'appli reste active dans la zone de notification). Ainsi, quand on la rouvre, c'est une nouvelle
  // fenêtre et Windows rejoue sa vraie animation d'ouverture (ce que ne fait pas un simple hide/show).
  win.on('close', () => {
    if (isQuitting || !notifSettings().background) return;
    showTrayHintOnce();
  });
  win.on('session-end', () => { isQuitting = true; }); // arrêt / déconnexion de Windows
  win.on('closed', () => { mainWindow = null; closeBarIfOrphan(); });
  mainWindow = win;
  return win;
}

function showWindow() {
  if (!mainWindow) createWindow(false);
  if (mainWindow.isMinimized()) mainWindow.restore();
  mainWindow.show();
  mainWindow.focus();
  return mainWindow;
}

// Montre la fenêtre, puis lui envoie un message (en attendant que la page soit chargée si elle vient d'être recréée)
function showWindowAndSend(channel, payload) {
  const existed = !!mainWindow;
  const win = showWindow();
  const send = () => win.webContents.send(channel, payload);
  if (!existed || win.webContents.isLoading()) win.webContents.once('did-finish-load', send); else send();
}

// ---------- Boutons dans la barre des tâches Windows (côté gauche) ----------
// Windows ne permet pas d'ajouter de vrais boutons dans sa barre des tâches : on pose donc une petite fenêtre
// sans cadre, transparente et toujours au-dessus, exactement sur la partie gauche de la barre.
// Si la barre des tâches se masque toute seule, les boutons apparaissent en même temps qu'elle (quand la souris
// touche le bas de l'écran) et disparaissent quand la souris s'en éloigne.
const TASKBAR_BAR_WIDTH = 184;
const TASKBAR_BAR_MARGIN = 8;
const TASKBAR_AUTO_HEIGHT = 48;   // hauteur supposée d'une barre masquée (Windows 11 : 48)
const TASKBAR_EDGE = 3;           // Windows montre sa barre quand la souris touche ces derniers pixels
const TASKBAR_HIDE_DELAY = 700;   // délai avant de cacher les boutons une fois la souris partie
let barWin = null;
let barTimer = null;
let barLastBounds = '';
let barLastRaise = 0;
let barVisibleUntil = 0;

// Où poser les boutons ? { auto, bounds, display } — ou null si la barre des tâches n'est pas en bas de l'écran.
// Barre visible : sa hauteur = l'espace pris par Windows en bas. Barre masquée automatiquement : Windows ne
// réserve (presque) rien, et aucun autre côté de l'écran n'est pris non plus.
function taskbarBarMode() {
  const d = screen.getPrimaryDisplay();
  const b = d.bounds;
  const w = d.workArea;
  const bottom = b.y + b.height;
  const h = bottom - (w.y + w.height);
  if (h >= 24) return { auto: false, display: d, bounds: { x: b.x + TASKBAR_BAR_MARGIN, y: bottom - h, width: TASKBAR_BAR_WIDTH, height: h } };
  const TOL = 8;
  const free = Math.abs(w.x - b.x) <= TOL && Math.abs(w.y - b.y) <= TOL && Math.abs(w.width - b.width) <= TOL;
  if (!free) return null; // barre à gauche, à droite ou en haut
  return { auto: true, display: d, bounds: { x: b.x + TASKBAR_BAR_MARGIN, y: bottom - TASKBAR_AUTO_HEIGHT, width: TASKBAR_BAR_WIDTH, height: TASKBAR_AUTO_HEIGHT } };
}

function placeTaskbarBar() {
  if (!barWin || barWin.isDestroyed()) return;
  const m = taskbarBarMode();
  if (!m) { barLastBounds = ''; barVisibleUntil = 0; if (barWin.isVisible()) barWin.hide(); return; }
  const now = Date.now();
  if (m.auto) {
    const p = screen.getCursorScreenPoint();
    const d = m.display.bounds;
    const inScreen = p.x >= d.x && p.x < d.x + d.width;
    if (inScreen && p.y >= d.y + d.height - TASKBAR_EDGE) barVisibleUntil = now + TASKBAR_HIDE_DELAY; // la barre des tâches se montre
    else if (inScreen && barWin.isVisible() && p.y >= m.bounds.y) barVisibleUntil = now + TASKBAR_HIDE_DELAY; // souris sur la zone de la barre
    if (now >= barVisibleUntil) { if (barWin.isVisible()) barWin.hide(); return; }
  }
  const b = m.bounds;
  const key = [b.x, b.y, b.width, b.height].join(',');
  if (key !== barLastBounds) { barWin.setBounds(b); barLastBounds = key; }
  const justShown = !barWin.isVisible();
  if (justShown) barWin.showInactive();
  // La barre des tâches repasse devant quand on clique dessus (ou quand elle se déploie) : on remet nos boutons au-dessus
  if (justShown || m.auto || now - barLastRaise >= 1000) {
    barWin.setAlwaysOnTop(true, 'screen-saver');
    barWin.moveTop();
    barLastRaise = now;
  }
}

function createTaskbarBar() {
  if (barWin) return barWin;
  const win = new BrowserWindow({
    width: TASKBAR_BAR_WIDTH,
    height: 48,
    frame: false,
    transparent: true,
    resizable: false,
    movable: false,
    minimizable: false,
    maximizable: false,
    fullscreenable: false,
    skipTaskbar: true,
    focusable: false, // un clic sur un bouton ne vole pas le focus à la fenêtre en cours
    hasShadow: false,
    alwaysOnTop: true,
    show: false,
    title: 'Mes Devoirs · barre des tâches',
    icon: ICON_PATH,
    webPreferences: { preload: path.join(__dirname, 'taskbar-preload.js'), contextIsolation: true, nodeIntegration: false, sandbox: true },
  });
  win.setMenuBarVisibility(false);
  win.loadFile(path.join(__dirname, 'src', 'taskbar.html'));
  win.once('ready-to-show', placeTaskbarBar);
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  win.webContents.on('will-navigate', (e) => e.preventDefault());
  win.on('closed', () => {
    clearInterval(barTimer);
    barTimer = null;
    barWin = null;
    barLastBounds = '';
  });
  barWin = win;
  barTimer = setInterval(placeTaskbarBar, 150);
  return win;
}

function applyTaskbarBar(settings) {
  if (process.platform !== 'win32') return;
  if (!settings || settings.taskbarBar !== false) {
    createTaskbarBar();
    if (!barWin.webContents.isLoading()) barWin.webContents.send('taskbar:refresh'); // infobulles dans la bonne langue
    placeTaskbarBar();
  } else if (barWin) {
    barWin.close();
  }
}

// Sans les boutons, il ne reste plus que cette fenêtre : si Windows doit quitter l'appli, on la ferme aussi
function closeBarIfOrphan() {
  if (barWin && !mainWindow && !widgetWin && !isQuitting && !notifSettings().background) barWin.close();
}

// ---------- Zone de notification (tray) ----------
function ensureTray() {
  if (tray) return;
  const img = nativeImage.createFromPath(ICON_PATH).resize({ width: 16, height: 16 });
  tray = new Tray(img);
  tray.setToolTip('Mes Devoirs');
  refreshTrayMenu();
  tray.on('click', showWindow);
}

function refreshTrayMenu() {
  if (!tray) return;
  tray.setContextMenu(Menu.buildFromTemplate([
    { label: T('Ouvrir Mes Devoirs'), click: showWindow },
    { label: T('Mini-widget'), click: () => toggleWidget() },
    { type: 'separator' },
    { label: T('Quitter'), click: () => { isQuitting = true; app.quit(); } },
  ]));
}

function destroyTray() {
  if (tray) { tray.destroy(); tray = null; }
}

// Applique les réglages qui touchent le système (icône dans la zone de notification, démarrage de Windows)
// ---------- Sauvegarde automatique (une copie par jour, 14 gardées) ----------
const AUTO_BACKUP_KEEP = 14;
const AUTO_BACKUP_NAME = /^devoirs-\d{4}-\d{2}-\d{2}\.json$/;
const autoBackupDir = () => path.join(app.getPath('userData'), 'sauvegardes-auto');
const localDay = (d = new Date()) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

function runAutoBackup() {
  try {
    const settings = readData().settings || {};
    if (settings.autoBackup === false || !fs.existsSync(dataFile())) return;
    const dir = autoBackupDir();
    fs.mkdirSync(dir, { recursive: true });
    fs.copyFileSync(dataFile(), path.join(dir, `devoirs-${localDay()}.json`)); // la copie du jour reflète la dernière version
    fs.readdirSync(dir).filter((n) => AUTO_BACKUP_NAME.test(n)).sort().reverse().slice(AUTO_BACKUP_KEEP)
      .forEach((n) => { try { fs.unlinkSync(path.join(dir, n)); } catch (e) { /* ignoré */ } });
  } catch (e) { /* une copie ratée ne doit jamais gêner l'appli */ }
}

// ---------- Raccourci global Ctrl+Alt+D : ouvre « Nouveau devoir » ----------
const GLOBAL_SHORTCUT = 'CommandOrControl+Alt+D';
let shortcutOn = false;
function applyGlobalShortcut(settings) {
  const want = !settings || settings.globalShortcut !== false;
  if (want === shortcutOn) return;
  try {
    if (want) {
      shortcutOn = globalShortcut.register(GLOBAL_SHORTCUT, () => {
        const existed = !!mainWindow;
        const win = showWindow();
        const send = () => win.webContents.send('app:new');
        if (!existed || win.webContents.isLoading()) win.webContents.once('did-finish-load', send); else send();
      });
    } else {
      globalShortcut.unregister(GLOBAL_SHORTCUT);
      shortcutOn = false;
    }
  } catch (e) { shortcutOn = false; }
}

function applySystemSettings(settings) {
  applyGlobalShortcut(settings);
  applyTaskbarBar(settings);
  const n = normalizeSettings(settings && settings.notifications);
  if (n.background) ensureTray(); else destroyTray();
  if (app.isPackaged) {
    try {
      app.setLoginItemSettings({ openAtLogin: n.startup, args: n.background ? ['--hidden'] : [] });
    } catch (e) { /* ignoré */ }
  }
}

// ---------- Notifications ----------
function notify({ title, body, filter, homeworkId }) {
  if (!Notification.isSupported()) return false;
  const s = notifSettings();
  title = T(title);
  body = T(body);
  const opts = { title, body, icon: ICON_PATH, silent: s.sound === 'silent' };
  if (process.platform === 'win32') {
    // 12 : boutons dans la notification (ils relancent l'appli en douce via mesdevoirs://…, sans ouvrir la fenêtre)
    // 15 : son au choix ou silence
    const actions = s.actions && homeworkId
      ? [
        { label: T('Marquer fait'), url: actionUrl('done', homeworkId) },
        { label: T('Rappeler demain'), url: actionUrl('snooze', homeworkId) },
      ]
      : [];
    opts.toastXml = buildToastXml({ title, body, sound: s.sound, actions });
  }
  const n = new Notification(opts);
  liveNotifications.add(n);
  const forget = () => liveNotifications.delete(n);
  n.on('click', () => {
    const existed = !!mainWindow;
    const win = showWindow();
    const send = () => win.webContents.send('notif:open', filter || 'todo');
    // Fenêtre toute neuve (recréée après une fermeture) : on attend que la page soit chargée
    if (!existed || win.webContents.isLoading()) win.webContents.once('did-finish-load', send); else send();
    forget();
  });
  n.on('close', forget);
  n.on('failed', forget);
  n.show();
  return true;
}

function showTrayHintOnce() {
  const st = readNotifState();
  if (st.trayHintShown) return;
  st.trayHintShown = true;
  writeNotifState(st);
  notify({
    title: 'Mes Devoirs reste actif',
    body: "L'application continue de t'envoyer tes rappels depuis la zone de notification. Clic droit sur son icône pour la quitter.",
  });
}

// Envoie les rappels dont l'heure est passée et qui n'ont pas encore été envoyés aujourd'hui
// (si l'appli était fermée à l'heure prévue, ils partent dès son ouverture).
function tick() {
  try {
    const data = readData();
    const s = normalizeSettings(data.settings.notifications);
    const now = new Date();
    if (isPaused(s, now)) return; // 14. mode vacances : rien du tout
    const state = readNotifState();
    const today = ymd(now);
    const out = [];
    let changed = false;

    // Rappel quotidien (liste)
    if (isDue(s, state.lastSent, now)) {
      state.lastSent = today; changed = true;
      const digest = buildDigest(data.homework, s, now);
      if (digest) out.push(digest);
    }

    // 13. Rappel du matin (abandonné s'il est trop tard dans la journée)
    if (s.morning && isDueAt(s.morningTime, state.lastMorning, now)) {
      state.lastMorning = today; changed = true;
      if (isDueAt(s.morningTime, undefined, now, 240)) {
        const m = buildMorning(data.homework, s, now);
        if (m) out.push(m);
      }
    }

    // 11. Une notification par devoir, la veille de l'échéance
    if (s.dueReminder && isDueAt(s.dueTime, state.lastDue, now)) {
      state.lastDue = today; changed = true;
      const list = dueTomorrow(data.homework, now);
      list.slice(0, 5).forEach((h) => out.push(buildReminder(h, now)));
      if (list.length > 5) out.push({ title: `${list.length - 5} autres devoirs pour demain`, body: 'Ouvre la liste pour les voir.', filter: 'today' });
    }

    // Devoirs « rappelés demain » dont l'heure est venue
    const snoozed = state.snoozed && typeof state.snoozed === 'object' ? state.snoozed : {};
    Object.keys(snoozed).forEach((id) => {
      if (snoozed[id] > now.getTime()) return;
      delete snoozed[id]; changed = true;
      const h = data.homework.find((x) => x && x.id === id);
      if (h && !h.done) out.push(buildReminder(h, now));
    });
    state.snoozed = snoozed;

    if (changed) writeNotifState(state);
    out.forEach(notify);
  } catch (e) { /* on réessaiera au prochain passage */ }
}

// ---------- Synchronisation par dossier ----------
const syncState = { lastSync: 0, lastError: '', remoteMtime: 0 };
const syncFilePath = (settings) => {
  const f = settings && settings.syncFolder;
  return typeof f === 'string' && f ? path.join(f, sync.FILE_NAME) : null;
};
const syncView = (d) => ({
  homework: d.homework, trash: d.trash, archive: d.archive,
  subjects: (d.settings && d.settings.subjects) || [], templates: (d.settings && d.settings.templates) || [],
});

// Fusionne l'état local avec le fichier du dossier partagé (et l'écrit si besoin).
// Renvoie { data, changedLocal, ok, error }.
function runSync(data) {
  const file = syncFilePath(data.settings);
  if (!file) return { data, changedLocal: false, ok: false, disabled: true };
  try {
    let remote = { homework: [], trash: [], archive: [], subjects: [], templates: [] };
    let exists = false;
    if (fs.existsSync(file)) {
      const parsed = sync.parseSyncFile(fs.readFileSync(file, 'utf8'));
      if (!parsed.ok) { syncState.lastError = parsed.reason; return { data, changedLocal: false, ok: false, error: parsed.reason }; } // on n'écrase jamais un fichier qu'on ne comprend pas
      remote = parsed.data;
      exists = true;
    }
    const r = sync.mergeData(syncView(data), remote);
    let out = data;
    if (r.changedLocal) {
      out = Object.assign({}, data, {
        homework: r.merged.homework, trash: r.merged.trash, archive: r.merged.archive,
        settings: Object.assign({}, data.settings, { subjects: r.merged.subjects, templates: r.merged.templates }),
      });
    }
    if (r.changedRemote || !exists) writeJson(file, sync.buildSyncFile(syncView(out), os.hostname()));
    syncState.lastSync = Date.now();
    syncState.lastError = '';
    try { syncState.remoteMtime = fs.statSync(file).mtimeMs; } catch (e) { /* pas grave */ }
    return { data: out, changedLocal: r.changedLocal, ok: true };
  } catch (e) {
    syncState.lastError = 'access';
    return { data, changedLocal: false, ok: false, error: 'access' };
  }
}

// Ce que l'interface reçoit quand les données changent en dehors d'elle (synchro, notification, widget)
function pushToMain(data) {
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send('data:changed', {
      homework: data.homework, trash: data.trash, archive: data.archive,
      subjects: data.settings.subjects || null, templates: data.settings.templates || null,
    });
  }
}

// Enregistre un changement venu de l'extérieur de la fenêtre (bouton de notification, widget) puis met tout à jour
function commit(data) {
  writeData(data);
  const r = runSync(data);
  const final = r.changedLocal ? r.data : data;
  if (r.changedLocal) writeData(final);
  pushToMain(final);
  refreshWidget();
}

// Vérifie de temps en temps si l'autre ordinateur a modifié le fichier partagé
function syncPoll() {
  try {
    const d = readData();
    const file = syncFilePath(d.settings);
    if (!file) return;
    let m = 0;
    try { m = fs.statSync(file).mtimeMs; } catch (e) { return; }
    if (m === syncState.remoteMtime) return;
    const r = runSync(d);
    if (r.changedLocal) { writeData(r.data); pushToMain(r.data); refreshWidget(); }
  } catch (e) { /* réessaiera */ }
}

// 12. Actions des boutons de notification (mesdevoirs://done/ID ou mesdevoirs://snooze/ID)
function markDone(data, id, done) {
  const h = data.homework.find((x) => x && x.id === id);
  if (!h || !!h.done === done) return false;
  h.done = done;
  h.doneAt = done ? Date.now() : null;
  h.updatedAt = Date.now();
  if (done && h.repeat && h.date) h.pendingSpawn = true; // l'appli créera le prochain devoir à sa prochaine ouverture
  if (!done && h.spawned) {
    const n = data.homework.find((x) => x.id === h.spawned);
    if (n && !n.done) data.homework = data.homework.filter((x) => x !== n);
    delete h.spawned;
  }
  return true;
}

function handleAction({ action, id, fields }) {
  try {
    const data = readData();
    if (action === 'add' && fields) {
      // L'extension détecte les devoirs automatiquement : on n'ajoute pas deux fois le même (même titre, même jour, pas encore fait)
      const key = (x) => String(x || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/\s+/g, ' ').trim();
      if (data.homework.some((h) => h && !h.done && key(h.title) === key(fields.title) && (h.date || '') === (fields.date || ''))) return;
      const pr = Number(data.settings && data.settings.defaultPriority) || 1;
      data.homework.push({
        id: Date.now().toString(36) + Math.random().toString(36).slice(2, 8), done: false, created: Date.now(), updatedAt: Date.now(),
        title: fields.title, subject: fields.subject, date: fields.date, priority: fields.priority || pr, notes: fields.notes,
        kind: fields.kind || '', minutes: fields.minutes || 0, repeat: '', tags: fields.tags || [], subtasks: [], attachments: [], grade: null, gradeMax: null, coef: null,
      });
      commit(data);
      try { new Notification({ title: 'Mes Devoirs', body: 'Ajouté : ' + fields.title, silent: true }).show(); } catch (e) { /* ignoré */ }
    } else if (action === 'done') {
      if (markDone(data, id, true)) commit(data);
    } else if (action === 'snooze') {
      const s = notifSettings();
      const when = new Date();
      const [hh, mm] = s.morningTime.split(':').map(Number);
      when.setDate(when.getDate() + 1);
      when.setHours(hh, mm, 0, 0);
      const state = readNotifState();
      state.snoozed = Object.assign({}, state.snoozed, { [id]: when.getTime() });
      writeNotifState(state);
    }
  } catch (e) { /* ignoré */ }
}

// ---------- Mini-widget (petite fenêtre toujours visible) ----------
let widgetWin = null;
let widgetCollapsed = false;
const WIDGET_MIN_W = 250;
const WIDGET_MIN_H = 160;
const WIDGET_COLLAPSED_H = 46;
const widgetStateFile = () => path.join(app.getPath('userData'), 'widget-state.json');
function readWidgetState() {
  try { const s = JSON.parse(fs.readFileSync(widgetStateFile(), 'utf8')); return s && typeof s === 'object' ? s : {}; } catch (e) { return {}; }
}
function writeWidgetState(patch) {
  try { writeJson(widgetStateFile(), Object.assign(readWidgetState(), patch)); } catch (e) { /* pas grave */ }
}

function widgetBoundsOk(b) {
  if (!b || ![b.x, b.y, b.width, b.height].every(Number.isFinite)) return false;
  return screen.getAllDisplays().some((d) => {
    const a = d.workArea;
    return b.x + 60 < a.x + a.width && b.x + b.width - 60 > a.x && b.y + 30 < a.y + a.height && b.y + 30 > a.y;
  });
}

function createWidget() {
  if (widgetWin) { widgetWin.show(); return widgetWin; }
  const st = readWidgetState();
  const b = widgetBoundsOk(st.bounds) ? st.bounds : null;
  const area = screen.getPrimaryDisplay().workArea;
  const size = { width: 320, height: 460 };
  widgetCollapsed = st.collapsed === true;
  const win = new BrowserWindow({
    width: b ? Math.max(b.width, WIDGET_MIN_W) : size.width,
    height: widgetCollapsed ? WIDGET_COLLAPSED_H : (b ? b.height : size.height),
    x: b ? b.x : area.x + area.width - size.width - 24,
    y: b ? b.y : area.y + 24,
    minWidth: WIDGET_MIN_W,
    minHeight: widgetCollapsed ? WIDGET_COLLAPSED_H : WIDGET_MIN_H,
    frame: false,
    resizable: true,
    maximizable: false,
    fullscreenable: false,
    skipTaskbar: true,
    alwaysOnTop: st.pinned !== false,
    show: false,
    title: 'Mes Devoirs · widget',
    backgroundColor: '#1a1d27',
    icon: ICON_PATH,
    webPreferences: { preload: path.join(__dirname, 'widget-preload.js'), contextIsolation: true, nodeIntegration: false, sandbox: true },
  });
  win.setMenuBarVisibility(false);
  win.loadFile(path.join(__dirname, 'src', 'widget.html'));
  win.once('ready-to-show', () => win.showInactive());
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  win.webContents.on('will-navigate', (e) => e.preventDefault());
  let t = null;
  const saveBounds = () => {
    clearTimeout(t);
    t = setTimeout(() => {
      if (win.isDestroyed()) return;
      const bb = win.getBounds();
      // Réduit : on garde en mémoire la hauteur d'origine pour la retrouver à l'agrandissement
      if (widgetCollapsed) writeWidgetState({ bounds: Object.assign({}, bb, { height: readWidgetState().fullHeight || size.height }) });
      else writeWidgetState({ bounds: bb, fullHeight: bb.height });
    }, 400);
  };
  win.on('moved', saveBounds);
  win.on('resized', saveBounds);
  win.on('closed', () => { clearTimeout(t); widgetWin = null; closeBarIfOrphan(); });
  widgetWin = win;
  return win;
}

function toggleWidget(force) {
  const want = typeof force === 'boolean' ? force : !widgetWin;
  if (want) createWidget(); else if (widgetWin) widgetWin.close();
  return !!widgetWin;
}

function refreshWidget() {
  if (widgetWin && !widgetWin.isDestroyed()) widgetWin.webContents.send('widget:refresh');
}

// Ce que le widget a le droit de voir. Avec un code de verrouillage, il n'affiche que des nombres.
function widgetPayload() {
  const d = readData();
  const s = d.settings;
  const now = new Date();
  const locked = !!(s.lock && s.lock.hash);
  const open = d.homework.filter((h) => h && !h.done && h.title);
  const days = (h) => (h.date ? daysUntil(h.date, now) : null);
  const base = {
    locked,
    language: uiLang,
    theme: s.theme || 'light',
    accent: s.accent || 'indigo',
    compact: !!s.compact,
    pinned: readWidgetState().pinned !== false,
    collapsed: widgetCollapsed,
    today: {
      total: d.homework.filter((h) => h && h.title && h.date && days(h) === 0).length,
      done: d.homework.filter((h) => h && h.title && h.date && days(h) === 0 && h.done).length,
    },
    counts: {
      late: open.filter((h) => days(h) !== null && days(h) < 0).length,
      today: open.filter((h) => days(h) === 0).length,
      tomorrow: open.filter((h) => days(h) === 1).length,
    },
  };
  if (locked) return Object.assign(base, { items: [], subjects: [] });
  return Object.assign(base, {
    subjects: (s.subjects || []).map((x) => ({ name: x.name, color: x.color })),
    items: open.filter((h) => days(h) !== null && days(h) <= 1).slice(0, 60).map((h) => ({
      id: h.id, title: String(h.title).slice(0, 200), subject: h.subject || '', date: h.date, priority: h.priority || 1, kind: h.kind || '', minutes: h.minutes || 0,
      subtasks: (h.subtasks || []).length, subtasksDone: (h.subtasks || []).filter((x) => x.done).length,
      subtaskList: (h.subtasks || []).slice(0, 30).map((x) => ({ id: String(x.id), text: String(x.text || '').slice(0, 120), done: !!x.done })),
    })),
  });
}

ipcMain.handle('widget:load', () => widgetPayload());
ipcMain.handle('widget:done', (_e, id, done) => {
  const data = readData();
  if (markDone(data, String(id), !!done)) commit(data);
  return true;
});
ipcMain.handle('widget:subtask', (_e, id, subId, done) => {
  const data = readData();
  const h = data.homework.find((x) => x && x.id === String(id));
  const st = h && (h.subtasks || []).find((x) => String(x.id) === String(subId));
  if (!st || !!st.done === !!done) return false;
  st.done = !!done;
  h.updatedAt = Date.now();
  commit(data);
  return true;
});
// Ajout rapide depuis le widget : les champs sont vérifiés ici, le widget n'est pas de confiance
ipcMain.handle('widget:add', (_e, input) => {
  const i = input && typeof input === 'object' ? input : {};
  const title = String(i.title || '').replace(/\s+/g, ' ').trim().slice(0, 120);
  if (!title) return { ok: false };
  const data = readData();
  if (data.settings.lock && data.settings.lock.hash) return { ok: false, locked: true };
  const now = new Date();
  const pad = (n) => String(n).padStart(2, '0');
  const today = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
  const date = /^\d{4}-\d{2}-\d{2}$/.test(String(i.date || '')) ? String(i.date) : today;
  const prio = Number(i.priority);
  const priority = prio >= 1 && prio <= 3 ? prio : (Number(data.settings.defaultPriority) || 1);
  const minutes = Math.min(1440, Math.max(0, Math.round(Number(i.minutes) || 0)));
  const hw = {
    id: require('crypto').randomBytes(8).toString('hex'), done: false, created: Date.now(), updatedAt: Date.now(),
    title, subject: String(i.subject || '').slice(0, 60), date, priority, notes: '',
    kind: String(i.kind || '').slice(0, 20), minutes, repeat: '',
    tags: (Array.isArray(i.tags) ? i.tags : []).slice(0, 10).map((t) => String(t).slice(0, 30)),
    subtasks: [], attachments: [], grade: null, gradeMax: null, coef: null,
  };
  data.homework.push(hw);
  commit(data);
  return { ok: true, title, date };
});
// Réduit le widget à sa barre de titre (et le rétablit)
ipcMain.handle('widget:collapse', (_e, force) => {
  if (!widgetWin || widgetWin.isDestroyed()) return false;
  const want = typeof force === 'boolean' ? force : !widgetCollapsed;
  if (want === widgetCollapsed) return widgetCollapsed;
  const bb = widgetWin.getBounds();
  if (want) {
    writeWidgetState({ collapsed: true, fullHeight: bb.height });
    widgetCollapsed = true;
    widgetWin.setMinimumSize(WIDGET_MIN_W, WIDGET_COLLAPSED_H);
    widgetWin.setBounds({ x: bb.x, y: bb.y, width: bb.width, height: WIDGET_COLLAPSED_H });
  } else {
    const full = Math.max(WIDGET_MIN_H, readWidgetState().fullHeight || 460);
    const area = screen.getDisplayMatching(bb).workArea;
    const y = Math.max(area.y, Math.min(bb.y, area.y + area.height - Math.min(full, area.height)));
    widgetCollapsed = false;
    writeWidgetState({ collapsed: false });
    widgetWin.setMinimumSize(WIDGET_MIN_W, WIDGET_MIN_H);
    widgetWin.setBounds({ x: bb.x, y, width: bb.width, height: Math.min(full, area.height) });
  }
  return widgetCollapsed;
});
ipcMain.handle('widget:open', () => { showWindow(); return true; });
ipcMain.handle('widget:new', () => {
  const existed = !!mainWindow;
  const win = showWindow();
  const send = () => win.webContents.send('app:new');
  if (!existed || win.webContents.isLoading()) win.webContents.once('did-finish-load', send); else send();
  return true;
});
ipcMain.handle('widget:close', () => { if (widgetWin) widgetWin.close(); return true; });
ipcMain.handle('widget:pin', () => {
  if (!widgetWin) return true;
  const pinned = !widgetWin.isAlwaysOnTop();
  widgetWin.setAlwaysOnTop(pinned);
  writeWidgetState({ pinned });
  return pinned;
});
ipcMain.handle('widget:toggle', (_e, force) => toggleWidget(typeof force === 'boolean' ? force : undefined));
ipcMain.handle('widget:state', () => !!widgetWin);

// Boutons de la barre des tâches : seules ces quatre actions sont permises
ipcMain.handle('taskbar:labels', () => ({
  new: T('Nouveau devoir'),
  todo: T('À faire'),
  late: T('En retard'),
  widget: T('Mini-widget'),
}));
ipcMain.handle('taskbar:click', (e, action) => {
  if (!barWin || e.sender !== barWin.webContents) return false;
  if (action === 'new') showWindowAndSend('app:new');
  else if (action === 'todo') showWindowAndSend('notif:open', 'todo');
  else if (action === 'late') showWindowAndSend('notif:open', 'late');
  else if (action === 'widget') toggleWidget();
  else return false;
  return true;
});

const actionFromArgv = (argv) => (argv || []).map(parseActionUrl).find(Boolean) || null;

function startScheduler() {
  setTimeout(tick, 4000);
  setInterval(tick, 30 * 1000);
  setInterval(syncPoll, 30 * 1000);
}

// ---------- IPC ----------
ipcMain.handle('data:load', () => {
  let d = readData();
  const r = runSync(d); // si la synchro est active, on repart de la version fusionnée
  if (r.changedLocal) { d = r.data; writeData(d); }
  return d;
});
ipcMain.handle('data:save', (_e, data) => {
  const d = {
    homework: Array.isArray(data && data.homework) ? data.homework : [],
    trash: Array.isArray(data && data.trash) ? data.trash : [],
    archive: Array.isArray(data && data.archive) ? data.archive : [],
    settings: data && data.settings && typeof data.settings === 'object' ? data.settings : {},
  };
  writeData(d);
  applySystemSettings(d.settings);
  refreshTrayMenu();
  const r = runSync(d);
  if (r.changedLocal) { writeData(r.data); pushToMain(r.data); } // l'autre ordinateur avait du nouveau
  refreshWidget();
  return true;
});

// ----- Synchronisation : choix du dossier, état, synchroniser maintenant -----
ipcMain.handle('sync:pick', async (e) => {
  const win = BrowserWindow.fromWebContents(e.sender) || mainWindow;
  const r = await dialog.showOpenDialog(win, { title: T('Choisir le dossier de synchronisation'), properties: ['openDirectory', 'createDirectory'] });
  if (r.canceled || !r.filePaths[0]) return { ok: false, canceled: true };
  return { ok: true, folder: r.filePaths[0] };
});
ipcMain.handle('sync:now', () => {
  const d = readData();
  const r = runSync(d);
  if (r.changedLocal) { writeData(r.data); refreshWidget(); }
  return {
    ok: !!r.ok, disabled: !!r.disabled, error: r.error || '', lastSync: syncState.lastSync,
    data: r.changedLocal ? { homework: r.data.homework, trash: r.data.trash, archive: r.data.archive, subjects: r.data.settings.subjects || null, templates: r.data.settings.templates || null } : null,
  };
});
ipcMain.handle('sync:status', () => ({ lastSync: syncState.lastSync, error: syncState.lastError }));

// ----- Import d'un emploi du temps depuis un fichier -----
ipcMain.handle('schedule:import', async (e) => {
  try {
    const win = BrowserWindow.fromWebContents(e.sender) || mainWindow;
    const r = await dialog.showOpenDialog(win, {
      title: T('Importer un emploi du temps'),
      properties: ['openFile'],
      filters: [
        { name: T('Emploi du temps (.csv, .txt, .ics, .json)'), extensions: ['csv', 'txt', 'ics', 'json'] },
        { name: T('Tous les fichiers'), extensions: ['*'] },
      ],
    });
    if (r.canceled || !r.filePaths[0]) return { ok: false, canceled: true };
    const file = r.filePaths[0];
    if (fs.statSync(file).size > 1024 * 1024) return { ok: false, reason: 'size' };
    const rows = parseSchedule(fs.readFileSync(file, 'utf8'), path.extname(file).slice(1));
    if (!rows.length) return { ok: false, reason: 'empty' };
    return { ok: true, name: path.basename(file), rows };
  } catch (err) {
    return { ok: false, reason: 'read' };
  }
});

ipcMain.handle('notif:test', () => {
  if (!Notification.isSupported()) return { ok: false };
  const data = readData();
  const digest = buildDigest(data.homework, data.settings.notifications);
  const ok = notify({
    title: 'Les notifications fonctionnent 🎉',
    body: digest ? `${digest.title}\n${digest.body}` : "Tu n'as aucun devoir à rendre bientôt.",
    filter: digest ? digest.filter : 'todo',
  });
  return { ok };
});

// ---------- Sauvegardes (fichiers de mémoire) : export / import ----------
const FILE_FILTERS = [
  { name: 'Sauvegarde Mes Devoirs (.json)', extensions: ['json'] },
  { name: 'Tous les fichiers', extensions: ['*'] },
];
let pendingImport = null; // fichier choisi, lu et nettoyé, en attente de la décision de l'utilisateur

ipcMain.handle('backup:export', async (e, data, parts) => {
  try {
    const win = BrowserWindow.fromWebContents(e.sender) || mainWindow;
    const r = await dialog.showSaveDialog(win, {
      title: T('Exporter une sauvegarde'),
      defaultPath: path.join(app.getPath('documents'), backup.defaultFileName()),
      filters: FILE_FILTERS,
    });
    if (r.canceled || !r.filePath) return { ok: false, canceled: true };
    const file = backup.buildBackup(data, parts, app.getVersion());
    writeJson(r.filePath, file);
    return {
      ok: true,
      name: path.basename(r.filePath),
      dir: path.dirname(r.filePath),
      homework: file.homework ? file.homework.length : null,
      subjects: file.subjects ? file.subjects.length : null,
    };
  } catch (err) {
    return { ok: false, reason: 'write' };
  }
});

ipcMain.handle('backup:pick', async (e) => {
  pendingImport = null;
  try {
    const win = BrowserWindow.fromWebContents(e.sender) || mainWindow;
    const r = await dialog.showOpenDialog(win, {
      title: T('Importer une sauvegarde'),
      properties: ['openFile'],
      filters: FILE_FILTERS,
    });
    if (r.canceled || !r.filePaths[0]) return { ok: false, canceled: true };
    const file = r.filePaths[0];
    if (fs.statSync(file).size > backup.MAX_FILE_BYTES) return { ok: false, reason: 'size' };
    const parsed = backup.parseBackup(fs.readFileSync(file, 'utf8'));
    if (!parsed.ok) return parsed;
    pendingImport = parsed.data;
    return { ok: true, name: path.basename(file), counts: parsed.counts, exportedAt: parsed.exportedAt };
  } catch (err) {
    return { ok: false, reason: 'read' };
  }
});

ipcMain.handle('backup:apply', (_e, current, options) => {
  if (!pendingImport) return { ok: false, reason: 'none' };
  try {
    // Copie de secours de l'état actuel avant de toucher à quoi que ce soit
    try { writeJson(path.join(app.getPath('userData'), 'avant-import.json'), { saved: new Date().toISOString(), ...current }); } catch (err) { /* pas bloquant */ }
    const r = backup.applyImport(current, pendingImport, options);
    pendingImport = null;
    return { ok: true, state: r.state, report: r.report };
  } catch (err) {
    return { ok: false, reason: 'apply' };
  }
});

ipcMain.handle('backup:cancel', () => { pendingImport = null; return true; });

// ---------- Impression et PDF ----------
// La page se met en forme toute seule pour l'impression (feuille « #printSheet » dans la feuille de style)
ipcMain.handle('autobackup:list', () => {
  try {
    const dir = autoBackupDir();
    return fs.readdirSync(dir).filter((n) => AUTO_BACKUP_NAME.test(n)).sort().reverse().map((name) => {
      let count = 0;
      try { const d = JSON.parse(fs.readFileSync(path.join(dir, name), 'utf8')); count = Array.isArray(d.homework) ? d.homework.length : 0; } catch (e) { /* copie illisible */ }
      return { name, date: name.slice(8, 18), count };
    });
  } catch (e) { return []; }
});
ipcMain.handle('autobackup:restore', (_e, name) => {
  try {
    if (typeof name !== 'string' || !AUTO_BACKUP_NAME.test(name)) return false;
    const data = JSON.parse(fs.readFileSync(path.join(autoBackupDir(), name), 'utf8'));
    if (!data || !Array.isArray(data.homework)) return false;
    if (fs.existsSync(dataFile())) fs.copyFileSync(dataFile(), path.join(app.getPath('userData'), 'avant-restauration.json'));
    writeData(data);
    applySystemSettings(data.settings || {});
    refreshTrayMenu();
    refreshWidget();
    return true;
  } catch (e) { return false; }
});
ipcMain.handle('ics:save', async (e, text, name) => {
  try {
    if (typeof text !== 'string' || text.length > 5 * 1024 * 1024) return { ok: false, error: true };
    const win = BrowserWindow.fromWebContents(e.sender);
    const safe = String(name || 'mes-devoirs.ics').replace(/[^\w.-]/g, '-').slice(0, 80);
    const r = await dialog.showSaveDialog(win, { defaultPath: safe, filters: [{ name: 'Calendrier', extensions: ['ics'] }] });
    if (r.canceled || !r.filePath) return { ok: false };
    fs.writeFileSync(r.filePath, text, 'utf8');
    return { ok: true };
  } catch (err) { return { ok: false, error: true }; }
});
ipcMain.handle('print:run', (e) => new Promise((resolve) => {
  try {
    e.sender.print({ printBackground: true }, (ok, reason) => resolve({ ok: !!ok, reason: String(reason || '') }));
  } catch (err) { resolve({ ok: false, reason: 'error' }); }
}));

ipcMain.handle('print:pdf', async (e, name) => {
  const win = BrowserWindow.fromWebContents(e.sender) || undefined;
  let base = String(name || 'MesDevoirs.pdf').replace(/[\\/:*?"<>|]+/g, '-').slice(0, 80);
  if (!/\.pdf$/i.test(base)) base += '.pdf';
  const r = await dialog.showSaveDialog(win, {
    title: T('Enregistrer en PDF'),
    defaultPath: path.join(app.getPath('documents'), base),
    filters: [{ name: 'PDF', extensions: ['pdf'] }],
  });
  if (r.canceled || !r.filePath) return { ok: false, canceled: true };
  try {
    const buf = await e.sender.printToPDF({ printBackground: true, pageSize: 'A4' });
    fs.writeFileSync(r.filePath, buf);
    return { ok: true, path: r.filePath };
  } catch (err) { return { ok: false }; }
});

// ---------- Fichiers joints et liens ----------
// Types de fichiers qu'on refuse d'ouvrir depuis l'appli (un fichier de données importé pourrait y pointer)
const UNSAFE_EXT = new Set([
  '.exe', '.com', '.bat', '.cmd', '.msi', '.msp', '.scr', '.pif', '.cpl', '.dll', '.sys', '.lnk', '.url', '.reg', '.inf',
  '.ps1', '.psm1', '.vbs', '.vbe', '.js', '.jse', '.wsf', '.wsh', '.hta', '.jar', '.appx', '.msix', '.application', '.scf', '.gadget',
]);

ipcMain.handle('file:pick', async (e) => {
  const win = BrowserWindow.fromWebContents(e.sender) || undefined;
  const r = await dialog.showOpenDialog(win, { title: T('Joindre un fichier'), properties: ['openFile', 'multiSelections'] });
  if (r.canceled) return [];
  return r.filePaths.slice(0, 10).map((p) => ({ path: p, name: path.basename(p) }));
});

ipcMain.handle('file:open', async (_e, filePath) => {
  if (typeof filePath !== 'string' || !path.isAbsolute(filePath)) return { ok: false, reason: 'invalid' };
  if (UNSAFE_EXT.has(path.extname(filePath).toLowerCase())) return { ok: false, reason: 'unsafe' };
  let st;
  try { st = fs.statSync(filePath); } catch (err) { return { ok: false, reason: 'missing' }; }
  if (!st.isFile()) return { ok: false, reason: 'invalid' };
  const failure = await shell.openPath(filePath);
  return failure ? { ok: false, reason: 'error' } : { ok: true };
});

ipcMain.handle('link:open', (_e, url) => {
  try {
    const u = new URL(String(url));
    if (u.protocol === 'http:' || u.protocol === 'https:') { shell.openExternal(u.href); return true; }
  } catch (err) { /* lien invalide */ }
  return false;
});

ipcMain.handle('app:version', () => app.getVersion());
ipcMain.handle('update:check', async (_e, _repo, tag) => {
  const r = await checkForUpdate(UPDATE_REPO, app.getVersion(), tag);
  // L'adresse du fichier reste côté principal : l'interface ne peut pas choisir quoi télécharger
  lastAsset = r && r.asset ? r.asset : null;
  if (r && r.asset) r.asset = { name: r.asset.name, size: r.asset.size };
  return r;
});

// Télécharge l'installeur adapté à l'architecture de ce PC, puis l'ouvre et ferme l'appli
ipcMain.handle('update:download', async (e) => {
  if (!lastAsset || !ASSET_URL.test(lastAsset.url)) return { ok: false, reason: 'no-asset' };
  if (downloading) return { ok: false, reason: 'busy' };
  downloading = true;
  try {
    const dir = path.join(app.getPath('temp'), 'MesDevoirs-update');
    try { fs.rmSync(dir, { recursive: true, force: true }); } catch (err) { /* anciens fichiers : pas grave */ }
    const dest = path.join(dir, path.basename(lastAsset.name));

    let lastSent = 0;
    const r = await downloadFile({
      url: lastAsset.url,
      dest,
      expectedSize: lastAsset.size,
      sha256: lastAsset.sha256,
      onProgress: (p) => {
        const t = Date.now();
        if (t - lastSent < 100 && p.received !== p.total) return;
        lastSent = t;
        if (!e.sender.isDestroyed()) e.sender.send('update:progress', p);
      },
    });
    if (!r.ok) return r;

    const openError = await shell.openPath(dest); // ouvre l'installateur (.msi sous Windows, .dmg sur Mac)
    if (openError) return { ok: false, reason: 'launch' };

    // On ferme l'appli pour que l'installateur puisse remplacer ses fichiers
    setTimeout(() => { isQuitting = true; app.quit(); }, 2000);
    return { ok: true };
  } finally {
    downloading = false;
  }
});
ipcMain.handle('update:list', () => listReleases(UPDATE_REPO));
ipcMain.handle('update:open', (_e, url) => {
  // On n'ouvre que des pages GitHub
  if (typeof url === 'string' && /^https:\/\/github\.com\//.test(url)) {
    shell.openExternal(url);
    return true;
  }
  return false;
});

// ---------- Petit serveur local pour l'extension navigateur (127.0.0.1 uniquement) ----------
// Permet à l'extension de savoir si l'appli est installée/lancée, et d'ajouter un devoir sans fenêtre de confirmation.
const EXT_PORT = 47653;
function startExtensionServer() {
  const okOrigin = (o) => !o || /^(chrome|moz|safari-web)-extension:\/\//.test(o) || /^extension:\/\//.test(o);
  const server = http.createServer((req, res) => {
    const origin = req.headers.origin || '';
    const host = String(req.headers.host || '');
    // Refuse les pages web (et les attaques par « DNS rebinding ») : seules les extensions peuvent parler à l'appli
    if (!okOrigin(origin) || !/^(127\.0\.0\.1|localhost):\d+$/.test(host)) { res.writeHead(403); res.end(); return; }
    const headers = { 'Content-Type': 'application/json' };
    if (origin) { headers['Access-Control-Allow-Origin'] = origin; headers['Access-Control-Allow-Headers'] = 'Content-Type'; }
    if (req.method === 'OPTIONS') { res.writeHead(204, headers); res.end(); return; }
    if (req.method === 'GET' && req.url === '/ping') { res.writeHead(200, headers); res.end('{"ok":true,"app":"mes-devoirs"}'); return; }
    // Infos pour l'extension : version, matières (pour la liste déroulante) et compteurs du jour
    if (req.method === 'GET' && req.url === '/info') {
      const d = readData();
      const now = new Date();
      const open = d.homework.filter((h) => h && !h.done && h.title && h.date);
      const n = (fn) => open.filter((h) => fn(daysUntil(h.date, now))).length;
      res.writeHead(200, headers);
      res.end(JSON.stringify({
        ok: true, app: 'mes-devoirs', version: app.getVersion(),
        subjects: (d.settings.subjects || []).map((x) => ({ name: String(x.name), color: x.color })),
        counts: { late: n((x) => x < 0), today: n((x) => x === 0), tomorrow: n((x) => x === 1) },
      }));
      return;
    }
    if (req.method === 'POST' && req.url === '/add') {
      let body = '';
      req.on('data', (c) => { body += c; if (body.length > 10000) req.destroy(); });
      req.on('end', () => {
        try {
          const f = JSON.parse(body);
          const a = parseActionUrl('mesdevoirs://add?' + new URLSearchParams({
            title: String(f.title || ''), subject: String(f.subject || ''), date: String(f.date || ''), notes: String(f.notes || ''),
            priority: String(f.priority || ''), minutes: String(f.minutes || ''), kind: String(f.kind || ''),
            tags: Array.isArray(f.tags) ? f.tags.map((t) => String(t).replace(/,/g, ' ')).join(',') : '',
          }));
          if (!a) { res.writeHead(400, headers); res.end('{"ok":false}'); return; }
          handleAction(a);
          res.writeHead(200, headers); res.end('{"ok":true}');
        } catch (e) { res.writeHead(400, headers); res.end('{"ok":false}'); }
      });
      return;
    }
    res.writeHead(404, headers); res.end();
  });
  server.on('error', () => { /* port déjà pris : l'extension se rabattra sur mesdevoirs:// */ });
  server.listen(EXT_PORT, '127.0.0.1');
}

// ---------- Démarrage ----------
// Une seule instance à la fois
const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
} else {
  app.on('second-instance', (_e, argv) => {
    const a = actionFromArgv(argv);
    if (a) handleAction(a); else showWindow();
  });
  // macOS : les adresses mesdevoirs://… arrivent par cet événement (extension navigateur)
  app.on('open-url', (e, url) => { e.preventDefault(); const a = parseActionUrl(url); if (a) handleAction(a); });
  app.on('before-quit', () => { isQuitting = true; runAutoBackup(); });
  app.on('will-quit', () => { try { globalShortcut.unregisterAll(); } catch (e) { /* ignoré */ } });

  app.whenReady().then(() => {
    // Windows : pas de barre de menu. Mac : menu minimal, sans lui Cmd+C / Cmd+V / Cmd+Q ne marchent pas.
    if (process.platform === 'darwin') {
      Menu.setApplicationMenu(Menu.buildFromTemplate([
        { role: 'appMenu' },
        { role: 'editMenu' },
        { role: 'windowMenu' },
      ]));
    } else {
      Menu.setApplicationMenu(null);
    }
    const settings = readData().settings;
    // Lancé par Windows au démarrage : on reste discret dans la zone de notification
    const launchAction = actionFromArgv(process.argv);
    const bg = normalizeSettings(settings.notifications).background;
    const startHidden = (process.argv.includes('--hidden') || !!launchAction) && bg;
    // Lancé par un bouton de notification alors que l'appli était fermée : on fait l'action et on repart
    if (launchAction) {
      handleAction(launchAction);
      if (!bg) { isQuitting = true; app.quit(); return; }
    }
    if (app.isPackaged) { try { app.setAsDefaultProtocolClient('mesdevoirs'); } catch (e) { /* ignoré */ } }
    createWindow(startHidden);
    startExtensionServer();
    applySystemSettings(settings);
    if (settings.widgetAuto === true) createWidget();
    startScheduler();
    runAutoBackup();
    setInterval(runAutoBackup, 60 * 60 * 1000);
    app.on('activate', () => showWindow());
  });

  app.on('window-all-closed', () => {
    if (process.platform === 'darwin') return;
    // En mode « arrière-plan », fermer la fenêtre ne quitte pas l'appli (elle reste dans la zone de notification)
    if (!isQuitting && notifSettings().background) return;
    if (!isQuitting && widgetWin) return; // le mini-widget reste ouvert
    app.quit();
  });
}
