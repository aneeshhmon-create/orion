'use strict';
// The page background: a colour picked on Home's colour wheel, kept on this device. Loaded in <head>, before the first
// paint, so the page never flashes in the default violet. h = hue (0-359), k = how colourful (0 grey, 1 full).
// Only hue and colourfulness change: style.css keeps the gradient's shape and darkness, so text stays readable.
window.Backdrop = (() => {
  const KEY = 'yt_backdrop', root = document.documentElement;
  const DEFAULT = { h: 252, k: .5 };                         // where the built-in violet sits on the wheel
  const valid = (c) => !!c && Number.isFinite(c.h) && Number.isFinite(c.k) && c.h >= 0 && c.h < 360 && c.k >= 0 && c.k <= 1;
  let cur = null;                                            // null = the built-in violet
  function show(c) {
    cur = valid(c) ? { h: c.h, k: c.k } : null;
    root.classList.toggle('tinted', !!cur);
    for (const p of ['h', 'k']) { if (cur) root.style.setProperty('--tint-' + p, cur[p]); else root.style.removeProperty('--tint-' + p); }
  }
  function save() {
    try { if (cur) localStorage.setItem(KEY, JSON.stringify(cur)); else localStorage.removeItem(KEY); } catch { /* ignore */ }
  }
  try { show(JSON.parse(localStorage.getItem(KEY))); } catch { /* keep the default */ }
  return { show, save, get: () => cur || DEFAULT, custom: () => !!cur };
})();
