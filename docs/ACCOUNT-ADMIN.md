# XNC Next — Account Administration

## Scope

The Admin area is the single UI for account/profile initialization and role/status management. It reuses the existing Firebase Authentication users and does not create a second identity system.

## Canonical authorization profile

- `memberRequests/{uid}` is the canonical XNC role/status document used by the existing legacy application.
- Existing `users/{uid}` and `người dùng/{uid}` records are read for display/compatibility; initialization does not overwrite or migrate them.
- New role changes are written to `memberRequests/{uid}` and recorded in `accountAuditLogs`.
- Firebase custom claims `xncRole` and `xncAdmin` are set by trusted Cloud Functions. Admin callable authorization checks the verified bootstrap email or `xncAdmin === true`; it does not trust a role field writable by a client.

## Initial role suggestions

- `sane.htth@gmail.com` → `admin` (verified bootstrap administrator; cannot be demoted through this UI).
- `test@gmail.com` → `guest`.
- Other accounts without a `memberRequests` document → `member`.
- Existing `memberRequests` documents are not overwritten during initialization.

The UI shows a confirmation preview before creating missing documents. Admins can subsequently change role and status per account.

## Deployment

1. Review the changes and ensure the Firebase project selected is `xomnganchuyen`.
2. From this project directory, run `cd functions && npm install`.
3. From the project root, run `firebase deploy --only functions`.
4. Deploy the static site to Netlify using this directory as the site root.
5. Sign in with the verified Google account `sane.htth@gmail.com`, open Admin, refresh the account list, inspect the suggested roles, then initialize missing profiles.

This deploy target contains the existing Cloud Functions plus three new account-administration callables. It does not deploy or replace Firestore Rules.

## Security blocker — Firestore Rules

The currently observed Firestore Rules allow any authenticated user to read and write all documents. This remains unsafe for production, even though the new Admin callables use server-side authorization and custom claims. Do not treat UI visibility or these callables as a replacement for Firestore Rules. Before production use, design and test collection-specific least-privilege rules that preserve the legacy app's required access patterns. Do not blindly replace the current rules because existing pages and callable workflows may depend on them.

## Callable functions added

- `listXncAccounts`: Admin-only; lists Firebase Authentication accounts and joins the profile collections for display.
- `initializeXncAccountProfiles`: Admin-only; creates only missing `memberRequests/{uid}` documents; preserves existing documents.
- `updateXncAccountRole`: Admin-only; updates role/status, sets custom claims, and writes an audit log.
