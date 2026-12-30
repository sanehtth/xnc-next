# XNC Next — Separate Experience / Creation tabs

## Files to replace
- `index.html`
- `src/main.js`

Do not replace or delete `src/firebase/`, `src/core/`, `src/styles/`, `netlify.toml`, `package.json`, or Firebase configuration files.

## Upload
Copy the two files above into the same paths in the `xnc-next` GitHub repository and overwrite those two files only. Commit to the branch connected to Netlify.

## Expected behavior
- Experience and Creation are mutually exclusive panels.
- The selected tab is remembered in browser localStorage.
- Hero buttons switch to the selected panel.
- Keyboard tab navigation supports Left/Right/Home/End.
- Firebase Authentication and read-only profile logic are retained unchanged.
- No Firebase data or rules are modified.
