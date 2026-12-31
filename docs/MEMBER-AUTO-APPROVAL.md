# XNC Member Auto-Approval Policy

- A member application is stored in `memberJoinRequests/{uid}` with `status: pending` and server-generated `submittedAt`.
- `autoApproveMemberRequests` runs every 5 minutes in `asia-southeast1`. A request becomes eligible only after 4 hours have elapsed from `submittedAt`.
- The scheduled function re-reads the queue, `memberRequests/{uid}`, and `users/{uid}` inside a Firestore transaction. Only a still-pending request with an active account is auto-approved.
- Locked/blocked accounts and accounts whose suspension has not expired are skipped. Expired suspensions are treated as active for this eligibility check; the stored suspension data is not silently deleted.
- Manual review only accepts a `pending` request. Admin/Founder callable authorization remains required. A manual approval does not clear an account lock or suspension.
- Approval initializes/preserves the member profile and behavior profile, issues an IDM only when no existing IDM alias is present, and writes audit records. Existing IDM values are preserved.
- Rejected or otherwise non-pending requests are never auto-approved.

## Deployment

Deploy Cloud Functions with `firebase deploy --only functions`. The scheduled function requires the Firebase project's scheduled-functions infrastructure and billing/permissions supported by Firebase. Verify the function appears in Firebase Functions and inspect its logs after deployment.

## Verification cases

1. Pending request younger than 4 hours: remains pending.
2. Pending + active request older than 4 hours: auto-approved once.
3. Pending + locked account: skipped.
4. Pending + unexpired suspension: skipped.
5. Pending + expired suspension: eligible for auto-approval.
6. Rejected/approved/non-pending request: skipped.
7. Existing XNC IDM: retained unchanged.
8. No IDM: exactly one IDM is issued and registered.
