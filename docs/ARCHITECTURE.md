# XNC Next Architecture — Foundation v0.2

## Product and platform layers (canonical order)

1. **XNC Experience:** Member Space, missions, rewards, game, shop, wallet, inventory and personal progression.
2. **XNC Community:** public cinema, showcase, hall of fame, leaderboard, events, news, guidelines and membership information.
3. **XNC Shared Core:** the common foundation for identity, permissions, profile data, friends graph, notifications, chat service contracts, asset registry, versioning, audit and contribution accounting.
4. **XNC Creation:** character/story labs, asset manager, image/video/audio studio, animation and project management.
5. **XNC Admin:** account administration, approvals, governance, moderation and system configuration.

Shared Core is deliberately third in the architecture, but it is **not a public navigation tab**. It is a platform layer consumed by Experience, Community, Creation and Admin.

## Friends and chat placement

- Friends list, friend requests and privacy preferences are surfaced in Member Space.
- Chat is a shared interaction service, accessible from Member Space and Game & Community.
- The same identity, block/report controls and moderation policy apply across entry points.
- Do not claim real-time chat or friend actions are live until the backend, rules, moderation and abuse controls are implemented and tested.

## Identity principle

Use the existing Firebase Authentication project and UID. Do not create a second account system. A user's area access and tool permissions must be enforced by trusted backend / Firestore Rules, not merely by hiding navigation items.

## Reward separation

XP, Level, and Coin are member progression / experience values. CP (Contribution Points) is a separate contribution accounting system. Do not merge their ledgers.

## Data safety

- Existing collection `người dùng` is treated as legacy data and is read-only in this build.
- `users` is checked only as a compatibility fallback because it appeared in the uploaded starter code.
- No migration or write is performed by this build.
- New collections must be namespaced and documented before implementation.

## Firebase services

- Authentication: existing Firebase project.
- Cloud Firestore: existing `(default)` database.
- Realtime Database: existing `xomnganchuyen-default-rtdb` instance in `asia-southeast1`.
- Cloud Functions: existing functions remain unchanged in this update.
