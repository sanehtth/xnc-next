# Member Space Foundation

## Placement
Member Space is a sub-view inside XNC Experience, not a fifth top-level navigation tab.

## Modules
- My Profile: identity, IDM, role and status from the existing profile.
- My Progress: XP, Level, Coin and CP, each from its authoritative source.
- Missions: attendance, missions, progress and rewards.
- Friends: friend list, requests and privacy preferences.
- Inventory & Gifts: items, badges, gifts and collection.
- Wallet & History: balances and transaction history.
- Chat: shared interaction service with entry points from Member Space and Game & Community.
- Settings & Privacy: account preferences, blocking and reporting.

## Implementation status
This update adds the Member Space navigation shell only. It does not create friend, chat, wallet or reward backends and does not write Firebase data. Each module is labeled according to its integration state.

## Safety and integrity requirements
- Reuse the existing Firebase UID and profile.
- Never create duplicate XP, Coin, Level or CP balances.
- Friend requests require acceptance; users need block/report and privacy controls.
- Chat requires moderation, spam controls and age-appropriate safeguards before launch.
