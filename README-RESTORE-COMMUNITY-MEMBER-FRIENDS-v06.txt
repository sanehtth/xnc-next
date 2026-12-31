XNC NEXT — RESTORED COMMUNITY + MEMBER SPACE + FRIENDS MVP
Release: v0.6

This package combines:
- The complete Community area and responsive Community Reader from the supplied Member Space UI v0.4 package.
- The Member Space dashboard and live profile/progress/missions cards from v0.4.
- The Friends MVP interface and callable backend from Friends MVP v0.5 Fix 1.
- The existing Admin and Creation source from the v0.4 base.

Restored navigation:
- Experience
- Community
- Creation
- Admin

Member Space:
- My Profile, My Progress, Missions, Friends, Inventory & Gifts,
  Wallet & History, Chat, Settings & Privacy.
- Friends and Chat shortcuts open the shared Friends & Chat workspace.
- The workspace can also be opened from the Experience module grid.
- Closing the workspace returns to the view from which it was opened.

Friends MVP:
- Search active approved members by display name or IDM.
- Send, accept, reject and cancel friend requests.
- List friends and unfriend.
- Mutations are handled by callable function xncFriends.
- Chat remains a UI placeholder; no message backend is included.

Important:
- The package does not change existing Firebase data.
- Cloud Function and Firestore Rules must be reviewed and deployed to the correct Firebase project.
- Before deploying Firestore Rules, compare this source file with the currently deployed production Rules.
- Netlify deployment is not performed by this package.
