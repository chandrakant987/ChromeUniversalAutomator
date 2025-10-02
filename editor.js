// editor.js — Mapping Editor (refactor with Advanced UI + Test Match)
// Keep minimal and backward-compatible. Advanced fields are optional in mappings.

const profilesSelect = document.getElementById('profilesSelect');
const profileNameInput = document.getElementById('profileName');
const newBtn = document.getElementById('newBtn');
const saveBtn = document.getElementById('saveBtn');
const deleteBtn = document.getElementById('deleteBtn');
const addFieldBtn = document.getElementById('addFieldBtn');
const fieldsContainer = document.getElementById('fields');
const logEl = document.getElementById('log');
const resultRowSelectorInput = document.getElementById('resultRowSelector');
const importBtn = document.getElementById('importBtn');
const exportBtn = document.getElementById('exportBtn');
const closeBtn = document.getElementById('closeBtn');
const fileInput = document.getElementById('fileInput');
const testFillBtn = document.getElementById('testFillBtn');
const testScrapeBtn = document.getElementById('testScrapeBtn');
const studentPreview = document.getElementById('studentPreview');
const openStudentDataBtn = document.getElementById('openStudentDataBtn');

let bundledProfiles = {};
let savedProfiles = {};
let profiles = {};
let studentData = [];
let currentProfileName = null;

// util storage helpers
function storageGet(keys) { return new Promise(res => chrome.storage.local.get(keys, res)); }
function storageSet(obj) { return new Promise(res => chrome.storage.local.set(obj, res)); }
function storageRemove(keys) { return new Promise(res => chrome.storage.local.remove(keys, res)); }

function elog(msg) {
  console.debug('[Editor]', msg);
  const d = document.createElement('div'); d.textContent = `[${new Date().toLocaleTimeString()}] ${msg}`; logEl.prepend(d);
}

// init: load bundled files and saved mappings
async function init() {
  try {
    const [sdResp, mapResp] = await Promise.all([
      fetch(chrome.runtime.getURL('studentData.json')),
      fetch(chrome.runtime.getURL('mapping.json'))
    ]);
    studentData = await sdResp.json();
    const mapJson = await mapResp.json();
    bundledProfiles = mapJson.profiles || (mapJson || {});
    elog('Loaded bundled files');
  } catch (err) {
    elog('Error loading bundled files: ' + err.message);
  }

  const kv = await storageGet(['mappings']);
  savedProfiles = kv.mappings || {};
  mergeProfiles();
  populateProfiles();

  if (Object.keys(profiles).length) {
    currentProfileName = Object.keys(profiles)[0];
    profilesSelect.value = currentProfileName;
    profileNameInput.value = currentProfileName;
    renderFields(profiles[currentProfileName]);
  }
  elog('Editor initialized');
}

// Merge bundled + saved (saved overrides)
function mergeProfiles() {
  profiles = JSON.parse(JSON.stringify(bundledProfiles || {}));
  for (const k of Object.keys(savedProfiles || {})) profiles[k] = savedProfiles[k];
}

// Populate profiles dropdown
function populateProfiles() {
  profilesSelect.innerHTML = '';
  const names = Object.keys(profiles);
  if (!names.length) { profilesSelect.appendChild(new Option('(no profiles)','')); return; }
  for (const n of names) profilesSelect.appendChild(new Option(n, n));
  profilesSelect.addEventListener('change', () => {
    currentProfileName = profilesSelect.value;
    profileNameInput.value = currentProfileName || '';
    renderFields(profiles[currentProfileName]);
  });
}

// Render fields with Advanced UI
function renderFields(profile) {
  fieldsContainer.innerHTML = '';
  if (!profile || !Array.isArray(profile.fields) || profile.fields.length === 0) {
    fieldsContainer.innerHTML = '<div class="muted">No fields. Click "Add Field".</div>';
    resultRowSelectorInput.value = profile ? (profile.resultRowSelector || '') : '';
    return;
  }
  resultRowSelectorInput.value = profile.resultRowSelector || '';
  profile.fields.forEach((f, idx) => {
    const row = document.createElement('div'); row.className = 'field-row';
    row.innerHTML = `
      <div class="row-top">
        <div class="col">
          <input class="fname" value="${escapeHtml(f.name||'')}" placeholder="output key" />
          <input class="ffrom" value="${escapeHtml(f.from||'')}" placeholder="student JSON key" style="margin-top:6px;" />
        </div>
        <div class="col">
          <input class="fsel" value="${(Array.isArray(f.selector) ? f.selector.join(', ') : (f.selector || '')).replace(/"/g, '&quot;')}" placeholder="selectors (comma)" />
          <div class="field-actions">
            <button class="builderBtn">Builder</button>
            <button class="testBtn">Test match</button>
            <button class="delBtn">Del</button>
          </div>
        </div>
      </div>

      <div class="advanced" style="display:none;">
        <div class="adv-row">
          <div style="flex:1">
            <label class="small">type</label>
            <select class="fType">
              <option value="">(auto)</option>
              <option value="text">text</option>
              <option value="radio">radio</option>
              <option value="checkbox">checkbox</option>
              <option value="select">select</option>
            </select>
          </div>
          <div style="flex:1">
            <label class="small">match</label>
            <select class="fMatch">
              <option value="">(auto)</option>
              <option value="value">value</option>
              <option value="label">label</option>
              <option value="index">index</option>
              <option value="boolean">boolean</option>
            </select>
          </div>
        </div>
        <div class="adv-row">
          <div style="flex:1">
            <label class="small"><input type="checkbox" class="fMulti" /> multi (checkbox group)</label>
          </div>
          <div style="flex:1">
            <label class="small">valueMap (one per line, key=value)</label>
            <textarea class="fMap" placeholder="yes=1&#10;no=2" style="height:64px;"></textarea>
          </div>
        </div>

        <!-- NEW: Capture helpers for dependent widgets -->
        <div style="display:flex; gap:8px; align-items:center; margin-top:8px;">
          <div style="flex:1; min-width:200px;">
            <label class="small">dependsOn
              <button class="infoBtn" title="What is dependsOn?">i</button>
            </label>
            <select class="fDepends" style="width:100%;">
              <option value="">(none)</option>
              <!-- options populated dynamically by editor.js -->
            </select>
            <div class="small muted" style="font-size:11px; color:#666; margin-top:4px;">
              If set, this field will be filled after the master field. Useful for dependent dropdowns.
              <BR>
            </div>
          </div>
        </div>

        <div style="margin-top:8px; display:flex; gap:8px; align-items:center;">
          <div style="flex:1">
            <label class="small">openSelector (dropdown toggle)</label>
            <div style="display:flex; gap:8px;">
              <input class="fOpen" placeholder="selector to click to open" />
              <button class="captureOpenBtn">Capture openSelector</button>
            </div>
          </div>
          <div style="flex:1">
            <label class="small">waitFor (options selector + timeout ms)</label>
            <div style="display:flex; gap:8px; align-items:center;">
              <input class="fWaitFor" placeholder="selector of options, e.g. .dropdown-list ul.item2 li" />
              <input class="fWaitTimeout" placeholder="timeout ms" style="width:90px" />
              <button class="captureOptionsBtn">Capture options</button>
            </div>
          </div>
        </div>
      </div>
    `;
    fieldsContainer.appendChild(row);

    // populate advanced values from f if present
    const adv = row.querySelector('.advanced');

    //--------START---------
    if (typeof window.showInlineHelpPopup !== 'function') {
      window.showInlineHelpPopup = function (anchorEl, html) {
        try {
          // remove any existing
          const prev = document.getElementById('__editor_help_popup');
          if (prev) prev.remove();

          const rect = anchorEl.getBoundingClientRect();
          const popup = document.createElement('div');
          popup.id = '__editor_help_popup';
          popup.style.position = 'fixed';
          popup.style.zIndex = 2147483650;
          popup.style.left = Math.min(window.innerWidth - 320, Math.max(8, rect.right + 8)) + 'px';
          popup.style.top = Math.max(8, rect.top) + 'px';
          popup.style.width = '300px';
          popup.style.maxWidth = 'calc(100vw - 24px)';
          popup.style.background = '#fff';
          popup.style.border = '1px solid #ddd';
          popup.style.boxShadow = '0 8px 20px rgba(0,0,0,0.12)';
          popup.style.padding = '10px';
          popup.style.borderRadius = '6px';
          popup.innerHTML = `<div style="font-size:13px;color:#222">${html}</div><div style="text-align:right;margin-top:8px;"><button id="__editor_help_close">Close</button></div>`;

          document.body.appendChild(popup);
          document.getElementById('__editor_help_close').addEventListener('click', () => popup.remove());
          // auto-dismiss on outside click
          const outsideHandler = (ev) => { if (!popup.contains(ev.target) && ev.target !== anchorEl) { popup.remove(); document.removeEventListener('click', outsideHandler); } };
          setTimeout(() => document.addEventListener('click', outsideHandler), 10);
        } catch (e) { console.warn('showInlineHelpPopup failed', e); }
      };
    }

    // locate depends select + info button + capture buttons
    const dependsSelect = row.querySelector('.fDepends');
    const infoBtn = row.querySelector('.infoBtn');
    const captureOpenBtn = row.querySelector('.captureOpenBtn');
    const captureOptionsBtn = row.querySelector('.captureOptionsBtn');
    
    // Populate dependsSelect from profile.fields (use name/from or fallback label)
    function populateDependsList() {
      try {
        // clear existing (keep the default "(none)")
        dependsSelect.innerHTML = '<option value="">(none)</option>';
        if (!profile || !Array.isArray(profile.fields)) return;
        profile.fields.forEach((otherField, fi) => {
          // use a stable key: prefer 'name', then 'from', else index label
          const key = otherField.name || otherField.from || `field${fi}`;
          const label = (otherField.name || otherField.from) ? `${otherField.name || otherField.from}` : `field${fi}`;
          const opt = document.createElement('option');
          opt.value = String(key);
          opt.text = `${label} [#${fi}]`;
          if (fi === idx) opt.disabled = true; // don't allow depends on itself
          dependsSelect.appendChild(opt);
        });
      } catch (e) {
        console.warn('populateDependsList', e);
      }
    }
    // call it once to populate immediately
    populateDependsList();


    // set initial value
    dependsSelect.value = f.dependsOn || '';

    // helper: toggle capture buttons visibility (keep minimal for normal users)
    function updateCaptureBtnVisibility() {
      try {
        // show capture buttons only when a dependsOn is set (special-case)
        const show = !!(f.dependsOn && String(f.dependsOn).trim().length);
        captureOpenBtn.style.display = show ? 'inline-block' : 'none';
        captureOptionsBtn.style.display = show ? 'inline-block' : 'none';
      } catch (e) {}
    }
    updateCaptureBtnVisibility();

    // save dependsOn back to the model when user changes
    dependsSelect.addEventListener('change', (e) => {
      const v = e.target.value || null;
      if (v) f.dependsOn = v;
      else delete f.dependsOn;
      // persist UI visibility change
      updateCaptureBtnVisibility();
    });

    // info button shows short friendly workflow + example
    infoBtn.addEventListener('click', (ev) => {
      ev.stopPropagation();
      const helpHtml = `
        <strong>dependsOn / Capture helpers — quick guide</strong>
        <p style="margin:6px 0 4px 0">Use <em>dependsOn</em> when this field's options depend on another field (e.g., <code>academicStream</code> → <code>subjectGroup</code>).</p>
        <ol style="margin:6px 0 0 18px;padding:0;font-size:13px;">
          <li>Set <strong>dependsOn</strong> to the controlling field (e.g., <code>academicStream</code>).</li>
          <li>Click <em>Capture openSelector</em> and then click the page element that opens the options (dropdown toggle).</li>
          <li>Click <em>Capture options</em> and then click one option or the options list — this records the container to wait for.</li>
          <li>Use <strong>Test Match</strong> to validate (it will click openSelector, wait for the options, and highlight matches).</li>
        </ol>
        <div style="margin-top:8px;font-size:12px;color:#444"><strong>Example:</strong> dependsOn=<code>academicStream</code>, openSelector=<code>ng-multiselect-dropdown .dropdown-btn</code>, waitFor.selector=<code>ng-multiselect-dropdown .dropdown-list ul.item2 li</code></div>
      `;
      window.showInlineHelpPopup(infoBtn, helpHtml);
    });

    // Ensure capture buttons are hidden if not needed (initially) — will be enabled when user picks dependsOn
    updateCaptureBtnVisibility();

    // If the profile changes/fields list changes while the editor is open, you might want to call populateDependsList() again.
    // (Optional) Expose a tiny function on row for external triggers:
    row._refreshDependsList = populateDependsList;
    //--------END-----------

    row.querySelector('.fType').value = f.type || '';
    row.querySelector('.fMatch').value = f.match || '';
    row.querySelector('.fMulti').checked = !!f.multi;
    row.querySelector('.fMap').value = f.valueMap ? Object.entries(f.valueMap).map(([k,v]) => `${k}=${v}`).join('\n') : '';

    // openSelector / waitFor fields
    row.querySelector('.fOpen').value = f.openSelector || '';
    row.querySelector('.fWaitFor').value = (f.waitFor && f.waitFor.selector) ? f.waitFor.selector : '';
    row.querySelector('.fWaitTimeout').value = (f.waitFor && f.waitFor.timeout) ? f.waitFor.timeout : '4000';

    // toggle advanced on double-click of field row (simple UX)
    row.addEventListener('dblclick', () => {
      adv.style.display = adv.style.display === 'none' ? 'block' : 'none';
    });

    // wire up main inputs to model
    row.querySelector('.fname').addEventListener('input', (e) => f.name = e.target.value);
    row.querySelector('.ffrom').addEventListener('input', (e) => f.from = e.target.value);
    row.querySelector('.fsel').addEventListener('input', (e) => f.selector = e.target.value.split(',').map(s=>s.trim()).filter(Boolean));

    // wire up advanced inputs to model
    row.querySelector('.fType').addEventListener('change', (e) => f.type = e.target.value || undefined);
    row.querySelector('.fMatch').addEventListener('change', (e) => f.match = e.target.value || undefined);
    row.querySelector('.fMulti').addEventListener('change', (e) => f.multi = e.target.checked || undefined);
    row.querySelector('.fMap').addEventListener('input', (e) => {
      const txt = e.target.value.trim();
      if (!txt) { delete f.valueMap; return; }
      const map = {};
      txt.split('\n').forEach(line => {
        const i = line.indexOf('=');
        if (i>0) {
          const k = line.slice(0,i).trim();
          const v = line.slice(i+1).trim();
          if (k) map[k] = v;
        }
      });
      f.valueMap = Object.keys(map).length ? map : undefined;
    });

    // wire up openSelector & waitFor inputs to model
    row.querySelector('.fOpen').addEventListener('input', (e) => {
      f.openSelector = e.target.value ? e.target.value.trim() : undefined;
    });

    row.querySelector('.fWaitFor').addEventListener('input', (e) => {
      const sel = e.target.value ? e.target.value.trim() : '';
      if (!sel) { delete f.waitFor; return; }
      f.waitFor = f.waitFor || {};
      f.waitFor.selector = sel;
    });

    row.querySelector('.fWaitTimeout').addEventListener('input', (e) => {
      const t = parseInt(e.target.value) || 4000;
      f.waitFor = f.waitFor || {};
      f.waitFor.timeout = t;
    });

    // builder button (starts selector builder on a web tab)
    row.querySelector('.builderBtn').addEventListener('click', async () => {
      try {
        const profileForBuilder = currentProfileName || profileNameInput.value || null;
        const res = await startSelectorBuilderOnActiveTab(profileForBuilder, idx);
        if (!res.ok) {
          alert('Could not start selector builder on page: ' + res.error);
        } else {
          elog('Builder started on tab - wait for selection');
        }
      } catch (err) {
        console.error('Builder start error', err);
        alert('Builder start failed: ' + (err && err.message));
      }
    });

    // test match button: sends testMatch to content script on chosen web tab
    row.querySelector('.testBtn').addEventListener('click', async () => {
      try {
        const field = f;
        const res = await testMatchOnActiveWebTab(field);
        if (!res.ok) alert('Test match failed: ' + res.error);
        else {
          elog('Test match: ' + JSON.stringify(res.resp || res.result));
        }
      } catch (err) {
        console.error('Test match error', err);
        alert('Test match: ' + (err && err.message));
      }
    });

    row.querySelector('.delBtn').addEventListener('click', () => {
      if (!confirm('Delete field?')) return;
      profile.fields.splice(idx,1);
      renderFields(profile);
    });

    // Capture openSelector (user clicks this, then clicks the dropdown toggle on the page)
    row.querySelector('.captureOpenBtn').addEventListener('click', async () => {
      try {
        const profileForBuilder = currentProfileName || profileNameInput.value || null;
        const res = await startSelectorBuilderOnActiveTab(profileForBuilder, idx, 'openSelector');
        if (!res.ok) alert('Could not start capture (openSelector): ' + res.error);
        else elog('Capture openSelector started; click the dropdown toggle on the page.');
      } catch (err) {
        console.error('capture open start error', err);
        alert('capture open failed: ' + (err && err.message));
      }
    });

    // Capture options - capture a selector inside the options area (waitFor.selector)
    row.querySelector('.captureOptionsBtn').addEventListener('click', async () => {
      try {
        const profileForBuilder = currentProfileName || profileNameInput.value || null;
        const res = await startSelectorBuilderOnActiveTab(profileForBuilder, idx, 'waitFor');
        if (!res.ok) alert('Could not start capture (options): ' + res.error);
        else elog('Capture options started; click an option element (list item) inside the dropdown when it appears.');
      } catch (err) {
        console.error('capture options start error', err);
        alert('capture options failed: ' + (err && err.message));
      }
    });
  });
}

// save handler
saveBtn.addEventListener('click', async () => {
  const name = (profileNameInput.value||'').trim();
  if (!name) return alert('Profile name required');
  const profile = profiles[currentProfileName];
  profiles[name] = profile;
  if (name !== currentProfileName) delete profiles[currentProfileName];
  savedProfiles[name] = profiles[name];
  await storageSet({ mappings: savedProfiles });
  mergeProfiles();
  populateProfiles();
  profilesSelect.value = name;
  elog('Saved profile ' + name);
});

// new profile
newBtn.addEventListener('click', () => {
  let name = 'new_profile'; let i = 1;
  while (profiles[name + (i>1?`_${i}`:'')]) i++;
  name = name + (i>1?`_${i}`:'');
  profiles[name] = { description: 'user', fields: [], resultRowSelector: '', resultFields: [] };
  currentProfileName = name;
  populateProfiles();
  profilesSelect.value = name;
  profileNameInput.value = name;
  renderFields(profiles[name]);
});

// delete
deleteBtn.addEventListener('click', async () => {
  if (!currentProfileName) return;
  if (!confirm(`Delete profile ${currentProfileName}?`)) return;
  delete savedProfiles[currentProfileName];
  delete profiles[currentProfileName];
  await storageSet({ mappings: savedProfiles });
  mergeProfiles();
  populateProfiles();
  elog('Deleted profile ' + currentProfileName);
});

// add field
addFieldBtn.addEventListener('click', () => {
  if (!currentProfileName) return alert('Select profile');
  const p = profiles[currentProfileName];
  p.fields = p.fields || [];
  p.fields.push({ name: `field${p.fields.length+1}`, from: '', selector: [], preprocess: [] });
  renderFields(p);
});

// resultRow selector editing
resultRowSelectorInput.addEventListener('input', (e) => {
  if (!currentProfileName) return;
  profiles[currentProfileName].resultRowSelector = e.target.value;
});

// import/export
importBtn.addEventListener('click', ()=>fileInput.click());
fileInput.addEventListener('change', async (ev) => {
  const f = ev.target.files[0]; if (!f) return;
  const txt = await f.text(); const obj = JSON.parse(txt);
  if (obj.profiles) {
    Object.assign(savedProfiles, obj.profiles);
    await storageSet({ mappings: savedProfiles });
    mergeProfiles(); populateProfiles();
    elog('Imported profiles');
  } else {
    const name = prompt('name for imported profile?','imported_profile');
    if (!name) return;
    savedProfiles[name] = obj;
    await storageSet({ mappings: savedProfiles });
    mergeProfiles(); populateProfiles();
    elog('Imported single profile saved as ' + name);
  }
  fileInput.value = '';
});

exportBtn.addEventListener('click', () => {
  const blob = new Blob([JSON.stringify({ profiles }, null, 2)], { type: 'application/json' });
  const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = 'mappings_export.json'; a.click(); URL.revokeObjectURL(a.href);
  elog('Exported mappings');
});

testFillBtn.addEventListener('click', async () => {
  if (!currentProfileName) return alert('Select profile');
  const mapping = profiles[currentProfileName];
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  const student = studentData[0];
  chrome.tabs.sendMessage(tab.id, { type: 'fillTest', student, mapping }, (resp) => elog('fillTest resp: ' + JSON.stringify(resp)));
});

testScrapeBtn.addEventListener('click', async () => {
  if (!currentProfileName) return alert('Select profile');
  const mapping = profiles[currentProfileName];
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  chrome.tabs.sendMessage(tab.id, { type: 'scrapeTest', mapping }, (resp) => elog('scrapeTest resp: ' + JSON.stringify(resp)));
});

openStudentDataBtn.addEventListener('click', () => {
  const s = studentData[0] || {};
  studentPreview.innerHTML = Object.keys(s).map(k => `<strong>${k}</strong>: ${s[k]}`).join('<br>');
});

// Close
closeBtn.addEventListener('click', () => window.close());

// Utility: escape HTML
function escapeHtml(s) { return s ? String(s).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;') : ''; }

// --------------------------------------------------------------------------------
// Robust builder starter: choose a non-extension web tab and send start message.
// Inject content.js if needed (only into web pages).
// --------------------------------------------------------------------------------
async function findBestWebTab() {
  const allTabs = await chrome.tabs.query({});
  const candidates = allTabs.filter(t => t.url && /^https?:\/\//.test(t.url));
  candidates.sort((a,b) => (b.lastAccessed||0) - (a.lastAccessed||0));
  return candidates.length ? candidates[0] : null;
}

async function startSelectorBuilderOnActiveTab(profileName, fieldIndex, target = 'selector') {
  let tab = await findBestWebTab();
  if (!tab) {
    const at = await chrome.tabs.query({ active: true, currentWindow: true });
    tab = (at && at[0]) || null;
  }
  if (!tab) return { ok:false, error:'No valid web tab found. Open the portal page and try again.' };
  if (tab.url && tab.url.startsWith('chrome-extension://')) return { ok:false, error:'Target tab is an extension page; please focus the portal tab and retry.' };

  const payload = { type:'startSelectorBuilder', profile: profileName || null, fieldIndex: (typeof fieldIndex === 'number' ? fieldIndex : null), target: target || 'selector' };

  function trySendOnce(tabId) {
    return new Promise((resolve) => {
      try {
        chrome.tabs.sendMessage(tabId, payload, (resp) => {
          const err = chrome.runtime.lastError;
          if (err) resolve({ ok:false, error: err.message });
          else resolve({ ok:true, resp });
        });
      } catch(e) { resolve({ ok:false, error: e && e.message ? e.message : String(e) }); }
    });
  }

  let res = await trySendOnce(tab.id);
  if (res.ok) return res;

  // inject content script if not present
  try {
    await chrome.scripting.executeScript({ target:{ tabId: tab.id }, files: ['content.js'] });
  } catch (injErr) {
    return { ok:false, error: 'inject-failed: ' + (injErr && injErr.message ? injErr.message : String(injErr)) };
  }
  res = await trySendOnce(tab.id);
  return res;
}


// --------------------------------------------------------------------------------
// Test match: send mapping field to the page to highlight candidates
// --------------------------------------------------------------------------------
async function testMatchOnActiveWebTab(field) {
  let tab = await findBestWebTab();
  if (!tab) {
    const at = await chrome.tabs.query({ active: true, currentWindow: true });
    tab = (at && at[0]) || null;
  }
  if (!tab) return { ok:false, error:'No web tab found' };
  if (tab.url && tab.url.startsWith('chrome-extension://')) return { ok:false, error:'Target tab is an extension page; please focus the portal tab and retry.' };

  // Ensure selector array shape
  const payload = { type:'testMatch', field };
  return new Promise(async (resolve) => {
    try {
      chrome.tabs.sendMessage(tab.id, payload, (resp) => {
        const err = chrome.runtime.lastError;
        if (err) resolve({ ok:false, error: err.message });
        else resolve({ ok:true, resp });
      });
    } catch (e) {
      resolve({ ok:false, error: e && e.message ? e.message : String(e) });
    }
  });
}

// -----------------------------
// Message receiver (builder_done etc.)
// Replace your current chrome.runtime.onMessage.addListener(...) with this block
// -----------------------------
chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  (async () => {
    try {
      if (!message || !message.type) {
        sendResponse && sendResponse({ ok: false, error: 'no-type' });
        return;
      }

      // Handle builder_done messages from content script (includes message.target)
      if (message.type === 'builder_done') {
        const { profile, fieldIndex, choice, target } = message;
        elog('Received builder_done: ' + JSON.stringify(message));

        if (!profile) {
          elog('builder_done missing profile');
          sendResponse && sendResponse({ ok: false, error: 'missing profile' });
          return;
        }

        // Ensure profile exists in our in-memory object
        if (!profiles[profile]) profiles[profile] = { description: 'from builder', fields: [], resultRowSelector: '', resultFields: [] };
        const p = profiles[profile];
        p.fields = p.fields || [];

        // Determine which field index to apply to (if not provided, append)
        const targetIndex = (typeof fieldIndex === 'number') ? fieldIndex : p.fields.length;

        // Ensure there is a field object at targetIndex
        while (p.fields.length <= targetIndex) {
          p.fields.push({ name: `field${p.fields.length+1}`, from:'', selector:[], preprocess:[] });
        }

        // Apply based on the 'target' sent by content.js (selector / openSelector / waitFor)
        if (target === 'openSelector') {
          // Put the captured selector into openSelector property
          const sel = (choice && (choice.selector || (choice.selectors && choice.selectors[0]))) || null;
          if (sel) p.fields[targetIndex].openSelector = sel;
          elog(`Applied openSelector to field ${targetIndex}: ${sel}`);
        } else if (target === 'waitFor') {
          // Put captured selector into waitFor.selector (preserve existing timeout if present)
          const sel = (choice && (choice.selector || (choice.selectors && choice.selectors[0]))) || null;
          p.fields[targetIndex].waitFor = p.fields[targetIndex].waitFor || {};
          if (sel) p.fields[targetIndex].waitFor.selector = sel;
          p.fields[targetIndex].waitFor.timeout = p.fields[targetIndex].waitFor.timeout || 4000;
          elog(`Applied waitFor to field ${targetIndex}: ${JSON.stringify(p.fields[targetIndex].waitFor)}`);
        } else {
          // Default behavior: normal selector capture -> store in field.selector (array)
          if (choice && choice.type === 'single') p.fields[targetIndex].selector = [ choice.selector ];
          else if (choice && choice.type === 'all') p.fields[targetIndex].selector = (choice.selectors || []).slice();
          else if (choice && choice.selector) p.fields[targetIndex].selector = [ choice.selector ];
          elog(`Applied selector to field ${targetIndex}`);
        }

        // Persist savedProfiles (use existing storage helper if available, else chrome.storage)
        try {
          if (typeof storageSet === 'function') {
            // if your editor defines storageSet helper (async) use it
            savedProfiles[profile] = p;
            await storageSet({ mappings: savedProfiles });
          } else {
            // fallback
            savedProfiles[profile] = p;
            chrome.storage.local.set({ mappings: savedProfiles }, () => {});
          }
        } catch (e) {
          console.warn('Failed to persist mapping after builder_done', e);
        }

        // Refresh UI: merge and re-render so inputs show the new value
        mergeProfiles();
        populateProfiles();
        if (profilesSelect) profilesSelect.value = profile;
        profileNameInput.value = profile;
        renderFields(p);

        // after successfully applying builder result to profile
        chrome.storage.local.remove(['builder_result'], () => {
          console.log('builder_result cleared after applying to profile', profile);
        });

        sendResponse && sendResponse({ ok: true, applied: true });
        return;
      }

      // ... other message types (keep your existing handlers for testMatch, fillTest etc.)
      // For example:
      if (message.type === 'testMatch') {
        // If you already have a handler, keep it. This block is intentionally minimal here.
        // The rest of your existing code can handle testMatch.
        // If no existing handler is present, return not-implemented.
        if (typeof handleTestMatch === 'function') {
          const r = await handleTestMatch(message, sender);
          sendResponse && sendResponse(r);
        } else {
          sendResponse && sendResponse({ ok:false, error:'testMatch-not-implemented-in-editor' });
        }
        return;
      }

      // Unknown message type
      sendResponse && sendResponse({ ok: false, error: 'unknown-type' });
    } catch (err) {
      console.error('editor onMessage handler error', err);
      sendResponse && sendResponse({ ok: false, error: String(err) });
    }
  })();

  // Indicate we'll call sendResponse asynchronously
  return true;
});


// init
init();
