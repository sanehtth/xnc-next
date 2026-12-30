# XNC Next v0.1 Test Plan

## Browser checks

- [ ] App loads over HTTPS / localhost HTTP.
- [ ] Firebase SDK initializes without console errors.
- [ ] Signed-out state renders correctly.
- [ ] Google sign-in succeeds for an authorized test account.
- [ ] Auth state survives refresh.
- [ ] Sign-out returns to signed-out state.
- [ ] Experience and Creation navigation scrolls to the correct section.

## Read-only data checks

- [ ] Signed-in user's UID is shown accurately.
- [ ] Lookup of `người dùng/{uid}` succeeds if the document exists and rules permit.
- [ ] If absent, lookup of `users/{uid}` is attempted.
- [ ] Missing document is reported without creating one.
- [ ] Permission errors are reported clearly.
- [ ] Confirm no Firestore writes and no RTDB writes occur during the test.

## Not yet in scope

- Role-based authorization beyond displaying stored role/status.
- Admin actions, mission claims, purchases, rewards, CP ledger writes.
- Firestore Rules deployment or data migration.
