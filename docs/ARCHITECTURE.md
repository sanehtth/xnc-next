# XNC Next Architecture — Foundation v0.1

## Product areas

- **XNC Experience:** member profile, community, missions, game, shop, wallet, inventory.
- **XNC Creation:** character/story labs, asset manager, image/video/audio studio, 2D/3D animation, CPD, project management.
- **XNC Shared Core:** identity, permissions, database access, asset registry, versioning, audit, contribution accounting.
- **XNC Admin:** user administration, approvals, system governance.

## Identity principle

Use the existing Firebase Authentication project and UID. Do not create a second account system. A user's area access and tool permissions must be enforced by trusted backend / Firestore Rules, not merely by hiding navigation items.

## Reward separation

XP, Level, and Coin are member progression / experience values. CP (Contribution Points) is a separate contribution accounting system. Do not merge their ledgers.

## Data safety

- Existing collection `người dùng` is treated as legacy data and is read-only in this build.
- `users` is checked only as a compatibility fallback because it appeared in the uploaded starter code.
- No migration or write is performed by Foundation v0.1.
- New collections must be namespaced and documented before implementation. The final naming convention is not frozen yet.

## Firebase services

- Authentication: existing Firebase project.
- Cloud Firestore: existing `(default)` database.
- Realtime Database: existing `xomnganchuyen-default-rtdb` instance in `asia-southeast1`.
- Cloud Functions: not yet connected in this build.
