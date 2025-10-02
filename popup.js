/**
 * popup.js
 * Minimal popup logic for Student Automator (MV3)
 *
 * Responsibilities kept here:
 *  - Load bundled studentData.json and mapping.json (defaults)
 *  - Load user-saved mappings from chrome.storage.local (key: 'mappings')
 *  - Populate mapping dropdown + student dropdown
 *  - Fill Form (sends message to active tab content script) -- DOES NOT submit
 *  - Scrape Result (asks content script to scrape current mapping's resultRowSelector)
 *  - Export saved scraped rows to CSV (saves from chrome.storage.local)
 *  - Clear saved scraped rows
 *  - Open persistent Editor window (editor.html) for mapping editing / builder UI
 *
 * Editor responsibilities removed from popup:
 *  - Mapping Editor UI & Builder integration (moved to editor.html / editor.js)
 *
 * Notes:
 *  - This file is intentionally small and defensive (no assumptions).
 *  - If builder_result exists in storage, we notify user to open the Editor to apply it.
 */

// ---------- DOM references ----------
const mappingSelectEl = document.getElementById('mappingSelect'); // mapping dropdown in popup main
const studentSelectEl = document.getElementById('studentSelect');
const studentPreviewEl = document.getElementById('studentPreview');
const fillBtn = document.getElementById('fillBtn');
const scrapeBtn = document.getElementById('scrapeBtn');
const exportBtn = document.getElementById('exportBtn');
const clearBtn = document.getElementById('clearBtn');
const openEditorBtn = document.getElementById('openEditorWin'); // "Open Editor" button you should add to popup.html

// Optional: small status area where we can print messages if present
const statusEl = document.getElementById('statusArea') || null;

// ---------- In-memory state ----------
let bundledProfiles = {};   // profiles from mapping.json bundled in extension
let savedProfiles = {};     // user-saved profiles persisted in chrome.storage.local
let profilesData = {};      // merged (bundled overridden by saved)
let studentData = [];       // loaded from studentData.json
let currentProfileName = null;

// ---------- Promisified chrome.storage helpers ----------
function storageGet(keys) {
  return new Promise((resolve) => chrome.storage.local.get(keys, (res) => resolve(res)));
}
function storageSet(obj) {
  return new Promise((resolve) => chrome.storage.local.set(obj, () => resolve()));
}
function storageRemove(keys) {
  return new Promise((resolve) => chrome.storage.local.remove(keys, () => resolve()));
}

// ---------- Utility log / status ----------
function popupLog(msg) {
  console.debug('[popup]', msg);
  if (statusEl) {
    const d = document.createElement('div');
    d.textContent = `[${new Date().toLocaleTimeString()}] ${msg}`;
    statusEl.prepend(d);
  }
}

// ---------- Load bundled files + saved mappings ----------
async function loadInitialData() {
  try {
    const [sdResp, mapResp] = await Promise.all([
      fetch(chrome.runtime.getURL('studentData.json')),
      fetch(chrome.runtime.getURL('mapping.json'))
    ]);
    studentData = await sdResp.json();
    const mapJson = await mapResp.json();
    // mapping.json shape: { profiles: {...} } or directly mapping object
    bundledProfiles = mapJson.profiles || (mapJson.profiles === undefined ? (mapJson || {}) : {});
    popupLog('Loaded bundled studentData.json and mapping.json');
  } catch (err) {
    console.error('Failed to load bundled files', err);
    popupLog('Error loading bundled files. Check console.');
  }

  // load saved mappings
  const kv = await storageGet(['mappings']);
  savedProfiles = kv.mappings || {};
  mergeProfiles();
  populateMappingsDropdown();
  populateStudentsDropdown();

  // check for any builder_result left in storage (leftover from content script or old popup flow)
  await notifyIfBuilderResultPresent();
}

// merge bundled + saved profiles (saved overrides bundled)
function mergeProfiles() {
  profilesData = JSON.parse(JSON.stringify(bundledProfiles || {}));
  for (const k of Object.keys(savedProfiles || {})) profilesData[k] = savedProfiles[k];
}

// ---------- UI population ----------
function populateMappingsDropdown() {
  mappingSelectEl.innerHTML = '';
  const names = Object.keys(profilesData || {});
  if (!names.length) {
    mappingSelectEl.appendChild(new Option('(no mappings)', ''));
    currentProfileName = null;
    return;
  }
  for (const n of names) mappingSelectEl.appendChild(new Option(n, n));
  // pick previous selection if exists, else first
  const first = names[0];
  currentProfileName = (currentProfileName && profilesData[currentProfileName]) ? currentProfileName : first;
  mappingSelectEl.value = currentProfileName;
  mappingSelectEl.onchange = () => {
    currentProfileName = mappingSelectEl.value;
  };
}

function populateStudentsDropdown() {
  studentSelectEl.innerHTML = '';
  (studentData || []).forEach((s, i) => {
    const opt = document.createElement('option');
    opt.value = i;
    opt.textContent = s.StudentName || s.name || `Student ${i + 1}`;
    studentSelectEl.appendChild(opt);
  });
  if (studentSelectEl.options.length) studentSelectEl.selectedIndex = 0;
  renderStudentPreview();
  studentSelectEl.onchange = renderStudentPreview;
}

function renderStudentPreview() {
  const idx = Number(studentSelectEl.value);
  const s = studentData[idx];
  if (!s) { studentPreviewEl.innerHTML = '<small>No student selected</small>'; return; }
  studentPreviewEl.innerHTML = Object.keys(s).map(k => `<strong>${k}</strong>: ${s[k]}`).join('<br>');
}

// ---------- Button handlers (main actions) ----------

// Fill: send student + mapping to active tab. Does NOT submit.
fillBtn.addEventListener('click', async () => {
  try {
    const sIdx = Number(studentSelectEl.value);
    const student = studentData[sIdx];
    if (!student) return alert('No student selected');
    if (!currentProfileName) return alert('No mapping selected');
    const mapping = profilesData[currentProfileName];
    if (!mapping) return alert('Mapping data missing for selected profile');

    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    if (!tab) throw new Error('No active tab found');
    // send fill message to content script (it will fill inputs but not submit)
    chrome.tabs.sendMessage(tab.id, { type: 'fill', student, mapping }, (resp) => {
      popupLog('Sent fill message to page');
      // don't depend on response; content script may return async
    });
  } catch (err) {
    console.error('Fill failed', err);
    alert('Fill failed: ' + (err && err.message ? err.message : String(err)));
  }
});

// Scrape: instruct content script to scrape row using mapping.resultRowSelector; saves locally
scrapeBtn.addEventListener('click', async () => {
  try {
    if (!currentProfileName) return alert('Select a mapping first');
    const mapping = profilesData[currentProfileName];
    if (!mapping || !mapping.resultRowSelector) return alert('No resultRowSelector defined in mapping');
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    if (!tab) throw new Error('No active tab');
    chrome.tabs.sendMessage(tab.id, { type: 'scrape', mapping, profileName: currentProfileName }, (resp) => {
      if (resp && resp.status === 'ok') popupLog('Scrape saved locally');
      else popupLog('Scrape returned: ' + JSON.stringify(resp));
    });
  } catch (err) {
    console.error('Scrape failed', err);
    alert('Scrape failed: ' + (err && err.message ? err.message : String(err)));
  }
});

// Export CSV (saved rows)
exportBtn.addEventListener('click', async () => {
  try {
    // first try per-profile key
    const profileKey = currentProfileName ? `savedRows__PROFILE__${currentProfileName}` : null;
    let rows = [];
    if (profileKey) {
      const a = await storageGet([profileKey]);
      rows = a[profileKey] || [];
    }
    if ((!rows || !rows.length)) {
      // fallback legacy key
      const r = await storageGet(['savedRows']);
      rows = r.savedRows || [];
    }
    if (!rows || !rows.length) return alert('No saved rows to export.');
    const headersSet = new Set();
    rows.forEach(r => Object.keys(r).forEach(k => headersSet.add(k)));
    const headers = Array.from(headersSet);
    const csv = [
      headers.map(h => `"${h.replace(/"/g, '""')}"`).join(','),
      ...rows.map(r => headers.map(h => `"${String(r[h] || '').replace(/"/g, '""')}"`).join(','))
    ].join('\n');
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a'); a.href = url; a.download = `scraped_rows_${new Date().toISOString().replace(/[:.]/g, '-')}.csv`; document.body.appendChild(a); a.click(); a.remove(); URL.revokeObjectURL(url);
    popupLog('Exported CSV');
  } catch (err) {
    console.error('Export failed', err);
    alert('Export failed: ' + err.message);
  }
});

// Clear saved rows
clearBtn.addEventListener('click', async () => {
  if (!confirm('Clear all saved scraped rows from local storage?')) return;
  try {
    // remove legacy and per-profile keys
    const toRemove = ['savedRows'];
    // also remove all keys that start with savedRows__PROFILE__ if any
    const all = await storageGet(null);
    Object.keys(all || {}).forEach(k => {
      if (k.startsWith('savedRows__PROFILE__')) toRemove.push(k);
    });
    await storageRemove(toRemove);
    popupLog('Cleared saved rows');
    alert('Saved rows cleared.');
  } catch (err) {
    console.error('Clear failed', err);
    alert('Clear failed: ' + err.message);
  }
});

// Open Editor window (single-instance)
if (openEditorBtn) {
  openEditorBtn.addEventListener('click', async () => {
    try {
      const url = chrome.runtime.getURL('editor.html');
      // find existing editor tab (exact URL)
      const tabs = await chrome.tabs.query({ url });
      if (tabs && tabs.length) {
        await chrome.windows.update(tabs[0].windowId, { focused: true });
        await chrome.tabs.update(tabs[0].id, { active: true });
        return;
      }
      chrome.windows.create({ url, type: 'popup', width: 980, height: 740 });
    } catch (err) {
      console.error('Open Editor failed', err);
      alert('Failed to open editor: ' + err.message);
    }
  });
}

// ---------- On popup load: init ----------
loadInitialData().catch(err => {
  console.error('Initial load error', err);
  popupLog('Initialization error; check console.');
});

// --- INSERT: robust builder starter and improved notifyIfBuilderResultPresent ---
// Place this after your storage helpers (storageGet/storageSet) or near other utility functions.

/**
 * Find a sensible target tab (non-extension, non-chrome, http/https)
 * Returns a chrome.tabs.Tab or null.
 */
async function findBestTargetWebTab() {
  // get all tabs the extension can see
  const allTabs = await chrome.tabs.query({});
  // filter out extension/internal pages
  const candidates = allTabs.filter(t => {
    if (!t.url) return false;
    // disallow extension pages, chrome pages, file:, about:, devtools
    if (t.url.startsWith('chrome-extension://')) return false;
    if (t.url.startsWith('chrome://')) return false;
    if (t.url.startsWith('about:')) return false;
    if (t.url.startsWith('file://')) return false;
    // prefer http(s)
    return /^https?:\/\//.test(t.url);
  });
  if (!candidates.length) return null;
  // pick the most recently accessed tab (lastAccessed is available)
  candidates.sort((a, b) => (b.lastAccessed || 0) - (a.lastAccessed || 0));
  return candidates[0];
}

/**
 * Robust builder starter:
 * - picks a non-extension web tab (most recently accessed)
 * - if none found, will fallback to active tab but will refuse to inject into chrome-extension://
 * - will inject content.js if needed (scripting.executeScript) but only into web pages (not into extension pages)
 */
async function startSelectorBuilderOnActiveTab(profileName, fieldIndex) {
  // 1) try to find the best web tab
  let tab = await findBestTargetWebTab();

  // 2) if none, fall back to the active tab (could be editor; handle below)
  if (!tab) {
    const tabs = await chrome.tabs.query({ active: true, currentWindow: true });
    tab = (tabs && tabs[0]) || null;
  }

  if (!tab) return { ok: false, error: 'No candidate web tab found. Please open the portal page and try again.' };

  // never attempt to inject into extension pages
  if (tab.url && tab.url.startsWith('chrome-extension://')) {
    return { ok: false, error: 'Target tab is an extension page; please focus the target portal page and retry.' };
  }

  const payload = { type: 'startSelectorBuilder', profile: profileName || null, fieldIndex: (typeof fieldIndex === 'number' ? fieldIndex : null) };

  // try to send the message once
  function trySendOnce(tabId) {
    return new Promise((resolve) => {
      try {
        chrome.tabs.sendMessage(tabId, payload, (resp) => {
          const lastErr = chrome.runtime.lastError;
          if (lastErr) resolve({ ok: false, error: lastErr.message });
          else resolve({ ok: true, resp });
        });
      } catch (e) {
        resolve({ ok: false, error: e && e.message ? e.message : String(e) });
      }
    });
  }

  let res = await trySendOnce(tab.id);
  if (res.ok) return res;

  // if not delivered, try to inject content.js and retry (only for http(s) pages)
  try {
    await chrome.scripting.executeScript({
      target: { tabId: tab.id },
      files: ['content.js']
    });
  } catch (injErr) {
    return { ok: false, error: 'inject-failed: ' + (injErr && injErr.message ? injErr.message : String(injErr)) };
  }

  // retry after injection
  res = await trySendOnce(tab.id);
  return res;
}

/**
 * notifyIfBuilderResultPresent() - politely notify only for meaningful builder_result
 * Replaces any previous notifier that alerted for null profile.
 */
async function notifyIfBuilderResultPresent() {
  try {
    // read builder_result from storage (use helper if available)
    const kv = (typeof storageGet === 'function') ? await storageGet(['builder_result']) : await new Promise(r => chrome.storage.local.get(['builder_result'], r));
    const br = kv && kv.builder_result;
    if (!br) return;

    // Helper to remove builder_result (use helper if available)
    const clearBuilderResult = () => {
      if (typeof storageRemove === 'function') return storageRemove(['builder_result']);
      return new Promise(res => chrome.storage.local.remove(['builder_result'], res));
    };

    // If builder_result references a profile, ensure that profile still exists in savedProfiles/profiles
    if (br.profile) {
      // Prefer in-memory var (savedProfiles or profiles). If not present, read mappings from storage.
      let profileExists = false;
      if (typeof savedProfiles !== 'undefined' && savedProfiles && savedProfiles[br.profile]) profileExists = true;
      else if (typeof profiles !== 'undefined' && profiles && profiles[br.profile]) profileExists = true;
      else {
        // fallback: read mappings from storage to check existence
        const mpKV = (typeof storageGet === 'function')
          ? await storageGet(['mappings'])
          : await new Promise(r => chrome.storage.local.get(['mappings'], r));
        const mappings = mpKV && (mpKV.mappings || mpKV.savedProfiles || mpKV);
        if (mappings && mappings[br.profile]) profileExists = true;
      }

      if (!profileExists) {
        // stale builder_result: remove it and do not notify
        await clearBuilderResult();
        console.info('[popup] cleared stale builder_result for deleted profile:', br.profile);
        return;
      }

      // profile exists -> show the notification as before
      const msg = `A selector was captured for profile "${br.profile}" (fieldIndex: ${br.fieldIndex}). Open the Editor to apply it.`;
      if (statusEl) {
        const d = document.createElement('div');
        d.textContent = msg;
        d.style.fontWeight = '600';
        statusEl.prepend(d);
      } else {
        alert(msg);
      }
      return;
    }

    // builder_result had no profile attached — keep informational message
    const msg = `A selector was captured but no profile context was attached. Open the Editor to inspect it.`;
    console.info('[popup] builder_result without profile:', br);
    if (statusEl) {
      const d = document.createElement('div');
      d.textContent = msg;
      d.style.opacity = '0.85';
      statusEl.prepend(d);
    } else {
      // keep behavior minimal: console only (no alert)
      console.info(msg);
    }
  } catch (err) {
    console.error('[popup] notifyIfBuilderResultPresent error', err);
  }
}

// --- END INSERT ---

// ---------- (Optional) listen to runtime messages (e.g., if content script wants to notify popup directly) ----------
chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  try {
    if (!message || !message.type) { sendResponse({ status: 'ignored' }); return; }
    if (message.type === 'popup_notify') {
      // generic notification: show in popup status (if present)
      popupLog('notify: ' + (message.text || JSON.stringify(message)));
      sendResponse({ status: 'ok' });
      return;
    }
    // keep silent for other messages
    sendResponse({ status: 'unknown' });
  } catch (err) {
    console.error('onMessage handler error', err);
    try { sendResponse({ status: 'error', message: err.message }); } catch (_) {}
  }
  return true;
});

/* ------------------------------
  WHERE TO ADD ENHANCEMENTS LATER
  ------------------------------
  - Auto-focus a newly created field after builder result: belongs in editor.js (after applying builder_done).
  - Hover preview for candidate selectors: implement in editor.js + content.js (editor sends preview messages to content script).
  - Auto-save builder results toggle: editor.js should persist a small `editorSettings` object in chrome.storage.local and auto-save when enabled.
  - Keyboard shortcuts / Dock Editor: editor.js can implement Ctrl+S, Ctrl+D and support opening as tab using chrome.tabs.create.
  - Persist editor window bounds: editor.js should save window.screenX/screenY/window.outerWidth/outerHeight in chrome.storage.local and restore when creating the window.

  Keep popup minimal; all advanced UX belongs in editor.html/ editor.js where it doesn't suffer from popup blur.
------------------------------ */

