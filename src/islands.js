'use strict';

// 2e affichage : « Îles ». Chaque matière est une île flottante, le collège regroupe tous les devoirs.
// La liste des devoirs reste la vraie liste (#list) : elle s'ouvre dans un panneau à côté de la carte,
// donc toutes les actions (cocher, modifier, dupliquer, minuteur, sélection, tri…) restent les mêmes.
// Les fonctions et l'état (state, visibleItems, openDialog…) viennent de renderer.js, chargé avant.
(function () {
  const NS = 'http://www.w3.org/2000/svg';
  const CELL_W = 300;
  const CELL_H = 285;
  const $id = (id) => document.getElementById(id);

  let allOpen = false; // panneau ouvert sur toutes les matières
  let resizeTimer = null;
  let gradSeq = 0;
  let lastSize = '';

  const enabled = () => state.settings.layout === 'islands';
  const active = () => enabled() && state.view === 'list';
  const panelOpen = () => allOpen || state.subject !== null || !!state.search.trim() || selectMode;

  // ---------- Dessin SVG ----------
  function s(tag, attrs, parent) {
    const n = document.createElementNS(NS, tag);
    Object.entries(attrs || {}).forEach(([k, v]) => n.setAttribute(k, String(v)));
    if (parent) parent.appendChild(n);
    return n;
  }
  const poly = (g, pts, fill, extra) => s('polygon', Object.assign({ points: pts.map((p) => p.join(',')).join(' '), fill }, extra), g);
  const path = (g, d, fill, extra) => s('path', Object.assign({ d, fill }, extra), g);
  const ell = (g, cx, cy, rx, ry, fill, extra) => s('ellipse', Object.assign({ cx, cy, rx, ry, fill }, extra), g);
  const rect = (g, x, y, w, h, fill, extra) => s('rect', Object.assign({ x, y, width: w, height: h, fill }, extra), g);
  const group = (g, x, y, k) => s('g', { transform: `translate(${x} ${y})${k ? ` scale(${k})` : ''}` }, g);

  // Petit générateur « au hasard » stable : chaque île garde la même forme d'un affichage à l'autre
  function seeded(text) {
    let h = 2166136261;
    for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 16777619) >>> 0;
    return () => { h = (Math.imul(h, 1664525) + 1013904223) >>> 0; return h / 4294967296; };
  }

  function gradient(defs, stops, vertical) {
    const id = 'islg' + (gradSeq += 1);
    const g = s('linearGradient', { id, x1: 0, y1: 0, x2: vertical ? 0 : 1, y2: vertical ? 1 : 0 }, defs);
    stops.forEach(([offset, color]) => s('stop', { offset, 'stop-color': color }, g));
    return `url(#${id})`;
  }

  // Éclaircit (amount > 0) ou assombrit (amount < 0) une couleur #rrggbb
  function tint(hex, amount) {
    const n = parseInt(hex.slice(1), 16);
    const to = amount > 0 ? 255 : 0;
    const a = Math.abs(amount);
    return '#' + [n >> 16, (n >> 8) & 255, n & 255].map((v) => Math.round(v + (to - v) * a).toString(16).padStart(2, '0')).join('');
  }

  // Dégradés communs à toute la carte (créés une fois par dessin)
  function sharedDefs(defs) {
    const radial = (id, stops) => {
      const g = s('radialGradient', { id }, defs);
      stops.forEach(([offset, color, opacity]) => s('stop', { offset, 'stop-color': color, 'stop-opacity': opacity }, g));
    };
    radial('islShadow', [[0, '#17313a', .34], [.6, '#17313a', .16], [1, '#17313a', 0]]);
    radial('islMist', [[0, '#ffffff', .85], [.55, '#ffffff', .45], [1, '#ffffff', 0]]);
    radial('islGlow', [[0, '#ffe9a0', .85], [1, '#ffe9a0', 0]]);
    radial('islMagic', [[0, '#bff6ff', .8], [1, '#bff6ff', 0]]);
  }
  const shadow = (g, cx, cy, rx, ry) => ell(g, cx, cy, rx, ry, 'url(#islShadow)');

  // Sapin : trois étages, un côté au soleil et un côté à l'ombre
  function tree(g, x, y, k) {
    const t = group(g, x, y, k);
    shadow(t, 7, 2, 27, 9);
    path(t, 'M -4 2 L -3 -12 H 3 L 4 2 Q 0 4 -4 2 Z', '#8a6244');
    [[1, 20, '#6fae7e', '#4c8a68'], [-14, 17, '#83bf86', '#5a9b72'], [-27, 13, '#9ccf8f', '#6aab79']].forEach(([dy, w, light, dark]) => {
      const top = dy - 32;
      path(t, `M0 ${top} C ${-w * .3} ${top + 11} ${-w * .75} ${dy - 13} ${-w} ${dy - 6} Q ${-w * .5} ${dy + 2} 0 ${dy} Z`, light);
      path(t, `M0 ${top} C ${w * .3} ${top + 11} ${w * .75} ${dy - 13} ${w} ${dy - 6} Q ${w * .5} ${dy + 2} 0 ${dy} Z`, dark);
    });
  }
  // Arbre rond
  function oak(g, x, y, k) {
    const t = group(g, x, y, k);
    shadow(t, 8, 2, 27, 9);
    path(t, 'M -4 2 L -3 -18 H 3 L 4 2 Q 0 4 -4 2 Z', '#8a6244');
    [[-11, -24, 14, '#5d9a6c'], [11, -23, 14, '#4f8c63'], [0, -35, 18, '#74b377'], [-6, -41, 11, '#94c985'], [6, -27, 11, '#68a771']]
      .forEach(([cx, cy, r, c]) => ell(t, cx, cy, r, r * .94, c));
    ell(t, -8, -45, 5, 3.5, '#bfe19c', { opacity: .8 });
  }
  function bush(g, x, y, k) {
    const b = group(g, x, y, k);
    shadow(b, 3, 0, 21, 6);
    ell(b, -8, -5, 10, 9, '#66a470');
    ell(b, 8, -5, 11, 9, '#5b9968');
    ell(b, 0, -10, 11, 10, '#84bd7c');
    ell(b, -4, -14, 5, 3.5, '#b4da97', { opacity: .85 });
  }
  function rock(g, x, y, k) {
    const r = group(g, x, y, k);
    shadow(r, 4, 3, 19, 6);
    path(r, 'M -13 1 L -9 -8 Q -3 -13 5 -11 L 13 -3 Q 13 3 6 4 L -7 5 Z', '#a3aca8');
    path(r, 'M -9 -8 Q -3 -13 5 -11 L 13 -3 L 1 -2 Z', '#d6dbd4');
    path(r, 'M 1 -2 L 13 -3 Q 13 3 6 4 Z', '#8b9592');
  }
  function flowers(g, rnd, x, y) {
    const c = ['#fff6d8', '#f6b6c4', '#ffd873', '#d9c4f5'][Math.floor(rnd() * 4)];
    for (let i = 0; i < 4; i++) {
      const fx = x + rnd() * 26 - 13;
      const fy = y + rnd() * 10 - 5;
      path(g, `M ${fx} ${fy + 4} V ${fy}`, 'none', { stroke: '#5e9a60', 'stroke-width': 1.4 });
      ell(g, fx, fy, 2.9, 2.4, c);
      ell(g, fx, fy, 1, .9, '#e59a3c');
    }
  }
  function tuft(g, x, y) {
    path(g, `M ${x - 6} ${y} Q ${x - 4} ${y - 6} ${x - 3} ${y - 1} Q ${x} ${y - 11} ${x + 2} ${y - 1} Q ${x + 5} ${y - 8} ${x + 6} ${y} Z`, '#78ad6c', { opacity: .75 });
  }
  function bench(g, x, y) {
    const b = group(g, x, y);
    shadow(b, 2, 4, 27, 8);
    poly(b, [[-17, -8], [11, 4], [17, 0], [-11, -12]], '#d6a96e');
    poly(b, [[-17, -8], [11, 4], [11, 7], [-17, -5]], '#a77a4c');
    [-20, -15].forEach((dy) => poly(b, [[-17, dy], [11, dy + 12], [11, dy + 15.5], [-17, dy + 3.5]], '#c89a62'));
    [[-14, -6], [9, 5], [15, 1]].forEach(([px, py]) => rect(b, px, py, 2.6, 8, '#6f4f33'));
  }
  function lamp(g, x, y) {
    const l = group(g, x, y);
    shadow(l, 3, 1, 12, 4);
    rect(l, -1.8, -34, 3.6, 35, '#55606b', { rx: 1.5 });
    ell(l, 0, -38, 30, 30, 'url(#islGlow)', { class: 'isl-lampglow' });
    path(l, 'M -6 -34 L -4.5 -43 H 4.5 L 6 -34 Z', '#ffe7a3', { stroke: '#55606b', 'stroke-width': 1.8, 'stroke-linejoin': 'round' });
    path(l, 'M -7 -43 L 0 -49 L 7 -43 Z', '#55606b');
  }

  // Bloc en perspective : coin avant en (0,0), face gauche vers la gauche, face droite vers la droite
  function box(g, wl, wr, h, left, right) {
    poly(g, [[0, 0], [-wl, -wl * .45], [-wl, -wl * .45 - h], [0, -h]], left);
    poly(g, [[0, 0], [wr, -wr * .45], [wr, -wr * .45 - h], [0, -h]], right);
  }
  // Fenêtre posée sur une face (side = -1 : gauche, 1 : droite), u = distance depuis le coin avant
  function win(g, side, u, v, w, h) {
    const at = (a, b) => [side * a, -a * .45 - b];
    poly(g, [at(u - 2.5, v - 2.5), at(u + w + 2.5, v - 2.5), at(u + w + 2.5, v + h + 2.5), at(u - 2.5, v + h + 2.5)], '#c89560');
    poly(g, [at(u, v), at(u + w, v), at(u + w, v + h), at(u, v + h)], '#8fcbe0', { class: 'isl-glass' });
    poly(g, [at(u, v + h * .35), at(u + w, v + h * .8), at(u + w, v + h), at(u, v + h)], '#d9f4f8', { class: 'isl-glass hi' });
    const line = (a, b) => path(g, `M ${a.join(' ')} L ${b.join(' ')}`, 'none', { stroke: '#f6ead2', 'stroke-width': 1.5 });
    line(at(u + w / 2, v), at(u + w / 2, v + h));
    line(at(u, v + h / 2), at(u + w, v + h / 2));
    poly(g, [at(u - 4, v - 6), at(u + w + 4, v - 6), at(u + w + 4, v - 2.5), at(u - 4, v - 2.5)], '#e8cc9c');
  }
  function door(g, side, u, w, h) {
    const at = (a, b) => [side * a, -a * .45 - b];
    poly(g, [at(u - 4, 0), at(u + w + 4, 0), at(u + w + 4, h + 4), at(u + w / 2, h + 15), at(u - 4, h + 4)], '#d3a56c');
    poly(g, [at(u, 0), at(u + w, 0), at(u + w, h), at(u + w / 2, h + 8), at(u, h)], '#8a5a37');
    path(g, `M ${at(u + w / 2, 0).join(' ')} L ${at(u + w / 2, h + 8).join(' ')}`, 'none', { stroke: '#6b4328', 'stroke-width': 1.6 });
    ell(g, side * (u + w * .66), -(u + w * .66) * .45 - h * .45, 1.8, 1.8, '#ffd873');
    poly(g, [at(u - 7, -1), at(u + w + 7, -1), at(u + w + 7, -5), at(u - 7, -5)], '#cfd3cb');
  }

  // Maison à toit à deux pans (le pignon est sur la face gauche)
  function house(g, opt) {
    const o = Object.assign({ wl: 52, wr: 66, h: 46, rise: 30, wall: '#f7eedb', side: '#e3d2b2', roof: '#6c9fad', roof2: '#548593', trim: '#d3a56c', chimney: true }, opt);
    const { wl, wr, h, rise } = o;
    const L = [-wl, -wl * .45 - h];
    const F = [0, -h];
    const R = [wr, -wr * .45 - h];
    const apex = [-wl / 2, -wl * .225 - h - rise];
    const apexBack = [apex[0] + wr, apex[1] - wr * .45];
    shadow(g, (wr - wl) / 2 + 12, -8, (wl + wr) * .74, 34);
    box(g, wl, wr, h, o.wall, o.side);
    // Soubassement en pierre
    box(g, wl, wr, 7, '#d4d3c6', '#b7b7aa');
    poly(g, [L, apex, F], o.wall);
    // Ombre sous le toit
    poly(g, [F, R, [R[0], R[1] + 8], [F[0], F[1] + 8]], '#8a6d4c', { opacity: .22 });
    if (o.chimney) {
      const c = group(g, apex[0] + wr * .68, apex[1] - wr * .306 + 8);
      box(c, 9, 11, 22, '#e9d8bb', '#cdb795');
      const cap = group(c, 0, -22);
      box(cap, 11, 13, 5, '#b98a56', '#9a7045');
    }
    const eaveF = [F[0] + 8, F[1] + 7];
    const eaveR = [R[0] + 9, R[1] + 7];
    const ridgeB = [apexBack[0] + 2, apexBack[1] - 4];
    const ridgeF = [apex[0], apex[1] - 4];
    poly(g, [eaveF, eaveR, ridgeB, ridgeF], o.roof, { stroke: o.roof, 'stroke-width': 2, 'stroke-linejoin': 'round' });
    poly(g, [[(eaveF[0] + ridgeF[0]) / 2, (eaveF[1] + ridgeF[1]) / 2], [(eaveR[0] + ridgeB[0]) / 2, (eaveR[1] + ridgeB[1]) / 2], ridgeB, ridgeF], '#fff', { opacity: .12 });
    // Rangées de tuiles
    for (let i = 1; i < 5; i++) {
      const q = i / 5;
      const a = [ridgeF[0] + (eaveF[0] - ridgeF[0]) * q, ridgeF[1] + (eaveF[1] - ridgeF[1]) * q];
      const b = [ridgeB[0] + (eaveR[0] - ridgeB[0]) * q, ridgeB[1] + (eaveR[1] - ridgeB[1]) * q];
      path(g, `M ${a.join(' ')} L ${b.join(' ')}`, 'none', { stroke: o.roof2, 'stroke-width': 2, opacity: .85 });
      path(g, `M ${a.join(' ')} L ${b.join(' ')}`, 'none', { stroke: o.roof2, 'stroke-width': 5, opacity: .5, 'stroke-dasharray': '1.4 9', 'stroke-dashoffset': i * 5 });
    }
    path(g, `M ${eaveF.join(' ')} L ${eaveR.join(' ')}`, 'none', { stroke: o.trim, 'stroke-width': 4, 'stroke-linecap': 'round' });
    path(g, `M ${L[0] - 7} ${L[1] + 7} L ${ridgeF.join(' ')} L ${eaveF.join(' ')}`, 'none', { stroke: o.trim, 'stroke-width': 7, 'stroke-linejoin': 'round', 'stroke-linecap': 'round' });
    path(g, `M ${L[0] - 6} ${L[1] + 5} L ${ridgeF[0]} ${ridgeF[1] - 1.5} L ${eaveF[0] - 1} ${eaveF[1] - 2}`, 'none', { stroke: '#f3d6a6', 'stroke-width': 2, 'stroke-linejoin': 'round', 'stroke-linecap': 'round' });
    path(g, `M ${ridgeF.join(' ')} L ${ridgeB.join(' ')}`, 'none', { stroke: tint(o.roof, .3), 'stroke-width': 4.5, 'stroke-linecap': 'round' });
    // Lucarne ronde sur le pignon
    ell(g, apex[0], apex[1] + rise * .72, 7, 7.5, '#d3a56c');
    ell(g, apex[0], apex[1] + rise * .72, 4.6, 5, '#8fcbe0', { class: 'isl-glass' });
    door(g, -1, wl * .34, wl * .32, h * .5);
    win(g, 1, wr * .16, h * .36, wr * .22, h * .36);
    win(g, 1, wr * .62, h * .36, wr * .22, h * .36);
  }

  function flag(g, x, y, color) {
    const f = group(g, x, y);
    rect(f, -1.5, -46, 3, 46, '#7d6a55');
    path(f, 'M1.5 -46 C 14 -52 22 -38 34 -43 L 34 -26 C 22 -21 14 -35 1.5 -29 Z', color);
  }

  // ---------- Bâtiments par matière ----------
  const BUILDINGS = {
    school(g) {
      house(group(g, -52, 8, .82), { wl: 46, wr: 50, h: 40, rise: 24 });
      house(group(g, 14, 16), { wl: 56, wr: 66, h: 58, rise: 34 });
      const c = group(g, 14 - 28, 16 - 12.6 - 66);
      ell(c, 0, 0, 12, 13, '#b98a56');
      ell(c, 0, 0, 9, 10, '#fdfaf0');
      path(c, 'M0 -6 V0 H5', 'none', { stroke: '#4a4a4a', 'stroke-width': 2, 'stroke-linecap': 'round' });
    },
    maths(g, color) {
      shadow(g, 8, 12, 104, 36);
      ell(g, 0, -88, 66, 66, 'url(#islMagic)', { class: 'isl-pulse' });
      ell(g, 0, 8, 80, 28, '#9fc3d6');
      ell(g, 0, 1, 66, 23, '#c3dde9');
      ell(g, 0, -6, 52, 18, '#dcecf3');
      poly(g, [[-36, -8], [0, 6], [0, -74]], '#b9c8ee');
      poly(g, [[36, -8], [0, 6], [0, -74]], '#8f9fd6');
      poly(g, [[-13, -2], [0, 3], [0, -30]], '#6f6fb4');
      poly(g, [[-29, -70], [0, -122], [0, -58]], '#bdeef6', { opacity: .88, stroke: '#3f7d9c', 'stroke-width': 2 });
      poly(g, [[29, -70], [0, -122], [0, -58]], '#86cde0', { opacity: .88, stroke: '#3f7d9c', 'stroke-width': 2 });
      [['4', -30, -126, '#d98aa8'], ['2', 26, -116, '#6fa8d6'], ['3', 50, -88, '#d98aa8'], ['5', -60, -80, '#d9bd72'], ['7', 56, -52, '#7fb9c9'], ['2', -52, -108, '#86b98f'], ['7', -62, -34, '#c58ac4']]
        .forEach(([txt, x, y, c], i) => {
          const n = s('text', { x, y, fill: c, class: 'isl-digit d' + (i % 3), 'data-notr': '' }, g);
          n.textContent = txt;
        });
      flag(g, 66, 4, color);
    },
    greenhouse(g, color) {
      const gr = group(g, 8, 16);
      box(gr, 62, 74, 8, '#c9c3ae', '#ada68f');
      ell(gr, 6, -36, 44, 14, '#8a6a49', { opacity: .75 });
      [[-24, -34, 1], [6, -44, 1.35], [34, -50, 1]].forEach(([x, y, k]) => {
        const p = group(gr, x, y, k);
        path(p, 'M0 6 V-16', 'none', { stroke: '#4f8f55', 'stroke-width': 3 });
        path(p, 'M0 -14 C -16 -14 -18 -28 -18 -28 C -4 -30 0 -22 0 -14 Z', '#7cc070');
        path(p, 'M0 -18 C 15 -18 19 -34 19 -34 C 4 -35 0 -27 0 -18 Z', '#9ad47f');
      });
      const L = [-62, -28 - 58]; const F = [0, -58]; const R = [74, -33 - 58];
      const apex = [-31, -14 - 98]; const back = [apex[0] + 74, apex[1] - 33];
      const glass = { opacity: .3, stroke: '#f7fdff', 'stroke-width': 2.5 };
      poly(gr, [[0, -8], [-62, -36], L, apex, F], '#cdeef5', glass);
      poly(gr, [[0, -8], [74, -41], R, F], '#a9dbe8', glass);
      poly(gr, [F, R, back, apex], '#d9f4fa', glass);
      [.25, .5, .75].forEach((t) => {
        const a = [74 * t, -33 * t];
        path(gr, `M ${a[0]} ${a[1] - 8} L ${a[0]} ${a[1] - 58} L ${apex[0] + a[0]} ${apex[1] + a[1]}`, 'none', { stroke: '#f2fbfd', 'stroke-width': 2.2 });
      });
      path(gr, 'M -31 -22 V -112', 'none', { stroke: '#f2fbfd', 'stroke-width': 2.2 });
      path(gr, `M ${apex[0]} ${apex[1]} L ${back[0]} ${back[1]}`, 'none', { stroke: color, 'stroke-width': 4, 'stroke-linecap': 'round' });
    },
    lab(g, color) {
      const b = group(g, 0, 14);
      ell(b, 4, -10, 78, 26, '#000', { opacity: .1 });
      path(b, 'M -52 -14 V -52 C -52 -30 52 -30 52 -52 V -14 C 52 12 -52 12 -52 -14 Z', '#eef0f4');
      ell(b, 0, -52, 52, 17, '#d9dde6');
      path(b, 'M -46 -54 C -46 -118 46 -118 46 -54 C 30 -40 -30 -40 -46 -54 Z', '#8fc3de');
      path(b, 'M -6 -100 C 8 -88 14 -62 12 -44', 'none', { stroke: '#e9f7fd', 'stroke-width': 8, 'stroke-linecap': 'round' });
      poly(b, [[8, -92], [50, -122], [58, -111], [16, -81]], '#5f7f99');
      path(b, 'M -13 3 V -22 C -13 -34 13 -34 13 -22 V 3 Z', '#7a5234');
      const f = group(g, -68, 6);
      path(f, 'M -5 -34 H 5 V -22 L 15 -3 C 16 1 -16 1 -15 -3 L -5 -22 Z', '#dff4fa', { stroke: '#6b9fb5', 'stroke-width': 2 });
      path(f, 'M -10 -13 L 10 -13 L 14 -3 C 15 -1 -15 -1 -14 -3 Z', color);
      ell(f, 2, -42, 3.5, 3.5, color, { opacity: .7 });
      ell(f, -4, -52, 2.5, 2.5, color, { opacity: .5 });
    },
    temple(g, color) {
      const b = group(g, 6, 16);
      ell(b, 0, -14, 86, 28, '#000', { opacity: .1 });
      box(b, 62, 70, 10, '#e9dcc0', '#cdbc99');
      const front = group(b, 0, -10);
      box(front, 54, 62, 46, '#bda887', '#a8936f');
      for (let i = 0; i < 4; i++) {
        const u = 4 + i * 14;
        rect(front, -u - 8, -u * .45 - 46, 7, 44, '#f6eeda');
        rect(front, u + 2 + i * 2, -(u + 2 + i * 2) * .45 - 46, 7, 44, '#e6d9bd');
      }
      poly(front, [[-60, -73], [-27, -96], [4, -44]], '#f1e4c6');
      poly(front, [[4, -44], [68, -75], [35, -128], [-27, -96]], '#d0875c');
      path(front, 'M -60 -73 L -27 -96 L 4 -44', 'none', { stroke: '#b06c46', 'stroke-width': 5, 'stroke-linejoin': 'round' });
      flag(g, -70, 8, color);
    },
    library(g, color) {
      house(group(g, 4, 14), { roof: '#a9657a', roof2: '#8a4d61' });
      const b = group(g, -62, 12);
      [[0, color, 36], [-9, '#f0e2c0', 32], [-18, '#6c9fad', 34]].forEach(([y, c, w]) => {
        rect(b, -w / 2, y - 9, w, 9, c, { rx: 2 });
        rect(b, -w / 2 + 4, y - 7, 3, 5, '#fff', { opacity: .7 });
      });
    },
    language(g, color) {
      house(group(g, 6, 14), { roof: '#7d93bd', roof2: '#647aa4' });
      flag(g, -62, 8, color);
      const b = group(g, 56, -72);
      path(b, 'M -22 -14 H 22 Q 28 -14 28 -8 V 6 Q 28 12 22 12 H -4 L -14 22 L -12 12 H -22 Q -28 12 -28 6 V -8 Q -28 -14 -22 -14 Z', '#fffdf6', { stroke: color, 'stroke-width': 2.5 });
      [-12, 0, 12].forEach((x) => ell(b, x, -1, 3.4, 3.4, color));
    },
    workshop(g, color) {
      house(group(g, 0, 14), { roof: '#6f9c96', roof2: '#55817b', wall: '#eadfca' });
      const gear = (x, y, r, c) => {
        const q = group(g, x, y);
        for (let i = 0; i < 8; i++) rect(q, -3.5, -r - 5, 7, 9, c, { transform: `rotate(${i * 45})`, rx: 1.5 });
        ell(q, 0, 0, r, r, c);
        ell(q, 0, 0, r * .4, r * .4, '#f6f3ea');
      };
      gear(-62, -14, 16, color);
      gear(-44, -40, 10, '#9aa5ad');
    },
    stadium(g, color) {
      ell(g, 0, -4, 84, 33, '#d98f72');
      ell(g, 0, -4, 66, 24, '#79b96b');
      path(g, 'M -24 -22 L 28 12', 'none', { stroke: '#fff', 'stroke-width': 2, opacity: .8 });
      ell(g, 2, -5, 14, 6, 'none', { stroke: '#fff', 'stroke-width': 2, opacity: .8 });
      path(g, 'M -64 -8 V -50 L -34 -63 V -21 M -64 -50 L -50 -62 L -20 -75 L -34 -63 M -50 -62 V -28', 'none', { stroke: '#fbfbf7', 'stroke-width': 4, 'stroke-linejoin': 'round', 'stroke-linecap': 'round' });
      ell(g, 22, -12, 9, 9, '#fff', { stroke: '#555', 'stroke-width': 1.5 });
      poly(g, [[22, -16], [26, -13], [24, -8], [20, -8], [18, -13]], '#444');
      flag(g, 62, -6, color);
    },
    studio(g, color) {
      house(group(g, 10, 14), { roof: '#c77f9d', roof2: '#a96582' });
      const p = group(g, -58, -18);
      path(p, 'M -4 14 L -14 34 M 6 14 L 16 34', 'none', { stroke: '#8d6748', 'stroke-width': 3.5, 'stroke-linecap': 'round' });
      path(p, 'M 0 -26 C 24 -26 30 -8 24 4 C 18 16 8 4 4 12 C 0 20 -28 18 -28 -4 C -28 -18 -16 -26 0 -26 Z', '#f3e3c4', { stroke: color, 'stroke-width': 2.5 });
      [[-16, -8, '#e5636a'], [-6, -17, '#f2b84b'], [8, -17, '#5aaf79'], [17, -7, '#5b8ed6'], [-12, 5, '#9d74cf']].forEach(([x, y, c]) => ell(p, x, y, 4, 4, c));
    },
    music(g, color) {
      house(group(g, 8, 14), { roof: '#8486ad', roof2: '#6a6c92' });
      [[-64, -30, 1], [-40, -72, .8], [62, -90, .9]].forEach(([x, y, k], i) => {
        const n = group(g, x, y, k);
        const m = group(n, 0, 0);
        m.setAttribute('class', 'isl-digit d' + i);
        ell(m, -5, 10, 7, 5.5, color);
        ell(m, 17, 5, 7, 5.5, color);
        path(m, 'M 1 10 V -16 L 23 -21 V 5', 'none', { stroke: color, 'stroke-width': 3.5, 'stroke-linejoin': 'round' });
      });
    },
    computer(g, color) {
      house(group(g, 10, 14), { roof: '#5f87a8', roof2: '#496e8d', wall: '#e8ecf0', side: '#cbd3dc' });
      const p = group(g, -60, -8);
      rect(p, -26, -34, 52, 36, '#46536b', { rx: 5 });
      rect(p, -21, -29, 42, 26, '#bfe8f2', { rx: 2 });
      path(p, 'M -11 -22 L -17 -16 L -11 -10 M 11 -22 L 17 -16 L 11 -10 M 4 -24 L -4 -8', 'none', { stroke: color, 'stroke-width': 2.6, 'stroke-linecap': 'round', 'stroke-linejoin': 'round' });
      rect(p, -4, 2, 8, 9, '#46536b');
      rect(p, -15, 10, 30, 5, '#46536b', { rx: 2 });
    },
    home(g, color) {
      house(group(g, 6, 14), { roof: '#6c9fad', roof2: '#548593' });
      flag(g, -62, 8, color);
    },
  };

  function buildingFor(name) {
    const n = name.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
    const tests = [
      ['maths', /math|geometrie|algebre/],
      ['greenhouse', /\bsvt\b|biolog|nature|science.*vie|scientifique/],
      ['lab', /physi(que|cs)|chimie|chemistry|^sciences?$/],
      ['stadium', /\beps\b|sport|\bp\.?e\.?\b/],
      ['temple', /histoire|geo|history|civique|\bemc\b|philo/],
      ['library', /francais|french|litter|lecture/],
      ['language', /anglais|english|espagnol|spanish|allemand|german|italien|latin|grec|chinois|langue|lv[123]/],
      ['computer', /info|numerique|\bnsi\b|\bsnt\b|computer|code/],
      ['workshop', /techno|ingenieur|atelier/],
      ['studio', /\barts?\b|dessin|plastique/],
      ['music', /musi|chorale|chant/],
    ];
    const hit = tests.find(([, re]) => re.test(n));
    return hit ? hit[0] : 'home';
  }

  // ---------- Une île ----------
  function blob(rnd, rx, ry, cy) {
    const N = 12;
    const pts = [];
    for (let i = 0; i < N; i++) {
      const a = (i / N) * Math.PI * 2;
      const k = .94 + rnd() * .12;
      pts.push([Math.cos(a) * rx * k, cy + Math.sin(a) * ry * k]);
    }
    const mid = (p, q) => [(p[0] + q[0]) / 2, (p[1] + q[1]) / 2];
    let d = `M ${mid(pts[N - 1], pts[0]).join(' ')}`;
    pts.forEach((p, i) => { d += ` Q ${p.join(' ')} ${mid(p, pts[(i + 1) % N]).join(' ')}`; });
    return d + ' Z';
  }

  function drawIsland(g, defs, island) {
    const rnd = seeded(island.name);
    const rx = 132;
    const ry = 65;
    const jit = (n) => rnd() * n - n / 2;

    // Petits rochers qui flottent sous l'île
    [[-98 + jit(20), 118 + jit(14), 1], [88 + jit(24), 126 + jit(18), .72], [46 + jit(16), 156 + jit(10), .42]].forEach(([x, y, k], i) => {
      const m = group(g, x, y, k);
      const f = s('g', { class: 'isl-pebble d' + i }, m);
      path(f, 'M -15 -3 Q -4 -11 14 -5 L 7 8 L -1 17 L -9 6 Z', '#a67c5f');
      path(f, 'M -1 -6 L 14 -5 L 7 8 L -1 17 Z', '#86604b');
      ell(f, -1, -5, 14, 4.5, '#a9cf8c');
    });

    // Falaise en facettes
    const tipX = -14 + jit(26);
    const tipY = 150 + jit(16);
    const under = `M ${-rx + 4} 24 C ${-rx + 6} 54 -108 68 -86 78 L -70 104 L -50 100 L -36 128 L ${tipX} ${tipY} L 10 124 L 30 132 L 48 104 L 68 106 L 86 80 C 108 70 ${rx - 8} 54 ${rx - 4} 24 Z`;
    path(g, under, gradient(defs, [[0, '#d5a57c'], [.45, '#b27f60'], [1, '#6f5049']], true));
    [
      [[-124, 40], [-88, 62], [-86, 78], [-108, 66], '#e7bd93', .55],
      [[-88, 62], [-52, 74], [-50, 100], [-70, 104], '#8c6350', .5],
      [[-52, 74], [-20, 90], [-36, 128], [-50, 100], '#d9aa80', .45],
      [[-20, 90], [14, 86], [10, 124], [tipX, tipY], '#7d584a', .55],
      [[14, 86], [48, 76], [48, 104], [30, 132], '#c4916d', .5],
      [[48, 76], [86, 60], [86, 80], [68, 106], '#74514a', .5],
      [[86, 60], [126, 36], [112, 66], [86, 80], '#8f6551', .55],
    ].forEach(([a, b, c, d, col, op]) => poly(g, [a, b, c, d], col, { opacity: op }));
    path(g, `M ${-rx + 12} 50 Q -66 82 -4 86 T ${rx - 14} 46`, 'none', { stroke: '#f0caa0', 'stroke-width': 3, opacity: .4, 'stroke-linecap': 'round' });
    path(g, `M -96 74 Q -44 106 4 104 T 90 72`, 'none', { stroke: '#5f433e', 'stroke-width': 2.4, opacity: .3, 'stroke-linecap': 'round' });
    // Lianes
    [[-82 + jit(14), 66, 26], [64 + jit(18), 70, 20]].forEach(([x, y, len]) => {
      path(g, `M ${x} ${y} q 7 ${len * .5} -1 ${len}`, 'none', { stroke: '#6c9c66', 'stroke-width': 2.4, 'stroke-linecap': 'round' });
      [.35, .65, 1].forEach((q, i) => ell(g, x + (i % 2 ? 5 : 1), y + len * q, 3.6, 2.4, '#86b878'));
    });

    const maths = island.kind === 'maths';
    const shape = (cy) => blob(seeded(island.name), rx, ry, cy);
    // Épaisseur de l'herbe, avec des franges qui retombent sur la roche
    path(g, shape(32), maths ? '#6f9aae' : '#6a9a6d');
    for (let i = 0; i < 17; i++) {
      const a = .12 + (i / 16) * (Math.PI - .24);
      ell(g, Math.cos(a) * (rx - 5), 29 + Math.sin(a) * (ry - 3), 8 + rnd() * 5, 6 + rnd() * 6, maths ? '#6f9aae' : '#6a9a6d');
    }
    path(g, shape(26), maths ? '#8fbaca' : '#8cbc7c');
    const grass = maths ? [[0, '#d8ecea'], [.55, '#bbdbdf'], [1, '#9ac2d0']] : [[0, '#e0edac'], [.5, '#bcd993'], [1, '#93c486']];
    path(g, shape(19), gradient(defs, grass), { stroke: '#f1f7cd', 'stroke-width': 2, 'stroke-opacity': .75 });
    ell(g, -30, -2, rx * .52, ry * .42, '#fff', { opacity: .13 });
    [[-84, 22], [-48, 64], [40, 72], [92, 14], [-96, 48], [66, 28]].forEach(([x, y]) => tuft(g, x + jit(12), y + jit(8)));

    // Chemin pavé devant l'entrée
    const road = 'M -8 32 C -28 48 8 58 -6 82';
    path(g, road, 'none', { stroke: '#c3ac7e', 'stroke-width': 29, 'stroke-linecap': 'round' });
    path(g, road, 'none', { stroke: '#f2e3bd', 'stroke-width': 22, 'stroke-linecap': 'round' });
    [[-12, 40], [-18, 48], [-9, 52], [-4, 60], [-14, 61], [0, 68], [-9, 73], [-3, 79]].forEach(([x, y]) => ell(g, x + jit(3), y, 4.6, 2.5, '#dcc999', { opacity: .9 }));

    // Décor derrière, bâtiment, décor devant
    const back = rnd() > .5 ? [tree, oak] : [oak, tree];
    tree(g, -76 + jit(8), -8, .68);
    back[0](g, -102 + jit(8), 14, .98 + rnd() * .18);
    back[1](g, 100 + jit(8), 10, .98 + rnd() * .18);
    if (rnd() > .35) tree(g, 78, -14, .72);
    BUILDINGS[island.kind](group(g, 0, 18), island.color);
    flowers(g, rnd, -70, 50);
    flowers(g, rnd, 82, 40);
    bush(g, -108, 42, .95);
    bush(g, 70 + jit(14), 56, .8 + rnd() * .3);
    rock(g, 108, 30, .85 + rnd() * .3);
    rock(g, -52 + jit(10), 68, .68);
    lamp(g, 24, 70);
    if (rnd() > .5) bench(g, 56, 52); else oak(g, 46, 66, .56);
  }

  // Petit élève ; (0,0) = les pieds
  function student(g, x, y, shirt, k) {
    const p = group(g, x, y, k);
    ell(p, 0, 1, 9, 3.5, '#000', { opacity: .18 });
    rect(p, -5, -10, 4, 11, '#4a5570', { rx: 1.5 });
    rect(p, 1, -10, 4, 11, '#4a5570', { rx: 1.5 });
    rect(p, 4, -24, 6, 13, '#a9704a', { rx: 3 });
    rect(p, -7, -25, 14, 17, shirt, { rx: 5 });
    ell(p, 0, -33, 9, 9, '#f0c7a0');
    path(p, 'M -9 -34 C -10 -47 11 -47 9 -33 C 4 -39 -3 -36 -9 -34 Z', '#6b4530');
    ell(p, -3.5, -32, 1.2, 1.5, '#333');
    ell(p, 2, -32, 1.2, 1.5, '#333');
    return p;
  }

  // ---------- Données ----------
  // Devoirs affichés selon le filtre et la recherche en cours, toutes matières confondues
  function filtered() {
    const keep = state.subject;
    state.subject = null;
    const items = visibleItems();
    state.subject = keep;
    return items;
  }

  function islandList() {
    const items = filtered();
    const subjects = state.settings.subjects.map((x) => ({
      name: x.name, color: x.color, kind: buildingFor(x.name), subject: x.name,
      items: items.filter((h) => sameName(h.subject, x.name)),
    }));
    // Les matières les plus chargées en premier, puis par ordre alphabétique
    subjects.sort((a, b) => b.items.length - a.items.length || a.name.localeCompare(b.name, 'fr'));
    const school = { name: 'Tout', color: '#3f6d8e', kind: 'school', subject: null, items };
    return { school, subjects };
  }

  // Semestre en cours : septembre → janvier, puis février → août
  function semester() {
    const now = parseDate(todayStr());
    const y = now.getFullYear();
    const m = now.getMonth();
    if (m >= 8) return [`${y}-09-01`, `${y + 1}-01-31`];
    if (m === 0) return [`${y - 1}-09-01`, `${y}-01-31`];
    return [`${y}-02-01`, `${y}-08-31`];
  }
  function semesterStats() {
    const [from, to] = semester();
    const pool = state.homework.concat(state.archive).filter((h) => h.date && h.date >= from && h.date <= to);
    const done = pool.filter((h) => h.done).length;
    return { done, total: pool.length, pct: pool.length ? Math.round((done / pool.length) * 100) : 0 };
  }

  // ---------- Taille et placement ----------
  // La surface d'une île est proportionnelle au nombre de devoirs (ceux du filtre en cours) :
  // 4 fois plus de devoirs = 4 fois plus de surface, donc 2 fois plus large.
  // La plus chargée a toujours la taille maximale ; un minimum garde les petites îles lisibles et cliquables.
  const SIZE = { max: 1.7, min: .5, empty: .42, school: 1 };
  // Le collège (« Tout ») garde une taille fixe : il additionne tout, il écraserait toutes les matières.
  function sizeOf(island, most) {
    if (island.subject === null) return SIZE.school;
    const n = island.items.length;
    return n ? Math.max(SIZE.min, SIZE.max * Math.sqrt(n / Math.max(most, 4))) : SIZE.empty;
  }

  // Place réservée autour d'une île : jamais trop petite, pour que les noms ne se chevauchent pas
  const cellW = (z) => Math.max(190, CELL_W * z);
  const rowH = (z) => CELL_H * Math.max(.68, z);

  // Répartit les îles en rangées ; on garde le nombre de colonnes qui les affiche le plus grand
  function layout(sizes, w, h) {
    let best = null;
    for (let cols = 1; cols <= Math.min(7, sizes.length); cols++) {
      const rows = [];
      for (let start = 0, r = 0; start < sizes.length; r++) {
        const size = r % 2 && cols > 2 ? cols - 1 : cols; // une rangée sur deux est décalée
        const part = sizes.slice(start, start + size);
        rows.push({ sizes: part, width: part.reduce((sum, z) => sum + cellW(z), 0), max: Math.max(...part) });
        start += part.length;
      }
      const vw = Math.max(...rows.map((r) => r.width)) + 30;
      const vh = rows.reduce((sum, r) => sum + rowH(r.max), 0) + 90;
      const k = Math.min(w / vw, h / vh);
      if (!best || k > best.k + .001) best = { k, rows, vw, vh };
    }
    return best;
  }

  function positions(plan) {
    const out = [];
    let top = 0;
    plan.rows.forEach((row, r) => {
      let x = (plan.vw - row.width) / 2;
      row.sizes.forEach((z, c) => {
        const bump = c % 2 ? 14 : -6;
        out.push({ x: x + cellW(z) / 2, y: top + 198 * Math.max(.68, row.max) + bump, row: r, z });
        x += cellW(z);
      });
      top += rowH(row.max);
    });
    return out;
  }

  // Départ, point de courbure et arrivée d'un pont (plus bas sur les grandes îles)
  function bridgePoints(a, b) {
    const from = [a.x, a.y + 48 * a.z];
    const to = [b.x, b.y + 48 * b.z];
    return [from, [(from[0] + to[0]) / 2, (from[1] + to[1]) / 2 + 26], to];
  }
  function bridgeAt(a, b, q) {
    const c = bridgePoints(a, b);
    return [0, 1].map((i) => (1 - q) * (1 - q) * c[0][i] + 2 * (1 - q) * q * c[1][i] + q * q * c[2][i]);
  }
  const bridgeScale = (a, b) => Math.max(.42, Math.min(1, a.z, b.z));
  function bridgeD(a, b) {
    const c = bridgePoints(a, b);
    return `M ${c[0].join(' ')} Q ${c[1].join(' ')} ${c[2].join(' ')}`;
  }

  // ---------- Info-bulle ----------
  function tipText(island) {
    const n = island.items.length;
    if (!n) return ['Aucun devoir ici', state.search ? 'Aucun résultat.' : 'Clique pour ouvrir'];
    const next = island.items.filter((h) => !h.done && h.date).sort((a, b) => a.date.localeCompare(b.date))[0];
    const first = `${n} devoir${n > 1 ? 's' : ''}`;
    if (!next) return [first, 'Clique pour voir'];
    return [first, `${next.title} · ${dueLabel(next.date).text}`];
  }
  function showTip(node, island) {
    const tip = $id('islTip');
    const [a, b] = tipText(island);
    tip.textContent = '';
    tip.append(el('strong', null, a), el('span', null, b));
    tip.hidden = false;
    const zoom = Number(document.documentElement.style.zoom) || 1;
    const host = $id('islands').getBoundingClientRect();
    const box = node.getBoundingClientRect();
    const x = (box.left + box.width / 2 - host.left) / zoom - tip.offsetWidth / 2;
    const y = (box.top + box.height * .62 - host.top) / zoom;
    tip.style.setProperty('left', `${Math.max(8, Math.min(x, host.width / zoom - tip.offsetWidth - 8))}px`);
    tip.style.setProperty('top', `${Math.max(8, Math.min(y, host.height / zoom - tip.offsetHeight - 8))}px`);
  }
  const hideTip = () => { $id('islTip').hidden = true; };

  // ---------- Ouvrir / fermer le panneau ----------
  function open(subject) {
    if (selectMode) setSelectMode(false);
    if (subject === null) { allOpen = true; state.subject = null; } else { allOpen = false; state.subject = subject; }
    hideTip();
    render_();
  }
  function close() {
    allOpen = false;
    state.subject = null;
    state.search = '';
    $id('search').value = '';
    if (selectMode) setSelectMode(false);
    render_();
  }
  const render_ = () => window.render();

  // ---------- Carte ----------
  function badge(layer, island, pos) {
    const late = island.items.filter(isLate).length;
    const g = group(layer, pos.x, pos.y - 148 * pos.z, Math.max(.86, Math.min(1.18, pos.z)));
    g.setAttribute('class', 'isl-badge');
    const drop = s('rect', { y: -14, height: 37, rx: 14, fill: '#14303c', opacity: .2 }, g);
    const bg = s('rect', { y: -19, height: 37, rx: 14, fill: island.color }, g);
    const shade = s('rect', { y: -19, height: 37, rx: 14, fill: '#10202c', opacity: .22 }, g);
    const tail = path(g, 'M -8 16 L 0 26 L 8 16 Z', island.color);
    const tailShade = path(g, 'M -8 17 L 0 26 L 8 17 Z', '#10202c', { opacity: .28 });
    const label = s('text', { x: 0, y: 6, 'text-anchor': 'middle', class: 'isl-name' }, g);
    if (island.subject !== null) label.setAttribute('data-notr', '');
    label.textContent = island.name.length > 18 ? island.name.slice(0, 17) + '…' : island.name;
    const w = Math.max(78, label.getComputedTextLength() + 36);
    [drop, bg, shade].forEach((r) => { r.setAttribute('x', -w / 2); r.setAttribute('width', w); });
    const rim = s('rect', { x: -w / 2, y: -19, width: w, height: 37, rx: 14, fill: 'none', stroke: '#fff', 'stroke-width': 2, opacity: .7 }, g);
    g.insertBefore(rim, label);
    tail.setAttribute('data-part', 'tail');
    tailShade.setAttribute('data-part', 'tail');
    if (island.items.length) {
      const c = group(g, w / 2 - 2, -18);
      ell(c, 0, 0, 14, 14, late ? '#e5484d' : '#fff', { stroke: late ? '#fff' : island.color, 'stroke-width': 2.5 });
      const t = s('text', { x: 0, y: 5, 'text-anchor': 'middle', class: 'isl-count' + (late ? ' late' : ''), 'data-notr': '' }, c);
      t.textContent = island.items.length > 99 ? '99' : String(island.items.length);
    }
  }

  function drawMap() {
    const scroller = $id('islScroll');
    const w = scroller.clientWidth;
    const h = scroller.clientHeight;
    if (!w || !h) return;
    lastSize = `${w}x${h}`;
    const focused = document.activeElement && document.activeElement.closest && document.activeElement.closest('.isl');
    const focusKey = focused ? focused.dataset.key : null;

    const { school, subjects } = islandList();
    const ordered = [school].concat(subjects);
    const most = Math.max(0, ...subjects.map((x) => x.items.length));
    const size = (island) => sizeOf(island, most);
    const plan = layout(ordered.map(size), w, h);
    // Première rangée : la plus grande au centre, les suivantes de part et d'autre
    const first = [];
    ordered.slice(0, plan.rows[0].sizes.length)
      .sort((a, b) => size(b) - size(a))
      .forEach((island, i) => { if (i % 2) first.unshift(island); else first.push(island); });
    const list = first.concat(ordered.slice(first.length));
    plan.rows[0].sizes = first.map(size);
    const pos = positions(plan);

    const k = Math.max(plan.k, .38); // en dessous, on fait défiler plutôt que de rapetisser encore
    const svgNode = $id('islSvg');
    svgNode.textContent = '';
    svgNode.setAttribute('viewBox', `0 0 ${plan.vw} ${plan.vh}`);
    const fits = plan.k >= .38;
    svgNode.setAttribute('width', fits ? w : Math.max(w, Math.round(plan.vw * k)));
    svgNode.setAttribute('height', fits ? h : Math.max(h, Math.round(plan.vh * k)));
    gradSeq = 0;
    const defs = s('defs', {}, svgNode);
    sharedDefs(defs);

    // Ponts entre voisines (même rangée) et vers la rangée du dessus
    const bridges = s('g', { class: 'isl-bridges', 'aria-hidden': 'true' }, svgNode);
    const links = [];
    pos.forEach((p, i) => {
      if (i && pos[i - 1].row === p.row) links.push([pos[i - 1], p]);
      const above = pos.filter((q) => q.row === p.row - 1).sort((a, b) => Math.abs(a.x - p.x) - Math.abs(b.x - p.x))[0];
      if (above) links.push([above, p]);
    });
    links.forEach(([a, b]) => {
      const d = bridgeD(a, b);
      const u = bridgeScale(a, b);
      const line = (stroke, width, extra) => path(bridges, d, 'none', Object.assign({ stroke, 'stroke-width': width * u }, extra));
      const raised = (dy, stroke, width, extra) => line(stroke, width, Object.assign({ transform: `translate(0 ${dy * u})` }, extra));
      raised(6, '#6e4e37', 17);
      line('#c99b68', 18);
      line('#e4bf8c', 13);
      line('#a87c52', 15, { 'stroke-dasharray': `${2.2 * u} ${9 * u}` });
      // Garde-corps : poteaux et main courante de chaque côté
      [-10, 9].forEach((side) => {
        for (let i = 1; i < 12; i++) {
          const [x, cy] = bridgeAt(a, b, i / 12);
          const y = cy + side * u;
          rect(bridges, x - 1.4 * u, y - 9 * u, 2.8 * u, 10 * u, '#8d6444', { rx: u });
        }
        raised(side - 8, '#a87a52', 2.6);
        raised(side - 9, '#f3d8ab', 1);
      });
    });

    const dimSearch = !!state.search.trim();
    const badges = s('g', { 'aria-hidden': 'true' }, null);
    list.forEach((island, i) => {
      const p = pos[i];
      const on = island.subject === null ? allOpen && state.subject === null : state.subject !== null && sameName(state.subject, island.subject);
      const holder = group(svgNode, p.x, p.y, p.z);
      const node = s('g', {
        class: 'isl' + (on ? ' on' : '') + (dimSearch && !island.items.length ? ' dim' : ''),
        role: 'button', tabindex: 0, 'aria-pressed': String(on),
        'aria-label': `${island.name} : ${island.items.length} devoir${island.items.length > 1 ? 's' : ''}`,
      }, holder);
      node.dataset.key = island.subject === null ? '*' : island.subject;
      ell(node, -4, 168, 106, 20, 'url(#islShadow)', { opacity: .55 });
      const float = s('g', { class: 'isl-float f' + (i % 4) }, node);
      ell(float, 0, 40, 146, 76, 'none', { class: 'isl-halo' });
      drawIsland(float, defs, island);
      const choose = () => open(island.subject);
      node.addEventListener('click', choose);
      node.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); e.stopPropagation(); choose(); } });
      node.addEventListener('mouseenter', () => showTip(node, island));
      node.addEventListener('focus', () => showTip(node, island));
      node.addEventListener('mouseleave', hideTip);
      node.addEventListener('blur', hideTip);
      if (focusKey === node.dataset.key) requestAnimationFrame(() => node.focus({ preventScroll: true }));
    });

    // Nappes de brume au pied des îles
    const mist = s('g', { class: 'isl-mist', 'aria-hidden': 'true' }, svgNode);
    pos.forEach((p, i) => {
      const side = i % 2 ? 1 : -1;
      ell(mist, p.x + side * 92 * p.z, p.y + 138 * p.z, 112 * p.z, 25 * p.z, 'url(#islMist)', { opacity: .62 });
      ell(mist, p.x - side * 66 * p.z, p.y + 160 * p.z, 80 * p.z, 17 * p.z, 'url(#islMist)', { opacity: .45 });
    });

    // Élèves qui se promènent sur les ponts
    const walkers = s('g', { class: 'isl-walkers', 'aria-hidden': 'true' }, svgNode);
    const calm = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const shirts = ['#5b8ed6', '#5aaf79', '#c9744f', '#8f74c9', '#d9a441'];
    links.slice(0, 5).forEach(([a, b], i) => {
      const d = bridgeD(a, b);
      if (calm) {
        student(walkers, ...bridgeAt(a, b, .5), shirts[i], bridgeScale(a, b));
        return;
      }
      const w2 = s('g', {}, walkers);
      student(w2, 0, 2, shirts[i], bridgeScale(a, b));
      // Le temps écoulé depuis l'ouverture sert de départ : un nouveau dessin ne les ramène pas au début
      const dur = 18 + i * 3;
      s('animateMotion', {
        path: d, dur: `${dur}s`, repeatCount: 'indefinite', keyPoints: '0.12;0.88;0.12', keyTimes: '0;0.5;1', calcMode: 'linear',
        begin: `-${((performance.now() / 1000) + i * 5) % dur}s`,
      }, w2);
    });

    // Les étiquettes passent au-dessus de tout le reste
    svgNode.appendChild(badges);
    list.forEach((island, i) => badge(badges, island, pos[i]));
  }

  // ---------- Éléments posés sur la carte ----------
  function drawOverlay() {
    const today = todayStr();
    const sunday = shiftDate(today, 7 - isoDow(today));
    const monday = shiftDate(sunday, -6);
    const week = state.homework.filter((h) => h.date && h.date >= monday && h.date <= sunday);
    const weekPct = week.length ? Math.round((week.filter((h) => h.done).length / week.length) * 100) : 0;

    const chips = $id('islChips');
    chips.textContent = '';
    const chip = (label, value, cls, filter) => {
      const b = button('isl-chip ' + cls);
      b.append(el('b', null, String(value)), el('span', null, label));
      b.addEventListener('click', () => { state.filter = filter; open(null); });
      chips.append(b);
    };
    chip('En retard', state.homework.filter(isLate).length, 'late', 'late');
    chip("Aujourd'hui et demain", state.homework.filter(isTodayOrTomorrow).length, 'today', 'today');
    chip('Cette semaine', state.homework.filter(isThisWeek).length, 'week', 'week');
    chip('Semaine faite', `${weekPct} %`, 'pct', 'all');

    const st = semesterStats();
    $id('islSemLabel').textContent = st.total ? `Avancement Semestriel : ${st.pct} %` : 'Avancement Semestriel : —';
    $id('islSemBar').value = st.pct;
    $id('islProgress').title = st.total ? `${st.done} / ${st.total} devoirs terminés ce semestre` : 'Aucun devoir daté ce semestre';
  }

  function drawPanelHead() {
    const name = state.subject !== null ? state.subject : '';
    const title = $id('islPanelTitle');
    title.textContent = name || 'Tous les devoirs';
    if (name) title.setAttribute('data-notr', ''); else title.removeAttribute('data-notr');
    $id('islPanel').style.setProperty('--c', name ? subjectColor(name) : 'var(--accent)');
    const n = visibleItems().length;
    $id('islPanelSub').textContent = `${FILTER_LABELS[state.filter]} · ${n} devoir${n > 1 ? 's' : ''}`;
  }

  // Appelé après chaque affichage de la liste (voir renderView)
  function render() {
    const on = active();
    const content = document.querySelector('.content');
    content.classList.toggle('islands-on', on);
    $id('islands').hidden = !on;
    const label = document.querySelector('#viewSeg button[data-view="list"] .vlabel');
    if (label) label.textContent = enabled() ? 'Îles' : 'Liste';
    document.querySelectorAll('#layoutSeg button').forEach((b) => {
      const sel = b.dataset.layout === (enabled() ? 'islands' : 'classic');
      b.classList.toggle('on', sel);
      b.setAttribute('aria-checked', String(sel));
    });
    if (!on) {
      content.classList.remove('isl-open');
      $id('islSvg').textContent = '';
      return;
    }
    const shown = panelOpen();
    content.classList.toggle('isl-open', shown);
    if (shown) drawPanelHead();
    else {
      // Panneau fermé : aucune ligne cachée sur laquelle le clavier (Espace, Suppr) pourrait agir
      $id('list').textContent = '';
    }
    hideTip();
    drawOverlay();
    drawMap();
  }

  function setLayout(value) {
    state.settings.layout = value === 'islands' ? 'islands' : 'classic';
    allOpen = false;
    if (state.settings.layout === 'islands') { state.view = 'list'; state.settings.view = 'list'; }
    persist();
    window.render();
  }

  $id('layoutSeg').addEventListener('click', (e) => {
    const b = e.target.closest('button[data-layout]');
    if (b) setLayout(b.dataset.layout);
  });
  $id('islClose').addEventListener('click', close);
  $id('islAdd').addEventListener('click', () => openDialog(null));

  // Menu de gauche : choisir un filtre ouvre la liste ; « Toutes » les matières la montre en entier
  $id('filters').addEventListener('click', (e) => {
    if (active() && e.target.closest('button[data-filter]')) { allOpen = true; window.render(); }
  });
  $id('subjectList').addEventListener('click', () => { if (enabled() && state.subject === null) { allOpen = false; window.render(); } });

  // Flèches : ouvrent la liste pour la parcourir au clavier. Échap : la referme.
  document.addEventListener('keydown', (e) => {
    if (!active() || e.ctrlKey || e.metaKey || e.altKey) return;
    if (document.querySelector('dialog[open]') || isTyping(e.target)) return;
    if ((window.notes && window.notes.isOpen()) || (window.grades && window.grades.isOpen())) return;
    if ((e.key === 'ArrowDown' || e.key === 'ArrowUp') && !panelOpen()) { e.preventDefault(); e.stopImmediatePropagation(); open(null); }
    else if (e.key === 'Escape' && panelOpen() && !selectMode) { e.preventDefault(); close(); }
  }, true);

  // La carte se redessine quand la place disponible change (fenêtre, panneau, menu replié)
  new ResizeObserver(() => {
    clearTimeout(resizeTimer);
    resizeTimer = setTimeout(() => {
      const sc = $id('islScroll');
      if (active() && `${sc.clientWidth}x${sc.clientHeight}` !== lastSize) drawMap();
    }, 60);
  }).observe($id('islScroll'));

  window.islands = {
    render,
    active,
    setLayout,
    showAll() { if (enabled()) allOpen = true; },
    isEnabled: enabled,
  };
}());
