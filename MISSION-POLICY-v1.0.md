# XNC Mission Policy v1.0 — Approved Business Rules

This document records the agreed mission rules. It is a specification, not a claim that the current UI, callable functions, scheduled jobs, or production Firebase project already enforce them.

## 1. Eligibility and authority
- Contributor, Creator, CEO, Admin, and Founder may create missions.
- Guest and Member may not create missions; eligible active members may participate according to mission rules.
- Only Admin or Founder may cancel any mission.
- Only Admin or Founder may pause/reopen a mission or modify a system-funded mission's duration.
- Mission creator cannot approve their own mission submission or administrative review.

## 2. Funding modes
### Creator-funded
- Creator chooses the reward pool and participant capacity.
- Before the mission opens, the system reserves/transfers the declared resources from the creator's available balance into a mission-specific escrow.
- Escrow is isolated per mission and cannot be reused by another mission.
- Creator receives no creator reward for this approval path.
- Participant rewards are paid only after completion evidence is approved.
- Unused escrow is returned to the creator when the mission closes, expires, or is cancelled.

### System-funded
- Requires Admin/Founder approval before opening.
- Admin/Founder approves the system budget and reward terms.
- Participant count has no configured maximum. This does not mean unlimited funds: the approved budget and payout policy remain binding.
- Creator reward, if any, is a separate explicitly approved amount and separate ledger transaction. It is not automatic by default.
- Admin/Founder controls duration and may set a finite or unlimited duration.

## 3. Participant capacity
- Creator-funded missions: minimum 1, maximum 10 participants; creator selects a value in this range.
- System-funded missions: no participant-count cap, subject to the approved budget and reward policy.
- When capacity is reached, stop accepting additional participants. If a slot becomes vacant before the mission's participation window closes, it may be reopened according to mission state.

## 4. Duration
- Creator-funded missions: creator selects 3, 4, or 5 days.
- System-funded missions: duration may be finite or unlimited; only Admin/Founder may set or change it.
- Mission duration starts when the mission becomes `open`, not while it is a draft or waiting for review.
- Participation window and completion deadline must be represented separately if participants can join near the end of the mission.

## 5. Approval flow
- Creator-funded missions enter `pending_auto_review`; system waits 30–60 minutes after the mission passes validation and escrow reservation. If validation still passes, system may approve/open it automatically.
- System-funded missions enter `pending_admin` and remain unavailable until Admin/Founder approves.
- Auto-approval must not occur for locked/suspended creators, invalid/insufficient escrow, malformed reward configuration, or policy violations.

## 6. Cancellation and settlement
- Only Admin/Founder can cancel, regardless of funding source.
- Cancellation stops new claims and submissions. Record actor, timestamp, reason, and pre/post state.
- Already approved and paid rewards are not automatically clawed back.
- Unpaid creator-funded escrow is returned to the creator, net of valid payouts already made.
- System-funded unpaid budget is released back to the system allocation; it is not returned to the creator.
- Settlement must be idempotent: each reservation, payout, and refund has a deterministic unique ledger reference and can be applied only once.

## 7. Recommended states
`draft`, `pending_auto_review`, `pending_admin`, `approved`, `open`, `full`, `paused`, `revision_required`, `rejected`, `expired`, `cancelled`, `closed`.

## 8. Required data model (suggested)
```js
{
  funding: {
    source: "creator" | "system",
    currency: "coin" | "xp" | "cp",
    total: 0,
    reserved: 0,
    paid: 0,
    refunded: 0,
    status: "not_reserved" | "escrow" | "partially_paid" | "paid" | "partially_refunded" | "refunded"
  },
  participantPolicy: {
    minParticipants: 1,
    maxParticipants: 10, // null only for system-funded
    unlimited: false
  },
  durationPolicy: {
    mode: "fixed" | "unlimited",
    durationDays: 3, // 3..5 for creator-funded; null for unlimited
    openedAt: null,
    participationClosesAt: null,
    completionDeadline: null,
    editableBy: "creator_before_open" | "admin_founder"
  },
  creatorReward: {
    eligible: false,
    approvedAmount: 0,
    granted: false
  },
  cancellation: {
    cancelledBy: null,
    cancelledAt: null,
    reason: null
  }
}
```

## 9. Security and implementation requirements
- All escrow reservation, balance mutation, approval, payout, refund, and cancellation operations must run in trusted callable/server code, never client-side writes.
- Re-check role, account state, available balance, mission status, capacity, and funding source inside the transaction.
- Use Firestore transactions and deterministic ledger IDs to prevent double reservation, double payout, and double refund.
- Do not trust reward amounts or funding source supplied by the browser after creation; read the authoritative mission document in the backend.
- Audit every Admin/Founder action and every financial transaction.

## 10. Existing implementation status
The current Mission Hub source has mission listing and completion submission/review functionality. The current source does not yet contain the complete mission creation/review workflow, creator-funded escrow, 30–60 minute auto-approval, refund settlement, capacity enforcement, unlimited system-funded duration controls, or Admin/Founder-only cancellation workflow. Those require backend callable functions, scheduled processing, UI, and Firestore Rules changes plus tests. Do not deploy this policy document as if those controls are live.
