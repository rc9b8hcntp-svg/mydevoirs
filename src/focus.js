'use strict';

// Minuteur « Focus » (méthode Pomodoro) : bouton rond en bas à droite, carte épurée avec anneau de progression.
//  - 3 modes : Focus 25 min, Pause 5 min, Longue pause 15 min (une longue pause toutes les 4 sessions),
//  - l'heure de fin est mémorisée : le minuteur reste juste même si la fenêtre est réduite ou rechargée,
//  - son + notification à la fin, temps affiché dans le titre de la fenêtre,
//  - compteur de sessions du jour, raccourci Alt+P. Aucune donnée de devoirs n'est touchée.
(function () {
  if (window.__mdFocus) return;
  window.__mdFocus = true;

  const KEY = 'mesdevoirs.focus';
  const DUR = { focus: 25, short: 5, long: 15 };
  const C = 2 * Math.PI * 52; // circonférence de l'anneau
  const FR = {
    focus: 'Focus', short: 'Pause', long: 'Longue pause',
    start: 'Démarrer', pause: 'Pause', resume: 'Reprendre', reset: 'Réinitialiser',
    open: 'Minuteur Focus (Alt+P)', label: 'Minuteur Focus',
    today: (n) => (n === 0 ? 'Aucune session aujourd’hui' : n + (n > 1 ? ' sessions' : ' session') + ' aujourd’hui'),
    doneTitle: 'Session terminée', doneFocus: 'Bien joué ! Prends une pause.', doneBreak: 'Pause finie, on reprend ?',
  };
  const EN = {
    focus: 'Focus', short: 'Break', long: 'Long break',
    start: 'Start', pause: 'Pause', resume: 'Resume', reset: 'Reset',
    open: 'Focus timer (Alt+P)', label: 'Focus timer',
    today: (n) => (n === 0 ? 'No session today' : n + (n > 1 ? ' sessions' : ' session') + ' today'),
    doneTitle: 'Session finished', doneFocus: 'Well done! Take a break.', doneBreak: 'Break over, ready to go?',
  };
  const T = () => (/^en/i.test(document.documentElement.lang || '') ? EN : FR);

  const store = {
    get(k) { try { return localStorage.getItem(k); } catch (e) { return null; } },
    set(k, v) { try { localStorage.setItem(k, v); } catch (e) { /* stockage indisponible : pas grave */ } },
  };
  const today = () => new Date().toLocaleDateString('sv-SE');
  const pad = (n) => String(n).padStart(2, '0');

  function load() {
    let s = {};
    try { s = JSON.parse(store.get(KEY) || '{}') || {}; } catch (e) { s = {}; }
    const mode = DUR[s.mode] ? s.mode : 'focus';
    const st = { mode, endsAt: 0, remaining: DUR[mode] * 60000, day: today(), count: 0 };
    if (s.day === st.day) st.count = Math.max(0, Number(s.count) || 0);
    if (Number(s.endsAt) > Date.now()) st.endsAt = Number(s.endsAt); // minuteur encore en cours
    else if (Number(s.remaining) > 0 && Number(s.remaining) <= st.remaining) st.remaining = Number(s.remaining);
    return st;
  }
  const st = load();
  const save = () => store.set(KEY, JSON.stringify(st));
  const left = () => (st.endsAt ? Math.max(0, st.endsAt - Date.now()) : st.remaining);

  let timer = 0;
  let baseTitle = '';
  const el = {};

  function chime() {
    try {
      const A = window.AudioContext || window.webkitAudioContext;
      if (!A) return;
      const ctx = new A();
      [660, 880].forEach((f, i) => {
        const o = ctx.createOscillator();
        const g = ctx.createGain();
        const t = ctx.currentTime + i * 0.22;
        o.type = 'sine';
        o.frequency.value = f;
        g.gain.setValueAtTime(0.0001, t);
        g.gain.exponentialRampToValueAtTime(0.18, t + 0.02);
        g.gain.exponentialRampToValueAtTime(0.0001, t + 0.4);
        o.connect(g);
        g.connect(ctx.destination);
        o.start(t);
        o.stop(t + 0.45);
      });
      setTimeout(() => ctx.close(), 1200);
    } catch (e) { /* pas de son : pas grave */ }
  }

  function notify(wasFocus) {
    try {
      if (document.hasFocus() || !('Notification' in window) || Notification.permission === 'denied') return;
      const show = () => new Notification(T().doneTitle, { body: wasFocus ? T().doneFocus : T().doneBreak, silent: true });
      if (Notification.permission === 'granted') show();
      else Notification.requestPermission().then((p) => { if (p === 'granted') show(); });
    } catch (e) { /* notification indisponible : pas grave */ }
  }

  function theme() {
    const cs = getComputedStyle(document.body);
    const rs = getComputedStyle(document.documentElement);
    let bg = cs.backgroundColor;
    if (!bg || bg === 'transparent' || /,\s*0\)$/.test(bg)) bg = matchMedia('(prefers-color-scheme: dark)').matches ? '#1c1c1e' : '#ffffff';
    const acc = ['--accent', '--primary', '--brand', '--color-primary'].map((n) => rs.getPropertyValue(n).trim()).find(Boolean) || '#5b7cfa';
    el.wrap.style.setProperty('--mdf-bg', bg);
    el.wrap.style.setProperty('--mdf-fg', cs.color || '#111');
    el.wrap.style.setProperty('--mdf-acc', acc);
  }

  function render() {
    const t = T();
    const ms = left();
    const sec = Math.ceil(ms / 1000);
    const clock = pad(Math.floor(sec / 60)) + ':' + pad(sec % 60);
    const running = !!st.endsAt;
    const full = DUR[st.mode] * 60000;
    el.ring.style.strokeDashoffset = String(C * (1 - Math.min(1, ms / full)));
    el.clock.textContent = clock;
    el.sub.textContent = t[st.mode];
    el.go.textContent = running ? t.pause : (ms < full ? t.resume : t.start);
    el.reset.textContent = t.reset;
    el.reset.disabled = !running && ms >= full;
    el.tabs.forEach((b) => {
      b.textContent = t[b.dataset.m];
      b.setAttribute('aria-selected', String(b.dataset.m === st.mode));
    });
    const inCycle = st.count > 0 && st.count % 4 === 0 ? 4 : st.count % 4;
    el.dots.forEach((d, i) => d.classList.toggle('on', i < inCycle));
    el.today.textContent = t.today(st.count);
    el.face.hidden = running;
    el.live.hidden = !running;
    el.live.textContent = clock;
    el.btn.classList.toggle('run', running);
    el.btn.title = t.open;
    el.btn.setAttribute('aria-label', t.label);
    el.card.setAttribute('aria-label', t.label);
    document.title = running ? '⏱ ' + clock + ' · ' + baseTitle : baseTitle;
  }

  function startTimer() { if (!timer) timer = setInterval(tick, 250); }
  function stopTimer() { clearInterval(timer); timer = 0; }

  function tick() {
    if (st.endsAt && left() === 0) finish();
    else render();
  }

  function setMode(m) {
    st.mode = m;
    st.endsAt = 0;
    st.remaining = DUR[m] * 60000;
    stopTimer();
    save();
    render();
  }

  function toggle() {
    if (st.endsAt) {
      st.remaining = left();
      st.endsAt = 0;
      stopTimer();
    } else {
      st.endsAt = Date.now() + st.remaining;
      startTimer();
    }
    save();
    render();
  }

  function finish() {
    const wasFocus = st.mode === 'focus';
    if (wasFocus) st.count += 1;
    st.mode = wasFocus ? (st.count % 4 === 0 ? 'long' : 'short') : 'focus';
    st.endsAt = 0;
    st.remaining = DUR[st.mode] * 60000;
    stopTimer();
    save();
    chime();
    notify(wasFocus);
    if (!el.wrap.classList.contains('open')) el.btn.classList.add('done');
    render();
  }

  function setOpen(on) {
    el.wrap.classList.toggle('open', on);
    el.btn.setAttribute('aria-expanded', String(on));
    if (on) { theme(); el.btn.classList.remove('done'); }
  }

  function node(tag, cls, parent) {
    const n = document.createElement(tag);
    if (cls) n.className = cls;
    if (parent) parent.appendChild(n);
    return n;
  }

  function init() {
    baseTitle = document.title;
    // Le style est un vrai fichier : la CSP de l'appli interdit les <style> injectés
    const link = node('link', '', document.head);
    link.rel = 'stylesheet';
    link.href = 'focus.css';

    el.wrap = node('div', 'mdf', document.body);
    el.btn = node('button', 'mdf-btn', el.wrap);
    el.btn.type = 'button';
    el.btn.setAttribute('aria-haspopup', 'dialog');
    el.btn.setAttribute('aria-expanded', 'false');
    el.face = node('span', '', el.btn);
    el.face.innerHTML = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="13.5" r="7.5"/><path d="M12 9.5v4l2.5 1.5M9.5 3h5"/></svg>';
    el.live = node('span', 'mdf-live', el.btn);
    el.live.hidden = true;

    el.card = node('div', 'mdf-card', el.wrap);
    el.card.setAttribute('role', 'dialog');
    const tabs = node('div', 'mdf-tabs', el.card);
    tabs.setAttribute('role', 'tablist');
    el.tabs = Object.keys(DUR).map((m) => {
      const b = node('button', '', tabs);
      b.type = 'button';
      b.dataset.m = m;
      b.setAttribute('role', 'tab');
      b.addEventListener('click', () => setMode(m));
      return b;
    });
    const ring = node('div', 'mdf-ring', el.card);
    ring.innerHTML = '<svg viewBox="0 0 120 120" aria-hidden="true"><circle class="mdf-track" cx="60" cy="60" r="52"/><circle class="mdf-prog" cx="60" cy="60" r="52"/></svg>';
    el.ring = ring.querySelector('.mdf-prog');
    const time = node('div', 'mdf-time', ring);
    el.clock = node('div', 'mdf-clock', time);
    el.sub = node('div', 'mdf-sub', time);
    const actions = node('div', 'mdf-actions', el.card);
    el.go = node('button', 'mdf-go', actions);
    el.go.type = 'button';
    el.reset = node('button', 'mdf-reset', actions);
    el.reset.type = 'button';
    const foot = node('div', 'mdf-foot', el.card);
    el.today = node('span', '', foot);
    const dots = node('span', 'mdf-dots', foot);
    el.dots = [0, 1, 2, 3].map(() => node('i', '', dots));

    el.btn.addEventListener('click', () => setOpen(!el.wrap.classList.contains('open')));
    el.go.addEventListener('click', toggle);
    el.reset.addEventListener('click', () => setMode(st.mode));
    document.addEventListener('mousedown', (e) => {
      if (el.wrap.classList.contains('open') && !el.wrap.contains(e.target)) setOpen(false);
    });
    document.addEventListener('keydown', (e) => {
      if (e.altKey && !e.ctrlKey && !e.metaKey && e.key.toLowerCase() === 'p') {
        e.preventDefault();
        setOpen(!el.wrap.classList.contains('open'));
      } else if (e.key === 'Escape' && el.wrap.classList.contains('open')) {
        setOpen(false);
      }
    });
    // Le thème (clair / sombre / couleur principale) peut changer à tout moment
    const mo = new MutationObserver(theme);
    mo.observe(document.documentElement, { attributes: true });
    mo.observe(document.body, { attributes: true });

    theme();
    if (st.endsAt) startTimer();
    save();
    render();
  }

  if (document.body) init();
  else document.addEventListener('DOMContentLoaded', init);
}());
