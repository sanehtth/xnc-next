# XNC Friends & Chat — Shared Core Roadmap

## Release boundary
This update adds a responsive navigation shell under Experience. Friend requests, messaging, notifications and moderation are not live yet. This UI shell does not read or write Firestore data.

## Canonical identity
Use Firebase Auth UID as the immutable identity key. IDM and nickname are searchable/display attributes only, never authorization keys.

## Planned collections
- `friendRequests/{requestId}` — senderUid, recipientUid, status, createdAt, updatedAt.
- `friendships/{pairId}` — canonical sorted UID pair, memberUids, createdAt, status.
- `conversations/{conversationId}` — type, memberUids, createdAt, lastMessageAt, lastMessagePreview.
- `conversations/{conversationId}/messages/{messageId}` — senderUid, body, createdAt, readBy, moderationState.
- `userBlocks/{uid}/blocked/{blockedUid}` — owner-scoped block relation.
- `userReports/{reportId}` — reporterUid, targetUid, context, status, createdAt.

## Implementation order
1. Friends MVP: privacy-safe member search; send/accept/decline/cancel requests; list/remove friends; block.
2. Private Chat MVP: one-to-one conversations; message pagination; realtime updates; read receipts; notification preferences.
3. Safety and governance: report flow, rate limits, moderation queue, retention policy, abuse prevention and audit trail.

## Security requirements before enabling writes
- Backend validates active account status and approved membership.
- No client can add itself to another user's friend list or conversation.
- Only conversation members can read messages; sender identity is server-validated.
- Block rules prevent new requests/messages according to policy.
- Rate limits and moderation/report paths are enforced server-side.
- Firestore rules and callable functions must be tested before production enablement.

## Responsive UI
The Friends & Chat shell uses fluid padding, single-column feature cards on phones, flexible tabs and no fixed-width content. Existing Experience and Admin modules are retained.
