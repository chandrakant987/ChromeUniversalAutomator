paste into the page console. It gives you a rich, tabular dump of selector candidates, ancestor info, counts, depth and short CSS paths — the exact debugging output you and I used earlier.

## How to use

- Open the portal page in Chrome.
- Open DevTools → Console.
- Paste the whole snippet below and press Enter.
- Call either:
- pickElementInteractive() then click any element on the page (one click) — it will log the results, or
- analyzeSelector('CSS_SELECTOR') to analyze a particular selector, or
- analyzeElement(document.querySelector('CSS')) to pass an element directly.
- The functions return an object and also console.table the most important lists.

// ---------- paste this entire block into the page console ----------

(function(){
  if (window.__selector_debug_helper_installed) {
    console.log('selector debug helper already installed. Use pickElementInteractive() or analyzeSelector(sel).');
    return;
  }
  window.__selector_debug_helper_installed = true;

  // small helpers
  const esc = s => String(s).replace(/"/g,'\\"');
  const isEl = n => n && n.nodeType === 1;
  const safeQueryAll = s => { try { return Array.from(document.querySelectorAll(s)); } catch(e) { return []; } };

  // simple CSS path builder (not perfect but useful)
  function simpleCssPath(node, maxDepth = 8) {
    try {
      const parts = [];
      let n = node;
      let depth = 0;
      while (n && n.tagName && depth++ < maxDepth) {
        let part = n.tagName.toLowerCase();
        if (n.id) { part += `#${esc(n.id)}`; parts.unshift(part); break; }
        const cls = (n.classList && n.classList.length) ? Array.from(n.classList).slice(0,2).join('.') : '';
        if (cls) part += `.${cls}`;
        const parent = n.parentElement;
        if (parent) {
          const siblings = Array.from(parent.children).filter(c => c.tagName === n.tagName);
          if (siblings.length > 1) {
            const idx = Array.from(parent.children).indexOf(n) + 1;
            part += `:nth-child(${idx})`;
          }
        }
        parts.unshift(part);
        n = n.parentElement;
      }
      return parts.join(' > ');
    } catch (e) { return node ? node.tagName.toLowerCase() : ''; }
  }

  // generate candidates (element-level + ancestor group candidates)
  function generateSelectorCandidates(el) {
    if (!isEl(el)) return [];
    const candidates = [];
    // element-level attribute-based
    try {
      if (el.id) candidates.push({ selector: `#${esc(el.id)}`, reason: 'id' });
      const fc = el.getAttribute && (el.getAttribute('formcontrolname') || el.getAttribute('formControlName'));
      if (fc) candidates.push({ selector: `${el.tagName.toLowerCase()}[formcontrolname="${esc(fc)}"]`, reason: 'formcontrolname' });
      const nm = el.getAttribute && el.getAttribute('name');
      if (nm) candidates.push({ selector: `${el.tagName.toLowerCase()}[name="${esc(nm)}"]`, reason: 'name' });
      const aria = el.getAttribute && el.getAttribute('aria-label');
      if (aria) candidates.push({ selector: `${el.tagName.toLowerCase()}[aria-label="${esc(aria)}"]`, reason: 'aria-label' });
      const title = el.getAttribute && el.getAttribute('title');
      if (title) candidates.push({ selector: `${el.tagName.toLowerCase()}[title="${esc(title)}"]`, reason: 'title' });
      // data-* attrs
      const dattrs = Array.from(el.attributes || []).filter(a=>a.name&&a.name.startsWith('data-')&&a.value);
      dattrs.forEach(d => candidates.push({ selector: `[${d.name}="${esc(d.value)}"]`, reason: d.name }));
      // classes (cleaned small)
      if (el.classList && el.classList.length) {
        const cls = Array.from(el.classList).slice(0,2).join('.');
        candidates.push({ selector: `${el.tagName.toLowerCase()}.${cls}`, reason: 'class' });
        // raw-class
        candidates.push({ selector: `${el.tagName.toLowerCase()}.${Array.from(el.classList).join('.')}`, reason: 'raw-class' });
      }
    } catch(e){ console.warn('element candidate error', e); }

    // path fallback
    try { candidates.push({ selector: simpleCssPath(el, 10), reason: 'path' }); } catch(e){}

    // ancestor groups
    try {
      let anc = el.parentElement; let depth = 1;
      while(anc && anc.tagName && anc.tagName.toLowerCase() !== 'html' && depth <= 12) {
        let ancSel = null;
        const aid = anc.getAttribute && anc.getAttribute('id');
        if (aid) ancSel = `#${esc(aid)}`;
        else if (anc.classList && anc.classList.length) {
          // prefer semantic-looking class
          const clsList = Array.from(anc.classList);
          const semantic = clsList.find(c => /(flex|row|card|group|list|form|container|items|dropdown)/i.test(c));
          ancSel = semantic ? `${anc.tagName.toLowerCase()}.${semantic}` : `${anc.tagName.toLowerCase()}.${clsList[0]}`;
        } else {
          ancSel = simpleCssPath(anc, 4);
        }
        const cb = (anc.querySelectorAll && anc.querySelectorAll('input[type="checkbox"]').length) || 0;
        const rb = (anc.querySelectorAll && anc.querySelectorAll('input[type="radio"]').length) || 0;
        const li = (anc.querySelectorAll && anc.querySelectorAll('li').length) || 0;
        if (cb>0) candidates.push({ selector: `${ancSel} input[type="checkbox"]`, reason: 'group-checkbox', count: cb, depth });
        if (rb>0) candidates.push({ selector: `${ancSel} input[type="radio"]`, reason: 'group-radio', count: rb, depth });
        if (li>0) candidates.push({ selector: `${ancSel} li`, reason: 'group-list', count: li, depth });
        anc = anc.parentElement; depth++;
      }
    } catch(e){ console.warn('anc group error', e); }

    // dedupe
    const seen = new Set();
    const out = [];
    for (const c of candidates) {
      if (!c || !c.selector) continue;
      const s = c.selector.trim();
      if (!s || seen.has(s)) continue;
      seen.add(s);
      out.push(c);
    }
    return out;
  }

  // Annotate candidates (count, unique, depth if missing)
  function annotateCandidates(cands) {
    return cands.map(c => {
      const sel = c.selector;
      let count = c.count;
      try { if (count === undefined) count = document.querySelectorAll(sel).length; } catch(e) { count = count || 0; }
      const depth = c.depth === undefined ? (sel.split('>').length - 1) : c.depth;
      const unique = count === 1;
      return Object.assign({}, c, { selector: sel, count, depth, unique, shortPath: sel.length>120? (sel.slice(0,120)+'...') : sel });
    });
  }

  // Build ancestor info list (depth, tag, id, classes, counts)
  function buildAncestorList(el, maxDepth=12) {
    const list = [];
    let n = el;
    let depth = 0;
    while (n && n.tagName && depth < maxDepth) {
      const cls = n.classList ? Array.from(n.classList).slice(0,4).join(' ') : null;
      const cb = (n.querySelectorAll && n.querySelectorAll('input[type="checkbox"]').length) || 0;
      const rb = (n.querySelectorAll && n.querySelectorAll('input[type="radio"]').length) || 0;
      const li = (n.querySelectorAll && n.querySelectorAll('li').length) || 0;
      list.push({ depth, tag: n.tagName.toLowerCase(), id: n.id || null, classes: cls || null, checkboxCount: cb, radioCount: rb, liCount: li, shortPath: simpleCssPath(n,3) });
      n = n.parentElement; depth++;
    }
    return list;
  }

  // main analyze functions
  window.analyzeElement = function(el) {
    if (!isEl(el)) { console.warn('not an element'); return null; }
    const candidates = generateSelectorCandidates(el);
    const annotated = annotateCandidates(candidates);
    // sort for display convenience: element-level first then groups; within groups sort by count asc then depth asc
    const elementLevel = annotated.filter(c => !(c.reason && c.reason.startsWith('group-')));
    const groups = annotated.filter(c => c.reason && c.reason.startsWith('group-'));
    groups.sort((a,b) => (a.count||0) - (b.count||0) || (a.depth||0) - (b.depth||0));
    const ordered = elementLevel.concat(groups);
    console.groupCollapsed('Selector analysis for element:', el);
    console.log('Element:', el);
    console.log('Simple css path:', simpleCssPath(el,10));
    console.log('Ancestor summary (top -> root):');
    console.table(buildAncestorList(el, 12));
    console.log('Candidate selectors (ordered):');
    console.table(ordered.map(c => ({ selector: c.selector, reason: c.reason, count: c.count, depth: c.depth, unique: c.unique })));
    console.groupEnd();
    return { element: el, path: simpleCssPath(el,10), ancestors: buildAncestorList(el,12), candidates: ordered };
  };

  window.analyzeSelector = function(sel) {
    try {
      const els = safeQueryAll(sel);
      if (!els || els.length === 0) { console.warn('no elements matched selector:', sel); return null; }
      const el = els[0];
      return window.analyzeElement(el);
    } catch(e) { console.error('analyzeSelector error', e); return null; }
  };

  // interactive picker: click once to select element to analyze
  window.pickElementInteractive = function() {
    return new Promise((resolve) => {
      console.log('Selector debug: click any element on the page to analyze it (single click). Press Esc to cancel.');
      function onClick(e) {
        e.preventDefault(); e.stopPropagation();
        cleanup();
        try {
          const result = analyzeElement(e.target);
          resolve(result);
        } catch (err) { console.error(err); resolve(null); }
      }
      function onKey(e) { if (e.key === 'Escape') { cleanup(); resolve(null); } }
      function onMove(e) {
        // highlight hovered
        const el = e.target;
        if (window.__selector_debug_hover) {
          window.__selector_debug_hover.style.outline = window.__selector_debug_prev || '';
        }
        window.__selector_debug_prev = el.style && el.style.outline;
        el.style.outline = '3px solid rgba(255,165,0,0.9)';
        window.__selector_debug_hover = el;
      }
      function cleanup() {
        document.removeEventListener('click', onClick, true);
        document.removeEventListener('mousemove', onMove, true);
        document.removeEventListener('keydown', onKey, true);
        if (window.__selector_debug_hover) {
          try { window.__selector_debug_hover.style.outline = window.__selector_debug_prev || ''; } catch(e){}
          window.__selector_debug_hover = null;
          window.__selector_debug_prev = null;
        }
      }
      document.addEventListener('click', onClick, true);
      document.addEventListener('mousemove', onMove, true);
      document.addEventListener('keydown', onKey, true);
      // auto-cancel in 60s
      setTimeout(()=>{ cleanup(); resolve(null); }, 60000);
    });
  };

  console.log('Selector debug helper installed. Use pickElementInteractive() or analyzeSelector("sel") or analyzeElement(el).');
})();

// ---------- end paste ----------
