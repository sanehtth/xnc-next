XNC NEXT — MEMBER REGISTRATION & ADMIN REVIEW UPDATE

Added:
- Experience membership request card for authenticated users.
- Self-confirmation checkbox for YouTube subscription before submitting.
- Status display: not_registered, pending, rejected, member.
- Admin queue table using getPendingMemberJoinRequests.
- Admin approve/reject actions using reviewMemberJoinRequest.
- Reuses existing Cloud Functions and existing memberJoinRequests queue.
- checkMemberStatus CORS includes xomnc.netlify.app and the previous production domain.

Existing backend behavior retained:
- submitMemberRequest creates/updates memberJoinRequests/{uid} as pending.
- reviewMemberJoinRequest approves into memberRequests/{uid} with role=member, status=approved and preserves existing profile fields while filling member defaults.
- Rejections remain in the queue with review note; user may submit again.
- memberJoinRequests and memberRequests privileged writes remain server-side through callable Functions.

Deployment note:
- Frontend files can be deployed to Netlify.
- functions/index.js changed only to add the current Netlify domain to checkMemberStatus CORS; deploy Firebase Functions before expecting the status-check callable to work from xomnc.netlify.app.
- No Firestore Rules were changed.

Validation performed:
- node --check src/main.js
- node --check functions/index.js
- HTML parser validation
- ZIP integrity test

Not performed:
- Firebase Emulator integration test or live production approval test.
