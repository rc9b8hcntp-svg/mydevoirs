'use strict';

const api = window.taskbarAPI;
const buttons = Array.from(document.querySelectorAll('button[data-act]'));

buttons.forEach((b) => b.addEventListener('click', () => api.click(b.dataset.act)));

// Infobulles dans la langue de l'appli
async function loadLabels() {
  let labels = {};
  try { labels = await api.labels(); } catch (e) { return; }
  buttons.forEach((b) => {
    const text = labels[b.dataset.act];
    if (!text) return;
    b.title = text;
    b.setAttribute('aria-label', text);
  });
}
loadLabels();
api.onRefresh(loadLabels);

// Pas de menu clic droit ni de zoom
document.addEventListener('contextmenu', (e) => e.preventDefault());
