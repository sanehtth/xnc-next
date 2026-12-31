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
- My Profile reads the signed-in user's existing profile document through the existing read-only profile lookup. It displays name, email, IDM, role, status and profile source.
- My Progress reads only the authoritative top-level `xp`, `level`, `coin`, and `contributionPoints` fields from the loaded profile. It does not add legacy `stats` values or write balances.
- Missions reads public `missions` records and the signed-in user's own `missionSubmissions` records using a UID-constrained query. It displays open mission and submission status counts.
- These are read-only integrations. No Firebase data is created, migrated, or updated by the Member Space cards.
- Friends, chat, wallet, inventory and settings remain navigation foundations; their service backends are not created by this update.

## Safety and integrity requirements
- Reuse the existing Firebase UID and profile.
- Never create duplicate XP, Coin, Level or CP balances.
- Friend requests require acceptance; users need block/report and privacy controls.
- Chat requires moderation, spam controls and age-appropriate safeguards before launch.
