'use strict';
// The two colours you can choose on Home's colour wheel, kept on this device: the page background and the accent.
// Loaded in <head>, before the first paint, so the page never flashes in the default violet.
// A choice is { h, k, b, hex }: h = hue (0-359), k = how colourful (0 grey, 1 full), b = how bright (background only: 0 is
// pitch black, 1 the built-in darkness), hex = the code, if one was typed.
window.Theme = (() => {
  const root = document.documentElement;
  const clamp = (x, lo, hi) => Math.min(hi, Math.max(lo, x));

  // ── hex codes ── every colour on the wheel has the same brightness (V)
  const WHEEL_V = 191;
  function wheelHex({ h, k }) {
    const ch = (n) => { const t = (n + h / 60) % 6; return Math.round(WHEEL_V * (1 - k * Math.max(0, Math.min(t, 4 - t, 1)))).toString(16).padStart(2, '0'); };
    return '#' + ch(5) + ch(3) + ch(1);
  }
  const channels = (hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
  function readHex(text) {                                  // "#3af", "33aaff"... -> { h, k, hex }, or null
    let x = text.trim().replace(/^#/, '').toLowerCase();
    if (/^[0-9a-f]{3}$/.test(x)) x = x.replace(/./g, '$&$&');
    if (!/^[0-9a-f]{6}$/.test(x)) return null;
    const [r, g, b] = channels('#' + x), max = Math.max(r, g, b), d = max - Math.min(r, g, b);
    const h = !d ? 0 : max === r ? (g - b) / d : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
    return { h: (h * 60 + 360) % 360, k: max ? d / max : 0, hex: '#' + x };
  }

  // ── OKLCH: lightness, colourfulness and hue as the eye sees them ──
  const toLinear = (v) => (v /= 255) <= .04045 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4;
  function toLch(hex) {
    const [r, g, b] = channels(hex).map(toLinear);
    const l = Math.cbrt(.4122214708 * r + .5363325363 * g + .0514459929 * b);
    const m = Math.cbrt(.2119034982 * r + .6806995451 * g + .1073969566 * b);
    const s = Math.cbrt(.0883024619 * r + .2817188376 * g + .6299787005 * b);
    const A = 1.9779984951 * l - 2.428592205 * m + .4505937099 * s, B = .0259040371 * l + .7827717662 * m - .808675766 * s;
    return { l: .2104542553 * l + .793617785 * m - .0040720468 * s, c: Math.hypot(A, B), h: (Math.atan2(B, A) * 180 / Math.PI + 360) % 360 };
  }
  function linearRgb({ l, c, h }) {
    const A = c * Math.cos(h * Math.PI / 180), B = c * Math.sin(h * Math.PI / 180);
    const L = (l + .3963377774 * A + .2158037573 * B) ** 3, M = (l - .1055613458 * A - .0638541728 * B) ** 3, S = (l - .0894841775 * A - 1.291485548 * B) ** 3;
    return [4.0767416621 * L - 3.3077115913 * M + .2309699292 * S, -1.2684380046 * L + 2.6097574011 * M - .3413193965 * S, -.0041960863 * L - .7034186147 * M + 1.707614701 * S];
  }
  function fit(lch) {                                       // the same colour, only as colourful as a screen can show it
    const ok = (c) => linearRgb({ ...lch, c }).every((v) => v > -.0005 && v < 1.0005);
    if (ok(lch.c)) return lch;
    let lo = 0, hi = lch.c;
    for (let i = 0; i < 18; i++) { const mid = (lo + hi) / 2; if (ok(mid)) lo = mid; else hi = mid; }
    return { ...lch, c: lo };
  }
  const toHex = (lch) => '#' + linearRgb(fit(lch)).map((v) => {
    v = clamp(v, 0, 1);
    return Math.round(255 * (v <= .0031308 ? 12.92 * v : 1.055 * v ** (1 / 2.4) - .055)).toString(16).padStart(2, '0');
  }).join('');

  const setVars = (vars) => { for (const [k, v] of Object.entries(vars)) { if (v == null) root.style.removeProperty(k); else root.style.setProperty(k, v); } };

  // ── background ── style.css keeps the gradient's shape and never gets lighter than the built-in one, so text stays readable.
  // Its code is the page's top colour: hsl(h - 5, k * 72%, b * 10%), as in html.tinted. A code that dark is used as it is;
  // a lighter one gives its hue and strength, at full brightness.
  function pageHex({ h, k, b }) {
    const l = .1 * b, a = k * .72 * l, at = (n) => { const t = (n + (h + 355) / 30) % 12; return Math.round(255 * (l - a * Math.max(-1, Math.min(t - 3, 9 - t, 1)))).toString(16).padStart(2, '0'); };
    return '#' + at(0) + at(8) + at(4);
  }
  function readPage(text) {
    const c = readHex(text);
    if (!c) return null;
    const rgb = channels(c.hex), sum = Math.max(...rgb) + Math.min(...rgb), l = sum / 510;
    if (l > .1) return { ...c, b: 1 };
    return { h: (c.h + 5) % 360, k: sum ? clamp((Math.max(...rgb) - Math.min(...rgb)) / sum / .72, 0, 1) : 0, b: l / .1, hex: c.hex };
  }
  function paintBackground(c) {
    root.classList.toggle('tinted', !!c);
    setVars({ '--tint-h': c && c.h, '--tint-k': c && c.k, '--tint-b': c && c.b });
  }

  // ── accent ── style.css draws every shade relative to --accent; this moves them all together.
  const VIOLET = toLch('#8573c0');
  // too dark would vanish on the page and too light would leave no room for the lighter shades, so lightness has limits
  const accentLch = (c) => { const x = toLch(c.hex || wheelHex(c)); return fit({ ...x, l: clamp(x.l, .5, .86) }); };
  function paintAccent(c) {
    if (!c) return setVars({ '--acc-h': null, '--acc-l': null, '--acc-c': null, '--acc-c-light': null, '--on-accent': null });
    const a = accentLch(c), f = a.c / VIOLET.c, [r, g, b] = linearRgb(a);
    const lum = .2126 * r + .7152 * g + .0722 * b;
    setVars({
      '--acc-h': a.h.toFixed(2), '--acc-l': (a.l - VIOLET.l).toFixed(4), '--acc-c': f.toFixed(3),
      '--acc-c-light': Math.min(f, 1.6).toFixed(3),         // pale shades cannot be as strong as the fills
      '--on-accent': 1.05 / (lum + .05) >= 3.2 ? null : '#14121f',      // dark text on a light accent
    });
  }
  const icons = [...document.querySelectorAll('link[rel="icon"]')];
  const ownIcon = document.createElement('link');
  ownIcon.rel = 'icon'; ownIcon.type = 'image/svg+xml';
  const phoneIcon = document.querySelector('link[rel="apple-touch-icon"]'), phoneIconHref = phoneIcon?.getAttribute('href');
  // the browser tab's icon, and the one an iPhone takes when Orion is added to the home screen (drawn by lib/icon.js)
  function paintIcons(c) {
    if (!c) phoneIcon?.setAttribute('href', phoneIconHref);
    if (!c) { if (ownIcon.isConnected) { ownIcon.before(...icons); ownIcon.remove(); } return; }
    const a = accentLch(c), at = (l, k) => toHex({ l, c: a.c * k, h: a.h });
    const tile = [at(.24, .4), at(.15, .25)], star = [at(Math.min(.93, a.l + .14), .8), at(a.l, 1)];
    phoneIcon?.setAttribute('href', `/app-icon/${[...tile, ...star].map((x) => x.slice(1)).join('-')}.png`);
    const grad = (id, [from, to]) => `<linearGradient id="${id}" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="${from}"/><stop offset="1" stop-color="${to}"/></linearGradient>`;
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512"><defs>${grad('bg', tile)}${grad('mid', star)}</defs>`
      + '<rect width="512" height="512" rx="112" fill="url(#bg)"/><circle cx="120" cy="392" r="62" fill="#f1f0ff"/><circle cx="256" cy="256" r="84" fill="url(#mid)"/><circle cx="392" cy="120" r="62" fill="#f1f0ff"/></svg>';
    ownIcon.href = 'data:image/svg+xml,' + encodeURIComponent(svg);
    if (!ownIcon.isConnected) { icons[0]?.before(ownIcon); icons.forEach((l) => l.remove()); }
  }

  const valid = (c) => !!c && Number.isFinite(c.h) && Number.isFinite(c.k) && c.h >= 0 && c.h < 360 && c.k >= 0 && c.k <= 1;
  // show() paints at once; save() keeps the colour (and paints what is too slow to redo on every step of a drag)
  function choice(key, fallback, { paint, settle = () => {}, read, code }) {
    let cur = null;                                         // null = the built-in violet
    const show = (c) => {
      cur = valid(c) ? { h: c.h, k: c.k } : null;
      if (cur && /^#[0-9a-f]{6}$/.test(c.hex)) cur.hex = c.hex;
      if (cur && fallback.b != null) {
        if (c.b >= 0 && c.b <= 1) cur.b = c.b;
        else cur = cur.hex ? read(cur.hex) : { ...cur, b: 1 };       // kept from before brightness could be chosen
      }
      paint(cur);
    };
    const save = () => {
      settle(cur);
      try { if (cur) localStorage.setItem(key, JSON.stringify(cur)); else localStorage.removeItem(key); } catch { /* ignore */ }
    };
    try { const kept = JSON.parse(localStorage.getItem(key)); if (kept) { show(kept); settle(cur); } } catch { /* keep the default */ }
    return { show, save, get: () => cur || fallback, custom: () => !!cur, read, code: (c) => c.hex || code(c) };
  }
  // the fallbacks are where the built-in violets sit on the wheel
  const background = choice('yt_backdrop', { h: 252, k: .5, b: 1, hex: '#121022' }, { paint: paintBackground, read: readPage, code: pageHex });
  const accent = choice('yt_accent', { h: 254, k: .4, hex: '#8573c0' }, { paint: paintAccent, settle: paintIcons, read: readHex, code: wheelHex });
  return { background, accent, wheelHex };
})();
