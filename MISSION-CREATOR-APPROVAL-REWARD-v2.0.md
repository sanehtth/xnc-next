# XNC Mission Creator Approval Reward v2.0

## Policy
- Creator-funded missions: no creator approval reward. The creator's reserved resources are for participant rewards only.
- System-funded missions: Admin/Founder chooses 20%, 40%, 60%, or Custom at approval time.
- Percentage is calculated per one participant's reward bundle, separately for each supported resource type (Coin and XP), using integer floor rounding.
- Custom values are entered separately for Coin and XP by Admin/Founder.
- Creator approval reward and participant completion reward are separate transactions.

## Backend
- Callable: `reviewXncMission` in `functions/index.js`.
- Admin/Founder authorization is server-side.
- Approval, creator balance update, creator ledger entries, and mission reward metadata are committed in one Firestore transaction.
- `creatorRewardStatus` is used as the once-only guard.
- Ledger IDs are deterministic per mission: `mission_creator_<missionId>` in `shopTransactions` and `xpTransactions`.
- `grant_creator_reward` supports an already-approved system-funded mission whose creator reward was not previously granted. It cannot grant twice.

## UI
- Admin Center > Trung tâm duyệt > Mission Management.
- System-funded pending missions show percentage and custom reward controls.
- Already-approved system-funded missions without `creatorRewardStatus: granted` show `Cấp bù thưởng người tạo`.

## Validation performed
- `node --check src/main.js`: PASS.
- `node --check functions/index.js`: PASS.
- Static assertions for callable, UI controls, and idempotency fields: PASS.
- Percentage arithmetic examples: 100 Coin + 200 XP at 20% => 20 Coin + 40 XP; 40% => 40 Coin + 80 XP; 60% => 60 Coin + 120 XP.

## Not yet performed
- Firebase Emulator transaction/rules integration tests.
- Production deployment or live account balance verification.

Deploy both Hosting source and Functions, and deploy Firestore Rules before using this feature. Do not manually credit balances in the client.
