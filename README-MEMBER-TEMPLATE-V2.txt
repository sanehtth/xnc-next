XNC MEMBER TEMPLATE V2 / SHARED CORE USER TEMPLATE

Canonical templates:
- src/templates/member-template.json: member lifecycle/profile schema, retaining legacy-compatible fields.
- src/templates/user-template.json: Google identity + Shared Core behavior profile.

Selective profile audit/repair rules:
- Audit and repair use the same role/status-aware defaults for permissions, stats, metrics, traits, times, adminIndicators and lifecycle.
- bio is optional user-authored content. Empty bio is not a repair defect.
- approvedBy is historical approval provenance. It is not fabricated by selective profile repair and is not reported as a missing required field.
- IDM aliases are excluded from selective repair and existing IDM values are immutable.
- Existing balances, nested stats, behavior metrics/traits, permissions, role and status win. Missing legacy top-level balances are mirrored from existing stats when available; otherwise safe defaults are used.
- A missing users/{uid} document is created only for explicitly selected UID by repairSelectedXncAccountProfiles, with Auth identity fields and initial behavior defaults. Existing behavior values are preserved.
- Locked accounts and currently suspended accounts are skipped.
- The audit is read-only. Repair accepts only explicitly selected UIDs and logs the result in accountAuditLogs.

Validation performed on this package:
- node --check functions/index.js: PASS
- node --check src/main.js: PASS
- JSON parse for both canonical templates: PASS

Deploy Firebase Functions and Netlify frontend. Test one selected account first, then re-run the audit before selecting additional accounts.


Metric schema normalization: XNC V2 uses only lowercase `fi`, `pi`, and `piStar`. Legacy uppercase aliases `FI`, `PI`, and `PIStar` are migrated to lowercase when the canonical field is absent, then removed from the normalized metrics object. Existing lowercase values take precedence to prevent overwriting current data.
