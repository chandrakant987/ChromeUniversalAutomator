// content.js (patched: show ALL candidates by default; removed scoring/shortlist pruning)
// - postProcessCandidates now only annotates and returns all candidates
// - modal shows full candidate list by default, with optional "Filter same-type" toggle
// - keeps builder, highlight, and message plumbing intact

if (window.__studentAutomator_builder_injected) {
  // already injected
} else {
  window.__studentAutomator_builder_injected = true;
}

// ---------- Utilities ----------
function cssEscapeSimple(s) { return String(s).replace(/"/g, '\\"'); }
function isElement(node) { return node && node.nodeType === 1; }
function safeQueryAll(sel) { try { return Array.from(document.querySelectorAll(sel)); } catch (e) { return []; } }

// put near your utilities (top of file)
function setNativeValue(el, value) {
  if (!el) return false;
  try {
    // prefer the element prototype setter if available
    const proto = Object.getPrototypeOf(el);
    const desc = Object.getOwnPropertyDescriptor(proto, 'value') ||
                 Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value');
    if (desc && typeof desc.set === 'function') {
      desc.set.call(el, value === null || value === undefined ? '' : String(value));
    } else {
      // fallback
      el.value = value === null || value === undefined ? '' : String(value);
    }
    // dispatch the events frameworks listen for
    el.dispatchEvent(new Event('input', { bubbles: true }));
    el.dispatchEvent(new Event('change', { bubbles: true }));
    el.focus && el.focus();
    el.blur && el.blur();

    return true;
  } catch (e) {
    try { el.value = value; } catch (e2) {}
    return false;
  }
}

function triggerAngularEvents(element) {
  try {
    ["input", "change", "blur"].forEach((type) =>
      element.dispatchEvent(new Event(type, { bubbles: true }))
    );
  } catch (e) {}
}

// ---------- simple preprocessors ----------
const preprocessors = {
  uppercase: (v) => v ? String(v).toUpperCase() : v,
  last4: (v) => {
    if (!v) return v;
    const s = String(v).replace(/\D/g,'');
    return s.length <= 4 ? s : s.slice(-4);
  },
  formatDOB_ddmmyyyy: (v) => {
    if (!v) return v;
    const s = String(v).trim();
    if (/^\d{2}\/\d{2}\/\d{4}$/.test(s)) return s;
    const d = new Date(s);
    if (!isNaN(d)) {
      const dd = String(d.getDate()).padStart(2,'0');
      const mm = String(d.getMonth()+1).padStart(2,'0');
      const yyyy = d.getFullYear();
      return `${dd}/${mm}/${yyyy}`;
    }
    const parts = s.split(/\D+/).filter(Boolean);
    if (parts.length === 3) {
      if (parts[0].length === 4) return `${String(parts[2]).padStart(2,'0')}/${String(parts[1]).padStart(2,'0')}/${parts[0]}`;
      return `${String(parts[0]).padStart(2,'0')}/${String(parts[1]).padStart(2,'0')}/${parts[2]}`;
    }
    return v;
  }
};
function applyPreprocessors(value, ops) {
  if (!ops) return value;
  let v = value;
  for (const op of ops) {
    const fn = preprocessors[op];
    if (fn) v = fn(v);
    else if (op && op.startsWith('substr:')) {
      const parts = op.split(':');
      const start = parseInt(parts[1] || 0,10);
      const len = parts[2] ? parseInt(parts[2],10) : undefined;
      v = typeof v === 'string' ? (len ? v.substr(start,len) : v.substr(start)) : v;
    }
  }
  return v;
}

// ---------- storage helpers ----------
function saveRowLocally(rowObj, profileName) {
  return new Promise((resolve) => {
    try {
      if (profileName && typeof profileName === 'string') {
        const key = `savedRows__PROFILE__${profileName}`;
        chrome.storage.local.get([key], (kv) => {
          const rows = kv[key] || [];
          rows.push(rowObj);
          const put = {}; put[key] = rows;
          chrome.storage.local.set(put, () => resolve(true));
        });
      } else {
        chrome.storage.local.get(['savedRows'], (kv) => {
          const rows = kv.savedRows || [];
          rows.push(rowObj);
          chrome.storage.local.set({ savedRows: rows }, () => resolve(true));
        });
      }
    } catch (err) {
      console.error('Failed saving row', err);
      resolve(false);
    }
  });
}

// ---------- filling/scraping omitted in detail (assume present) ----------
// ---------- FILL logic ----------
async function handleFill(student, mapping) {
  if (!mapping || !mapping.fields) { console.warn('No mapping.fields defined'); return { status: 'no-mapping' }; }

  function normalize(v) {
    if (v === null || v === undefined) return '';
    if (typeof v === 'boolean') return v ? 'true' : 'false';
    return String(v).trim();
  }
  function normLower(v) { return normalize(v).toLowerCase(); }
  function dlog(...args) { try { console.debug('[fill]', ...args); } catch(e) {} }

  for (const field of mapping.fields) {
    try {
      dlog('Processing field', field.name || field);

      let selCandidates = field.selector || [];
      if (typeof selCandidates === 'string') selCandidates = selCandidates.split(',').map(s => s.trim()).filter(Boolean);
      if (!Array.isArray(selCandidates)) selCandidates = Array.from(selCandidates || []);

      // Resolve elements
      let el = null;
      let elements = [];
      for (const sc of selCandidates) {
        if (!sc) continue;
        try {
          const q = document.querySelectorAll(sc);
          if (q && q.length) { elements = Array.from(q); el = elements[0]; break; }
        } catch (e) {}
      }
      if (!el && field.selector && typeof field.selector === 'string') {
        try {
          const q = document.querySelectorAll(field.selector);
          if (q && q.length) { elements = Array.from(q); el = elements[0]; }
        } catch (e) { el = null; elements = []; }
      }
      if (!el) { console.warn('Element not found for field:', field.name, field); continue; }

      const declaredType = (field.type || '').toLowerCase();
      const tag = el.tagName.toLowerCase();
      const elType = (el.type || '').toLowerCase();

      let rawVal = student[field.from] ?? student[field.name] ?? '';
      let rawValArr = Array.isArray(rawVal) ? rawVal.slice() : null;
      let val = applyPreprocessors(rawVal, field.preprocess);
      let normVal = normalize(val);
      let normValLower = normLower(val);

      // valueMap
      let valueMap = null;
      if (field.valueMap && typeof field.valueMap === 'object') {
        valueMap = {};
        for (const [k,v] of Object.entries(field.valueMap)) { valueMap[String(k).toLowerCase()] = String(v); }
      }

      let effectiveType = declaredType || (tag === 'select' ? 'select' : (tag === 'textarea' ? 'text' : (elType || 'text')));
      if (effectiveType === 'input') effectiveType = elType || 'text';

      dlog('Field', field.name, 'detected type', effectiveType, 'tag', tag, 'elType', elType);

      // Text / textarea
      if (effectiveType === 'text' || tag === 'textarea' || effectiveType === 'textinput') {
        setNativeValue(el, val ?? '');
        triggerAngularEvents(el);
        dlog('Set text value', field.name, '=', val);

      // Select
      } else if (effectiveType === 'select' || tag === 'select') {
        let targetVal = normVal;
        if (valueMap && valueMap[normValLower] !== undefined) targetVal = valueMap[normValLower];
        let matched = false;
        for (const opt of el.options) {
          try {
            if (opt.value == targetVal || opt.text.trim() == String(val).trim()) {
              el.value = opt.value;
              el.dispatchEvent(new Event('change', { bubbles: true }));
              el.dispatchEvent(new Event('input', { bubbles: true }));
              matched = true; break;
            }
          } catch (e) {}
        }
        if (!matched) el.value = targetVal ?? '';
        triggerAngularEvents(el);
        dlog('Set select', field.name, 'to', el.value, '(requested', val, ')');

      // Checkbox
      } else if (effectiveType === 'checkbox' || elType === 'checkbox') {
        const isMulti = !!field.multi;
        let wantSet = [];
        if (isMulti) {
          if (rawValArr) wantSet = rawValArr.map(v => normalize(v));
          else if (typeof rawVal === 'string' && rawVal.includes(',')) wantSet = rawVal.split(',').map(s => s.trim());
          else wantSet = [normalize(rawVal)];
        }
        if (isMulti && elements.length > 0) {
          for (const cb of elements) {
            const cands = [];
            try { cands.push(String(cb.value||'').trim()); } catch {}
            try { if (cb.dataset && cb.dataset.value) cands.push(String(cb.dataset.value).trim()); } catch {}
            try {
              if (cb.id) {
                const lab = document.querySelector(`label[for="${cb.id}"]`);
                if (lab && lab.textContent) cands.push(lab.textContent.trim());
              }
            } catch {}
            try { if (cb.nextElementSibling && cb.nextElementSibling.textContent) cands.push(cb.nextElementSibling.textContent.trim()); } catch {}
            const candsLower = cands.map(s => s.toLowerCase());
            const should = wantSet.some(w => candsLower.includes(String(w).toLowerCase()));
            try {
              if (should) { cb.click ? cb.click() : (cb.checked = true); triggerAngularEvents(cb); dlog('Checked checkbox', field.name, cands); }
            } catch (e) { console.warn('Checkbox set failed', e); }
          }
        } else {
          const truthy = String(normVal).toLowerCase();
          const isTrue = truthy === '1' || truthy === 'true' || truthy === 'yes' || truthy === 'y';
          try {
            if (el.checked !== isTrue) { el.click ? el.click() : (el.checked = isTrue); triggerAngularEvents(el); }
            dlog('Set checkbox', field.name, 'to', isTrue);
          } catch (e) { console.warn('Failed to set checkbox', e); }
        }

      // Radio
      } else if (effectiveType === 'radio' || elType === 'radio') {
        let radios = [];
        if (el.name) radios = Array.from(document.querySelectorAll(`input[type="radio"][name="${el.name}"]`));
        else if (el.getAttribute && el.getAttribute('formcontrolname')) {
          radios = Array.from(document.querySelectorAll(`input[type="radio"][formcontrolname="${el.getAttribute('formcontrolname')}"]`));
        } else if (elements.length) radios = elements.filter(e2 => (e2.type && e2.type.toLowerCase() === 'radio'));
        else radios = [el];

        const desired = [];
        if (valueMap && valueMap[normValLower] !== undefined) desired.push(String(valueMap[normValLower]));
        desired.push(normVal, normValLower);
        if (normVal === 'true' || normVal === 'false') desired.push(normVal === 'true' ? '1' : '0');
        if (!isNaN(Number(normVal))) desired.push(String(Number(normVal)));

        dlog('Radio desired values', desired);

        let applied = false;
        for (const r of radios) {
          const cand = [];
          try { cand.push(String(r.value||'').trim()); } catch {}
          try { if (r.dataset && r.dataset.value) cand.push(String(r.dataset.value).trim()); } catch {}
          try { cand.push(String(r.getAttribute && r.getAttribute('value') || '').trim()); } catch {}
          try {
            if (r.id) {
              const lab = document.querySelector(`label[for="${r.id}"]`);
              if (lab && lab.textContent) cand.push(lab.textContent.trim());
            }
          } catch {}
          try { const pl = r.closest && r.closest('label'); if (pl && pl.textContent) cand.push(pl.textContent.trim()); } catch {}
          try { if (r.nextElementSibling && r.nextElementSibling.textContent) cand.push(r.nextElementSibling.textContent.trim()); } catch {}
          const candNorms = Array.from(new Set(cand.filter(Boolean).map(s => s.toLowerCase())));
          dlog('Radio candidates for', r, candNorms);
          const matchFound = desired.some(dv => candNorms.includes(String(dv).toLowerCase()));
          if (matchFound) {
            try { r.click ? r.click() : (r.checked = true); triggerAngularEvents(r); applied = true; dlog('Selected radio for', field.name, 'matched with', candNorms); break; } catch (e) { console.warn('Failed to click radio', e); }
          }
        }
        if (!applied) {
          console.warn('Radio not matched for', field.name, 'desired', desired, 'available', radios.map(rr => ({ val: rr.value })));
        }

      // Fallback: contenteditable or set attribute
      } else {
        if (el.isContentEditable) el.innerText = val ?? '';
        else el.setAttribute('value', val ?? '');
        triggerAngularEvents(el);
        dlog('Fallback set for', field.name, val);
      }

      try { el.focus && el.focus(); el.blur && el.blur(); } catch (e) {}
    } catch (err) {
      console.error('Error filling field', field, err);
    }
  }

  return { status: 'filled' };
}

// ---------- SCRAPE ----------
async function handleScrape(mapping, profileName = null) {
  if (!mapping || !mapping.resultRowSelector) { console.warn('No resultRowSelector defined'); return { status: 'no-selector' }; }
  const rowEl = document.querySelector(mapping.resultRowSelector);
  if (!rowEl) { console.warn('No result row found for selector', mapping.resultRowSelector); return { status: 'not-found' }; }

  const rowData = { __scrapedAt: new Date().toISOString(), __url: location.href };
  const dlog = (...a) => { try { console.debug('[scrape]', ...a); } catch(e) {} };

  if (Array.isArray(mapping.resultFields) && mapping.resultFields.length > 0) {
    for (const f of mapping.resultFields) {
      try {
        let out = null;
        if (f.selector) {
          const cell = rowEl.querySelector(f.selector);
          if (!cell) { rowData[f.name] = null; continue; }
          const input = cell.querySelector && (cell.querySelector('input,select,textarea')) || (cell.tagName && ['INPUT','SELECT','TEXTAREA'].includes(cell.tagName) ? cell : null);
          if (input) {
            const itype = (input.type || '').toLowerCase();
            if (itype === 'checkbox') out = input.checked ? (input.value || '1') : (input.checked===false ? '0' : null);
            else if (itype === 'radio') {
              if (input.name) {
                const checked = cell.querySelector(`input[type="radio"][name="${input.name}"]:checked`) || document.querySelector(`input[type="radio"][name="${input.name}"]:checked`);
                out = checked ? (checked.value || (checked.getAttribute('value')||null)) : null;
              } else out = input.checked ? (input.value || input.getAttribute('value')||null) : null;
            } else if (input.tagName.toLowerCase() === 'select') out = input.value;
            else out = input.value ?? (input.getAttribute && input.getAttribute('value')) ?? input.textContent ?? null;
          } else out = cell.textContent ? cell.textContent.trim() : null;
        } else if (typeof f.index === 'number') {
          const cell = rowEl.children[f.index];
          out = cell ? (cell.textContent ? cell.textContent.trim() : null) : null;
        } else out = null;
        rowData[f.name] = out;
        dlog('Extracted', f.name, '=>', out);
      } catch (err) {
        console.error('Error extracting field', f, err);
        rowData[f.name] = null;
      }
    }
  } else {
    const cells = Array.from(rowEl.querySelectorAll('td,th'));
    if (cells.length) cells.forEach((c, i) => rowData[`col${i}`] = c.textContent.trim());
    else rowData['text'] = rowEl.textContent.trim();
  }

  const ok = await saveRowLocally(rowData, profileName);
  return ok ? { status: 'ok' } : { status: 'save-failed' };
}

/**
 * generateSelectorCandidates(el)
 *
 * Produces an array of selector candidate objects for the clicked element `el`.
 * Each candidate: { selector, reason, unique, count?, depth?, stable: true|false, rawSelector? }
 *
 * Ordering intent (this function returns an array; UI can reorder further):
 *  1) element-level stable candidates (id, formcontrolname, name, data-*, aria, title)
 *  2) element-level class-based cleaned (stable) candidates
 *  3) element-level raw class selector (marked unstable if it contains framework/state classes)
 *  4) group (ancestor) candidates: stable first then unstable
 *
 * Note: 'stable' means "likely durable" (id/data/formcontrolname or cleaned semantic classes),
 * while 'unstable' usually implies presence of framework state classes (ng-*, mat-*, etc).
 */
function generateSelectorCandidates(el) {
  if (!el || el.nodeType !== 1) return [];

  // small helpers
  const esc = v => String(v).replace(/"/g, '\\"');
  const safeQueryAll = (s) => { try { return Array.from(document.querySelectorAll(s)); } catch (e) { return []; } };
  const safeIsUnique = (s) => { try { const n = document.querySelectorAll(s); return n && n.length === 1; } catch (e) { return false; } };

  // blacklist for ephemeral/framework classes we want to treat as "stateful"
  // keep it conservative but extendable; we still produce the raw selector even if filtered
  const STATE_CLASS_RE = /(^ng-|^mat-|^cdk-|^ngx-|^v-|^is-|^js-)|(^ng-star-inserted$)|(^ng-(valid|invalid|dirty|pristine|touched|untouched)$)/i;

  // semantic class preference regex to keep meaningful classes
  const SEMANTIC_CLASS_RE = /(flex|row|list|group|card|options|form-check|fac|dropdown|container|items|form-select|form-control|input|checkbox|radio|label|btn|select|multi)/i;

  // simple short path fallback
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
    } catch (e) { return node.tagName.toLowerCase(); }
  }

  const out = [];        // final array
  const seen = new Set(); // dedupe selectors

  function pushCandidate(obj) {
    if (!obj || !obj.selector) return;
    const s = obj.selector.trim();
    if (!s) return;
    if (seen.has(s)) return;
    seen.add(s);
    out.push(obj);
  }

  // --- 1) element-level ATTR-based stable selectors (highest preference) ---
  try {
    // prefer id
    if (el.id) {
      const sel = `#${esc(el.id)}`;
      pushCandidate({ selector: sel, reason: 'id', unique: safeIsUnique(sel), stable: true, rawSelector: sel });
    }

    // formcontrolname / formControlName
    const fc = (el.getAttribute && (el.getAttribute('formcontrolname') || el.getAttribute('formControlName')));
    if (fc) {
      const sel = `${el.tagName.toLowerCase()}[formcontrolname="${esc(fc)}"]`;
      pushCandidate({ selector: sel, reason: 'formcontrolname', unique: safeIsUnique(sel), stable: true, rawSelector: sel });
    }

    // name attribute
    const nm = (el.getAttribute && el.getAttribute('name'));
    if (nm) {
      const sel = `${el.tagName.toLowerCase()}[name="${esc(nm)}"]`;
      pushCandidate({ selector: sel, reason: 'name', unique: safeIsUnique(sel), stable: true, rawSelector: sel });
    }

    // data-* attributes (prefer specific known ones first)
    const dattrs = Array.from(el.attributes || []).filter(a => a.name && a.name.startsWith('data-') && a.value);
    const prefData = ['data-testid','data-test-id','data-test','data-qa','data-id'];
    for (const p of prefData) {
      const f = dattrs.find(d => d.name === p);
      if (f) {
        const sel = `[${f.name}="${esc(f.value)}"]`;
        pushCandidate({ selector: sel, reason: f.name, unique: safeIsUnique(sel), stable: true, rawSelector: sel });
      }
    }
    // then any other data-* attr
    for (const d of dattrs.filter(d => !prefData.includes(d.name))) {
      const sel = `[${d.name}="${esc(d.value)}"]`;
      pushCandidate({ selector: sel, reason: d.name, unique: safeIsUnique(sel), stable: true, rawSelector: sel });
    }

    // aria-label, title
    const aria = (el.getAttribute && el.getAttribute('aria-label'));
    if (aria) {
      const sel = `${el.tagName.toLowerCase()}[aria-label="${esc(aria)}"]`;
      pushCandidate({ selector: sel, reason: 'aria-label', unique: safeIsUnique(sel), stable: true, rawSelector: sel });
    }
    const title = (el.getAttribute && el.getAttribute('title'));
    if (title) {
      const sel = `${el.tagName.toLowerCase()}[title="${esc(title)}"]`;
      pushCandidate({ selector: sel, reason: 'title', unique: safeIsUnique(sel), stable: true, rawSelector: sel });
    }
  } catch (e) {
    // non-fatal
  }

  // --- 2) element-level cleaned class-based selector (prefer semantic classes) ---
  try {
    const classes = Array.from(el.classList || []);
    // sanitized: remove state/framework classes but keep semantic ones
    const stableClasses = classes.filter(c => !STATE_CLASS_RE.test(c) && SEMANTIC_CLASS_RE.test(c));
    if (stableClasses.length) {
      const cls = stableClasses.slice(0, 2).join('.');
      const sel = `${el.tagName.toLowerCase()}.${esc(cls)}`;
      pushCandidate({ selector: sel, reason: 'class', unique: safeIsUnique(sel), stable: true, rawSelector: sel });
    }
  } catch (e) {}

  // --- 3) element-level raw class selector (keep original classes) marked unstable if contains ephemeral classes ---
  try {
    const classes = Array.from(el.classList || []);
    if (classes.length) {
      const clsAll = classes.join('.');
      const sel = `${el.tagName.toLowerCase()}.${esc(clsAll)}`;
      const hasState = classes.some(c => STATE_CLASS_RE.test(c));
      pushCandidate({ selector: sel, reason: 'raw-class', unique: safeIsUnique(sel), stable: !hasState, rawSelector: sel, unstableReason: hasState ? 'contains state/framework classes' : null });
    }
  } catch (e) {}

  // --- 4) element-level tag + first-class fallback (if no stable class above) ---
  try {
    const classes = Array.from(el.classList || []);
    if (classes.length && !classes.slice(0,2).some(c => SEMANTIC_CLASS_RE.test(c))) {
      const cls = classes.slice(0, 1).join('.');
      const sel = `${el.tagName.toLowerCase()}.${esc(cls)}`;
      pushCandidate({ selector: sel, reason: 'class-fallback', unique: safeIsUnique(sel), stable: !STATE_CLASS_RE.test(cls), rawSelector: sel });
    }
  } catch(e){}

  // --- 5) simple css path fallback (path always included, stable=false unless id present earlier) ---
  try {
    const path = simpleCssPath(el, 10);
    pushCandidate({ selector: path, reason: 'path', unique: safeIsUnique(path), stable: false, rawSelector: path });
  } catch (e) {}

  // --- 6) Ancestor group candidates (walk up) ---
  try {
    let anc = el.parentElement;
    let depth = 1;
    while (anc && anc.tagName && anc.tagName.toLowerCase() !== 'html' && depth <= 12) {
      let ancSel = null;
      const aid = anc.getAttribute && anc.getAttribute('id');
      if (aid) ancSel = `#${esc(aid)}`;
      else {
        const dataAttrs = Array.from(anc.attributes || []).filter(a => a.name && a.name.startsWith('data-') && a.value);
        if (dataAttrs.length) ancSel = `${anc.tagName.toLowerCase()}[${dataAttrs[0].name}="${esc(dataAttrs[0].value)}"]`;
        else if (anc.classList && anc.classList.length) {
          const clsList = Array.from(anc.classList);
          // pick semantic class if present otherwise first class
          const semantic = clsList.find(c => SEMANTIC_CLASS_RE.test(c));
          ancSel = semantic ? `${anc.tagName.toLowerCase()}.${esc(semantic)}` : `${anc.tagName.toLowerCase()}.${esc(clsList[0])}`;
        } else {
          ancSel = simpleCssPath(anc, 4);
        }
      }

      // counts
      let cbCount = 0, rdCount = 0, liCount = 0;
      try { cbCount = anc.querySelectorAll('input[type="checkbox"]').length || 0; } catch(_) { cbCount = 0; }
      try { rdCount = anc.querySelectorAll('input[type="radio"]').length || 0; } catch(_) { rdCount = 0; }
      try { liCount = anc.querySelectorAll('li').length || 0; } catch(_) { liCount = 0; }

      // helper to mark stable: if ancSel came from id/data attr, stable=true; if class-based, stable = !contains STATE_CLASS_RE
      const ancStable = !!(anc.getAttribute && anc.getAttribute('id')) || (anc.querySelector && (anc.querySelector('[data-testid], [data-test], [data-qa], [data-id]')));

      if (cbCount > 0) {
        const sel = `${ancSel} input[type="checkbox"]`;
        const hasState = (anc.classList && Array.from(anc.classList).some(c => STATE_CLASS_RE.test(c)));
        pushCandidate({ selector: sel, reason: 'group-checkbox', unique: safeIsUnique(sel), count: cbCount, depth, stable: !!ancStable && !hasState, rawSelector: sel, unstableReason: hasState ? 'ancestor has state classes' : null });
      }
      if (rdCount > 0) {
        const sel = `${ancSel} input[type="radio"]`;
        const hasState = (anc.classList && Array.from(anc.classList).some(c => STATE_CLASS_RE.test(c)));
        pushCandidate({ selector: sel, reason: 'group-radio', unique: safeIsUnique(sel), count: rdCount, depth, stable: !!ancStable && !hasState, rawSelector: sel, unstableReason: hasState ? 'ancestor has state classes' : null });
      }
      if (liCount > 0) {
        const sel = `${ancSel} li`;
        const hasState = (anc.classList && Array.from(anc.classList).some(c => STATE_CLASS_RE.test(c)));
        pushCandidate({ selector: sel, reason: 'group-list', unique: safeIsUnique(sel), count: liCount, depth, stable: !!ancStable && !hasState, rawSelector: sel, unstableReason: hasState ? 'ancestor has state classes' : null });
      }

      anc = anc.parentElement;
      depth++;
    }
  } catch (e) {
    // non-fatal
  }

  // done — out already in element-level stable → unstable → groups order because of push order
  // return array as-is; UI/editor may reorder or show metadata
  try { console.debug && console.debug('[genSel] candidates:', out); } catch (e) {}
  return out;
}


// ---------- postProcessCandidates: annotate only, return ALL candidates ----------
function postProcessCandidates(rawCandidates, opts = {}) {
  const candidates = Array.isArray(rawCandidates) ? rawCandidates.slice() : [];
  const annotated = candidates.map(c => {
    const obj = Object.assign({}, c);
    try { obj.count = (obj.count !== undefined) ? obj.count : (document.querySelectorAll(obj.selector || '').length || 0); } catch(e) { obj.count = obj.count || 0; }
    try { obj.depth = (obj.depth !== undefined) ? obj.depth : ((obj.selector || '').split('>').length - 1); } catch(e) { obj.depth = obj.depth || 0; }
    obj.stableScore = (/#|data-/.test(obj.selector || '')) ? 1 : 0;
    return obj;
  });

  // In this simplified mode: DO NOT sort or prune. Return everything as-is (annotated).
  // shortList kept for backward compatibility but equals fullList.
  return { shortList: annotated.slice(), fullList: annotated.slice() };
}

// ---------- testSelectorHighlight (preview) ----------
function testSelectorHighlight(sel) {
  try { document.querySelectorAll('.__ext_temp_highlight').forEach(e => { e.style.outline = e.__ext_prev_outline || ''; e.classList.remove('__ext_temp_highlight'); }); } catch(e){}
  try {
    const els = document.querySelectorAll(sel);
    els.forEach((el, i) => {
      el.__ext_prev_outline = el.style.outline || '';
      el.style.outline = '3px solid rgba(255,165,0,0.9)';
      el.classList.add('__ext_temp_highlight');
      if (i === 0) try { el.scrollIntoView({ behavior: 'smooth', block: 'center' }); } catch (e) {}
    });
    setTimeout(() => { document.querySelectorAll('.__ext_temp_highlight').forEach(e => { e.style.outline = e.__ext_prev_outline || ''; e.classList.remove('__ext_temp_highlight'); }); }, 4000);
    return els.length;
  } catch (e) { return 0; }
}

// ---------- applyChosenSelector ----------
async function applyChosenSelector(choice, ctxFromMessage) {
  try {
    let profile = null, fieldIndex = null, target = null;
    if (ctxFromMessage && (ctxFromMessage.profile !== undefined || ctxFromMessage.fieldIndex !== undefined || ctxFromMessage.target !== undefined)) {
      profile = ctxFromMessage.profile || null;
      fieldIndex = typeof ctxFromMessage.fieldIndex === 'number' ? ctxFromMessage.fieldIndex : null;
      target = ctxFromMessage.target || null;
    } else {
      const kv = await new Promise(res => chrome.storage.local.get(['builder_context'], res));
      const bc = kv && kv.builder_context;
      if (bc) { profile = bc.profile || null; fieldIndex = typeof bc.fieldIndex === 'number' ? bc.fieldIndex : null; target = bc.target || null; }
    }

    const result = { choice, profile: profile || null, fieldIndex: (typeof fieldIndex === 'number' ? fieldIndex : null), target: target || null };

    try {
      chrome.runtime.sendMessage({ type: 'builder_done', profile: result.profile, fieldIndex: result.fieldIndex, choice: result.choice, target: result.target }, (resp) => {
        const err = chrome.runtime.lastError;
        if (err) {
          chrome.storage.local.set({ builder_result: result }, () => chrome.storage.local.remove(['builder_context']));
        } else {
          chrome.storage.local.remove(['builder_context']);
        }
      });
    } catch (e) {
      chrome.storage.local.set({ builder_result: result }, () => chrome.storage.local.remove(['builder_context']));
    }
  } catch (err) {
    console.error('applyChosenSelector error', err);
    try { chrome.storage.local.set({ builder_result: { choice, profile: null, fieldIndex: null, target: null } }); } catch (_) {}
  }
}


/**
 * Replacement: showCandidatesModalOnPage
 * - candidatesOrObj: either Array(candidates) or { shortList, fullList, clickedType }
 * - onPick(choice) callback: receives { type:'single'|'all'|'cancel', selector, selectors, reason }
 */
function showCandidatesModalOnPage(candidatesOrObj, onPick) {
  // Normalize inputs
  let fullList = [];
  if (Array.isArray(candidatesOrObj)) fullList = candidatesOrObj.slice();
  else if (candidatesOrObj && typeof candidatesOrObj === 'object') fullList = Array.isArray(candidatesOrObj.fullList) ? candidatesOrObj.fullList.slice() : (Array.isArray(candidatesOrObj) ? candidatesOrObj.slice() : []);
  else fullList = [];

  const clickedType = (candidatesOrObj && candidatesOrObj.clickedType) ? candidatesOrObj.clickedType : null;

  // Split into element-level vs group-level candidates
  const elementCandidates = fullList.filter(c => !(c.reason && c.reason.startsWith('group-')));
  const groupCandidates = fullList.filter(c => (c.reason && c.reason.startsWith('group-')));

  // Sort groupCandidates by count (desc) then depth (asc) — surfaces big, nearby groups first
  groupCandidates.sort((a, b) => {
    const ca = typeof a.count === 'number' ? a.count : 0;
    const cb = typeof b.count === 'number' ? b.count : 0;
    if (cb !== ca) return ca - cb;               //smaller count first. For higher count first cb-ca
    const da = typeof a.depth === 'number' ? a.depth : 999;
    const db = typeof b.depth === 'number' ? b.depth : 999;
    return da - db;                              // shallower depth first
  });

  // final ordered list: element candidates first (as-is), then sorted groups
  const ordered = elementCandidates.concat(groupCandidates);

  // Create modal overlay
  const overlay = document.createElement('div');
  overlay.style = 'position:fixed;inset:0;display:flex;align-items:center;justify-content:center;z-index:2147483646;background:rgba(0,0,0,0.18);backdrop-filter: blur(2px);';
  const box = document.createElement('div');
  box.style = 'width:92%;max-width:980px;max-height:78vh;overflow:auto;background:#fff;border-radius:10px;padding:12px;box-shadow:0 12px 36px rgba(0,0,0,0.32);font-family:Inter,system-ui,Arial,Helvetica,sans-serif;';
  overlay.appendChild(box);

  // Header
  const header = document.createElement('div');
  header.style = 'display:flex;justify-content:space-between;align-items:center;margin-bottom:10px;';
  const title = document.createElement('div');
  title.innerHTML = '<strong>Choose selector (hover to preview)</strong>';
  header.appendChild(title);

  const headerRight = document.createElement('div');
  headerRight.style = 'display:flex;align-items:center;gap:8px';

  // Filter same-type toggle (off by default)
  const filterLabel = document.createElement('label');
  filterLabel.style = 'font-size:13px;color:#444;display:flex;gap:6px;align-items:center;cursor:pointer';
  filterLabel.innerHTML = `<input type="checkbox" id="__filter_same_type_modal" style="width:14px;height:14px;margin:0;"> <span style="font-size:12px;color:#666">Filter same-type</span>`;
  headerRight.appendChild(filterLabel);

  const closeBtn = document.createElement('button');
  closeBtn.textContent = 'Close';
  closeBtn.style = 'padding:6px 10px;border:1px solid #ddd;background:#fff;border-radius:6px;cursor:pointer';
  headerRight.appendChild(closeBtn);

  header.appendChild(headerRight);
  box.appendChild(header);

  // Candidate list container
  const listWrap = document.createElement('div');
  listWrap.style = 'display:flex;flex-direction:column;gap:8px;';
  box.appendChild(listWrap);

  // Helper: build meta text and badges
  function buildMeta(candidate) {
    const metaParts = [];
    if (candidate.reason) metaParts.push(candidate.reason);
    if (candidate.unique) metaParts.push('unique');
    if (typeof candidate.count === 'number') metaParts.push(`${candidate.count} item${candidate.count===1?'':'s'}`);
    if (typeof candidate.depth === 'number') metaParts.push(`depth=${candidate.depth}`);
    if (candidate.stable || candidate.stable === true) metaParts.push('stable');
    return metaParts.join(' • ');
  }
  function createBadge(isStable) {
    const b = document.createElement('span');
    b.textContent = isStable ? 'Stable' : 'Unstable';
    b.style = `display:inline-block;padding:4px 8px;border-radius:999px;font-size:11px;font-weight:600;color:${isStable? '#0f5132':'#7a4b00'};background:${isStable? 'rgba(16,185,129,0.12)':'rgba(255,193,7,0.12)'};border:1px solid ${isStable? 'rgba(16,185,129,0.18)':'rgba(255,193,7,0.18)'};`;
    return b;
  }

  // create candidate row
  function makeRow(candidate, idx) {
    const row = document.createElement('div');
    row.style = 'padding:10px;border-radius:8px;border:1px solid #f0f0f0;display:flex;align-items:flex-start;justify-content:space-between;gap:12px;background:#fff;';

    const left = document.createElement('div');
    left.style = 'flex:1;min-width:0;';

    // main selector (monospace)
    const sel = document.createElement('div');
    sel.style = 'font-family:monospace,ui-monospace,SFMono-Regular,Menlo,monospace;font-size:13px;color:#0b1226;white-space:nowrap;overflow:hidden;text-overflow:ellipsis';
    sel.title = candidate.selector || '';
    sel.textContent = candidate.selector || '';
    left.appendChild(sel);

    // rawSelector (smaller, monospace) only if present and different
    if (candidate.rawSelector && candidate.rawSelector !== candidate.selector) {
      const raw = document.createElement('div');
      raw.style = 'font-family:monospace;font-size:11px;color:#666;margin-top:6px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis';
      raw.textContent = candidate.rawSelector;
      left.appendChild(raw);
    }

    // meta + unstable reason
    const meta = document.createElement('div');
    meta.style = 'font-size:12px;color:#666;margin-top:8px;display:flex;gap:10px;align-items:center;flex-wrap:wrap';
    const metaText = document.createElement('span');
    metaText.textContent = buildMeta(candidate);
    meta.appendChild(metaText);
    if (!candidate.stable && candidate.unstableReason) {
      const bad = document.createElement('span');
      bad.style = 'font-size:11px;color:#b45309;background:rgba(255,235,205,0.6);padding:4px 6px;border-radius:6px;border:1px solid rgba(184,114,0,0.12)';
      bad.textContent = candidate.unstableReason;
      meta.appendChild(bad);
    }
    left.appendChild(meta);

    // right actions
    const right = document.createElement('div');
    right.style = 'display:flex;flex-direction:column;gap:6px;align-items:flex-end;';

    const badge = createBadge(candidate.stable === true);
    right.appendChild(badge);

    const btnRow = document.createElement('div');
    btnRow.style = 'display:flex;gap:6px;margin-top:6px;';

    const previewBtn = document.createElement('button');
    previewBtn.textContent = 'Preview';
    previewBtn.style = 'padding:6px 8px;border-radius:6px;border:1px solid #ddd;background:#fff;cursor:pointer;font-size:13px;';

    const useBtn = document.createElement('button');
    useBtn.textContent = 'Use';
    useBtn.style = 'padding:6px 8px;border-radius:6px;border:1px solid #0d6efd;background:#0d6efd;color:#fff;cursor:pointer;font-size:13px;';

    btnRow.appendChild(previewBtn);
    btnRow.appendChild(useBtn);
    right.appendChild(btnRow);

    row.appendChild(left);
    row.appendChild(right);

    // interactions
    row.addEventListener('mouseenter', () => { row.style.background = '#fbfbfb'; try { testSelectorHighlight(candidate.selector); } catch(e){} });
    row.addEventListener('mouseleave', () => { row.style.background = '#fff'; });

    previewBtn.addEventListener('click', (ev) => { ev.stopPropagation(); try { testSelectorHighlight(candidate.selector); } catch(e){}; });
    useBtn.addEventListener('click', (ev) => {
      ev.stopPropagation(); cleanupModal();
      const allSelectors = fullList.map(c => c.selector);
      const choice = { type: 'single', selector: candidate.selector, selectors: allSelectors, reason: candidate.reason };
      try { onPick(choice); } catch (e) {}
    });

    // clicking row equals Use
    row.addEventListener('click', () => {
      cleanupModal();
      const allSelectors = fullList.map(c => c.selector);
      const choice = { type: 'single', selector: candidate.selector, selectors: allSelectors, reason: candidate.reason };
      try { onPick(choice); } catch (e) {}
    });

    return row;
  }

  // render list given a filtered set
  function renderList(list) {
    listWrap.innerHTML = '';
    if (!list || list.length === 0) {
      const note = document.createElement('div');
      note.style = 'color:#666;padding:12px;border:1px dashed #eee;border-radius:8px;background:#fafafa';
      note.textContent = 'No selector candidates generated for this element.';
      listWrap.appendChild(note);
      return;
    }
    for (let i=0;i<list.length;i++) {
      listWrap.appendChild(makeRow(list[i], i));
    }
  }

  // initial render: show all ordered candidates (element-level first, then group-level sorted by count/depth)
  renderList(ordered);

  // Footer actions
  const footer = document.createElement('div');
  footer.style = 'display:flex;justify-content:flex-end;gap:8px;margin-top:12px';
  const useAllBtn = document.createElement('button');
  useAllBtn.textContent = 'Use all as fallbacks';
  useAllBtn.style = 'padding:8px;border-radius:8px;border:1px solid #ddd;background:#fff;cursor:pointer';
  const cancelBtn = document.createElement('button');
  cancelBtn.textContent = 'Cancel';
  cancelBtn.style = 'padding:8px;border-radius:8px;border:1px solid #ddd;background:#fff;cursor:pointer';
  footer.appendChild(useAllBtn);
  footer.appendChild(cancelBtn);
  box.appendChild(footer);

  // wire up filter toggle (if checked, show element-level + same-type groups only)
  const filterCheckbox = header.querySelector('#__filter_same_type_modal');
  filterCheckbox.addEventListener('change', (ev) => {
    if (!ev.target.checked) { renderList(ordered); return; }
    // filtered: element-level candidates + group candidates that match clickedType (if clickedType known)
    const filteredGroups = clickedType ? groupCandidates.filter(c => c.reason === clickedType) : groupCandidates;
    const filtered = elementCandidates.concat(filteredGroups);
    renderList(filtered);
  });

  // footer actions events
  useAllBtn.addEventListener('click', () => {
    cleanupModal();
    const allSelectors = fullList.map(c => c.selector);
    const choice = { type: 'all', selector: allSelectors[0] || null, selectors: allSelectors, reason: 'fallbacks' };
    try { onPick(choice); } catch (e) {}
  });
  cancelBtn.addEventListener('click', () => { cleanupModal(); try { onPick({ type:'cancel' }); } catch (e) {} });
  closeBtn.addEventListener('click', () => { cleanupModal(); try { onPick({ type:'cancel' }); } catch (e) {} });

  // append overlay
  document.body.appendChild(overlay);
  // focus for accessibility
  setTimeout(()=>{ try { closeBtn.focus(); } catch(e){} }, 8);

  // auto-cleanup after 10 minutes
  const autoRemoveTimer = setTimeout(() => { try { cleanupModal(); } catch (e) {} }, 10*60*1000);

  function cleanupModal() {
    try {
      clearTimeout(autoRemoveTimer);
      const highlights = document.querySelectorAll('.__ext_temp_highlight');
      highlights.forEach(h => { h.style.outline = h.__ext_prev_outline || ''; h.classList.remove('__ext_temp_highlight'); });
      if (overlay && overlay.parentNode) overlay.parentNode.removeChild(overlay);
    } catch (e) { console.warn('cleanupModal error', e); }
  }

  return { cleanup: cleanupModal };
}


// ---------- startSelectorBuilderPage (unchanged behavior) ----------
function startSelectorBuilderPage(ctx) {
  const HIGHLIGHT_CLASS = '__ext_selector_builder_highlight';
  let lastHovered = null;

  function highlightEl(el) {
    if (lastHovered && lastHovered !== el) { lastHovered.classList && lastHovered.classList.remove(HIGHLIGHT_CLASS); lastHovered.style.outline = lastHovered.__ext_prev_outline || ''; }
    if (!el) return;
    el.__ext_prev_outline = el.style.outline || '';
    el.style.outline = '3px solid rgba(0,150,136,0.9)';
    el.classList.add(HIGHLIGHT_CLASS);
    lastHovered = el;
  }

  function mouseOverHandler(e) { e.stopPropagation(); e.preventDefault(); highlightEl(e.target); }
  function mouseOutHandler(e) { if (e.target && e.target.classList) { e.target.classList.remove(HIGHLIGHT_CLASS); e.target.style.outline = e.target.__ext_prev_outline || ''; } }

  async function clickHandler(e) {
    e.preventDefault(); e.stopPropagation();
    const el = e.target;
    cleanupListeners();

    // generate candidates
    const candidates = generateSelectorCandidates(el);

    // determine clickedType
    let clickedType = null;
    if (el) {
      const tag = (el.tagName || '').toLowerCase();
      const type = (el.type || '').toLowerCase();
      if (tag === 'input' && type === 'checkbox') clickedType = 'group-checkbox';
      else if (tag === 'input' && type === 'radio') clickedType = 'group-radio';
      else if (tag === 'select' || tag === 'option' || tag === 'li' || (el.matches && el.matches('li'))) clickedType = 'group-list';
    }

    const processed = postProcessCandidates(candidates, { clickedType });
    const candidatesObj = { shortList: processed.shortList, fullList: processed.fullList, clickedType };

    showCandidatesModalOnPage(candidatesObj, async (choice) => {
      if (!choice || choice.type === 'cancel') return;
      try { await applyChosenSelector(choice, ctx); } catch (err) { console.error('[content] applyChosenSelector failed', err); chrome.storage.local.set({ builder_result: { choice, profile: ctx ? ctx.profile : null, fieldIndex: ctx ? ctx.fieldIndex : null } }); }
    });
  }

  function keyHandler(e) { if (e.key === 'Escape') { cleanupListeners(); chrome.storage.local.remove(['builder_context']); } }

  function cleanupListeners() {
    document.removeEventListener('mouseover', mouseOverHandler, true);
    document.removeEventListener('mouseout', mouseOutHandler, true);
    document.removeEventListener('click', clickHandler, true);
    document.removeEventListener('keydown', keyHandler, true);
    if (lastHovered) { lastHovered.style.outline = lastHovered.__ext_prev_outline || ''; lastHovered.classList.remove(HIGHLIGHT_CLASS); lastHovered = null; }
  }

  document.addEventListener('mouseover', mouseOverHandler, true);
  document.addEventListener('mouseout', mouseOutHandler, true);
  document.addEventListener('click', clickHandler, true);
  document.addEventListener('keydown', keyHandler, true);
  setTimeout(() => { cleanupListeners(); chrome.storage.local.remove(['builder_context']); }, 60000);
}

// ---------- message listener (keeps previous message types) ----------
chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  (async () => {
    try {
      if (!message || !message.type) { sendResponse({ status: 'bad-request' }); return; }

      /* if (message.type === 'fill') {
        const res = await handleFill(message.student, message.mapping);
        sendResponse(res);
        return;
      } */
      
      // --- handle 'fill' message (fill form using mapping + student) ---
      if (message && message.type === 'fill') {
        try {
          const student = message.student || {};
          const mapping = message.mapping || {};
          // handleFill is defined earlier in content.js and returns {status:'filled'} normally
          const res = await handleFill(student, mapping);
          sendResponse && sendResponse(res);
        } catch (err) {
          console.error('[content] fill error', err);
          sendResponse && sendResponse({ status: 'error', message: String(err) });
        }
        return true; // indicate async sendResponse
      }

      // --- handle 'scrape' message (scrape row using mapping.resultRowSelector) ---
      if (message && message.type === 'scrape') {
        try {
          const mapping = message.mapping || {};
          const profileName = message.profileName || null;
          const res = await handleScrape(mapping, profileName);
          sendResponse && sendResponse(res);
        } catch (err) {
          console.error('[content] scrape error', err);
          sendResponse && sendResponse({ status: 'error', message: String(err) });
        }
        return true;
      }

      if (message.type === 'fillTest') {
        const res = await handleFill(message.student, message.mapping);
        sendResponse({ status: 'ok', detail: res });
        return;
      }
      
      // builder start
      if (message && message.type === 'startSelectorBuilder') {
        const _lastStartContext = { profile: message.profile || null, fieldIndex: (typeof message.fieldIndex === 'number' ? message.fieldIndex : null), target: (message.target || 'selector') };
        chrome.storage.local.set({ builder_context: _lastStartContext }, () => {});
        try { startSelectorBuilderPage(_lastStartContext); } catch (e) { console.error('startSelectorBuilderPage error', e); }
        try { sendResponse && sendResponse({ status: 'started' }); } catch (e) {}
        return true;
      }

      // testMatch: highlight matches for given selectors
      if (message && message.type === 'testMatch') {
        const field = message.field || {};
        let selCandidates = field.selector || [];
        if (typeof selCandidates === 'string') selCandidates = selCandidates.split(',').map(s => s.trim()).filter(Boolean);
        if (!Array.isArray(selCandidates)) selCandidates = [selCandidates];
        const matched = [];
        for (const sc of selCandidates) {
          try {
            const nodes = Array.from(document.querySelectorAll(sc));
            for (const n of nodes) {
              let label = '';
              try { if (n.id) { const lab = document.querySelector(`label[for="${n.id}"]`); if (lab) label = lab.textContent.trim(); } } catch {}
              if (!label) try { if (n.nextElementSibling) label = n.nextElementSibling.textContent.trim(); } catch {}
              matched.push({ element: n, label: label, selector: sc });
            }
          } catch (e) {}
        }
        matched.forEach((m, i) => {
          try {
            const el = m.element;
            el.__prevOutline = el.style.outline || '';
            el.style.outline = '3px solid rgba(0,150,136,0.85)';
            el.classList.add('__ext_test_highlight');
            setTimeout(() => { el.style.outline = el.__prevOutline || ''; el.classList.remove('__ext_test_highlight'); }, 3000);
          } catch (e) {}
        });
        const resp = matched.map(m => ({ tag: m.element.tagName, id: m.element.id || null, label: m.label, selector: m.selector }));
        sendResponse && sendResponse({ matched: resp });
        return true;
      }

      // If you removed them here, ensure your extension re-adds or keeps them.
      if (message.type === 'scrapeTest') {
        const mapping = message.mapping;
        if (!mapping || !mapping.resultRowSelector) { sendResponse({ status: 'no-selector' }); return; }
        const rowEl = document.querySelector(mapping.resultRowSelector);
        if (!rowEl) { sendResponse({ status: 'not-found' }); return; }
        const rowData = { __scrapedAt: new Date().toISOString(), __url: location.href };
        if (Array.isArray(mapping.resultFields) && mapping.resultFields.length > 0) {
          for (const f of mapping.resultFields) { if (f.selector) { const cell = rowEl.querySelector(f.selector); rowData[f.name] = cell ? cell.textContent.trim() : null; } else if (typeof f.index === 'number') { const cell = rowEl.children[f.index]; rowData[f.name] = cell ? cell.textContent.trim() : null; } else rowData[f.name] = null; }
        } else {
          const cells = Array.from(rowEl.querySelectorAll('td,th'));
          if (cells.length) cells.forEach((c, i) => rowData[`col${i}`] = c.textContent.trim()); else rowData['text'] = rowEl.textContent.trim();
        }
        sendResponse({ status: 'ok', row: rowData });
        return;
      }

      if (message && message.type === 'startSelectorBuilder') {
        const _lastStartContext = { profile: message.profile || null, fieldIndex: (typeof message.fieldIndex === 'number' ? message.fieldIndex : null), target: (message.target || 'selector') };
        chrome.storage.local.set({ builder_context: _lastStartContext }, () => {});
        try { startSelectorBuilderPage(_lastStartContext); } catch (e) { console.error('startSelectorBuilderPage error', e); }
        try { sendResponse && sendResponse({ status: 'started' }); } catch (e) {}
        return true;
      }

      if (message.type === 'testSelector') {
        const count = testSelectorHighlight(message.selector);
        sendResponse({ count });
        return;
      }
      //-----------------

      sendResponse({ status: 'unknown-type' });
    } catch (err) {
      console.error('content error', err);
      try { sendResponse({ status: 'exception', message: err.message }); } catch (ex) {}
    }
  })();
  return true;
});
