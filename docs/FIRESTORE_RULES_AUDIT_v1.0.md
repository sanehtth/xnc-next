# XNC Firestore Security Audit v1.0

## Scope
- Baseline: `xnc-main (4).zip` (the current source archive supplied in this conversation).
- Existing policy: the legacy Rules text supplied by the user and the Firebase Console screenshot showing the broad authenticated-user rule.
- Target architecture: XNC Experience + XNC Creation + Shared Core.
- No production Firebase deployment was performed.

## Security findings and changes

1. **The broad authenticated-user rule must not remain.** A wildcard `allow read, write: if request.auth != null` would override restrictive collection rules because Firestore `allow` statements are OR-combined. The new root `firestore.rules` removes that broad grant and ends with default deny.
2. **Role compatibility:** shared helper functions support both canonical `role` / `status` and legacy `membership.role` / `membership.status` during migration.
3. **Contributor:** Contributor is included in creation-role access and active-member access, but does not receive Admin/Founder management privileges.
4. **Member profile protection:** clients can read their own profile; Admin/Founder can list profiles. Client writes are limited to behavior telemetry. Roles, status, XP, Coin, CP, IDM and approval fields remain backend-owned.
5. **Tracker overwrite defect fixed:** the previous `ensureDocExists()` used merge writes that could overwrite `membership` and `public` fields on an existing approved profile. It now creates a minimal guest profile only if the document is absent, using a Firestore transaction.
6. **Firestore SDK export defect fixed:** `tracker.js` imported `increment` without `firebase.js` exporting it. `runTransaction` is also now exported for the safe create-if-absent operation.
7. **Backend-owned records:** member join queue, counters, mission submissions, ledgers, attendance records, attendance gifts, behavior events, approval writes, shop catalog/order writes and inventory grants are denied to direct client writes. Existing callable Cloud Functions use Admin SDK for these operations.
8. **CPD:** project ownership is enforced by `ownerUid`; child collections inherit parent-project ownership. Access remains CEO/Admin/Founder as in the prior CPD workspace policy.
9. **AI provider settings:** the existing `users/{uid}/settings/aiProviders` document is restricted to its owner and CEO/Admin/Founder. API keys are still client-readable to that owner; this is not equivalent to server-side secret storage.
10. **Legacy Smart Approval snippet:** marked as superseded; the consolidated root `firestore.rules` is the single source of truth.

## Collections found in application source

- `memberRequests`
- `memberJoinRequests`
- `memberIdmCounters`
- `missions`
- `missionSubmissions`
- `approvalPolicies`
- `approvalRequests`
- `approvalAudit`
- `shopProductProposals`
- `shopProducts`
- `shopOrders`
- `shopTransactions`
- `shopCarts`
- `shopAuditLogs`
- `contributionTransactions`
- `xpTransactions`
- `memberBehaviorEvents`
- `systemSettings`
- `attendanceRecords`
- `attendanceGiftGrants`
- `memberInventory`
- `XNC_story`
- `remix_story`
- `cpdProjects`
- `toolRegistry`
- `gameRegistry`
- `users/{uid}/settings/aiProviders`

## Files changed

- `firestore.rules` — new consolidated security policy.
- `public/js/tracker.js` — safe create-if-absent profile initialization; prevents membership overwrite.
- `public/js/firebase.js` — exports `increment` and `runTransaction` used by tracker.
- `firestore-smart-approval.rules.txt` — marked as superseded to prevent separately pasting an incomplete snippet.
- `public/animation/jsondata/story/manifest_story.json` — removed invalid trailing commas.
- `public/manufacturer/data/adn/xomnganchuyen/XNC_character_emotion_profile.json` — changed non-JSON numeric literal `+1` to `1`.
- Six JSON files with UTF-8 BOM — BOM removed so strict JSON parsers can read them.

## Automated checks completed

- JavaScript syntax: 80 files checked with `node --check`; 0 syntax failures.
- JSON parsing: 115 files parsed; 0 parse failures after repairs.
- Source inventory: direct Firestore collection/document calls in application JavaScript and Cloud Functions were reviewed and mapped to the rules above.
- The tracker import/export mismatch was corrected.

## Checks still required before production deployment

The Firebase CLI / Firestore Emulator is not installed in the current execution environment and package installation could not complete. Therefore, **the Rules have not yet been compiled or executed in the Firestore Emulator**. Do not deploy until the test matrix in `FIRESTORE_RULES_TEST_MATRIX_v1.0.md` passes in the emulator or Firebase Rules Playground. Also run end-to-end tests against the actual website with a non-admin member, Contributor, Creator, CEO and Admin/Founder account.

## Deployment safety

- Keep a copy of the currently published Firebase Rules before changing them.
- Deploy the new Rules only after emulator tests pass.
- After deployment, verify sign-in, profile read, behavior tracking, member registration, mission submission/review, attendance, shop purchase, CP redemption, inventory, tool/game registry and CPD project access.
- Cloud Functions are privileged because Admin SDK bypasses Firestore Rules; their callable authorization must remain in place.
