'use strict';

// Sauvegarde automatique (liste et restauration), simulateur d'objectif de moyenne, alerte de surcharge,
// export .ics et planning de révisions avant un contrôle.
// Chargé après renderer.js et grades.js : utilise state, $, persist, render, todayStr, showToast.
(function () {
  const api = window.devoirsAPI;
  const DAY = 86400000;
  const DEFAULT_MINUTES = 30; // durée comptée pour un devoir sans durée
  const pad = (n) => String(n).padStart(2, '0');
  const locale = () => (state.settings.language === 'en' ? 'en-GB' : 'fr-FR');
  const keyOf = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  const parse = (k) => new Date(`${k}T12:00:00`);
  const addDays = (k, n) => { const d = parse(k); d.setDate(d.getDate() + n); return keyOf(d); };
  const longDay = (k) => parse(k).toLocaleDateString(locale(), { weekday: 'short', day: 'numeric', month: 'short' });
  const num = (n) => Number(n).toLocaleString(locale(), { maximumFractionDigits: 2 });
  const hm = (min) => {
    const h = Math.floor(min / 60);
    const m = min % 60;
    return h ? (m ? `${h} h ${pad(m)}` : `${h} h`) : `${m} min`;
  };
  const live = () => state.homework.filter((h) => h && !h.done && !h.deletedAt);

  function make(tag, cls, text) {
    const n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text !== undefined) n.textContent = text;
    return n;
  }

  // ---------- Alerte de surcharge ----------
  const limit = () => (state.settings.overloadMinutes === undefined ? 180 : Number(state.settings.overloadMinutes) || 0);

  function loads() {
    const map = new Map();
    live().forEach((h) => {
      if (!h.date) return;
      map.set(h.date, (map.get(h.date) || 0) + (h.minutes > 0 ? h.minutes : DEFAULT_MINUTES));
    });
    return map;
  }

  let banner = null;
  function renderBanner() {
    if (!banner) {
      banner = make('div', 'overload-bar');
      banner.setAttribute('role', 'status');
      banner.hidden = true;
      $('calendar').parentNode.insertBefore(banner, $('calendar'));
    }
    const lim = limit();
    const away = (window.grades && window.grades.isOpen()) || (window.notes && window.notes.isOpen());
    const t = todayStr();
    const last = addDays(t, 14);
    const days = away || !lim ? [] : [...loads()].filter(([k, v]) => v > lim && k >= t && k <= last).sort((a, b) => a[0].localeCompare(b[0]));
    banner.hidden = !days.length;
    if (!days.length) return;
    const shown = days.slice(0, 3).map(([k, v]) => `${longDay(k)} (${hm(v)})`).join(', ');
    const more = days.length > 3 ? ` +${days.length - 3}` : '';
    banner.replaceChildren(
      make('strong', '', days.length > 1 ? 'Jours très chargés : ' : 'Jour très chargé : '),
      make('span', '', shown + more),
      make('small', '', ` · plus de ${hm(lim)} de travail prévu. Déplace un devoir ou change le seuil dans Paramètres → Devoirs.`),
    );
  }

  function markCalendar() {
    const lim = limit();
    const map = loads();
    document.querySelectorAll('.cal-day[data-date]').forEach((cell) => {
      const v = map.get(cell.dataset.date) || 0;
      const over = lim > 0 && v > lim;
      cell.classList.toggle('overload', over);
      if (over) cell.title = `Journée chargée : ${hm(v)} prévues · Ajouter un devoir ce jour-là`;
    });
  }

  // ---------- Simulateur d'objectif de moyenne ----------
  let sim = null;
  function buildSim() {
    const body = document.querySelector('#gradesPage .grades-body');
    if (!body || sim) return;
    sim = make('section', 'g-sim');
    sim.id = 'gSim';
    sim.innerHTML = '<h3>Simulateur d\'objectif</h3>'
      + '<p class="g-sim-sub">Quelle note viser au prochain contrôle pour atteindre la moyenne que tu veux ?</p>'
      + '<div class="g-sim-row">'
      + '<label>Matière<select id="gsSubject"></select></label>'
      + '<label>Objectif /20<input id="gsGoal" type="number" min="1" max="20" step="0.1" inputmode="decimal"></label>'
      + '<label>Coefficient<input id="gsCoef" type="number" min="0.5" max="10" step="0.5" value="1" inputmode="decimal"></label>'
      + '</div><p class="g-sim-out" id="gsOut" role="status"></p>';
    body.insertBefore(sim, $('gSubjects'));
    $('gsSubject').addEventListener('change', () => { loadGoal(); updateSim(); });
    $('gsGoal').addEventListener('input', () => { saveGoal(); updateSim(); });
    $('gsCoef').addEventListener('input', updateSim);
    new MutationObserver(() => { if (window.grades.isOpen()) updateSim(); }).observe($('gSubjects'), { childList: true });
  }

  const goalKey = () => $('gsSubject').value.trim().toLowerCase();
  function loadGoal() {
    const goals = state.settings.goals || {};
    const g = goals[goalKey()];
    const row = window.grades.compute().rows.find((r) => r.name === $('gsSubject').value);
    $('gsGoal').value = g || (row ? String(Math.min(20, Math.ceil(row.avg + 0.5))) : '12');
  }
  function saveGoal() {
    const v = Number($('gsGoal').value);
    if (!$('gsSubject').value || !(v > 0 && v <= 20)) return;
    if (!state.settings.goals || typeof state.settings.goals !== 'object') state.settings.goals = {};
    state.settings.goals[goalKey()] = Math.round(v * 100) / 100;
    persist();
  }

  function updateSim() {
    if (!sim) return;
    const rows = window.grades.compute().rows.filter((r) => r.name);
    const sel = $('gsSubject');
    const names = rows.map((r) => r.name);
    const out = $('gsOut');
    sim.classList.toggle('empty', !rows.length);
    if (names.join('|') !== [...sel.options].map((o) => o.value).join('|')) {
      const keep = sel.value;
      sel.replaceChildren(...names.map((n) => { const o = make('option', '', n); o.value = n; return o; }));
      if (names.includes(keep)) sel.value = keep;
      loadGoal();
    }
    ['gsSubject', 'gsGoal', 'gsCoef'].forEach((id) => { $(id).disabled = !rows.length; });
    if (!rows.length) { out.textContent = 'Ajoute une note dans une matière pour utiliser le simulateur.'; out.className = 'g-sim-out'; return; }
    const row = rows.find((r) => r.name === sel.value) || rows[0];
    const goal = Number($('gsGoal').value);
    const coef = Number($('gsCoef').value);
    if (!(goal > 0 && goal <= 20) || !(coef > 0)) { out.textContent = 'Entre un objectif entre 1 et 20 et un coefficient.'; out.className = 'g-sim-out'; return; }
    const total = row.coef + coef;
    const need = (goal * total - row.sum) / coef;
    const floor = row.sum / total;       // moyenne si le prochain contrôle est à 0
    const ceiling = (row.sum + 20 * coef) / total; // moyenne si le prochain contrôle est à 20
    let msg;
    let cls = 'g-sim-out';
    if (need <= 0) {
      msg = `Objectif déjà assuré : même avec 0/20, ta moyenne reste à ${num(floor)}.`;
      cls += ' ok';
    } else if (need > 20) {
      msg = `Impossible avec un seul contrôle : même 20/20 monte ta moyenne à ${num(ceiling)} seulement (actuellement ${num(row.avg)}).`;
      cls += ' bad';
    } else {
      msg = `Il te faut au moins ${num(Math.ceil(need * 10) / 10)}/20 au prochain contrôle (coef ${num(coef)}) pour atteindre ${num(goal)} de moyenne en ${row.name} (actuellement ${num(row.avg)}).`;
      cls += need > 16 ? ' hard' : ' ok';
    }
    out.textContent = msg;
    out.className = cls;
  }

  // ---------- Export .ics ----------
  const esc = (s) => String(s).replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\r?\n/g, '\\n');
  function fold(line) {
    const enc = new TextEncoder();
    const out = [];
    let cur = '';
    let bytes = 0;
    for (const ch of line) {
      const b = enc.encode(ch).length;
      if (bytes + b > 73) { out.push(cur); cur = ` ${ch}`; bytes = 1 + b; } else { cur += ch; bytes += b; }
    }
    out.push(cur);
    return out.join('\r\n');
  }

  function buildIcs() {
    const stamp = new Date().toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');
    const lines = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Mes Devoirs//FR', 'CALSCALE:GREGORIAN', 'X-WR-CALNAME:Mes Devoirs'];
    const items = live().filter((h) => h.date).sort((a, b) => a.date.localeCompare(b.date));
    items.forEach((h) => {
      lines.push('BEGIN:VEVENT', `UID:${h.id}@mesdevoirs`, `DTSTAMP:${stamp}`,
        `DTSTART;VALUE=DATE:${h.date.replace(/-/g, '')}`, `DTEND;VALUE=DATE:${addDays(h.date, 1).replace(/-/g, '')}`,
        `SUMMARY:${esc((h.subject ? `${h.subject} : ` : '') + h.title)}`);
      const desc = [];
      if (h.notes) desc.push(h.notes);
      (h.subtasks || []).forEach((s) => desc.push(`- ${s.title || s.text || ''}`.trim()));
      if (h.minutes > 0) desc.push(`Durée prévue : ${hm(h.minutes)}`);
      if (desc.length) lines.push(`DESCRIPTION:${esc(desc.join('\n'))}`);
      if (h.kind === 'controle') lines.push('CATEGORIES:Contrôle');
      else if (h.kind === 'expose') lines.push('CATEGORIES:Exposé');
      else if (h.subject) lines.push(`CATEGORIES:${esc(h.subject)}`);
      lines.push(`PRIORITY:${h.priority === 3 ? 1 : h.priority === 2 ? 5 : 9}`);
      const rule = { daily: 'DAILY', weekly: 'WEEKLY', monthly: 'MONTHLY' }[h.repeat];
      if (rule) lines.push(`RRULE:FREQ=${rule}`);
      lines.push('END:VEVENT');
    });
    lines.push('END:VCALENDAR');
    return { text: `${lines.map(fold).join('\r\n')}\r\n`, count: items.length };
  }

  async function exportIcs() {
    const { text, count } = buildIcs();
    if (!count) { showToast('Aucun devoir à faire avec une date : rien à exporter.'); return; }
    const r = await api.saveIcs(text, 'mes-devoirs.ics');
    if (r && r.ok) showToast(`${count} devoir${count > 1 ? 's' : ''} exporté${count > 1 ? 's' : ''} (.ics)`);
    else if (r && r.error) showToast("L'export n'a pas marché.");
  }

  // ---------- Planning de révisions ----------
  const OFFSETS = [1, 3, 6, 10, 14, 18]; // jours avant le contrôle (révision espacée)
  const upcomingTests = () => live().filter((h) => h.kind === 'controle' && h.date && h.date > todayStr()).sort((a, b) => a.date.localeCompare(b.date));

  function plan(test, count, minutes) {
    const span = Math.round((parse(test.date) - parse(todayStr())) / DAY);
    if (span < 1) return [];
    const lim = limit();
    const map = loads();
    const taken = new Set();
    const out = [];
    OFFSETS.filter((o) => o <= span).slice(0, count).forEach((o) => {
      let fallback = null;
      let chosen = null;
      for (const shift of [0, 1, -1, 2]) { // si le jour est chargé : un jour plus tôt, plus tard, deux jours plus tôt
        const off = o + shift;
        if (off < 1 || off > span) continue;
        const k = addDays(test.date, -off);
        if (taken.has(k)) continue;
        if (fallback === null) fallback = k;
        if (!lim || (map.get(k) || 0) + minutes <= lim) { chosen = k; break; }
      }
      chosen = chosen || fallback;
      if (!chosen) return;
      taken.add(chosen);
      map.set(chosen, (map.get(chosen) || 0) + minutes);
      out.push({ date: chosen, over: lim > 0 && map.get(chosen) > lim });
    });
    return out.sort((a, b) => a.date.localeCompare(b.date));
  }

  let dlg = null;
  function buildDialog() {
    if (dlg) return;
    dlg = make('dialog', 'rev-dialog');
    dlg.innerHTML = '<h3>Planning de révisions</h3>'
      + '<p class="rev-sub">Des séances espacées avant le contrôle, ajoutées comme devoirs. Les jours déjà chargés sont évités.</p>'
      + '<label>Contrôle<select id="rvTest"></select></label>'
      + '<div class="rev-row">'
      + '<label>Séances<select id="rvCount"><option>2</option><option selected>3</option><option>4</option><option>5</option><option>6</option></select></label>'
      + '<label>Durée<select id="rvMin"><option value="20">20 min</option><option value="30" selected>30 min</option><option value="45">45 min</option><option value="60">1 h</option></select></label>'
      + '</div><ul class="rev-list" id="rvList"></ul><p class="rev-msg" id="rvMsg"></p>'
      + '<div class="rev-actions"><button type="button" class="ghost" id="rvCancel">Annuler</button><button type="button" class="primary" id="rvAdd">Ajouter au planning</button></div>';
    document.body.appendChild(dlg);
    ['rvTest', 'rvCount', 'rvMin'].forEach((id) => $(id).addEventListener('change', updatePreview));
    $('rvCancel').addEventListener('click', () => dlg.close());
    $('rvAdd').addEventListener('click', addRevisions);
    dlg.addEventListener('click', (e) => { if (e.target === dlg) dlg.close(); });
  }

  const selectedTest = () => upcomingTests().find((h) => h.id === $('rvTest').value) || null;

  function updatePreview() {
    const test = selectedTest();
    const list = $('rvList');
    list.replaceChildren();
    if (!test) { $('rvAdd').disabled = true; return; }
    const minutes = Number($('rvMin').value);
    const sessions = plan(test, Number($('rvCount').value), minutes);
    sessions.forEach((s, i) => list.append(make('li', s.over ? 'over' : '', `Séance ${i + 1} : ${longDay(s.date)}${s.over ? ' (jour déjà chargé)' : ''}`)));
    const done = state.homework.filter((h) => h.revisionOf === test.id && !h.done).length;
    $('rvMsg').textContent = !sessions.length
      ? 'Ce contrôle est trop proche pour planifier des séances.'
      : (done ? `${done} séance${done > 1 ? 's' : ''} de révision déjà prévue${done > 1 ? 's' : ''} pour ce contrôle.` : '');
    $('rvAdd').disabled = !sessions.length;
  }

  function openRevisions() {
    const tests = upcomingTests();
    if (!tests.length) { showToast('Aucun contrôle à venir : ajoute un devoir de type « Contrôle » avec une date.'); return; }
    buildDialog();
    $('rvTest').replaceChildren(...tests.map((h) => {
      const o = make('option', '', `${h.subject ? `${h.subject} : ` : ''}${h.title} · ${longDay(h.date)}`);
      o.value = h.id;
      return o;
    }));
    updatePreview();
    dlg.showModal();
  }

  function addRevisions() {
    const test = selectedTest();
    if (!test) return;
    const minutes = Number($('rvMin').value);
    const sessions = plan(test, Number($('rvCount').value), minutes);
    if (!sessions.length) return;
    const ids = [];
    sessions.forEach((s, i) => {
      const id = uid();
      ids.push(id);
      state.homework.push({
        id, done: false, created: Date.now(), title: `Réviser : ${test.title}`.slice(0, 120), subject: test.subject || '', date: s.date,
        priority: i === sessions.length - 1 ? 2 : 1, notes: `Séance ${i + 1}/${sessions.length} avant le contrôle du ${longDay(test.date)}.`,
        kind: '', minutes, repeat: '', tags: [], subtasks: [], attachments: [], grade: null, gradeMax: null, coef: null, revisionOf: test.id,
      });
    });
    persist();
    render();
    dlg.close();
    showToast(`${ids.length} séance${ids.length > 1 ? 's' : ''} de révision ajoutée${ids.length > 1 ? 's' : ''}`, 'Annuler', () => {
      state.homework = state.homework.filter((h) => !ids.includes(h.id));
      persist();
      render();
    });
  }

  // ---------- Sauvegardes automatiques ----------
  async function renderBackups() {
    const box = $('abList');
    if (!box) return;
    let files = [];
    try { files = await api.listAutoBackups(); } catch (e) { files = []; }
    if (!files.length) { box.replaceChildren(make('p', 'hint', 'Aucune copie pour le moment : la première est faite à la prochaine ouverture.')); return; }
    box.replaceChildren(...files.map((f) => {
      const row = make('div', 'ab-row');
      const label = make('span', 'ab-date', parse(f.date).toLocaleDateString(locale(), { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' }));
      const info = make('small', '', `${f.count} devoir${f.count > 1 ? 's' : ''}`);
      const btn = make('button', 'ghost small', 'Restaurer');
      btn.type = 'button';
      btn.addEventListener('click', () => restore(f));
      row.append(make('div', 'ab-info', ''), btn);
      row.firstChild.append(label, info);
      return row;
    }));
  }

  async function restore(f) {
    if (!confirm(`Restaurer la copie du ${parse(f.date).toLocaleDateString(locale(), { day: 'numeric', month: 'long' })} ?\nTes données actuelles seront gardées dans un fichier « avant-restauration ».`)) return;
    try { clearTimeout(saveTimer); saveTimer = null; } catch (e) { /* pas de sauvegarde en attente */ }
    const ok = await api.restoreAutoBackup(f.name);
    if (ok) location.reload(); else showToast('La restauration a échoué.');
  }

  // ---------- Branchement ----------
  function init() {
    const s = state.settings;
    buildSim();
    $('s-autobackup').checked = s.autoBackup !== false;
    $('s-autobackup').addEventListener('change', (e) => { state.settings.autoBackup = e.target.checked; persist(); });
    $('s-gshortcut').checked = s.globalShortcut !== false;
    $('s-gshortcut').addEventListener('change', (e) => { state.settings.globalShortcut = e.target.checked; persist(); });
    $('s-overload').value = String(limit());
    $('s-overload').addEventListener('change', (e) => { state.settings.overloadMinutes = Number(e.target.value); persist(); render(); });
    $('ab-refresh').addEventListener('click', renderBackups);
    $('icsBtn').addEventListener('click', exportIcs);
    $('revBtn').addEventListener('click', openRevisions);
    renderBackups();
  }

  function renderAll() {
    renderBanner();
    markCalendar();
    if (sim && window.grades.isOpen()) updateSim();
  }

  window.plus = { init, render: renderAll };
}());
