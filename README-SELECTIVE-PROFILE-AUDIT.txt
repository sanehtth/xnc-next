XNC SELECTIVE PROFILE FIELD AUDIT / REPAIR

Admin workflow:
1. Load account list.
2. Click "Kiểm tra field thiếu". This is read-only and audits the listed Firebase Auth UIDs against existing memberRequests and users documents.
3. Select only the accounts to repair, or use "Chọn tất cả cần cập nhật".
4. Click "Cập nhật người được chọn". The callable receives only the selected UID list and re-reads each document in a transaction.
5. Only absent/empty template fields are added. Existing values are preserved. IDM fields are excluded and never written. Existing XP/Coin/Level/CP, Role, Status, behavior values are not overwritten.
6. Locked accounts and currently suspended accounts are skipped. Accounts without memberRequests are reported but must use the separate "Khởi tạo hồ sơ còn thiếu" workflow.
7. The UI runs a fresh audit for the selected UIDs after repair.

Cloud Functions added:
- auditSelectedXncAccountProfiles
- repairSelectedXncAccountProfiles

The audit/repair actions require XNC Admin authorization and write an accountAuditLogs record for repairs.

Important: deploy Firebase Functions as well as the Netlify frontend. The new buttons will not work until the two new callable functions are deployed.


Metric schema normalization: XNC V2 uses only lowercase `fi`, `pi`, and `piStar`. Legacy uppercase aliases `FI`, `PI`, and `PIStar` are migrated to lowercase when the canonical field is absent, then removed from the normalized metrics object. Existing lowercase values take precedence to prevent overwriting current data.
