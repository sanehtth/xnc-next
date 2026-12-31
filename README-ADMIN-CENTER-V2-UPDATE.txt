XNC NEXT — ADMIN CENTER / PROFILE CONSISTENCY UPDATE

Base: xnc-next-main.zip supplied by the user on 2026-12-31.

Changes
1. Added grouped Admin Center navigation anchors: Overview, Members, Approval Center, Data & IDM.
2. Added IDM to the Authentication account table for quick review.
3. Added XP, Level, Coin and CP summary to the read-only member detail inspector.
4. Updated Admin help text to describe XNC Member Profile V2 rather than the old XNC Main template.
5. Fixed the profile initialization lifecycle stage variable so new/missing profile initialization derives its stage from role/status.
6. Profile repair now normalizes metric keys to lowercase (fi, pi, piStar), migrates legacy uppercase values when the lowercase value is absent, and removes uppercase aliases while preserving unknown metric keys.
7. Profile audit recognizes uppercase legacy metric aliases as existing values, avoiding false missing-field reports before normalization.
8. Balance fields remain canonical at the memberRequests top level: xp, level, coin, contributionPoints. When values exist only in legacy stats, repair copies them to the canonical top-level fields before removing only the duplicate balance keys from stats. Any unrelated stats keys are retained.
9. The same selective stats cleanup is used during profile initialization. Existing canonical values take priority over legacy values.
10. Account list callable now returns IDM and canonical balance summaries for Admin display.

Safety / data preservation
- Repair remains scoped to explicitly selected UIDs and rechecks each UID server-side.
- Existing IDM values are not included in repair patches and remain immutable under the XNC-prefixed lock logic.
- Existing top-level XP/Level/Coin/CP values are not overwritten.
- Existing lowercase metric values win over uppercase aliases; uppercase aliases are removed after normalization.
- Unknown stats and metric keys are preserved.
- No Firestore data was changed by building this ZIP. The changes are code-only and require deployment to take effect.

Verification performed
- Node syntax checks for functions/index.js and src/main.js.
- JSON syntax checks for package manifests and firebase.json.
- Additional static review of the profile audit/repair and initialization paths.

Not claimed
- No live Firebase/Netlify deployment or production database mutation was performed.
- Admin modules that were not present as functioning backend workflows in the supplied ZIP (for example, full content moderation, campaign management, and reporting dashboards) were not fabricated; the navigation update only exposes the currently implemented areas.
