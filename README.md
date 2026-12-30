# XNC Next v0.1 — Foundation

A clean-slate foundation for Xóm Ngàn Chuyện. The legacy website source and its UI are not copied into this project. Only the existing Firebase web configuration is retained, together with the architectural decisions agreed for XNC Next.

## Current capabilities

- New Experience / Creation landing shell.
- Firebase Authentication using the existing Google provider.
- Firebase project connection using the existing project configuration.
- Explicit Realtime Database URL from the Firebase Console screenshot.
- Read-only Firestore profile lookup by authenticated UID.
- Profile lookup checks `người dùng/{uid}` first, then `users/{uid}` as a compatibility fallback.
- Centralized Admin area for account listing, safe initialization of missing `memberRequests` profiles, role/status changes, and audit logging.
- Admin callable authorization uses a verified bootstrap email or server-issued Firebase custom claims.
- Existing profile documents are preserved during initialization; legacy `users` and `người dùng` records are read for compatibility.

## Run locally

This is a static ES-module app. Serve the project over HTTP (not `file://`). For example:

```bash
npx serve .
```

Or deploy the repository as a static site through Netlify. GitHub Pages can also serve the root directory.

## Important Firebase safety notes

1. Firebase Project ID: `xomnganchuyen`.
2. Authentication users are reused; this project does not create a second identity system.
3. Firestore and RTDB are the existing services in the same Firebase project.
4. This build does not write to Firestore or RTDB.
5. The currently observed Firestore Rules screenshot permits any authenticated user to read and write all documents. This remains a production security blocker. The Admin callable functions use server-side authorization, but they do not fix broad client Firestore access. Design and test least-privilege rules in Firebase Emulator / a safe test environment before production use.
6. `firebase deploy --only functions` deploys the existing callable functions plus the new account-admin functions; it does not replace Firestore Rules. Do not deploy replacement Rules blindly because legacy pages may depend on existing access patterns.
7. Firebase web config is client-side configuration, not a Firebase Admin service-account credential. Never place service-account private keys in this repository.

## Profile collection note

The Firebase Console screenshot shows a collection named `người dùng`. The uploaded starter source also contained code referencing `users`. This foundation checks both collection names for the signed-in user's UID and reports which one was found. It never creates a missing document.

## Account administration

See [docs/ACCOUNT-ADMIN.md](docs/ACCOUNT-ADMIN.md) for the Admin workflow, role defaults, deployment steps, and security blocker.

## Planned next steps

- Confirm profile schema and role/status mapping.
- Define Experience / Creation permissions without trusting UI-only role checks.
- Design new XNC Next collections and document ownership model.
- Add Cloud Functions for privileged operations.
- Add emulator-based auth, Firestore Rules, and role test cases.
- Only then enable controlled writes and module-by-module feature development.
