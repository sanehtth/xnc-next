# XNC Member Template v2 and Shared Core User Template

## Canonical schema files
- `src/templates/member-template.json`: Member lifecycle and profile data. It retains the legacy fields required for compatibility while describing the new lifecycle model.
- `src/templates/user-template.json`: Google identity and Shared Core behavior data.

## Collection responsibilities
- `users/{uid}`: identity, account-level state, and the initialized behavior profile (six traits, FI/PI/PIStar, event count).
- `memberRequests/{uid}`: Member application/profile, role/status, permissions, IDM, XP/Level/Coin/CP, member metrics/traits/times and lifecycle metadata.
- `contributorProfiles/{uid}`: optional contributor-specific extension; it is not created by Member profile repair unless a dedicated contributor workflow requires it.

## Lifecycle
- Member approval assigns IDM once. Existing `XNC` IDM in `idm`, `joinCode`, or `joincode` is immutable.
- Contributor approval upgrades role/permissions and CP eligibility; it never changes IDM or resets Member balances.
- `status` is membership workflow state (`pending`, `approved`, `rejected`); `accountStatus` is enforcement state (`active`, `locked`, `suspended`).
- Auto approval is eligible only when `status=pending`, `accountStatus=active`, and four hours have elapsed from `submittedAt`/`requestedAt`.
- Behavior profile is initialized once and preserved across role changes and migration.

## Field policy for audit and repair
- Required defaults are checked and repaired consistently for permissions, stats, metrics, traits, times, adminIndicators, lifecycle, identity and accountStatus.
- `bio` is optional user-authored text; empty is valid and is not a missing-field defect.
- `approvedBy` is historical provenance; selective repair does not invent approver details.
- IDM is not part of profile repair. Use the separate IDM-only workflow.
- Existing non-empty values always win. Existing nested balances and behavior values are not reset.
- When legacy top-level balances are absent but `stats` has values, repair mirrors those existing values rather than defaulting them to zero.
- Missing `users/{uid}` can be created only for explicitly selected UID with Auth identity and behavior defaults; existing fields are preserved.
- Locked and currently suspended accounts are skipped.

## Safe workflow
1. Run read-only field audit.
2. Select exact UID(s).
3. Repair only selected UID(s) and only absent required fields.
4. Re-run audit to verify. Do not delete fields to force a repair.


Metric schema normalization: XNC V2 uses only lowercase `fi`, `pi`, and `piStar`. Legacy uppercase aliases `FI`, `PI`, and `PIStar` are migrated to lowercase when the canonical field is absent, then removed from the normalized metrics object. Existing lowercase values take precedence to prevent overwriting current data.
