XNC NEXT - AUTO MEMBER APPROVAL UPDATE

- Member requests remain pending for a 4-hour review window.
- A scheduled Cloud Function checks every 5 minutes and auto-approves only still-pending requests whose account is active.
- Locked/blocked accounts and unexpired suspensions are not auto-approved.
- Manual review requires a pending request and Admin/Founder authorization; approval does not unlock an account.
- IDM is issued only when absent; existing IDM aliases are preserved.
- Behavior profile is preserved/initialized during member approval.

See docs/MEMBER-AUTO-APPROVAL.md for policy and verification cases.
Deploy: firebase deploy --only functions
