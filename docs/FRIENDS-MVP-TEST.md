# XNC Friends MVP — test instructions

## Included
- Callable Cloud Function `xncFriends`: search, list, send, respond (accept/reject), cancel and unfriend.
- Symmetric friendship documents: `friendships/{uid}/contacts/{otherUid}`.
- Requests: `friendRequests/{requestId}`.
- Search returns only display name, IDM and role for active approved members.
- All mutations run through the callable function; clients cannot write friendship records directly.
- Chat remains disabled in this release.

## Required deployment
1. Review the changes in `functions/index.js` and `firestore.rules`.
2. Deploy the callable function to the existing Firebase project:
   `firebase deploy --only functions:xncFriends`
3. Deploy Firestore rules only after reviewing the complete rules file against the currently deployed rules:
   `firebase deploy --only firestore:rules`
4. Deploy the static app to Netlify.

Do not deploy rules by replacing a production ruleset without reviewing it first. The provided rules file is the project source snapshot and may differ from the currently deployed console version.

## Two-account test
Both accounts must:
- Sign in with Firebase Authentication.
- Have `memberRequests/{uid}` with an approved/normal status and an eligible member role.
- Not be blocked by the other account.

Test:
1. Account A opens Experience > Friends & Chat.
2. Search Account B by display name or XNC IDM and send a request.
3. Account B opens Friends & Chat and accepts the incoming request.
4. Refresh both accounts. Each should see the other under Friends.
5. Test reject, cancel and unfriend with a separate request.

## Notes
- Search is limited to 300 approved/normal member profiles per call and returns at most 20 matches. This is an MVP cap, not a scalable directory index.
- Chat, group chat, online presence, push notifications, block/report UI and rate-limit counters are not implemented yet.
- Callable Functions are authoritative for all writes. Never open broad client list access to `memberRequests`.
