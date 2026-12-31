XNC NEXT — MERGED UPDATE

Base:
- xnc-next-main.zip uploaded for this turn (authoritative latest project files).

Merged:
- Preserved the latest Admin account-management UI and callable integration.
- Restored Experience / Creation tab persistence using localStorage.
- Added accessible Left / Right / Home / End keyboard navigation.
- Kept Admin tab gated by the existing client-side admin visibility logic; server callable authorization remains required.

Firestore:
- firestore.rules is included as a REVIEW CANDIDATE only.
- firebase.json is intentionally NOT wired to deploy Firestore Rules yet.
- Do not deploy these rules until tested against the current legacy collections and all active client flows.
- The three Admin callables use Firebase Admin SDK and enforce server-side Admin authorization.

Files changed from uploaded base:
- src/main.js
Files added:
- firestore.rules
- docs/FIRESTORE_RULES_AUDIT_v1.0.md (if supplied)
- docs/FIRESTORE_RULES_TEST_MATRIX_v1.0.md (if supplied)

Validation performed:
- Node syntax checks for src/main.js and functions/index.js.
- JSON parsing for package/config JSON files.
- ZIP integrity check.

Not performed:
- Live Firebase / Netlify integration test.
- Firestore Rules Emulator test (Firebase CLI/emulator not available in this runtime).
- Production deployment.

Recommended next step:
- Review and run the Firestore Rules test matrix in a Firebase Emulator before adding
  "firestore": {"rules": "firestore.rules"} to firebase.json or deploying Rules.
