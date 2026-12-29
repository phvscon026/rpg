// Extração somente-leitura via CDP (mesmo endpoint usado pelo REA):
// conecta à aba da Apple Store BR e coleta getComputedStyle + regras CSSOM.
// Não navega, não clica, não muta a página.
import { writeFileSync } from 'node:fs';

const TARGET = process.argv[2] ?? '30D9B99D54E43721288391621EF40F77';
const OUT = process.argv[3] ?? new URL('./apple-computed.json', import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1');
const ws = new WebSocket(`ws://127.0.0.1:9222/devtools/page/${TARGET}`);

let idc = 0;
const pending = new Map();
function send(method, params = {}) {
  const id = ++idc;
  return new Promise((resolve, reject) => {
    pending.set(id, { resolve, reject });
    ws.send(JSON.stringify({ id, method, params }));
  });
}
ws.addEventListener('message', (ev) => {
  const msg = JSON.parse(ev.data);
  if (msg.id && pending.has(msg.id)) {
    const { resolve, reject } = pending.get(msg.id);
    pending.delete(msg.id);
    if (msg.error) reject(new Error(JSON.stringify(msg.error)));
    else resolve(msg.result);
  }
});
ws.addEventListener('error', (e) => { console.error('WS error', e?.message ?? e); process.exit(1); });

const EXPR = `(() => {
  const cap = (s, n) => (typeof s === 'string' && s.length > n ? s.slice(0, n) + '…' : s);
  const desc = (el) => {
    if (!el) return null;
    const r = el.getBoundingClientRect();
    const cs = getComputedStyle(el);
    return {
      tag: el.tagName.toLowerCase(),
      cls: cap(el.getAttribute('class') || '', 220),
      id: el.id || null,
      text: cap((el.innerText || el.textContent || '').replace(/\\s+/g, ' ').trim(), 90),
      rect: { x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.width), h: Math.round(r.height) },
      style: {
        display: cs.display, position: cs.position, zIndex: cs.zIndex,
        background: cap(cs.backgroundColor, 40),
        backgroundImage: cap(cs.backgroundImage, 120),
        backdropFilter: cs.backdropFilter,
        color: cs.color,
        fontFamily: cap(cs.fontFamily, 160),
        fontSize: cs.fontSize, fontWeight: cs.fontWeight, lineHeight: cs.lineHeight,
        letterSpacing: cs.letterSpacing, textTransform: cs.textTransform,
        border: cap(cs.borderTopWidth + ' ' + cs.borderTopStyle + ' ' + cs.borderTopColor, 80),
        borderColor: cs.borderColor, borderRadius: cs.borderRadius,
        boxShadow: cap(cs.boxShadow, 160),
        padding: cs.padding, margin: cs.margin, gap: cs.gap,
        transition: cap(cs.transition, 200), transform: cap(cs.transform, 120),
        opacity: cs.opacity, cursor: cs.cursor,
        objectFit: cs.objectFit, objectPosition: cs.objectPosition, aspectRatio: cs.aspectRatio,
        overflowX: cs.overflowX, overflowY: cs.overflowY,
        scrollSnapType: cs.scrollSnapType, scrollBehavior: cs.scrollBehavior,
      },
    };
  };
  const uniqBy = (arr, fn) => { const seen = new Set(); const out = []; for (const a of arr) { const k = fn(a); if (!seen.has(k)) { seen.add(k); out.push(a); } } return out; };
  const q = (sel, n) => [...document.querySelectorAll(sel)].slice(0, n).map(desc);

  const all = [...document.querySelectorAll('*')];
  const withBackdrop = all.filter((el) => { const b = getComputedStyle(el).backdropFilter; return b && b !== 'none'; }).slice(0, 12).map(desc);
  const snapContainers = all.filter((el) => { const cs = getComputedStyle(el); return (cs.scrollSnapType && cs.scrollSnapType !== 'none') || ((cs.overflowX === 'auto' || cs.overflowX === 'scroll') && el.scrollWidth > el.clientWidth + 40); }).slice(0, 14).map((el) => {
    const d = desc(el);
    d.scroll = { scrollWidth: el.scrollWidth, clientWidth: el.clientWidth, scrollLeft: el.scrollLeft };
    return d;
  });
  const pillButtons = all.filter((el) => { const br = parseFloat(getComputedStyle(el).borderRadius); return br >= 40 && (el.tagName === 'A' || el.tagName === 'BUTTON'); }).slice(0, 10).map(desc);
  const imgs = [...document.querySelectorAll('img')].slice(0, 10).map((el) => { const d = desc(el); d.src = cap(el.currentSrc || el.src, 140); d.loading = el.loading; return d; });

  // CSSOM: tokens, fontes, regras de movimento/hover/focus
  const rootVars = {};
  const fontFaces = [];
  const motionRules = [];
  const hoverRules = [];
  const focusRules = [];
  const snapRules = [];
  let sheets = 0, blockedSheets = 0, ruleCount = 0;
  const walk = (rules, depth) => {
    if (depth > 6 || motionRules.length + hoverRules.length + focusRules.length + snapRules.length > 900) return;
    for (const rule of rules) {
      ruleCount++;
      if (rule.type === 5) { // @font-face
        if (fontFaces.length < 60) fontFaces.push({ family: rule.style.getPropertyValue('font-family'), weight: rule.style.getPropertyValue('font-weight'), style: rule.style.getPropertyValue('font-style'), display: rule.style.getPropertyValue('font-display') });
        continue;
      }
      if (rule.cssRules) { walk(rule.cssRules, depth + 1); continue; }
      if (!rule.selectorText) continue;
      const txt = rule.cssText || '';
      if (/^:root|^html|^:host|^\\[data-/i.test(rule.selectorText.trim())) {
        for (let i = 0; i < rule.style.length; i++) {
          const p = rule.style[i];
          if (p.startsWith('--') && Object.keys(rootVars).length < 400) rootVars[p] = cap(rule.style.getPropertyValue(p), 120);
        }
      }
      if (/transition|cubic-bezier|@keyframes|transform/.test(txt) && motionRules.length < 260) motionRules.push(cap(rule.selectorText + ' { ' + txt + ' }', 380));
      if (/:hover/.test(rule.selectorText) && hoverRules.length < 200) hoverRules.push(cap(rule.selectorText + ' { ' + txt + ' }', 380));
      if (/:focus/.test(rule.selectorText) && focusRules.length < 120) focusRules.push(cap(rule.selectorText + ' { ' + txt + ' }', 380));
      if (/scroll-snap/.test(txt) && snapRules.length < 60) snapRules.push(cap(rule.selectorText + ' { ' + txt + ' }', 380));
    }
  };
  for (const sheet of document.styleSheets) {
    sheets++;
    try { walk(sheet.cssRules, 0); } catch { blockedSheets++; }
  }

  return {
    meta: { url: location.href, title: document.title, viewport: { w: innerWidth, h: innerHeight, dpr: devicePixelRatio }, capturedAt: new Date().toISOString() },
    page: {
      html: desc(document.documentElement),
      body: desc(document.body),
    },
    headerNav: q('header, [class*="globalnav"], [class*="ac-gn"], nav', 8),
    headings: { h1: q('h1', 4), h2: q('h2', 8), h3: q('h3', 6), h4: q('h4', 4) },
    paragraphs: q('main p, section p', 6),
    links: {
      pillOrButton: q('a[class*="button"], button[class*="button"]', 10),
      chevrons: q('a[class*="chevron"], a[class*="more"], [class*="link"][class*="arrow"]', 8),
      generic: q('main a', 10),
    },
    carouselControls: q('button[aria-label], [class*="carousel"] button, [class*="scroll"] button', 12),
    cards: {
      tile: q('[class*="tile"], [class*="rf-card"], [class*="product"], article', 12),
      mediaFrame: q('[class*="media-object"], [class*="gallery"], figure', 8),
    },
    badgesLabels: q('[class*="badge"], [class*="tag"], [class*="eyebrow"], [class*="label"]', 10),
    dividers: q('hr, [class*="divider"], [class*="separator"]', 6),
    footer: q('footer', 2),
    special: { withBackdrop, snapContainers, pillButtons, imgs },
    cssom: { sheets, blockedSheets, ruleCount, rootVars, fontFaces, motionRules, hoverRules, focusRules, snapRules },
  };
})()`;

ws.addEventListener('open', async () => {
  try {
    await send('Runtime.enable');
    const res = await send('Runtime.evaluate', { expression: EXPR, returnByValue: true, awaitPromise: true, timeout: 60000 });
    if (res.exceptionDetails) {
      console.error('EXCEPTION', JSON.stringify(res.exceptionDetails).slice(0, 2000));
      process.exit(2);
    }
    writeFileSync(OUT, JSON.stringify(res.result.value, null, 1));
    const v = res.result.value;
    console.log('OK wrote', OUT);
    console.log('viewport', JSON.stringify(v.meta.viewport));
    console.log('sheets', v.cssom.sheets, 'blocked', v.cssom.blockedSheets, 'rules', v.cssom.ruleCount);
    console.log('rootVars', Object.keys(v.cssom.rootVars).length, 'fontFaces', v.cssom.fontFaces.length);
    console.log('motionRules', v.cssom.motionRules.length, 'hoverRules', v.cssom.hoverRules.length, 'focusRules', v.cssom.focusRules.length, 'snapRules', v.cssom.snapRules.length);
    console.log('backdrop', v.special.withBackdrop.length, 'snapContainers', v.special.snapContainers.length, 'pills', v.special.pillButtons.length, 'imgs', v.special.imgs.length);
    ws.close();
    process.exit(0);
  } catch (err) {
    console.error('FAIL', err);
    process.exit(1);
  }
});
setTimeout(() => { console.error('timeout'); process.exit(3); }, 90000);
