# Student Form Automator (Universal Chrome Extension)

A **Chrome Extension (Manifest V3)** that automates **student data entry and result capture** in educational portals such as **UDISE Plus, e-Shikshakosh, BSEB**, etc.
It is designed to be a **universal template** — by editing `mapping.json`, you can adapt it to new portals without changing the core code.

---

## ✨ Features

* **Student selection & auto-fill**

  * Popup shows a list of students (loaded from bundled `studentData.json` or CSV → JSON).
  * Pick a student and the form fields are filled automatically (but not submitted).
  * Supports preprocessing (e.g., uppercase names, Aadhaar last 4, DOB formatting).

* **Result scraping**

  * After you manually click *Search/Submit* on the portal, the extension scrapes the result row (e.g. `<tr>` in results table).
  * Results are stored in `chrome.storage.local`.

* **Data export**

  * Popup provides **Export CSV** button to download all scraped rows.
  * **Clear/reset** button to wipe stored results.

* **Mapping-driven**

  * Form mapping defined in `mapping.json`.
  * Each field can include:

    * `from`, `name`, `selector`, `preprocess`
    * Advanced: `type`, `match`, `multi`, `valueMap`
    * Dependencies: `dependsOn`, `openSelector`, `waitFor`
  * **Dynamic**: no hard-coded portal logic, works by changing mappings.

* **Selector Builder**

  * Point-and-click UI to capture selectors directly on the page.
  * Proposes both **element** selectors and **group** selectors (checkbox/radio groups, list containers).
  * Flags selectors as **Stable (green)** or **Unstable (orange)** (e.g., Angular state classes like `.ng-pristine`).
  * “Test Match” highlights matches in active tab.

* **Mapping Editor**

  * Add/edit fields with UI in `editor.html`.
  * Double-click field row → reveals advanced options.
  * Capture `openSelector` and `waitFor` for dependent dropdowns.
  * Supports `dependsOn` (fill order for dependent fields).
  * Changes are stored locally in `chrome.storage.local`.

---

## 🏗️ Architecture

* `manifest.json` — Chrome MV3 config
* `popup.html`, `popup.js` — Student picker + export/reset UI
* `editor.html`, `editor.js` — Mapping Editor & Selector Builder UI
* `content.js` — Filler/scraper logic injected into portal pages
* `studentData.json` — Sample student data (can be generated from CSV)
* `mapping.json` — Sample portal mapping

---

## 🔑 Advanced Mapping Keys

* `type` — `"text" | "checkbox" | "radio" | "select" | ...`
* `multi` — `true` for multi-checkbox fields
* `match` — `"label"` to match by label text instead of value
* `valueMap` — Map student data → portal values
* `dependsOn` — Key of another field; fill this field after its master
* `openSelector` — Selector for the dropdown toggle to click
* `waitFor` — `{ selector, timeout }` wait for options to appear

---

## 🚦 Status

* ✅ Basic popup → fill → scrape → export cycle works
* ✅ Mapping Editor + Selector Builder stable
* ✅ Group selector generation (count asc, depth asc)
* ✅ Stable vs Unstable selector badges
* ✅ Test Match highlights active elements
* ⚠️ Advanced workflow for dependent dropdowns (`dependsOn` + `openSelector` + `waitFor`) is working, but still being refined
* 📝 Planned: “Test Wizard” for dependent widgets (automated capture of open → waitFor → option)

---

## 📂 How to Use

1. Load extension in **Developer Mode** via `chrome://extensions`.
2. Open the portal manually and log in.
3. Click the extension icon:

   * Choose a student in the popup.
   * Click **Fill Form** → extension fills fields.
4. Manually submit/search.
5. Extension scrapes result row and stores it.
6. In popup → Export CSV to download all results.

---

## 🔧 Development Notes

* Uses `chrome.storage.local` (strictly local, never uploads).
* Works on Angular/React portals (triggers `input/change/blur` events for change detection).
* Selector Builder shows both element-level and group selectors.
* Sorting: group selectors sorted by **count ASC, depth ASC** (so closest + smallest groups first).
* Angular classes (`.ng-pristine`, `.ng-untouched`, etc.) are marked **Unstable** but still selectable (useful in rare cases).

---

## 🤝 Contributing

This project is intended for **personal/educational use** at first.
Once stabilized, mappings can be shared for different portals.
Contributions for:

* Better UI/UX in editor
* More preprocessors
* New field types (file upload, date pickers, etc.)
  are welcome.

---