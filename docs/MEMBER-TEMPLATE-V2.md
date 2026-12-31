# XNC Member Template v2

This template replaces the legacy shape while retaining every legacy field.

## Lifecycle model
- `users/{uid}` is the Google identity and Shared Core behavior profile.
- `memberRequests/{uid}` is the Member application/profile record.
- Member approval assigns IDM once. Any existing `XNC` IDM in `idm`, `joinCode`, or `joincode` is immutable.
- Contributor approval upgrades role/permissions and CP eligibility; it never changes IDM or resets Member balances.
- `status` is the membership workflow state (`pending`, `approved`, `rejected`). `accountStatus` is the enforcement state (`active`, `locked`, `suspended`). Keep these separate.
- Auto approval is eligible only when `status=pending`, `accountStatus=active`, and four hours have elapsed from `submittedAt`/`requestedAt`.
- Behavior profile is initialized once and preserved across role changes and migration.

## Legacy compatibility
All fields from `public/templates/member-template.json` are retained: identity fields, approval fields, permissions, stats, metrics, traits, times, timestamps and adminIndicators. New lifecycle fields and `behavior` are added. Both nested `stats` and legacy top-level point fields are retained for compatibility; existing values must win during repair.

## Initialization rule
Use this template as the single schema reference for account-profile initialization. Merge missing fields only. Never replace non-empty existing values, never regenerate an existing IDM, and never reset balances or behavior metrics.
