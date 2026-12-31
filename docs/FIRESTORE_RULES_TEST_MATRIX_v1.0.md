# XNC Firestore Rules Test Matrix v1.0

Run with the Firestore Emulator / Rules Unit Testing before production deployment.

| Identity | Operation | Expected |
|---|---|---|
| Guest | Read own `memberRequests/{uid}` | Allow |
| Guest | Create own minimal guest profile with `membership` + `behavior` | Allow |
| Guest | Update own `behavior` only | Allow |
| Guest | Update own `role`, `status`, `stats`, `xp`, `coin`, `contributionPoints` | Deny |
| Guest | Read another member profile | Deny |
| Member | Read published `toolRegistry` / `gameRegistry` | Allow |
| Member | Read draft registry record | Deny |
| Member | Write registry record | Deny |
| Member | Read own mission submission | Allow |
| Member | Read another member mission submission | Deny |
| Member | Write mission submission directly | Deny; callable Function is required |
| Member | Read own XP/Coin/CP ledger | Allow |
| Member | Write any ledger record | Deny |
| Member | Read own inventory | Allow |
| Member | Read another member inventory | Deny |
| Contributor | Create own story record with matching `uid` | Allow |
| Contributor | Modify another user's story | Deny |
| Contributor | Manage Tool/Game Registry | Deny |
| Creator | Create own mission draft | Allow |
| Creator | Approve or close another user's mission | Deny |
| CEO | Read/write own CPD project and child records | Allow |
| CEO | Read another CEO's CPD project | Deny |
| CEO | Manage Tool/Game Registry | Deny |
| Admin/Founder | Read all member profiles and moderation queues | Allow |
| Admin/Founder | Manage Tool/Game Registry | Allow |
| Admin/Founder | Read approval policy/request/audit records | Allow |
| Admin/Founder | Directly write approval records or ledgers | Deny; callable Functions are required |
| Any signed-in user | Read/write unknown collection | Deny |
| Unauthenticated | Read/write private collections | Deny |

## Critical regression scenarios

1. Existing approved profile: run tracker `track`, `session.start`, `session.ping`, `session.stop`; verify `role`, `status`, `membership`, `xp`, `coin`, `contributionPoints`, IDM and profile fields are unchanged.
2. New Google-authenticated user with no profile: run tracker once; verify a minimal guest profile is created and cannot grant itself member/creator/admin privileges.
3. Member registration: submit request through `submitMemberRequest`; Admin/Founder reviews through `reviewMemberJoinRequest`; verify profile role/status and IDM are written by the backend.
4. Mission submission and review: member submits through callable; Admin/Founder reviews; verify balances and ledgers change once only.
5. Shop purchase and CP redemption: verify balances, stock, orders and ledgers are changed only by callable Functions.
6. Tool purchase: verify the backend grants `memberInventory/{uid}/tools/{toolId}` and the owner can read it.
7. CPD project: verify owner-only project access and no cross-owner access to nested collections.
8. Query compatibility: test the exact queries used by `admin.js`, `mission.js`, `member.js`, `shop.js`, `ceo.js`, `tool-registry.js` and `cpd-firestore.js`.
