XNC NEXT — IDM BACKFILL UPDATE

Included:
- Reuses the existing XNC IDM format: XNC + Vietnam date (YYYYMMDD) + 8-digit daily sequence.
- New callable checkApprovedMembersMissingIdm lists only approved memberRequests profiles with no idm/joinCode/joincode.
- New callable backfillMissingMemberIdm assigns an IDM only when all three legacy/canonical fields are empty.
- Existing IDM values are never overwritten. Existing legacy joinCode/joincode values count as an already-issued IDM and are skipped.
- Only the canonical idm field is written on a missing-IDM profile; existing XP, Coin, Level, Role, Status, traits and other fields are not changed.
- New IDs are registered in idmRegistry. Client-side reads/writes to this registry are denied by Firestore Rules; callable Functions use Admin SDK.
- Normal member approval also registers the assigned IDM.

Admin steps:
1. Open Admin.
2. Select "Kiểm tra IDM".
3. Review the list of approved members without an IDM.
4. Select "Cấp IDM còn thiếu" and confirm.
5. Run the check again; expected result is zero missing IDM records.

Important:
- Deploy Firebase Functions and Firestore Rules before using the new Admin controls.
- This update has passed local Node syntax and JSON syntax checks only. It has not been deployed to or tested against the live Firebase project.
- The audit currently scans up to 500 approved memberRequests documents per invocation.

IDM IMMUTABILITY / XNC PREFIX LOCK (follow-up)
- getExistingIdm() prioritizes any existing XNC-prefixed value across idm, joinCode and joincode.
- hasLockedXncIdm() treats an XNC prefix (case-insensitive, after trimming) in any of those fields as a permanent lock.
- Both the IDM-only backfill and the legacy general backfill will not generate or replace an XNC-prefixed IDM.
- Member approval also preserves an existing XNC-prefixed value, including one found only in a legacy alias.
- Firestore Rules keep memberRequests identity fields backend-owned; owners can update only behavior telemetry. idmRegistry remains inaccessible to clients.
- This is an application-level lock across the shipped callable functions and Firestore client rules, not a claim that a Firebase project owner with Admin SDK/console access is technically unable to alter database data. Privileged project operators remain able to change server code or database contents.
