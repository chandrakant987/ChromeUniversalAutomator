Student Form Automator (Updated)

Install:
1. Go to chrome://extensions in Chrome.
2. Enable Developer mode.
3. Click "Load unpacked" and select the extension folder containing these files.

Workflow:
- Log in to portal and open the student search/form page.
- Open extension → Mapping Editor to create or edit a profile.
  - Add fields, use "Builder" to click a field on the page and choose a selector (the builder UI appears on the page; popup may close).
  - Save profile.
- In Main tab: select mapping & student, click "Fill Form" (fills fields but doesn't submit).
- Manually click portal's search/submit button.
- When results are shown, click "Scrape Result" to save the row to local storage.
- Use "Export CSV" to download saved rows.

Notes:
- All data remains local in chrome.storage.local.
- You can import/export mappings via the Mapping Editor.
- Preprocessors available: uppercase, last4, formatDOB_ddmmyyyy. Add more in content.js if needed.


Advanced mapping keys (optional)
-------------------------------
You can optionally extend each field in mapping.json with these keys to improve matching and handling of radios, checkboxes and selects:

- `type`: (optional) "text", "radio", "checkbox", "select", "date", etc. If omitted the extension tries to detect from the element.
- `match`: (optional) For radio/checkbox groups, how to match values. Common values: "value" (compare element.value), "label" (compare visible label text), "index" (numeric index). Default is "value"/automatic heuristics.
- `valueMap`: (optional) an object mapping normalized student values → element values. Example:
  ```
  "valueMap": { "yes": "1", "no": "2", "true": "1", "false": "0" }
  ```
  The keys are matched case-insensitively after trimming.
- `multi`: (optional, boolean) for checkbox groups. If true, the field may accept multiple values (array or comma-separated string) and will check matching boxes instead of treating as a single boolean.

How matching works (summary)
- For radios, the filler builds a list of candidate strings for each radio input: its `value`, `data-value`, `value` attribute, the text of a `<label for="...">`, parent `<label>` text, and nearby sibling label text. The desired value is computed from the student data (after preprocessors) and optionally mapped via `valueMap`. Matching is case-insensitive and falls back to numeric/index matching when applicable.
- For checkboxes, if `multi` is true, the student data may be an array or comma-separated string listing the chosen options; the filler will match each checkbox's value/label against these values and click matching ones. For single checkboxes, truthy/falsy student values (true/false, "1"/"0", "Yes"/"No") are used to check/uncheck.

Backwards compatibility
- All of the above keys are optional. Existing mappings with only `from`, `name`, `preprocess`, and `selector` continue to work as before. The new behavior enhances matching when the optional keys are present.

Debug logging
- The content script now emits `console.debug` logs for fill and scrape operations. Open the page DevTools console to inspect matching decisions, candidate lists and extraction results. This helps you tweak `valueMap` and selectors.

