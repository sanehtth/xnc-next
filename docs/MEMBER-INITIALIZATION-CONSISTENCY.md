# XNC Member Initialization Consistency

## Legacy source of truth
`public/templates/member-template.json` in XNC Main is the baseline template. It defines identity fields, permissions, stats (coin=100, level=1, xp=0, contributionPoints=0), metrics (FI/PI/PIStar), six traits, times (CS/GV/TTF), and adminIndicators.

## Admin actions are intentionally separate
1. **Khởi tạo hồ sơ còn thiếu** calls `initializeXncAccountProfiles`. It creates missing profiles and repairs only absent top-level/nested template fields on existing profiles. Existing non-empty values are preserved. It also initializes the Shared Core behavior profile in `users/{uid}` only when not already initialized.
2. **Cấp IDM còn thiếu** calls `backfillMissingMemberIdm`. It is IDM-only for approved Member profiles with no IDM alias. It must not initialize/reset any other field. Existing XNC-prefixed IDM values remain locked.

The two actions are not duplicate initialization paths: the first repairs the legacy member template; the second assigns the unique identity code only. Run profile initialization first, then IDM audit/backfill.
