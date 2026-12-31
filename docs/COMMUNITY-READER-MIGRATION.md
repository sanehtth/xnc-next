# XNC Community Reader migration

## Scope
- Replaced the short placeholder Community Guidelines card with a long-form Community Reader.
- Moved the existing Member registration card into the Community membership slot as before; existing IDs and registration JavaScript are retained.
- Added ten navigable reading chapters based on the legacy XNC community introduction, rules, rewards, enforcement, recognition criteria, open missions, membership conditions, appeals, operating principles and guiding statements.
- Kept the internal PI*/PI/FI scoring details out of the public reader.
- Added a visible migration note explaining that public Guest access is not blocked by the legacy subscription condition; any subscription condition for Member benefits requires approval as current policy.

## Responsive reading features
- Desktop: sticky table of contents and centered reading column.
- Tablet: compact table of contents and flexible reading column.
- Mobile: one-column layout, two-column compact contents, full-width search and controls, readable line-height and no forced wide tables.
- Reader controls: chapter text search, font size down/up, focus reading mode.
- Respects reduced-motion preference.

## Validation
- `node --check src/main.js`: PASS
- `node --check functions/index.js`: PASS (unchanged)
- HTMLParser parse of index.html: PASS

## Not changed
- Firebase Functions, Firestore rules, account data, IDM, XP, Coin, Level, CP and membership registration backend.
- No deployment to Netlify was performed.

## Review note
This is a public-facing migration of the legacy community policy material. The historical subscription rule is retained as context but clearly separated from public Guest reading access. Admin should approve the current Member eligibility wording before treating it as binding policy.
