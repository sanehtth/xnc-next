# XNC Mission Governance v1.1 — implementation & test notes

## Backend endpoints added
- `createXncMission`: Contributor+ only; creator-funded tasks reserve Coin in a Firestore transaction, 1–10 participants, 3–5 days, auto-review target 45 minutes. System-funded tasks enter `pending_admin`, allow unlimited participants, and may use a fixed or unlimited duration configured at creation.
- `reviewXncMission`: Admin/Founder callable approval/rejection for system-funded tasks.
- `claimXncMission`: callable-only participant enrollment; enforces the participant cap and prevents duplicate claims.
- `cancelXncMission`: Admin/Founder only; requires a reason and refunds unused creator-funded escrow.
- `autoApproveCreatorMissions`: scheduled every 5 minutes; opens eligible creator-funded tasks after the 45-minute target.
- `expireXncMissions`: scheduled every 15 minutes; closes expired open/full tasks and refunds remaining creator-funded escrow.
- Firestore client writes to `missions` and `missionParticipants` are denied; mutations must use trusted callable functions.

## Reward behavior
- Creator-funded tasks do not grant a creator reward. Their Coin escrow is reserved for participant rewards.
- Participant reward is paid by `reviewMissionCompletion`; for creator-funded tasks the Coin amount is read from the mission's approved `rewardPerParticipant`, not caller-supplied Coin. The budget's paid/reserved counters are updated transactionally.
- Existing XP/CP reward handling remains available for reviewed submissions. System-funded Coin rewards still come from the trusted Admin review payload.

## Important limitations / not yet production complete
- This patch does not add the complete create/edit/review/cancel UI in the browser. The callable endpoints are ready for a UI integration pass.
- System-funded budgets require an Admin-controlled budget allocation/policy; this patch records the system source and approval state but does not debit a separate central treasury ledger.
- Participant reward is one fixed Coin amount per approved participant. Multi-tier rewards, partial completion rules, and explicit close/refund of unfilled capacity before deadline are not implemented.
- The auto-approval target is fixed at 45 minutes (inside the agreed 30–60 minute window).
- Scheduled functions require deployment and scheduler billing/availability. They have not been deployed or tested against production Firebase.
- `reviewMissionCompletion` is still the existing completion-review endpoint. Admin must supply valid XP/CP values as before; Creator-funded Coin is now derived from mission config.

## Checks run
- `node --check src/main.js`
- `node --check functions/index.js`
- JSON parse checks for root and Functions package manifests
- Static rules review: client writes to missions/missionParticipants are denied.

These are local static checks, not Firestore Emulator or production integration tests.
