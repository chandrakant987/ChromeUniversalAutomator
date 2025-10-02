# MAPPING_GUIDE.md

A short, practical guide for creating `mapping.json` entries used by the Student Form Automator extension.
This guide shows common field types (text, select, radio, checkbox), multi-checkbox handling, dependent widgets (`dependsOn` + `openSelector`/`waitFor`), `valueMap`, `preprocess`, and tips for selectors (stable vs unstable). Use these examples as paste-ready snippets — adapt selectors and keys to your portal.

---

# Basic structure (one field)

Each field entry is an object inside the `fields` array of a profile:

```json
{
  "from": "studentCsvKey",
  "name": "fieldNameForLogs",
  "selector": "CSS selector or array of selectors (fallbacks)",
  "type": "text",            // optional, default treated as text
  "preprocess": ["uppercase","last4"],
  "match": "label",          // optional (for checkbox/radio matching by label)
  "valueMap": { "M": "1", "F": "2" }, // optional mapping student -> portal
  "multi": false,            // for checkboxes: true if multiple selections allowed
  "dependsOn": "otherFieldName",
  "openSelector": "selector-to-click-to-open-dropdown",
  "waitFor": { "selector": ".dropdown-list li", "timeout": 3000 }
}
```

---

# Important notes about keys

* **from** — key in `studentData.json` (converted from CSV). This is the source value used to fill/match.
* **name** — friendly name (optional) used in logs & editor.
* **selector** — can be:

  * a single string selector (`"input[name='studentName']"`), or
  * an array of selectors tried in order as fallbacks: `["#id input","input.form-check-input"]`.
* **type** — `text`, `select`, `radio`, `checkbox`, `textarea`. If omitted, filler infers from element type.
* **match** — used for matching options (e.g., `label`, `value`, `text`). Common for radio/checkbox/select.
* **valueMap** — translate student data values to portal values (strings). Useful when portal expects codes.
* **multi** — for checkboxes: `true` if student can select multiple items (an array or comma-separated value in `from`).
* **dependsOn / openSelector / waitFor** — used when the field’s options are dynamically loaded based on another field.

---

# 1) Text input example

Student CSV key: `student_name`

```json
{
  "from": "student_name",
  "name": "studentName",
  "selector": "input[formcontrolname='studentName']",
  "type": "text",
  "preprocess": ["uppercase"]
}
```

`preprocess` functions can be built-ins like `uppercase`, `last4`, or custom substrings (see README).

---

# 2) Select (single) example

Student CSV key: `academic_stream` contains `ARTS` / `SCIENCE`

```json
{
  "from": "academic_stream",
  "name": "academicStream",
  "selector": "select[formcontrolname='academicStream']",
  "type": "select",
  "valueMap": { "ARTS": "1", "SCIENCE": "2", "COMMERCE": "3" }
}
```

* `valueMap` maps the CSV label to option `value` attribute used by the portal.

---

# 3) Radio (single) example

Student CSV key: `screened_for_sld` contains `Yes` / `No`

```json
{
  "from": "screened_for_sld",
  "name": "screenedForSld",
  "selector": "input[formcontrolname='screenedForSld']", // or group ancestor selector
  "type": "radio",
  "match": "label", 
  "valueMap": { "Yes": "1", "No": "2" }
}
```

* If `selector` points to an input inside a group (many radio inputs), the filler will locate the correct radio by `valueMap` or by matching label text (when `match: "label"`).

---

# 4) Checkbox — single (one-of group) example

Student CSV key: `benefit` contains one of `"Free Text Book"`, `"Other"` etc.

```json
{
  "from": "benefit",
  "name": "facilityBenefit",
  "selector": ["#facProvided input[type='checkbox']", "input.form-check-input"], // fallbacks
  "type": "checkbox",
  "multi": false,
  "match": "label"
}
```

* `multi: false` — choose single checkbox from the group that matches the student value (use `match: "label"` to match visible label).
* Using fallback selectors helps if one selector fails; first that matches is used.

---

# 5) Checkbox — multi (multiple selections) example

Student CSV key: `benefits` contains `"Free Text Book|Free Uniforms"` (pipe-separated) or JSON array.

Preprocessing: convert string to array — either do this before generating `studentData.json` or add a `preprocess` that splits on `|`. Example mapping:

```json
{
  "from": "benefits",
  "name": "facilityBenefits",
  "selector": "#facProvided input[type='checkbox']",
  "type": "checkbox",
  "multi": true,
  "match": "label",
  "preprocess": ["splitPipe"]     // implement splitPipe in preprocessors or convert CSV -> JSON array
}
```

* When `multi: true`, the value in `studentData` should be an array or preprocessed into one. The filler will attempt to match multiple checkboxes within the target group by label/value.

---

# 6) Dependent dropdowns (dependsOn + openSelector + waitFor)

When options for Field B depend on the selected value of Field A (e.g., `class` → `section`), use `dependsOn`, `openSelector`, and `waitFor`.

Example:

* Student CSV keys: `class`, `section`

Mapping:

```json
{
  "from": "class",
  "name": "class",
  "selector": "select[formcontrolname='class']",
  "type": "select",
  "valueMap": { "10": "10", "11": "11" }
},
{
  "from": "section",
  "name": "section",
  "selector": "ng-multiselect-dropdown[formcontrolname='section']",
  "type": "select",
  "dependsOn": "class",
  "openSelector": "ng-multiselect-dropdown[formcontrolname='section'] .dropdown-btn", 
  "waitFor": { "selector": ".dropdown-list ul.item2 li", "timeout": 3500 },
  "match": "label"
}
```

Flow when filling `section`:

1. `class` is filled first (because `section` has `dependsOn: "class"`).
2. Extension clicks `openSelector` to open the dropdown.
3. Filler waits for elements matching `waitFor.selector` to appear (timeout as given).
4. Then matching logic (by label/value) selects the right option.

> Tip: use Test Match in Editor to validate `openSelector` opens the correct list and `waitFor.selector` matches the options.

---

# 7) valueMap examples (portal expects codes)

When student data uses human labels but portal expects numeric codes:

```json
{
  "from": "gender",
  "name": "gender",
  "selector": "select#gender",
  "type": "select",
  "valueMap": { "M": "1", "F": "2", "Other": "3" }
}
```

* If `studentData.gender = "M"`, filler picks option with `value="1"`.

---

# 8) match modes

* `"match": "label"` — match student value against the visible label next to input/option.
* `"match": "value"` — match value attribute of option/input.
* `"match": "text"` — match innerText of element (useful for lists).
* If omitted, filler uses a heuristic (try value, then label).

---

# 9) Preprocessors (common)

Preprocessors transform `studentData` values before matching/filling:

* `uppercase` — convert to uppercase.
* `last4` — take last 4 digits (useful for Aadhaar).
* `formatDOB_ddmmyyyy` — convert various DOB formats to `dd/mm/yyyy`.
* `splitPipe` — (custom) split a pipe-delimited string into an array for multi-checkbox.

You can add custom preprocessors in `content.js` if needed.

---

# 10) Selector best practices (stable vs unstable)

* **Prefer:** `id` (`#elementId`), attribute selectors (`[formcontrolname="x"]`, `[data-testid="x"]`), `name`.
* **Fallback to:** semantic classes (`.form-select`, `.form-check-input`), but **filter out** framework/state classes (like `ng-pristine`, `ng-dirty`).
* **Avoid** relying on ephemeral classes (`ng-*`) for long-term matching unless no alternative exists — the builder will mark them *Unstable*.
* **Group selectors** for repeated inputs:

  * Prefer container with id: `#facProvided input[type="checkbox"]`.
  * If only class exists, use `div.some-semantic-class input[type="checkbox"]`.
* **Testing:** always run Editor → Test Match for any selector and test under typical user interactions.

---

# 11) Fallbacks & arrays

* Put multiple selectors as an array if you want resilient behavior:

```json
"selector": ["#primarySelector input", ".fallback-container input"]
```

* The filler tries the first matching selector; if it fails, it continues to next.

---

# 12) Example combined profile (snippet)

A minimal `mapping.json` profile combining types:

```json
{
  "profileName": "ExamplePortal",
  "description": "Sample mapping",
  "resultRowSelector": "table.results tbody tr:first-child",
  "fields": [
    {
      "from": "student_id",
      "name": "studentId",
      "selector": "#studentId",
      "type": "text",
      "preprocess": ["last4"]
    },
    {
      "from": "class",
      "name": "class",
      "selector": "select[formcontrolname='class']",
      "type": "select"
    },
    {
      "from": "section",
      "name": "section",
      "selector": "ng-multiselect-dropdown[formcontrolname='section']",
      "type": "select",
      "dependsOn": "class",
      "openSelector": "ng-multiselect-dropdown[formcontrolname='section'] .dropdown-btn",
      "waitFor": { "selector": ".dropdown-list ul.item2 li", "timeout": 3000 }
    },
    {
      "from": "benefit",
      "name": "benefit",
      "selector": ["#facProvided input[type='checkbox']", "input.form-check-input"],
      "type": "checkbox",
      "multi": true,
      "match": "label"
    }
  ]
}
```

---

# 13) Debugging tips

* Use **Editor → Builder** and click the control to see suggested selectors and metadata (`stable / unstable / count / depth`).
* Use **Test Match** to highlight elements in the portal and verify counts.
* If a selector fails after interaction:

  * Prefer an `id` or `data-*` anchor.
  * Add a fallback selector.
  * Use `openSelector` + `waitFor` for dynamic lists.

---

# 14) Final checklist before saving a mapping

* Run Test Match for each field (confirm count and highlighted nodes).
* If `dependsOn` present, test the full sequence (fill master → open dependent → wait → select).
* Prefer attribute selectors; mark unusual/unstable selectors in profile notes.
* Store mapping profile and keep a copy in your repo for versioning.

---

If you want, I can produce a few **concrete mapping.json examples** for:

* UDISE-like select fields,
* GOV portal radio groups,
* a complex dependent dropdown (class → section → subjects)

— tell me which portal/field you want and I’ll craft the mapping snippet.
