const { onCall, HttpsError } = require('firebase-functions/v2/https');
const { onSchedule } = require('firebase-functions/v2/scheduler');
const { initializeApp } = require('firebase-admin/app');
const { getFirestore, FieldValue } = require('firebase-admin/firestore');
const { randomInt } = require('crypto');

initializeApp();
const db = getFirestore();
const REGION = 'asia-southeast1';
const ADMIN_EMAIL = 'sane.htth@gmail.com';
const MODULES = new Set([
  'user_verification', 'story_content', 'image_video', 'mission_event',
  'shop_price', 'transaction', 'risk_exception'
]);

function requireAuth(request) {
  if (!request.auth?.uid) throw new HttpsError('unauthenticated', 'Bạn cần đăng nhập.');
  return request.auth;
}
async function profile(uid) {
  const snap = await db.doc(`memberRequests/${uid}`).get();
  return snap.exists ? snap.data() : {};
}
async function requireAdmin(request) {
  const auth = requireAuth(request);
  const p = await profile(auth.uid);
  const role = String(p.role || p.membership?.role || '').toLowerCase();
  const status = String(p.status || p.membership?.status || '').toLowerCase();
  if (!(String(auth.token.email || '').toLowerCase() === ADMIN_EMAIL && auth.token.email_verified === true) && auth.token.xncAdmin !== true) {
    throw new HttpsError('permission-denied', 'Chỉ Admin/Founder được thao tác.');
  }
  return auth;
}
function cleanString(value, max = 160) {
  return String(value ?? '').trim().slice(0, max);
}

// IDM lock policy: once any canonical/legacy IDM field contains an XNC-prefixed
// value, treat that identity as permanently issued. Never replace it.
function getExistingIdm(data = {}) {
  const values = [data.idm, data.joinCode, data.joincode]
    .map(value => cleanString(value, 64))
    .filter(Boolean);
  return values.find(value => /^XNC/i.test(value)) || values[0] || '';
}
function hasLockedXncIdm(data = {}) {
  return [data.idm, data.joinCode, data.joincode]
    .some(value => /^XNC/i.test(cleanString(value, 64)));
}

// Generate a unique XNC Member ID (IDM) using a Firestore daily counter.
// Format: XNC + YYYYMMDD (Vietnam date) + 8-digit sequence.
function memberIdmDateKey(date = new Date()) {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Ho_Chi_Minh',
    year: 'numeric', month: '2-digit', day: '2-digit'
  }).formatToParts(date);
  const values = Object.fromEntries(parts.map(part => [part.type, part.value]));
  return `${values.year}${values.month}${values.day}`;
}
function formatMemberIdm(dateKey, sequence) {
  return `XNC${dateKey}${String(sequence).padStart(8, '0')}`;
}


const FOUR_HOURS_MS = 4 * 60 * 60 * 1000;
const INITIAL_BEHAVIOR_PROFILE = {
  initialized: true,
  version: '1.0',
  traits: { competitiveness: 0, creativity: 0, perfectionism: 0, playfulness: 0, selfImprovement: 0, sociability: 0 },
  metrics: { fi: 0, pi: 0, piStar: 0 },
  eventCount: 0
};

// Canonical XNC metric keys are lowercase. Migrate legacy uppercase aliases once,
// prefer an already-present lowercase value, and omit uppercase duplicates.
function normalizeMetricObject(source = {}) {
  const input = source && typeof source === 'object' && !Array.isArray(source) ? source : {};
  const output = { ...input };
  const aliases = [['fi', 'FI'], ['pi', 'PI'], ['piStar', 'PIStar']];
  for (const [canonical, legacy] of aliases) {
    if (input[canonical] === undefined || input[canonical] === null) {
      if (input[legacy] !== undefined && input[legacy] !== null) output[canonical] = input[legacy];
      else output[canonical] = 0;
    }
    delete output[legacy];
  }
  return output;
}

function effectiveAccountState(data = {}, nowMs = Date.now()) {
  const state = String(data.accountStatus || 'active').toLowerCase();
  if (state === 'suspended') {
    const until = data.suspendedUntil?.toMillis?.() ?? (data.suspendedUntil ? new Date(data.suspendedUntil).getTime() : 0);
    return until > nowMs ? 'suspended' : 'active';
  }
  return ['locked', 'blocked'].includes(state) ? 'locked' : 'active';
}

async function restoreExpiredXncSuspensions() {
  const now = new Date();
  const snap = await db.collection('memberRequests')
    .where('accountStatus', '==', 'suspended')
    .where('suspendedUntil', '<=', now)
    .limit(200).get();
  let restored = 0;
  for (const doc of snap.docs) {
    await db.runTransaction(async tx => {
      const memberRef = db.doc(`memberRequests/${doc.id}`);
      const userRef = db.doc(`users/${doc.id}`);
      const [mSnap, uSnap] = await Promise.all([tx.get(memberRef), tx.get(userRef)]);
      if (!mSnap.exists || effectiveAccountState(mSnap.data()) !== 'active') return;
      const patch = { accountStatus: 'active', suspensionEndedAt: FieldValue.serverTimestamp(), updatedAt: FieldValue.serverTimestamp() };
      tx.set(memberRef, patch, { merge: true });
      if (uSnap.exists && String(uSnap.data().accountStatus || '').toLowerCase() === 'suspended') tx.set(userRef, patch, { merge: true });
      tx.set(db.collection('accountAuditLogs').doc(), { action: 'account_auto_unsuspended', targetUid: doc.id, actorUid: 'system_auto', createdAt: FieldValue.serverTimestamp() });
      restored++;
    });
  }
  return restored;
}

async function autoApproveDueMemberRequests() {
  const cutoff = new Date(Date.now() - FOUR_HOURS_MS);
  const snap = await db.collection('memberJoinRequests').where('status', '==', 'pending').get();
  const dueDocs = snap.docs.filter(doc => {
    const submittedAt = doc.data().submittedAt?.toDate?.();
    return submittedAt && submittedAt.getTime() <= cutoff.getTime();
  }).sort((a, b) => a.data().submittedAt.toMillis() - b.data().submittedAt.toMillis()).slice(0, 200);
  let approved = 0, skipped = 0;
  for (const requestDoc of dueDocs) {
    const uid = requestDoc.id;
    try {
      const outcome = await db.runTransaction(async tx => {
        const queueRef = db.doc(`memberJoinRequests/${uid}`);
        const memberRef = db.doc(`memberRequests/${uid}`);
        const userRef = db.doc(`users/${uid}`);
        const [qSnap, mSnap, uSnap] = await Promise.all([tx.get(queueRef), tx.get(memberRef), tx.get(userRef)]);
        if (!qSnap.exists || String(qSnap.data().status || '').toLowerCase() !== 'pending') return 'not_pending';
        const q = qSnap.data();
        const submitted = q.submittedAt?.toDate?.() || (q.submittedAt ? new Date(q.submittedAt) : null);
        if (!submitted || submitted.getTime() > cutoff.getTime()) return 'not_due';
        const m = mSnap.exists ? mSnap.data() : {};
        const u = uSnap.exists ? uSnap.data() : {};
        if (effectiveAccountState(m) !== 'active' || effectiveAccountState(u) !== 'active') return 'account_restricted';
        if (String(m.status || '').toLowerCase() === 'approved' && String(m.role || '').toLowerCase() !== 'guest') {
          tx.update(queueRef, { status: 'approved', reviewedAt: FieldValue.serverTimestamp(), reviewedBy: 'system_auto', reviewNote: 'Auto-approved after 4 hours; existing approved membership preserved.', updatedAt: FieldValue.serverTimestamp() });
          return 'already_member';
        }
        const old = m;
        let idm = getExistingIdm(old);
        const dateKey = memberIdmDateKey();
        const counterRef = db.doc(`memberIdmCounters/${dateKey}`);
        const counterSnap = idm ? null : await tx.get(counterRef);
        const sequence = idm ? null : Number(counterSnap?.exists ? counterSnap.data().lastSequence || 0 : 0) + 1;
        if (!idm) idm = formatMemberIdm(dateKey, sequence);
        const registryRef = db.doc(`idmRegistry/${idm}`);
        const registrySnap = await tx.get(registryRef);
        if (registrySnap.exists && registrySnap.data().uid !== uid) return 'idm_conflict';
        const now = FieldValue.serverTimestamp();
        const stats = old.stats && typeof old.stats === 'object' ? old.stats : {};
        const behavior = u.behavior && typeof u.behavior === 'object' ? u.behavior : INITIAL_BEHAVIOR_PROFILE;
        const member = {
          ...old, uid, idm, joinCode: idm,
          email: q.email || old.email || u.email || '',
          displayName: q.displayName || old.displayName || u.displayName || q.email || 'Thành viên XNC',
          photoURL: q.photoURL || old.photoURL || u.photoURL || '',
          role: 'member', status: 'approved',
          xp: Number(old.xp ?? stats.xp ?? 0), level: Number(old.level ?? stats.level ?? 1),
          coin: Number(old.coin ?? stats.coin ?? 100),
          contributionPoints: Number(old.contributionPoints ?? stats.contributionPoints ?? 0),
          metrics: normalizeMetricObject(old.metrics),
          traits: { ...INITIAL_BEHAVIOR_PROFILE.traits, ...(old.traits || {}) },
          memberRequest: { ...(old.memberRequest || {}), status: 'approved', submittedAt: q.submittedAt || now, reviewedAt: now, reviewedBy: 'system_auto', reviewNote: 'Tự động duyệt sau 4 giờ.' },
          approvedAt: now, approvedBy: { uid: 'system_auto', email: 'system@xnc' },
          createdAt: old.createdAt || now, updatedAt: now
        };
        // Keep a single canonical balance location; remove legacy duplicate containers.
        if (old.stats && typeof old.stats === 'object') member.stats = FieldValue.delete();
        if (old.adminIndicators && typeof old.adminIndicators === 'object' && Object.prototype.hasOwnProperty.call(old.adminIndicators, 'contributionPoints')) {
          const cleanIndicators = { ...old.adminIndicators };
          delete cleanIndicators.contributionPoints;
          member.adminIndicators = Object.keys(cleanIndicators).length ? cleanIndicators : FieldValue.delete();
        }
        if (!registrySnap.exists) tx.create(registryRef, { idm, uid, status: 'active', source: 'member_auto_approval', issuedAt: now, issuedBy: 'system_auto' });
        if (counterSnap) tx.set(counterRef, { lastSequence: sequence, updatedAt: now }, { merge: true });
        tx.set(memberRef, member, { merge: true });
        tx.set(userRef, { uid, email: q.email || u.email || '', displayName: q.displayName || u.displayName || '', photoURL: q.photoURL || u.photoURL || '', role: 'member', status: 'approved', accountStatus: u.accountStatus || 'active', behavior: { ...INITIAL_BEHAVIOR_PROFILE, ...(u.behavior || {}), traits: { ...INITIAL_BEHAVIOR_PROFILE.traits, ...(u.behavior?.traits || {}) }, metrics: normalizeMetricObject(u.behavior?.metrics) }, updatedAt: now }, { merge: true });
        tx.update(queueRef, { status: 'approved', reviewedAt: now, reviewedBy: 'system_auto', reviewNote: 'Tự động duyệt sau 4 giờ.', updatedAt: now });
        tx.set(db.collection('approvalAudit').doc(), { action: 'member_join_auto_approved', module: 'member_registration', targetUid: uid, actorUid: 'system_auto', note: 'Approved after 4-hour pending window.', createdAt: now });
        return 'approved';
      });
      if (outcome === 'approved') approved++; else skipped++;
    } catch (error) {
      skipped++;
      await db.collection('accountAuditLogs').add({ action: 'member_auto_approval_error', targetUid: uid, error: String(error.message || error), createdAt: FieldValue.serverTimestamp() });
    }
  }
  return { approved, skipped };
}

exports.autoApproveMemberRequests = onSchedule({ schedule: 'every 5 minutes', timeZone: 'Asia/Ho_Chi_Minh', region: REGION, timeoutSeconds: 540, memory: '512MiB' }, async () => {
  const restoredSuspensions = await restoreExpiredXncSuspensions();
  const result = await autoApproveDueMemberRequests();
  console.log('XNC scheduled account lifecycle:', { restoredSuspensions, ...result });
});

// Audit approved member profiles and report missing IDM/template fields.
function getMemberTemplateDefaults(roleValue = 'member', statusValue = 'pending') {
  const role = String(roleValue || 'member').toLowerCase();
  const status = String(statusValue || 'pending').toLowerCase();
  const stage = role === 'guest' ? 'guest' : status === 'approved' ? 'member_approved' : status === 'rejected' ? 'member_rejected' : 'member_pending';
  return {
    permissions: { wall_post: true, submit_content: false, publish_content: false, approve_member: false, view_reports: false, import_export: false, shop_transactions: false, view_creator: ['contributor','creator','ceo','admin','founder'].includes(role) },
    metrics: { fi: 0, pi: 0, piStar: 0 },
    traits: { competitiveness: 0, creativity: 0, perfectionism: 0, playfulness: 0, selfImprovement: 0, sociability: 0 },
    times: { CS: 0, GV: 0, TTF: 0 },
    lifecycle: { stage, approvalMode: 'auto_after_4h', autoApproveAfterHours: 4, idmImmutable: true }
  };
}
function isMissingMemberValue(value) {
  return value === undefined || value === null || value === '';
}
function getMissingMemberFields(data = {}) {
  const missing = [];
  // IDM and approval provenance are intentionally not repaired by profile sync.
  // bio is optional user-authored content and may remain an empty string.
  const defaults = getMemberTemplateDefaults(data.role || 'member', data.status || 'pending');
  for (const [group, values] of Object.entries(defaults)) {
    const current = data[group] && typeof data[group] === 'object' ? data[group] : {};
    for (const key of Object.keys(values)) if (isMissingMemberValue(current[key])) missing.push(`${group}.${key}`);
  }
  for (const key of ['uid', 'email', 'displayName', 'nickname', 'photoURL', 'provider', 'role', 'status', 'accountStatus']) {
    if (isMissingMemberValue(data[key])) missing.push(key);
  }
  for (const key of ['xp', 'level', 'coin', 'contributionPoints']) {
    if (isMissingMemberValue(data[key])) missing.push(key);
  }
  return missing;
}
exports.checkApprovedMembers = onCall({ region: REGION }, async request => {
  await requireAdmin(request);
  const snap = await db.collection('memberRequests').where('status', '==', 'approved').limit(500).get();
  const members = snap.docs.map(doc => {
    const data = doc.data();
    const missingFields = getMissingMemberFields(data);
    return {
      uid: doc.id,
      displayName: data.displayName || data.nickname || data.name || 'Chưa có tên',
      email: data.email || '',
      idm: data.idm || data.joinCode || data.joincode || '',
      missingFields
    };
  }).filter(member => member.missingFields.length);
  return { totalApproved: snap.size, needsUpdate: members.length, members };
});


// IDM-only audit: an existing idm/joinCode/joincode is treated as already issued.
// Field-level account audit: only report missing fields for the requested Firebase Auth UIDs.
function collectMissingObjectFields(current, defaults, prefix) {
  const missing = [];
  const source = current && typeof current === 'object' ? current : {};
  for (const [key, value] of Object.entries(defaults || {})) {
    const path = prefix ? `${prefix}.${key}` : key;
    const present = Object.prototype.hasOwnProperty.call(source, key) && source[key] !== undefined && source[key] !== null && source[key] !== '';
    if (value && typeof value === 'object' && !Array.isArray(value)) {
      missing.push(...collectMissingObjectFields(source[key], value, path));
    } else if (!present) missing.push(path);
  }
  return missing;
}
exports.auditSelectedXncAccountProfiles = onCall({ region: REGION, timeoutSeconds: 120 }, async request => {
  await requireXncAccountAdmin(request);
  const uids = [...new Set((Array.isArray(request.data?.uids) ? request.data.uids : []).map(v => cleanString(v, 128)).filter(Boolean))];
  if (!uids.length || uids.length > 200) throw new HttpsError('invalid-argument', 'Chọn từ 1 đến 200 tài khoản để kiểm tra.');
  const results = [];
  for (const uid of uids) {
    const user = await getAuth().getUser(uid).catch(() => null);
    if (!user) { results.push({ uid, missingDocument: true, missingFields: ['authUser'] }); continue; }
    const [memberSnap, userSnap] = await Promise.all([db.doc(`memberRequests/${uid}`).get(), db.doc(`users/${uid}`).get()]);
    const member = memberSnap.exists ? memberSnap.data() : null;
    const profile = userSnap.exists ? userSnap.data() : null;
    const memberMissing = member ? getMissingMemberFields(member).filter(field => field !== 'idm' && !field.startsWith('approvedBy.')) : ['memberRequests document'];
    const behaviorMissing = profile ? collectMissingObjectFields(profile.behavior, INITIAL_BEHAVIOR_PROFILE, 'behavior') : ['users document'];
    const userMissing = profile ? ['uid','email','displayName','photoURL','provider'].filter(k => isMissingMemberValue(profile[k])) : [];
    const accountStatus = String(member?.accountStatus || profile?.accountStatus || 'active').toLowerCase();
    const blocked = ['locked','blocked'].includes(accountStatus) || (accountStatus === 'suspended' && (() => { const t = member?.suspendedUntil?.toMillis?.() ?? (member?.suspendedUntil ? new Date(member.suspendedUntil).getTime() : 0); return t > Date.now(); })());
    const missingFields = [...memberMissing.map(x => `memberRequests.${x}`), ...userMissing.map(x => `users.${x}`), ...behaviorMissing.map(x => `users.${x}`)];
    results.push({ uid, displayName: user.displayName || member?.displayName || profile?.displayName || user.email || uid, email: user.email || '', role: member?.role || profile?.role || 'guest', status: member?.status || profile?.status || 'none', memberExists: memberSnap.exists, userExists: userSnap.exists, blocked, missingFields });
  }
  return { totalChecked: results.length, needsUpdate: results.filter(x => x.missingFields.length && !x.blocked && x.memberExists).length, results };
});

// Repair only the explicitly selected UIDs and only absent fields. Never touches IDM or existing values.
exports.repairSelectedXncAccountProfiles = onCall({ region: REGION, timeoutSeconds: 240 }, async request => {
  const actor = await requireXncAccountAdmin(request);
  const uids = [...new Set((Array.isArray(request.data?.uids) ? request.data.uids : []).map(v => cleanString(v, 128)).filter(Boolean))];
  if (!uids.length || uids.length > 200) throw new HttpsError('invalid-argument', 'Chọn từ 1 đến 200 tài khoản để cập nhật.');
  const results = [];
  for (const uid of uids) {
    const authUser = await getAuth().getUser(uid).catch(() => null);
    if (!authUser) { results.push({ uid, state: 'skipped', reason: 'auth_user_missing' }); continue; }
    const memberRef = db.doc(`memberRequests/${uid}`);
    const userRef = db.doc(`users/${uid}`);
    const outcome = await db.runTransaction(async tx => {
      const [memberSnap, userSnap] = await Promise.all([tx.get(memberRef), tx.get(userRef)]);
      if (!memberSnap.exists) return { state: 'skipped', reason: 'member_document_missing_use_initialize_button' };
      const member = memberSnap.data();
      const userData = userSnap.exists ? userSnap.data() : {};
      const accountStatus = String(member.accountStatus || userData.accountStatus || 'active').toLowerCase();
      if (['locked','blocked'].includes(accountStatus)) return { state: 'skipped', reason: 'account_locked' };
      if (accountStatus === 'suspended') {
        const until = member.suspendedUntil?.toMillis?.() ?? (member.suspendedUntil ? new Date(member.suspendedUntil).getTime() : 0);
        if (until > Date.now()) return { state: 'skipped', reason: 'account_suspended' };
      }
      const defaults = getMemberTemplateDefaults(member.role || 'member', member.status || 'pending');
      const memberPatch = {};
      for (const [group, values] of Object.entries(defaults)) {
        const current = member[group] && typeof member[group] === 'object' ? member[group] : {};
        const nested = {};
        for (const [key, fallback] of Object.entries(values)) {
          if (!isMissingMemberValue(current[key])) continue;
          nested[key] = fallback;
        }
        if (Object.keys(nested).length) memberPatch[group] = { ...current, ...nested };
      }
      const identityDefaults = {
        uid,
        email: authUser.email || '',
        displayName: authUser.displayName || authUser.email || 'Thành viên XNC',
        nickname: authUser.displayName || authUser.email || 'Thành viên XNC',
        photoURL: authUser.photoURL || '',
        provider: 'google',
        role: member.role || 'member',
        status: member.status || 'pending',
        accountStatus: member.accountStatus || userData.accountStatus || 'active'
      };
      for (const [key, fallback] of Object.entries(identityDefaults)) {
        if (isMissingMemberValue(member[key])) memberPatch[key] = fallback;
      }
      // Migrate legacy nested balances only when the canonical top-level value is absent.
      const oldStats = member.stats && typeof member.stats === 'object' ? member.stats : {};
      const balanceDefaults = { xp: 0, level: 1, coin: 100, contributionPoints: 0 };
      for (const [key, fallback] of Object.entries(balanceDefaults)) {
        if (isMissingMemberValue(member[key])) memberPatch[key] = !isMissingMemberValue(oldStats[key]) ? oldStats[key] : fallback;
      }
      // Remove deprecated duplicate balances only after canonical top-level values are preserved.
      if (member.stats && typeof member.stats === 'object') memberPatch.stats = FieldValue.delete();
      if (member.adminIndicators && typeof member.adminIndicators === 'object' && Object.prototype.hasOwnProperty.call(member.adminIndicators, 'contributionPoints')) {
        const cleanIndicators = { ...member.adminIndicators };
        delete cleanIndicators.contributionPoints;
        memberPatch.adminIndicators = Object.keys(cleanIndicators).length ? cleanIndicators : FieldValue.delete();
      }
      const behavior = userData.behavior && typeof userData.behavior === 'object' ? userData.behavior : {};
      const behaviorPatch = {};
      for (const [key, value] of Object.entries(INITIAL_BEHAVIOR_PROFILE)) {
        if (key === 'traits' || key === 'metrics') {
          const current = behavior[key] && typeof behavior[key] === 'object' ? behavior[key] : {};
          const nested = {};
          for (const [field, fallback] of Object.entries(value)) if (isMissingMemberValue(current[field])) nested[field] = fallback;
          if (Object.keys(nested).length) behaviorPatch[key] = { ...current, ...nested };
        } else if (isMissingMemberValue(behavior[key])) behaviorPatch[key] = value;
      }
      const userPatch = {};
      for (const [key, value] of Object.entries({ uid, email: authUser.email || '', displayName: authUser.displayName || authUser.email || '', photoURL: authUser.photoURL || '', provider: 'google' })) if (isMissingMemberValue(userData[key])) userPatch[key] = value;
      if (Object.keys(behaviorPatch).length) userPatch.behavior = { ...behavior, ...behaviorPatch };
      const changed = Object.keys(memberPatch).length || Object.keys(userPatch).length;
      if (Object.keys(memberPatch).length) { memberPatch.updatedAt = FieldValue.serverTimestamp(); tx.set(memberRef, memberPatch, { merge: true }); }
      if (Object.keys(userPatch).length) { if (!userSnap.exists) userPatch.createdAt = FieldValue.serverTimestamp(); userPatch.updatedAt = FieldValue.serverTimestamp(); tx.set(userRef, userPatch, { merge: true }); }
      return { state: changed ? 'updated_missing_fields_only' : 'already_complete', memberFields: Object.keys(memberPatch), userFields: Object.keys(userPatch) };
    });
    results.push({ uid, ...outcome });
  }
  await db.collection('accountAuditLogs').add({ action: 'repair_selected_account_missing_fields', actorUid: actor.uid, actorEmail: actor.token.email || '', selectedUids: uids, results, createdAt: FieldValue.serverTimestamp() });
  return { success: true, selected: uids.length, updated: results.filter(x => x.state === 'updated_missing_fields_only').length, results };
});

exports.checkApprovedMembersMissingIdm = onCall({ region: REGION }, async request => {
  await requireAdmin(request);
  const snap = await db.collection('memberRequests').where('status', '==', 'approved').limit(500).get();
  const members = snap.docs.filter(doc => {
    const data = doc.data();
    return !getExistingIdm(data);
  }).map(doc => {
    const data = doc.data();
    return {
      uid: doc.id,
      displayName: data.displayName || data.nickname || data.name || 'Chưa có tên',
      email: data.email || '',
      role: data.role || 'member',
      status: data.status || 'approved'
    };
  });
  return { totalApproved: snap.size, missingIdm: members.length, members };
});

// Backfill ONLY the IDM field for approved profiles that have no IDM at all.
// Existing IDM values (including legacy joinCode/joincode) are never overwritten.
exports.backfillMissingMemberIdm = onCall({ region: REGION, timeoutSeconds: 540, memory: '512MiB' }, async request => {
  const auth = await requireAdmin(request);
  const snap = await db.collection('memberRequests').where('status', '==', 'approved').limit(500).get();
  let created = 0;
  let skipped = 0;
  const results = [];
  for (const doc of snap.docs) {
    try {
      const outcome = await db.runTransaction(async tx => {
        const profileRef = db.doc(`memberRequests/${doc.id}`);
        const currentSnap = await tx.get(profileRef);
        if (!currentSnap.exists) return { state: 'skipped', reason: 'profile_missing' };
        const current = currentSnap.data();
        if (String(current.status || '').toLowerCase() !== 'approved') return { state: 'skipped', reason: 'not_approved' };

        const existingIdm = getExistingIdm(current);
        if (hasLockedXncIdm(current)) return { state: 'skipped', reason: 'xnc_idm_locked', idm: existingIdm };
        if (existingIdm) return { state: 'skipped', reason: 'already_has_idm', idm: existingIdm };

        const dateKey = memberIdmDateKey();
        const counterRef = db.doc(`memberIdmCounters/${dateKey}`);
        const counterSnap = await tx.get(counterRef);
        let sequence = Number(counterSnap.exists ? counterSnap.data().lastSequence || 0 : 0);
        let candidate = '';
        let registryRef = null;
        let registrySnap = null;

        // Registry check protects newly issued IDs; the shared counter remains
        // compatible with the existing approval-time IDM generator.
        for (let attempt = 0; attempt < 20; attempt++) {
          sequence += 1;
          if (!Number.isSafeInteger(sequence) || sequence < 1) {
            throw new HttpsError('failed-precondition', 'Bộ đếm IDM không hợp lệ.');
          }
          candidate = formatMemberIdm(dateKey, sequence);
          registryRef = db.doc(`idmRegistry/${candidate}`);
          registrySnap = await tx.get(registryRef);
          if (!registrySnap.exists) break;
          candidate = '';
        }
        if (!candidate || !registryRef) {
          throw new HttpsError('resource-exhausted', 'Không tìm được mã IDM khả dụng. Cần kiểm tra registry.');
        }

        const now = FieldValue.serverTimestamp();
        tx.set(counterRef, { lastSequence: sequence, updatedAt: now }, { merge: true });
        tx.create(registryRef, {
          idm: candidate,
          uid: doc.id,
          status: 'active',
          source: 'admin_backfill',
          issuedAt: now,
          issuedBy: auth.uid
        });
        tx.update(profileRef, { idm: candidate });
        return { state: 'created', idm: candidate };
      });

      if (outcome.state === 'created') created++;
      else skipped++;
      results.push({ uid: doc.id, ok: true, ...outcome });
    } catch (error) {
      skipped++;
      results.push({ uid: doc.id, ok: false, error: String(error?.message || error) });
    }
  }
  return { ok: true, totalApproved: snap.size, created, skipped, results, createdBy: auth.uid };
});

exports.backfillApprovedMembers = onCall({ region: REGION, timeoutSeconds: 540, memory: '512MiB' }, async request => {
  const auth = await requireAdmin(request);
  const snap = await db.collection('memberRequests').where('status', '==', 'approved').limit(500).get();
  let updated = 0;
  let skipped = 0;
  const results = [];
  for (const doc of snap.docs) {
    const ref = doc.ref;
    try {
      const changed = await db.runTransaction(async tx => {
        const currentSnap = await tx.get(ref);
        if (!currentSnap.exists) return false;
        const old = currentSnap.data();
        if (String(old.status || '').toLowerCase() !== 'approved') return false;
        const patch = {};
        const now = FieldValue.serverTimestamp();
        const idm = getExistingIdm(old);
        // XNC-prefixed IDM is locked; this routine must never generate a replacement.
        if (hasLockedXncIdm(old)) {
          // Continue filling unrelated missing profile fields, but do not touch IDM aliases.
        } else if (!idm) {
          const dateKey = memberIdmDateKey();
          const counterRef = db.doc(`memberIdmCounters/${dateKey}`);
          const counterSnap = await tx.get(counterRef);
          const sequence = Number(counterSnap.exists ? counterSnap.data().lastSequence || 0 : 0) + 1;
          if (!Number.isSafeInteger(sequence) || sequence < 1) throw new HttpsError('failed-precondition', 'Bộ đếm IDM không hợp lệ.');
          const newIdm = formatMemberIdm(dateKey, sequence);
          tx.set(counterRef, { lastSequence: sequence, updatedAt: now }, { merge: true });
          patch.idm = newIdm;
          patch.joinCode = newIdm;
        } else {
          if (isMissingMemberValue(old.idm)) patch.idm = idm;
          if (isMissingMemberValue(old.joinCode)) patch.joinCode = idm;
        }

        const displayName = old.displayName || old.nickname || old.name || old.email || 'Thành viên XNC';
        const topDefaults = {
          uid: doc.id, email: old.email || '', displayName, nickname: old.nickname || displayName,
          photoURL: old.photoURL || old.avatar || '', bio: old.bio || '',
          provider: old.provider || 'google', role: old.role || 'member', status: 'approved'
        };
        for (const [key, value] of Object.entries(topDefaults)) if (isMissingMemberValue(old[key])) patch[key] = value;
        if (isMissingMemberValue(old.approvedBy?.uid)) patch['approvedBy.uid'] = old.approvedBy?.uid || old.approvedByUid || 'system-backfill';
        if (isMissingMemberValue(old.approvedBy?.email)) patch['approvedBy.email'] = old.approvedBy?.email || old.approvedByEmail || '';

        const numDefaults = {
          xp: Number.isFinite(Number(old.xp ?? old.stats?.xp)) ? Number(old.xp ?? old.stats?.xp ?? 0) : 0,
          level: Number.isFinite(Number(old.level ?? old.stats?.level)) && Number(old.level ?? old.stats?.level) > 0 ? Number(old.level ?? old.stats?.level) : 1,
          coin: Number.isFinite(Number(old.coin ?? old.stats?.coin)) && Number(old.coin ?? old.stats?.coin) >= 0 ? Number(old.coin ?? old.stats?.coin) : 100,
          contributionPoints: Number.isFinite(Number(old.contributionPoints ?? old.cp ?? old.stats?.contributionPoints ?? old.stats?.cp)) && Number(old.contributionPoints ?? old.cp ?? old.stats?.contributionPoints ?? old.stats?.cp) >= 0 ? Number(old.contributionPoints ?? old.cp ?? old.stats?.contributionPoints ?? old.stats?.cp) : 0
        };
        for (const [key, value] of Object.entries(numDefaults)) if (isMissingMemberValue(old[key])) patch[key] = value;

        for (const [group, defaults] of Object.entries(getMemberTemplateDefaults(old.role))) {
          const current = old[group] && typeof old[group] === 'object' ? old[group] : {};
          for (const [key, value] of Object.entries(defaults)) if (isMissingMemberValue(current[key])) patch[`${group}.${key}`] = value;
        }
        if (old.stats && typeof old.stats === 'object') patch.stats = FieldValue.delete();
        if (!old.approvedAt) patch.approvedAt = now;
        if (!old.createdAt) patch.createdAt = now;
        patch.updatedAt = now;
        if (Object.keys(patch).length) tx.update(ref, patch);
        return Object.keys(patch).length > 0;
      });
      if (changed) updated++; else skipped++;
      results.push({ uid: doc.id, ok: true, updated: changed });
    } catch (error) {
      skipped++;
      results.push({ uid: doc.id, ok: false, error: String(error?.message || error) });
    }
  }
  return { ok: true, totalApproved: snap.size, updated, skipped, results, updatedBy: auth.uid };
});
function hasPath(obj, path) {
  return path.split('.').reduce((v, key) => v == null ? undefined : v[key], obj) !== undefined;
}
function autoDecision(policy, payload, riskFlags) {
  if (!policy?.enabled || !policy?.autoApprove) return false;
  if (riskFlags.length) return false;
  const required = Array.isArray(policy.requiredFields) ? policy.requiredFields : [];
  if (!required.length) return false; // Không tự duyệt khi policy chưa có điều kiện cụ thể.
  return required.every(path => hasPath(payload, path));
}

exports.saveApprovalPolicy = onCall({ region: REGION }, async request => {
  const auth = await requireAdmin(request);
  const moduleKey = cleanString(request.data?.module, 60);
  if (!MODULES.has(moduleKey)) throw new HttpsError('invalid-argument', 'Module không hợp lệ.');
  const data = request.data?.policy || {};
  const requiredFields = Array.isArray(data.requiredFields)
    ? [...new Set(data.requiredFields.map(v => cleanString(v, 100)).filter(Boolean))].slice(0, 20)
    : [];
  const policy = {
    module: moduleKey,
    enabled: data.enabled === true,
    autoApprove: data.autoApprove === true && requiredFields.length > 0,
    requiredFields,
    note: cleanString(data.note, 500),
    updatedBy: auth.uid,
    updatedAt: FieldValue.serverTimestamp(),
    version: Number.isInteger(data.version) ? data.version + 1 : 1
  };
  await db.doc(`approvalPolicies/${moduleKey}`).set(policy, { merge: true });
  await db.collection('approvalAudit').add({
    action: 'policy_updated', module: moduleKey, actorUid: auth.uid,
    policyVersion: policy.version, createdAt: FieldValue.serverTimestamp()
  });
  return { ok: true, policy: { ...policy, updatedAt: null } };
});

exports.submitApprovalRequest = onCall({ region: REGION }, async request => {
  const auth = requireAuth(request);
  const moduleKey = cleanString(request.data?.module, 60);
  if (!MODULES.has(moduleKey)) throw new HttpsError('invalid-argument', 'Module không hợp lệ.');
  const payload = request.data?.payload;
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
    throw new HttpsError('invalid-argument', 'Payload phải là object.');
  }
  const riskFlags = Array.isArray(request.data?.riskFlags)
    ? request.data.riskFlags.map(v => cleanString(v, 100)).filter(Boolean).slice(0, 20)
    : [];
  const policySnap = await db.doc(`approvalPolicies/${moduleKey}`).get();
  const policy = policySnap.exists ? policySnap.data() : null;
  const automatic = autoDecision(policy, payload, riskFlags);
  const status = automatic ? 'auto_approved' : 'pending_review';
  const ref = await db.collection('approvalRequests').add({
    module: moduleKey,
    requesterUid: auth.uid,
    requesterEmail: auth.token.email || null,
    payload,
    riskFlags,
    status,
    decision: automatic ? 'approved' : 'manual_review',
    decisionReason: automatic ? 'Đủ điều kiện theo chính sách đang bật.' : (riskFlags.length ? 'Có cờ rủi ro; cần người duyệt.' : 'Chính sách chưa bật hoặc chưa đủ điều kiện tự duyệt.'),
    policyVersion: policy?.version || 0,
    createdAt: FieldValue.serverTimestamp(),
    decidedAt: automatic ? FieldValue.serverTimestamp() : null,
    decidedBy: automatic ? 'system' : null
  });
  await db.collection('approvalAudit').add({
    action: automatic ? 'auto_approved' : 'submitted', requestId: ref.id,
    module: moduleKey, actorUid: auth.uid, createdAt: FieldValue.serverTimestamp()
  });
  return { ok: true, requestId: ref.id, status };
});

exports.reviewApprovalRequest = onCall({ region: REGION }, async request => {
  const auth = await requireAdmin(request);
  const requestId = cleanString(request.data?.requestId, 150);
  const decision = cleanString(request.data?.decision, 30);
  const note = cleanString(request.data?.note, 500);
  if (!requestId || !['approved', 'rejected', 'needs_changes'].includes(decision)) {
    throw new HttpsError('invalid-argument', 'Yêu cầu hoặc quyết định không hợp lệ.');
  }
  const ref = db.doc(`approvalRequests/${requestId}`);
  await db.runTransaction(async tx => {
    const snap = await tx.get(ref);
    if (!snap.exists) throw new HttpsError('not-found', 'Không tìm thấy yêu cầu.');
    const item = snap.data();
    if (item.status !== 'pending_review') throw new HttpsError('failed-precondition', 'Yêu cầu này đã được xử lý.');
    if (item.requesterUid === auth.uid) throw new HttpsError('permission-denied', 'Không thể tự duyệt yêu cầu của chính mình.');
    tx.update(ref, {
      status: decision,
      decision,
      decisionReason: note,
      decidedBy: auth.uid,
      decidedAt: FieldValue.serverTimestamp()
    });
    const auditRef = db.collection('approvalAudit').doc();
    tx.set(auditRef, { action: decision, requestId, module: item.module, actorUid: auth.uid, note, createdAt: FieldValue.serverTimestamp() });
  });
  return { ok: true };
});



// ============================================================
// XNC MEMBER REGISTRATION STATUS — read-only callable for the homepage.
// Google sign-in alone never creates a memberRequests profile.
exports.checkMemberStatus = onCall({ region: REGION, cors: ["https://xom1000chuyen.netlify.app", "https://xomnc.netlify.app"] }, async request => {
  const auth = requireAuth(request);
  const uid = auth.uid;
  const [profileSnap, queueSnap] = await Promise.all([
    db.doc(`memberRequests/${uid}`).get(),
    db.doc(`memberJoinRequests/${uid}`).get()
  ]);

  const member = profileSnap.exists ? profileSnap.data() : {};
  const queue = queueSnap.exists ? queueSnap.data() : {};
  const role = String(member.role || member.membership?.role || '').toLowerCase();
  const status = String(member.status || member.membership?.status || '').toLowerCase();

  if (profileSnap.exists && status === 'approved' && role && role !== 'guest') {
    return {
      state: 'member',
      member: {
        idm: member.idm || member.joinCode || member.joincode || '',
        displayName: member.displayName || member.nickname || auth.token.name || 'Thành viên XNC',
        role,
        level: Number(member.level ?? member.stats?.level ?? 1),
        rank: member.rank || member.rankName || ''
      }
    };
  }

  const queueStatus = String(queue.status || '').toLowerCase();
  if (queueStatus === 'pending') {
    return { state: 'pending', submittedAt: queue.submittedAt?.toDate?.()?.toISOString?.() || null };
  }
  if (queueStatus === 'rejected') {
    return {
      state: 'rejected',
      reviewNote: cleanString(queue.reviewNote || '', 500),
      reviewedAt: queue.reviewedAt?.toDate?.()?.toISOString?.() || null
    };
  }

  return { state: 'not_registered' };
});

// ============================================================
// XNC MEMBER REGISTRATION — separate pending queue; member profile is created only after approval.
exports.submitMemberRequest = onCall({ region: REGION }, async request => {
  const auth = requireAuth(request);
  if (request.data?.youtubeSubscribedConfirmed !== true) {
    throw new HttpsError('failed-precondition', 'Bạn cần xác nhận đã đăng ký theo dõi kênh YouTube.');
  }
  const uid = auth.uid;
  const profileRef = db.doc(`memberRequests/${uid}`);
  const queueRef = db.doc(`memberJoinRequests/${uid}`);
  await db.runTransaction(async tx => {
    const [profileSnap, queueSnap] = await Promise.all([tx.get(profileRef), tx.get(queueRef)]);
    const profileData = profileSnap.exists ? profileSnap.data() : {};
    const role = String(profileData.role || '').toLowerCase();
    const status = String(profileData.status || '').toLowerCase();
    if (status === 'approved' && role !== 'guest') {
      throw new HttpsError('already-exists', 'Tài khoản của bạn đã là thành viên.');
    }
    if (queueSnap.exists && String(queueSnap.data().status || '').toLowerCase() === 'pending') {
      throw new HttpsError('already-exists', 'Yêu cầu của bạn đang chờ Admin duyệt.');
    }
    tx.set(queueRef, {
      uid,
      email: auth.token.email || null,
      displayName: auth.token.name || null,
      photoURL: auth.token.picture || null,
      youtubeSubscribedConfirmed: true,
      status: 'pending',
      submittedAt: FieldValue.serverTimestamp(),
      updatedAt: FieldValue.serverTimestamp()
    }, { merge: true });
  });
  return { ok: true, status: 'pending', message: 'Đã gửi yêu cầu. Vui lòng chờ Admin duyệt.' };
});

exports.getPendingMemberJoinRequests = onCall({ region: REGION }, async request => {
  await requireAdmin(request);
  const snap = await db.collection('memberJoinRequests').where('status', '==', 'pending').limit(100).get();
  const requests = snap.docs.map(doc => { const d = doc.data(); return { id: doc.id, uid: d.uid || doc.id, email: d.email || null, displayName: d.displayName || null, status: d.status || 'pending', submittedAt: d.submittedAt?.toDate?.()?.toISOString?.() || null }; });
  requests.sort((a, b) => String(b.submittedAt || '').localeCompare(String(a.submittedAt || '')));
  return { requests };
});

exports.reviewMemberJoinRequest = onCall({ region: REGION }, async request => {
  const auth = await requireAdmin(request);
  const uid = cleanString(request.data?.uid, 128);
  const decision = cleanString(request.data?.decision, 20).toLowerCase();
  const note = cleanString(request.data?.note, 500);
  if (!uid || !['approve', 'reject'].includes(decision)) {
    throw new HttpsError('invalid-argument', 'UID hoặc quyết định không hợp lệ.');
  }
  if (uid === auth.uid) throw new HttpsError('permission-denied', 'Không thể tự duyệt yêu cầu của chính mình.');

  const queueRef = db.doc(`memberJoinRequests/${uid}`);
  const profileRef = db.doc(`memberRequests/${uid}`);

  await db.runTransaction(async tx => {
    const userRef = db.doc(`users/${uid}`);
    const [queueSnap, profileSnap, userSnap] = await Promise.all([tx.get(queueRef), tx.get(profileRef), tx.get(userRef)]);
    if (!queueSnap.exists) throw new HttpsError('not-found', 'Không tìm thấy yêu cầu đăng ký.');
    const item = queueSnap.data();
    if (String(item.status || '').toLowerCase() !== 'pending') {
      throw new HttpsError('failed-precondition', 'Chỉ hồ sơ pending mới được duyệt.');
    }
    const accountState = effectiveAccountState(profileSnap.exists ? profileSnap.data() : {}) !== 'active'
      ? effectiveAccountState(profileSnap.data())
      : effectiveAccountState(userSnap.exists ? userSnap.data() : {});
    if (accountState !== 'active' && !['admin', 'founder'].includes(String((await profile(auth.uid)).role || '').toLowerCase())) {
      throw new HttpsError('permission-denied', 'Tài khoản đang khóa/tạm khóa; chỉ Admin hoặc Founder mới được xử lý duyệt.');
    }

    if (decision === 'approve') {
      const old = profileSnap.exists ? profileSnap.data() : {};
      const oldStats = old.stats && typeof old.stats === 'object' ? old.stats : {};
      const oldPermissions = old.permissions && typeof old.permissions === 'object' ? old.permissions : {};
      const oldMetrics = old.metrics && typeof old.metrics === 'object' ? old.metrics : {};
      const oldTraits = old.traits && typeof old.traits === 'object' ? old.traits : {};
      const oldTimes = old.times && typeof old.times === 'object' ? old.times : {};

      // Keep and lock any existing XNC-prefixed IDM. Migrate legacy joinCode/joincode into canonical `idm`.
      let idm = getExistingIdm(old);
      let counterRef = null;
      let counterSnap = null;
      let nextSequence = null;
      if (!idm) {
        const dateKey = memberIdmDateKey();
        counterRef = db.doc(`memberIdmCounters/${dateKey}`);
        counterSnap = await tx.get(counterRef);
        nextSequence = Number(counterSnap.exists ? counterSnap.data().lastSequence || 0 : 0) + 1;
        if (!Number.isSafeInteger(nextSequence) || nextSequence < 1) {
          throw new HttpsError('failed-precondition', 'Không thể tạo số thứ tự IDM hợp lệ.');
        }
        idm = formatMemberIdm(dateKey, nextSequence);
      }

      const idmRegistryRef = db.doc(`idmRegistry/${idm}`);
      const idmRegistrySnap = await tx.get(idmRegistryRef);
      if (idmRegistrySnap.exists && idmRegistrySnap.data().uid !== uid) {
        throw new HttpsError('already-exists', 'IDM này đã được gắn với tài khoản khác. Cần kiểm tra registry trước khi duyệt.');
      }

      const now = FieldValue.serverTimestamp();
      const xp = Number.isSafeInteger(Number(old.xp ?? oldStats.xp)) ? Number(old.xp ?? oldStats.xp) : 0;
      const level = Number.isSafeInteger(Number(old.level ?? oldStats.level)) && Number(old.level ?? oldStats.level) > 0
        ? Number(old.level ?? oldStats.level) : 1;
      const coin = Number.isSafeInteger(Number(old.coin ?? oldStats.coin)) && Number(old.coin ?? oldStats.coin) >= 0
        ? Number(old.coin ?? oldStats.coin) : 100;
      const contributionPoints = Number.isSafeInteger(Number(old.contributionPoints ?? old.cp ?? oldStats.contributionPoints ?? oldStats.cp))
        && Number(old.contributionPoints ?? old.cp ?? oldStats.contributionPoints ?? oldStats.cp) >= 0
        ? Number(old.contributionPoints ?? old.cp ?? oldStats.contributionPoints ?? oldStats.cp) : 0;

      const memberProfile = {
        ...old,
        uid,
        idm,
        // Keep legacy aliases readable while the UI and older records migrate to `idm`.
        joinCode: idm,
        email: item.email || old.email || auth.token.email || null,
        displayName: item.displayName || old.displayName || item.email || 'Thành viên XNC',
        nickname: old.nickname || item.displayName || item.email || 'Thành viên XNC',
        photoURL: item.photoURL || old.photoURL || old.avatar || '',
        avatar: item.photoURL || old.avatar || old.photoURL || '',
        bio: old.bio || '',
        provider: old.provider || auth.token.firebase?.sign_in_provider || 'google',
        role: 'member',
        status: 'approved',
        permissions: {
          wall_post: true,
          submit_content: false,
          publish_content: false,
          approve_member: false,
          view_reports: false,
          import_export: false,
          shop_transactions: false,
          ...oldPermissions
        },
        // Top-level balances are canonical for existing XNC transaction functions.
        xp,
        level,
        coin,
        contributionPoints,
        metrics: normalizeMetricObject(oldMetrics),
        traits: {
          competitiveness: 0, creativity: 0, perfectionism: 0,
          playfulness: 0, selfImprovement: 0, sociability: 0,
          ...oldTraits
        },
        times: { CS: 0, GV: 0, TTF: 0, ...oldTimes },
        memberRequest: {
          ...(old.memberRequest && typeof old.memberRequest === 'object' ? old.memberRequest : {}),
          status: 'approved',
          youtubeSubscribedConfirmed: true,
          submittedAt: item.submittedAt || FieldValue.serverTimestamp(),
          reviewedAt: now,
          reviewedBy: auth.uid,
          reviewNote: note
        },
        approvedAt: now,
        approvedBy: { uid: auth.uid, email: auth.token.email || '' },
        createdAt: old.createdAt || now,
        updatedAt: now
      };

      // Remove legacy duplicate balance fields from approved profiles.
      if (old.stats && typeof old.stats === 'object') memberProfile.stats = FieldValue.delete();
      if (old.adminIndicators && typeof old.adminIndicators === 'object' && Object.prototype.hasOwnProperty.call(old.adminIndicators, 'contributionPoints')) {
        const cleanIndicators = { ...old.adminIndicators };
        delete cleanIndicators.contributionPoints;
        memberProfile.adminIndicators = Object.keys(cleanIndicators).length ? cleanIndicators : FieldValue.delete();
      }

      if (counterRef) {
        tx.set(counterRef, {
          lastSequence: nextSequence,
          updatedAt: now
        }, { merge: true });
      }
      if (!idmRegistrySnap.exists) {
        tx.create(idmRegistryRef, {
          idm, uid, status: 'active', source: 'member_approval',
          issuedAt: now, issuedBy: auth.uid
        });
      }
      tx.set(profileRef, memberProfile, { merge: true });
      const userData = userSnap.exists ? userSnap.data() : {};
      tx.set(userRef, {
        uid,
        email: item.email || userData.email || auth.token.email || '',
        displayName: item.displayName || userData.displayName || '',
        photoURL: item.photoURL || userData.photoURL || '',
        role: 'member', status: 'approved',
        accountStatus: userData.accountStatus || 'active',
        behavior: { ...INITIAL_BEHAVIOR_PROFILE, ...(userData.behavior || {}), traits: { ...INITIAL_BEHAVIOR_PROFILE.traits, ...(userData.behavior?.traits || {}) }, metrics: { ...INITIAL_BEHAVIOR_PROFILE.metrics, ...(userData.behavior?.metrics || {}) } },
        updatedAt: now
      }, { merge: true });
    }

    tx.update(queueRef, {
      status: decision === 'approve' ? 'approved' : 'rejected',
      reviewedAt: FieldValue.serverTimestamp(),
      reviewedBy: auth.uid,
      reviewNote: note,
      updatedAt: FieldValue.serverTimestamp()
    });
    tx.set(db.collection('approvalAudit').doc(), {
      action: decision === 'approve' ? 'member_join_approved' : 'member_join_rejected',
      module: 'member_registration', targetUid: uid, actorUid: auth.uid,
      note, createdAt: FieldValue.serverTimestamp()
    });
  });

  return {
    ok: true,
    status: decision === 'approve' ? 'approved' : 'rejected',
    message: decision === 'approve' ? 'Đã duyệt và khởi tạo hồ sơ thành viên XNC.' : 'Đã từ chối yêu cầu.'
  };
});

// ============================================================
// XNC MARKETPLACE — PHASE 1
// Shared product catalog, seller proposals, approval and Coin checkout.
// Payment-provider integration and mission redemption are intentionally
// deferred to later phases. Privileged writes use Firebase Admin SDK.
// ============================================================

const SHOP_CATEGORIES = new Set(["coin", "mission", "game", "tool", "api"]);
const SHOP_STATUSES = new Set(["pending", "active", "rejected", "paused"]);

async function requireActiveShopMember(auth) {
  const p = await profile(auth.uid);
  const role = String(p.role || p.membership?.role || "").toLowerCase();
  const status = String(p.status || p.membership?.status || "").toLowerCase();
  if (!["approved", "normal"].includes(status) ||
      !["member", "contributor", "creator", "ceo", "admin", "founder"].includes(role)) {
    throw new HttpsError("permission-denied", "Tài khoản chưa được duyệt làm thành viên XNC.");
  }
  return p;
}

async function requireShopSeller(auth) {
  const p = await profile(auth.uid);
  const role = String(p.role || p.membership?.role || "").toLowerCase();
  const status = String(p.status || p.membership?.status || "").toLowerCase();
  const isPrivileged = auth.token.email === ADMIN_EMAIL ||
    (["ceo", "admin", "founder"].includes(role) && ["approved", "normal"].includes(status));
  const sellerEnabled = p.shopSellerEnabled === true ||
    p.membership?.shopSellerEnabled === true;
  if (!isPrivileged && !(sellerEnabled && ["approved", "normal"].includes(status))) {
    throw new HttpsError("permission-denied", "Tài khoản chưa được cấp quyền bán hàng XNC.");
  }
  return { profile: p, role, isPrivileged };
}

function normalizeRedemptionOptions(input, proposedPrice) {
  const list = Array.isArray(input) ? input.slice(0, 6) : [];
  const out = [];
  for (const item of list) {
    const type = cleanString(item?.type, 24).toLowerCase();
    if (type === "coin") {
      const amount = Number(item.amount ?? proposedPrice);
      if (!Number.isSafeInteger(amount) || amount < 1) {
        throw new HttpsError("invalid-argument", "Giá Coin phải là số nguyên dương.");
      }
      out.push({ type: "coin", currency: "COIN", amount });
    } else if (type === "contribution") {
      const amount = Number(item.amount);
      if (!Number.isSafeInteger(amount) || amount < 1 || amount > 10000000) {
        throw new HttpsError("invalid-argument", "Giá CP phải là số nguyên dương hợp lệ.");
      }
      out.push({ type: "contribution", currency: "CP", amount, enabled: true });
    } else if (type === "mission") {
      // Phase 1 records the intended method only. Redemption is enabled
      // after the Mission completion service is connected in Phase 2.
      const missionId = cleanString(item.missionId, 120);
      const requiredCompletions = Number(item.requiredCompletions || 1);
      if (!missionId || !Number.isInteger(requiredCompletions) || requiredCompletions < 1) {
        throw new HttpsError("invalid-argument", "Cấu hình đổi nhiệm vụ không hợp lệ.");
      }
      out.push({ type: "mission", missionId, requiredCompletions, enabled: false });
    } else if (["voucher", "payment"].includes(type)) {
      // Voucher/payment remain disabled until their secure backend is delivered.
      out.push({ type, enabled: false });
    }
  }
  if (!out.some(x => x.type === "coin")) {
    out.unshift({ type: "coin", currency: "COIN", amount: proposedPrice });
  }
  return out;
}

exports.createShopProposal = onCall({ region: REGION }, async request => {
  const auth = requireAuth(request);
  const { isPrivileged } = await requireShopSeller(auth);
  const data = request.data || {};
  const name = cleanString(data.name, 120);
  const category = cleanString(data.category || "coin", 24).toLowerCase();
  const description = cleanString(data.description, 1200);
  const imageUrl = cleanString(data.imageUrl, 1200);
  const proposedPrice = Number(data.proposedPrice);
  const proposedStock = Number(data.proposedStock);
  if (!name || !SHOP_CATEGORIES.has(category)) {
    throw new HttpsError("invalid-argument", "Tên hoặc gian hàng không hợp lệ.");
  }
  if (!Number.isSafeInteger(proposedPrice) || proposedPrice < 1 ||
      !Number.isSafeInteger(proposedStock) || proposedStock < 0) {
    throw new HttpsError("invalid-argument", "Giá và tồn kho phải là số nguyên hợp lệ.");
  }
  if (imageUrl && !/^https:\/\/\S+$/i.test(imageUrl)) {
    throw new HttpsError("invalid-argument", "Ảnh sản phẩm phải dùng HTTPS URL.");
  }
  const redemptionOptions = normalizeRedemptionOptions(data.redemptionOptions, proposedPrice);
  const ref = await db.collection("shopProductProposals").add({
    name, category, description, imageUrl, proposedPrice, proposedStock,
    redemptionOptions,
    ownerUid: auth.uid,
    ownerEmail: auth.token.email || "",
    sellerType: isPrivileged ? "official" : "community",
    status: "pending",
    createdAt: FieldValue.serverTimestamp(),
    updatedAt: FieldValue.serverTimestamp()
  });
  await db.collection("shopAuditLogs").add({
    action: "proposal_created", proposalId: ref.id, actorUid: auth.uid,
    category, createdAt: FieldValue.serverTimestamp()
  });
  return { ok: true, proposalId: ref.id, message: "Đã gửi đề xuất để Admin duyệt." };
});

exports.reviewShopProposal = onCall({ region: REGION }, async request => {
  const auth = await requireAdmin(request);
  const proposalId = cleanString(request.data?.proposalId, 150);
  const decision = cleanString(request.data?.decision, 24);
  const note = cleanString(request.data?.note, 500);
  if (!proposalId || !["approve", "reject"].includes(decision)) {
    throw new HttpsError("invalid-argument", "Yêu cầu duyệt không hợp lệ.");
  }
  const proposalRef = db.doc(`shopProductProposals/${proposalId}`);
  let createdProductId = null;
  await db.runTransaction(async tx => {
    const snap = await tx.get(proposalRef);
    if (!snap.exists) throw new HttpsError("not-found", "Không tìm thấy đề xuất.");
    const p = snap.data();
    if (p.status !== "pending") throw new HttpsError("failed-precondition", "Đề xuất đã được xử lý.");
    if (p.ownerUid === auth.uid) throw new HttpsError("permission-denied", "Không thể tự duyệt đề xuất của mình.");
    if (decision === "approve") {
      const productRef = db.collection("shopProducts").doc();
      createdProductId = productRef.id;
      tx.set(productRef, {
        name: p.name, category: SHOP_CATEGORIES.has(p.category) ? p.category : "coin",
        description: p.description || "", imageUrl: p.imageUrl || "",
        price: p.proposedPrice, stock: p.proposedStock,
        redemptionOptions: Array.isArray(p.redemptionOptions) ? p.redemptionOptions : [{type:"coin",currency:"COIN",amount:p.proposedPrice}],
        sellerUid: p.ownerUid, sellerEmail: p.ownerEmail || "",
        status: "active", published: true,
        createdAt: FieldValue.serverTimestamp(), updatedAt: FieldValue.serverTimestamp(),
        approvedBy: auth.uid, sourceProposalId: proposalId
      });
      tx.update(proposalRef, {
        status: "approved", reviewedBy: auth.uid, reviewNote: note,
        productId: productRef.id, reviewedAt: FieldValue.serverTimestamp(),
        updatedAt: FieldValue.serverTimestamp()
      });
    } else {
      tx.update(proposalRef, {
        status: "rejected", reviewedBy: auth.uid, reviewNote: note,
        reviewedAt: FieldValue.serverTimestamp(), updatedAt: FieldValue.serverTimestamp()
      });
    }
    const auditRef = db.collection("shopAuditLogs").doc();
    tx.set(auditRef, {
      action: decision === "approve" ? "proposal_approved" : "proposal_rejected",
      proposalId, productId: createdProductId, actorUid: auth.uid,
      createdAt: FieldValue.serverTimestamp()
    });
  });
  return { ok: true, productId: createdProductId, message: decision === "approve" ? "Đã duyệt và mở bán sản phẩm." : "Đã từ chối đề xuất." };
});

exports.purchaseShopProduct = onCall({ region: REGION }, async request => {
  const auth = requireAuth(request);
  await requireActiveShopMember(auth);
  const productId = cleanString(request.data?.productId, 150);
  const quantity = Number(request.data?.quantity || 1);
  const idempotencyKey = cleanString(request.data?.idempotencyKey, 120);
  if (!productId || !Number.isInteger(quantity) || quantity < 1 || quantity > 20) {
    throw new HttpsError("invalid-argument", "Sản phẩm hoặc số lượng không hợp lệ.");
  }
  if (!idempotencyKey || !/^[A-Za-z0-9_-]{12,120}$/.test(idempotencyKey)) {
    throw new HttpsError("invalid-argument", "Thiếu mã giao dịch an toàn. Hãy tải lại trang và thử lại.");
  }
  const pRef = db.doc(`memberRequests/${auth.uid}`);
  const productRef = db.doc(`shopProducts/${productId}`);
  const orderRef = db.collection("shopOrders").doc(idempotencyKey);
  const ledgerRef = db.collection("shopTransactions").doc(`shop_${idempotencyKey}`);
  let result = null;
  await db.runTransaction(async tx => {
    const [profileSnap, productSnap, existingOrder] = await Promise.all([
      tx.get(pRef), tx.get(productRef), tx.get(orderRef)
    ]);
    if (existingOrder.exists) {
      const old = existingOrder.data();
      if (old.buyerUid !== auth.uid) throw new HttpsError("already-exists", "Mã giao dịch đã được sử dụng.");
      result = { orderId: orderRef.id, message: "Đơn hàng này đã được ghi nhận trước đó." };
      return;
    }
    if (!profileSnap.exists) throw new HttpsError("failed-precondition", "Không tìm thấy hồ sơ thành viên.");
    if (!productSnap.exists) throw new HttpsError("not-found", "Không tìm thấy sản phẩm.");
    const profileData = profileSnap.data();
    const product = productSnap.data();
    if (product.status !== "active" || product.published !== true) throw new HttpsError("failed-precondition", "Sản phẩm chưa mở bán.");
    if (product.sellerUid === auth.uid) throw new HttpsError("failed-precondition", "Bạn không thể tự mua sản phẩm của mình.");
    const unitPrice = Number(product.price);
    const stock = Number(product.stock);
    if (!Number.isSafeInteger(unitPrice) || unitPrice < 1 || !Number.isInteger(stock) || stock < quantity) {
      throw new HttpsError("failed-precondition", "Giá hoặc tồn kho không hợp lệ / không đủ hàng.");
    }
    const total = unitPrice * quantity;
    const balance = Number(profileData.coin || 0);
    if (!Number.isSafeInteger(balance) || balance < total) throw new HttpsError("failed-precondition", "Bạn không đủ Coin.");
    tx.update(pRef, { coin: balance - total });
    tx.update(productRef, { stock: stock - quantity, updatedAt: FieldValue.serverTimestamp() });
    tx.set(orderRef, {
      buyerUid: auth.uid, buyerEmail: auth.token.email || "",
      sellerUid: product.sellerUid || null,
      productId, productName: product.name || "Sản phẩm",
      quantity, unitPrice, totalCoin: total,
      paymentMethod: "coin", status: "paid",
      createdAt: FieldValue.serverTimestamp()
    });
    tx.set(ledgerRef, {
      uid: auth.uid, type: "shop_purchase", direction: "debit",
      amount: total, currency: "COIN", productId, orderId: orderRef.id,
      createdAt: FieldValue.serverTimestamp()
    });
    result = { orderId: orderRef.id, totalCoin: total, message: "Mua hàng thành công." };
  });
  return { ok: true, ...result };
});


// ============================================================
// XNC PHASE 3 — MISSION COMPLETION & CONTRIBUTION POINTS
// A member submits evidence; Admin/Founder reviews; rewards are
// granted exactly once inside a Firestore transaction.
// ============================================================
const MISSION_REWARD_LIMITS = { xp: 5000, cp: 5000, coin: 1000000 };
async function requireMissionMember(auth) {
  const p = await profile(auth.uid);
  const role = String(p.role || p.membership?.role || "").toLowerCase();
  const status = String(p.status || p.membership?.status || "").toLowerCase();
  if (!["approved", "normal"].includes(status) ||
      !["member", "contributor", "creator", "ceo", "admin", "founder"].includes(role)) {
    throw new HttpsError("permission-denied", "Tài khoản chưa đủ điều kiện tham gia nhiệm vụ.");
  }
  return p;
}
// Joining a mission reserves one participant slot but does not start the work timer.
exports.joinMission = onCall({ region: REGION }, async request => {
  const auth = requireAuth(request);
  await requireMissionMember(auth);
  const missionId = cleanString(request.data?.missionId, 120);
  if (!missionId || missionId.includes('/')) throw new HttpsError('invalid-argument', 'Mã nhiệm vụ không hợp lệ.');
  const missionRef = db.doc(`missions/${missionId}`);
  const participantRef = db.doc(`missionParticipants/${missionId}_${auth.uid}`);
  let result;
  await db.runTransaction(async tx => {
    const [missionSnap, participantSnap] = await Promise.all([tx.get(missionRef), tx.get(participantRef)]);
    if (!missionSnap.exists) throw new HttpsError('not-found', 'Không tìm thấy nhiệm vụ.');
    if (participantSnap.exists && !['withdrawn','rejected','cancelled'].includes(String(participantSnap.data().status || ''))) {
      result = { alreadyJoined: true, status: participantSnap.data().status };
      return;
    }
    const mission = missionSnap.data();
    if (!['approved','open'].includes(String(mission.status || '').toLowerCase())) throw new HttpsError('failed-precondition', 'Nhiệm vụ hiện không mở để nhận người.');
    const max = mission.participantPolicy?.unlimited ? null : Number(mission.participantPolicy?.maxParticipants ?? 10);
    const joined = Number(mission.participantsJoined || 0);
    if (max !== null && joined >= max) throw new HttpsError('resource-exhausted', 'Nhiệm vụ đã đủ số người nhận.');
    const creatorUid = mission.createdBy?.uid || mission.creatorUid || '';
    if (creatorUid === auth.uid) throw new HttpsError('permission-denied', 'Người tạo không thể tự nhận nhiệm vụ của mình.');
    const profileData = await profile(auth.uid);
    tx.set(participantRef, {
      missionId, missionCode: mission.missionCode || missionId,
      missionTitle: cleanString(mission.title || 'Nhiệm vụ XNC',180),
      uid: auth.uid, email: auth.token.email || '',
      displayName: cleanString(profileData.displayName || profileData.name || auth.token.name || '',120),
      status: 'joined', joinedAt: FieldValue.serverTimestamp(),
      startedAt: null, dueAt: null, updatedAt: FieldValue.serverTimestamp()
    });
    tx.update(missionRef, { participantsJoined: joined + 1, updatedAt: FieldValue.serverTimestamp() });
    result = { alreadyJoined: false, status: 'joined', remainingSlots: max === null ? null : Math.max(0,max-joined-1) };
  });
  return { ok:true, ...result };
});

// Starting is a separate action: it starts the five-day completion window.
exports.startMission = onCall({ region: REGION }, async request => {
  const auth = requireAuth(request);
  await requireMissionMember(auth);
  const missionId = cleanString(request.data?.missionId,120);
  if (!missionId || missionId.includes('/')) throw new HttpsError('invalid-argument','Mã nhiệm vụ không hợp lệ.');
  const participantRef = db.doc(`missionParticipants/${missionId}_${auth.uid}`);
  const missionRef = db.doc(`missions/${missionId}`);
  let dueAt;
  await db.runTransaction(async tx => {
    const [participantSnap,missionSnap] = await Promise.all([tx.get(participantRef),tx.get(missionRef)]);
    if (!participantSnap.exists || !missionSnap.exists) throw new HttpsError('not-found','Không tìm thấy lượt nhận nhiệm vụ.');
    const participant = participantSnap.data();
    if (participant.status !== 'joined') throw new HttpsError('failed-precondition','Nhiệm vụ chưa ở trạng thái có thể bắt đầu.');
    const mission = missionSnap.data();
    if (!['approved','open'].includes(String(mission.status||'').toLowerCase())) throw new HttpsError('failed-precondition','Nhiệm vụ đã đóng hoặc bị hủy.');
    const now = Date.now();
    const durationDays = Number(mission.durationPolicy?.durationDays || mission.durationDays || 5);
    dueAt = new Date(now + durationDays*24*60*60*1000);
    tx.update(participantRef,{status:'in_progress',startedAt:FieldValue.serverTimestamp(),dueAt,updatedAt:FieldValue.serverTimestamp()});
  });
  return {ok:true,status:'in_progress',dueAt:dueAt.toISOString()};
});

exports.submitMissionCompletion = onCall({ region: REGION }, async request => {
  const auth = requireAuth(request);
  await requireMissionMember(auth);
  const missionId = cleanString(request.data?.missionId, 120);
  const evidenceUrl = cleanString(request.data?.evidenceUrl, 1200);
  const note = cleanString(request.data?.note, 1200);
  if (!missionId || missionId.includes("/") || !evidenceUrl ||
      !/^https:\/\/\S+$/i.test(evidenceUrl)) {
    throw new HttpsError("invalid-argument", "Cần mã nhiệm vụ hợp lệ và liên kết minh chứng HTTPS.");
  }
  const missionSnap = await db.doc(`missions/${missionId}`).get();
  if (!missionSnap.exists) throw new HttpsError("not-found", "Không tìm thấy nhiệm vụ.");
  const mission = missionSnap.data();
  if (!["approved", "open"].includes(String(mission.status || "").toLowerCase())) {
    throw new HttpsError("failed-precondition", "Nhiệm vụ hiện không mở để nhận bài nộp.");
  }
  const participantRef = db.doc(`missionParticipants/${missionId}_${auth.uid}`);
  const participantSnap = await participantRef.get();
  if (!participantSnap.exists || participantSnap.data().status !== "in_progress") throw new HttpsError("failed-precondition", "Bạn cần nhận và bắt đầu nhiệm vụ trước khi gửi minh chứng.");
  const participant = participantSnap.data();
  if (participant.dueAt?.toDate && participant.dueAt.toDate().getTime() < Date.now()) throw new HttpsError("deadline-exceeded", "Đã hết thời hạn thực hiện nhiệm vụ.");
  const missionTitle = cleanString(mission.title || mission.name || mission.missionTitle, 180) || "Nhiệm vụ XNC";
  const submissionId = `${missionId}_${auth.uid}`;
  const ref = db.doc(`missionSubmissions/${submissionId}`);
  await db.runTransaction(async tx => {
    const existing = await tx.get(ref);
    if (existing.exists) throw new HttpsError("already-exists", "Bạn đã gửi minh chứng cho nhiệm vụ này.");
    tx.set(ref, { missionId, missionTitle, evidenceUrl, note, uid: auth.uid, email: auth.token.email || "", status: "pending", createdAt: FieldValue.serverTimestamp(), updatedAt: FieldValue.serverTimestamp() });
    tx.update(participantRef,{status:"submitted",submittedAt:FieldValue.serverTimestamp(),updatedAt:FieldValue.serverTimestamp()});
  });
  return { ok: true, submissionId: ref.id, status: "pending" };
});
exports.reviewMissionCompletion = onCall({ region: REGION }, async request => {
  const auth = await requireAdmin(request);
  const submissionId = cleanString(request.data?.submissionId, 150);
  const decision = cleanString(request.data?.decision || request.data?.action, 30);
  const note = cleanString(request.data?.note, 500);
  if (!submissionId || !["approve", "reject"].includes(decision)) {
    throw new HttpsError("invalid-argument", "Quyết định duyệt không hợp lệ.");
  }
  const ref = db.doc(`missionSubmissions/${submissionId}`);
  let reward = null;
  await db.runTransaction(async tx => {
    const snap = await tx.get(ref);
    if (!snap.exists) throw new HttpsError("not-found", "Không tìm thấy bài nộp.");
    const item = snap.data();
    if (item.status !== "pending") throw new HttpsError("failed-precondition", "Bài nộp đã được xử lý.");
    if (item.uid === auth.uid) throw new HttpsError("permission-denied", "Không thể tự duyệt bài của mình.");
    const memberRef = db.doc(`memberRequests/${item.uid}`);
    const memberSnap = await tx.get(memberRef);
    if (!memberSnap.exists) throw new HttpsError("not-found", "Không tìm thấy hồ sơ thành viên.");
    if (decision === "reject") {
      tx.update(ref, { status: "rejected", reviewNote: note, reviewedBy: auth.uid,
        reviewedAt: FieldValue.serverTimestamp(), updatedAt: FieldValue.serverTimestamp() });
      return;
    }
    const rewards = request.data?.rewards || {};
    const xp = Number(rewards.xp || 0), cp = Number(rewards.cp || 0), coin = Number(rewards.coin || 0);
    // Reward values are configured on the mission submission only by trusted admin tools.
    if (![xp, cp, coin].every(Number.isSafeInteger) ||
        xp < 0 || cp < 0 || coin < 0 ||
        xp > MISSION_REWARD_LIMITS.xp || cp > MISSION_REWARD_LIMITS.cp ||
        coin > MISSION_REWARD_LIMITS.coin) {
      throw new HttpsError("failed-precondition", "Mức thưởng chưa được cấu hình hợp lệ. Admin cần cấu hình phần thưởng trước khi duyệt.");
    }
    const m = memberSnap.data();
    const nextXp = Number(m.xp || 0) + xp;
    const nextCp = Number(m.contributionPoints ?? m.cp ?? 0) + cp;
    const nextCoin = Number(m.coin || 0) + coin;
    if (![nextXp, nextCp, nextCoin].every(Number.isSafeInteger)) {
      throw new HttpsError("failed-precondition", "Số dư thành viên không hợp lệ.");
    }
    tx.update(memberRef, { xp: nextXp, contributionPoints: nextCp, coin: nextCoin,
      updatedAt: FieldValue.serverTimestamp() });
    tx.update(ref, { status: "approved", reviewNote: note, reviewedBy: auth.uid,
      rewardsGranted: { xp, cp, coin }, reviewedAt: FieldValue.serverTimestamp(),
      updatedAt: FieldValue.serverTimestamp() });
    const ledgerRef = db.collection("contributionTransactions").doc(`mission_${submissionId}`);
    tx.create(ledgerRef, { uid: item.uid, amount: cp, type: "mission_reward",
      sourceId: submissionId, missionId: item.missionId, createdAt: FieldValue.serverTimestamp() });
    if (xp > 0) tx.create(db.collection("xpTransactions").doc(`mission_${submissionId}`),
      { uid: item.uid, amount: xp, type: "mission_reward", sourceId: submissionId,
        createdAt: FieldValue.serverTimestamp() });
    if (coin > 0) tx.create(db.collection("shopTransactions").doc(`mission_${submissionId}`),
      { uid: item.uid, amount: coin, currency: "COIN", direction: "credit",
        type: "mission_reward", sourceId: submissionId, createdAt: FieldValue.serverTimestamp() });
    reward = { xp, cp, coin };
  });
  return { ok: true, decision, reward };
});

// Admin/Founder mission governance. Creator approval reward is calculated per
// participant reward bundle and granted exactly once in the same transaction.
exports.reviewXncMission = onCall({ region: REGION }, async request => {
  const auth = await requireAdmin(request);
  const missionId = cleanString(request.data?.missionId, 150);
  const decision = cleanString(request.data?.decision, 20);
  const rewardMode = cleanString(request.data?.rewardMode || "none", 20);
  if (!missionId || !["approve", "reject", "cancel", "grant_creator_reward"].includes(decision)) {
    throw new HttpsError("invalid-argument", `Quyết định nhiệm vụ không hợp lệ: ${decision || "trống"}.`);
  }
  if (!["none", "20", "40", "60", "custom"].includes(rewardMode)) {
    throw new HttpsError("invalid-argument", "Tỷ lệ thưởng người tạo không hợp lệ.");
  }
  const customRewards = request.data?.customRewards || {};
  const missionRef = db.doc(`missions/${missionId}`);
  let result;
  await db.runTransaction(async tx => {
    const missionSnap = await tx.get(missionRef);
    if (!missionSnap.exists) throw new HttpsError("not-found", "Không tìm thấy nhiệm vụ.");
    const mission = missionSnap.data();
    if (decision === "cancel") {
      if (["cancelled", "closed", "rejected"].includes(String(mission.status))) {
        throw new HttpsError("failed-precondition", "Nhiệm vụ đã đóng hoặc đã hủy.");
      }
      tx.update(missionRef, { status: "cancelled", cancelledBy: auth.uid,
        cancelledAt: FieldValue.serverTimestamp(), updatedAt: FieldValue.serverTimestamp() });
      result = { status: "cancelled", creatorReward: null };
      return;
    }
    const isRewardBackfill = decision === "grant_creator_reward";
    if (isRewardBackfill) {
      if (mission.status !== "approved" || mission.budget?.source !== "system") {
        throw new HttpsError("failed-precondition", "Chỉ nhiệm vụ hệ thống đã duyệt mới được cấp bù thưởng người tạo.");
      }
    } else if (!["draft", "pending_admin", "pending_auto_review", "pending_review"].includes(String(mission.status))) {
      throw new HttpsError("failed-precondition", "Nhiệm vụ không còn ở trạng thái chờ duyệt.");
    }
    if (String(mission.createdBy?.uid || "") === auth.uid) {
      throw new HttpsError("permission-denied", "Không thể tự duyệt nhiệm vụ do mình tạo.");
    }
    if (decision === "reject") {
      tx.update(missionRef, { status: "rejected", reviewedBy: auth.uid,
        reviewedAt: FieldValue.serverTimestamp(), updatedAt: FieldValue.serverTimestamp() });
      result = { status: "rejected", creatorReward: null };
      return;
    }
    const isSystemFunded = String(mission.budget?.source || "") === "system";
    let creatorReward = { coin: 0, xp: 0 };
    let creatorRewardStatus = "not_applicable";
    if (isSystemFunded) {
      if (mission.creatorRewardStatus === "granted") {
        throw new HttpsError("already-exists", "Thưởng người tạo đã được cấp trước đó.");
      }
      const rows = Array.isArray(mission.rewardsPerParticipant) ? mission.rewardsPerParticipant : [];
      const participantBase = rows.reduce((acc, row) => {
        const type = String(row?.type || "").toLowerCase();
        const amount = Number(row?.amount || 0);
        if (!["coin", "xp"].includes(type) || !Number.isSafeInteger(amount) || amount < 0) {
          throw new HttpsError("failed-precondition", "Cấu hình phần thưởng người tham gia không hợp lệ.");
        }
        acc[type] += amount;
        return acc;
      }, { coin: 0, xp: 0 });
      if (rewardMode === "none") throw new HttpsError("invalid-argument", "Cần chọn mức thưởng người tạo.");
      if (rewardMode === "custom") {
        creatorReward = { coin: Number(customRewards.coin || 0), xp: Number(customRewards.xp || 0) };
      } else {
        const percent = Number(rewardMode);
        creatorReward = { coin: Math.floor(participantBase.coin * percent / 100), xp: Math.floor(participantBase.xp * percent / 100) };
      }
      if (![creatorReward.coin, creatorReward.xp].every(v => Number.isSafeInteger(v) && v >= 0 && v <= 1000000)) {
        throw new HttpsError("invalid-argument", "Giá trị thưởng tùy chỉnh phải là số nguyên không âm trong giới hạn.");
      }
      const creatorUid = cleanString(mission.createdBy?.uid, 128);
      if (!creatorUid) throw new HttpsError("failed-precondition", "Nhiệm vụ thiếu UID người tạo.");
      const creatorRef = db.doc(`memberRequests/${creatorUid}`);
      const creatorSnap = await tx.get(creatorRef);
      if (!creatorSnap.exists) throw new HttpsError("not-found", "Không tìm thấy hồ sơ người tạo.");
      const creator = creatorSnap.data();
      if (effectiveAccountState(creator) !== "active") throw new HttpsError("failed-precondition", "Tài khoản người tạo đang bị khóa hoặc tạm ngưng.");
      const nextCoin = Number(creator.coin || 0) + creatorReward.coin;
      const nextXp = Number(creator.xp || 0) + creatorReward.xp;
      if (![nextCoin, nextXp].every(Number.isSafeInteger)) throw new HttpsError("failed-precondition", "Số dư người tạo không hợp lệ.");
      if (creatorReward.coin > 0 || creatorReward.xp > 0) {
        tx.update(creatorRef, { coin: nextCoin, xp: nextXp, updatedAt: FieldValue.serverTimestamp() });
        if (creatorReward.coin > 0) tx.create(db.collection("shopTransactions").doc(`mission_creator_${missionId}`), {
          uid: creatorUid, amount: creatorReward.coin, currency: "COIN", direction: "credit",
          type: "mission_creator_approval_reward", sourceId: missionId, missionId,
          approvedBy: auth.uid, createdAt: FieldValue.serverTimestamp()
        });
        if (creatorReward.xp > 0) tx.create(db.collection("xpTransactions").doc(`mission_creator_${missionId}`), {
          uid: creatorUid, amount: creatorReward.xp, type: "mission_creator_approval_reward",
          sourceId: missionId, missionId, approvedBy: auth.uid, createdAt: FieldValue.serverTimestamp()
        });
      }
      creatorRewardStatus = "granted";
    }
    tx.update(missionRef, { status: "approved", ...(isRewardBackfill ? { creatorRewardBackfilledBy: auth.uid, creatorRewardBackfilledAt: FieldValue.serverTimestamp() } : { reviewedBy: auth.uid, reviewedAt: FieldValue.serverTimestamp() }),
      updatedAt: FieldValue.serverTimestamp(),
      creatorRewardStatus,
      creatorApprovalReward: { mode: isSystemFunded ? rewardMode : "not_applicable",
        coin: creatorReward.coin, xp: creatorReward.xp, basis: "per_participant_reward",
        grantedAt: FieldValue.serverTimestamp(), grantedTo: isSystemFunded ? mission.createdBy.uid : null }
    });
    result = { status: "approved", creatorReward, creatorRewardStatus, backfilled: isRewardBackfill };
  });
  return { ok: true, ...result };
});

// ============================================================
// XNC PHASE 4 — CONTRIBUTION POINT REDEMPTION
// Products must be active and carry an enabled contribution redemption option.
// ============================================================
exports.redeemShopProductWithCP = onCall({ region: REGION }, async request => {
  const auth = requireAuth(request);
  await requireMissionMember(auth);
  const productId = cleanString(request.data?.productId, 150);
  const idempotencyKey = cleanString(request.data?.idempotencyKey, 120);
  const quantity = Number(request.data?.quantity || 1);
  if (!productId || !/^[A-Za-z0-9_-]{12,120}$/.test(idempotencyKey) ||
      !Number.isInteger(quantity) || quantity < 1 || quantity > 10) {
    throw new HttpsError("invalid-argument", "Thông tin đổi thưởng không hợp lệ.");
  }
  const memberRef = db.doc(`memberRequests/${auth.uid}`);
  const productRef = db.doc(`shopProducts/${productId}`);
  const orderRef = db.collection("shopOrders").doc(`cp_${idempotencyKey}`);
  const ledgerRef = db.collection("contributionTransactions").doc(`redeem_${idempotencyKey}`);
  let result;
  await db.runTransaction(async tx => {
    const [ms, ps, old] = await Promise.all([tx.get(memberRef), tx.get(productRef), tx.get(orderRef)]);
    if (old.exists) {
      if (old.data().buyerUid !== auth.uid) throw new HttpsError("already-exists", "Mã giao dịch đã được sử dụng.");
      result = { orderId: orderRef.id, message: "Yêu cầu đổi thưởng đã được ghi nhận trước đó." };
      return;
    }
    if (!ms.exists || !ps.exists) throw new HttpsError("not-found", "Không tìm thấy thành viên hoặc phần thưởng.");
    const member = ms.data(), product = ps.data();
    if (product.status !== "active" || product.published !== true) throw new HttpsError("failed-precondition", "Phần thưởng chưa được mở.");
    const option = (Array.isArray(product.redemptionOptions) ? product.redemptionOptions : [])
      .find(x => x.type === "contribution" && x.enabled !== false);
    const unit = Number(option?.amount);
    const stock = Number(product.stock || 0);
    if (!Number.isSafeInteger(unit) || unit < 1 || !Number.isInteger(stock) || stock < quantity) {
      throw new HttpsError("failed-precondition", "Phần thưởng chưa cấu hình giá CP hoặc không đủ tồn kho.");
    }
    const total = unit * quantity;
    const balance = Number(member.contributionPoints ?? member.cp ?? 0);
    if (!Number.isSafeInteger(balance) || balance < total) throw new HttpsError("failed-precondition", "Bạn không đủ Điểm Cống Hiến.");
    tx.update(memberRef, { contributionPoints: balance - total, updatedAt: FieldValue.serverTimestamp() });
    tx.update(productRef, { stock: stock - quantity, updatedAt: FieldValue.serverTimestamp() });
    tx.create(orderRef, { buyerUid: auth.uid, sellerUid: product.sellerUid || null,
      productId, productName: product.name || "Phần thưởng", quantity,
      unitPrice: unit, totalContributionPoints: total, paymentMethod: "contribution",
      status: "requested", createdAt: FieldValue.serverTimestamp() });
    tx.create(ledgerRef, { uid: auth.uid, amount: -total, type: "shop_redemption",
      sourceId: orderRef.id, productId, createdAt: FieldValue.serverTimestamp() });
    result = { orderId: orderRef.id, totalContributionPoints: total, message: "Đã gửi yêu cầu đổi thưởng bằng CP." };
  });
  return { ok: true, ...result };
});


// ============================================================
// XNC MEMBER INVENTORY — purchase an Admin-published Tool with CP.
// Tool is read from toolRegistry; no duplicate shopProducts record.
// ============================================================
exports.purchaseRegistryToolWithCP = onCall({ region: REGION }, async request => {
  const auth = requireAuth(request);
  const member = await requireMissionMember(auth);
  const toolId = cleanString(request.data?.toolId, 150);
  const idempotencyKey = cleanString(request.data?.idempotencyKey, 120);
  if (!toolId || !/^[A-Za-z0-9_-]{12,120}$/.test(idempotencyKey)) {
    throw new HttpsError("invalid-argument", "Thông tin mua Tool không hợp lệ.");
  }
  const memberRef = db.doc(`memberRequests/${auth.uid}`);
  const toolRef = db.doc(`toolRegistry/${toolId}`);
  const invRef = db.doc(`memberInventory/${auth.uid}/tools/${toolId}`);
  const orderRef = db.doc(`shopOrders/toolcp_${idempotencyKey}`);
  const ledgerRef = db.doc(`contributionTransactions/toolcp_${idempotencyKey}`);
  let response;
  await db.runTransaction(async tx => {
    const [ms, ts, oldOrder, owned] = await Promise.all([
      tx.get(memberRef), tx.get(toolRef), tx.get(orderRef), tx.get(invRef)
    ]);
    if (oldOrder.exists) {
      if (oldOrder.data().buyerUid !== auth.uid) throw new HttpsError("already-exists", "Mã giao dịch đã được sử dụng.");
      response = { orderId: orderRef.id, alreadyProcessed: true };
      return;
    }
    if (!ms.exists || !ts.exists) throw new HttpsError("not-found", "Không tìm thấy hồ sơ hoặc Tool.");
    const tool = ts.data();
    if (tool.status !== "active" || tool.published !== true || tool.shopEnabled !== true) {
      throw new HttpsError("failed-precondition", "Tool chưa được Admin mở bán.");
    }
    const now = Date.now();
    if (owned.exists) {
      const previous = owned.data();
      const previousExpiry = previous.expiresAt?.toMillis
        ? previous.expiresAt.toMillis()
        : (previous.expiresAt ? new Date(previous.expiresAt).getTime() : null);
      const previousIsActive = previous.durationType === "permanent" ||
        (!previousExpiry || previousExpiry > now) && previous.status === "active";
      if (previousIsActive) throw new HttpsError("already-exists", "Bạn đang sở hữu Tool này.");
    }
    const price = Number(tool.shopCpPrice || 0);
    if (!Number.isSafeInteger(price) || price < 1) throw new HttpsError("failed-precondition", "Tool chưa có giá CP hợp lệ.");
    const balance = Number(ms.data().contributionPoints ?? ms.data().cp ?? 0);
    if (!Number.isSafeInteger(balance) || balance < price) throw new HttpsError("failed-precondition", "Bạn không đủ CP.");
    const durationType = ["permanent", "30d", "90d", "365d", "quota"].includes(tool.shopDurationType)
      ? tool.shopDurationType : "permanent";
    const durationDays = { "30d": 30, "90d": 90, "365d": 365 };
    const expiresAt = durationDays[durationType]
      ? new Date(now + durationDays[durationType] * 24 * 60 * 60 * 1000) : null;
    const quota = Number(tool.shopQuota || 0);
    if (durationType === "quota" && (!Number.isSafeInteger(quota) || quota < 1)) {
      throw new HttpsError("failed-precondition", "Tool đang chọn gói theo lượt nhưng chưa cấu hình số lượt hợp lệ.");
    }
    const purchasedUsers = Array.isArray(tool.purchasedUsers) ? tool.purchasedUsers : [];
    const nextPurchasedUsers = purchasedUsers.filter(x =>
      (typeof x === "string" ? x : x?.uid) !== auth.uid
    );
    nextPurchasedUsers.push({ uid: auth.uid, expiresAt, durationType, purchasedAt: new Date(now) });
    tx.update(memberRef, { contributionPoints: balance - price, updatedAt: FieldValue.serverTimestamp() });
    // Do not modify role-wide access or the Admin-managed allowedUsers list.
    // Purchased access is represented by a UID-specific entitlement.
    tx.update(toolRef, { purchasedUsers: nextPurchasedUsers, updatedAt: FieldValue.serverTimestamp() });
    const inventoryData = { uid: auth.uid, itemId: toolId, itemType: "tool",
      title: tool.title || "XNC Tool", icon: tool.icon || "🧰",
      url: tool.url || tool.path || "", description: tool.description || "",
      acquiredVia: "cp_shop", priceCP: price, status: "active",
      durationType, usageLimit: durationType === "quota" ? quota : null,
      remainingUses: durationType === "quota" ? quota : null,
      acquiredAt: FieldValue.serverTimestamp(), expiresAt,
      transactionId: orderRef.id };
    if (owned.exists) tx.set(invRef, inventoryData);
    else tx.create(invRef, inventoryData);
    tx.create(orderRef, { buyerUid: auth.uid, sellerUid: "xnc_admin",
      productId: toolId, productName: tool.title || "XNC Tool",
      quantity: 1, totalContributionPoints: price, paymentMethod: "contribution",
      itemType: "tool_registry", status: "completed",
      createdAt: FieldValue.serverTimestamp() });
    tx.create(ledgerRef, { uid: auth.uid, amount: -price, type: "tool_purchase",
      sourceId: orderRef.id, toolId, createdAt: FieldValue.serverTimestamp() });
    response = { orderId: orderRef.id, toolId, message: "Đã đổi Tool thành công. Tool đã được thêm vào Tool của tôi." };
  });
  return { ok: true, ...response };
});


// ADMIN READ-ONLY: personnel analytics MVP. Values are read as stored; no scoring formulas are inferred.
exports.getPersonnelAnalytics = onCall({ region: REGION, timeoutSeconds: 120 }, async request => {
  await requireAdmin(request);
  const [memberSnap, eventSnap] = await Promise.all([
    db.collection('memberRequests').where('status', '==', 'approved').limit(500).get(),
    db.collection('memberBehaviorEvents').limit(5000).get()
  ]);
  const eventCounts = new Map();
  const expiredCounts = new Map();
  const eventTypeCounts = {};
  let expiredUnfinished = 0;
  for (const doc of eventSnap.docs) {
    const e = doc.data() || {};
    const uid = cleanString(e.uid, 128);
    if (uid) eventCounts.set(uid, (eventCounts.get(uid) || 0) + 1);
    const type = cleanString(e.eventType || e.type || 'unknown', 80);
    eventTypeCounts[type] = (eventTypeCounts[type] || 0) + 1;
    if (type === 'task_expired_unfinished') {
      expiredUnfinished++;
      if (uid) expiredCounts.set(uid, (expiredCounts.get(uid) || 0) + 1);
    }
  }
  const members = memberSnap.docs.map(doc => {
    const m = doc.data() || {};
    const stats = m.stats || {};
    const metrics = m.metrics || {};
    const times = m.times || {};
    const traits = m.traits || {};
    const n = v => Number.isFinite(Number(v)) ? Number(v) : 0;
    return {
      uid: doc.id, displayName: cleanString(m.displayName || m.nickname || m.name || 'Chưa có tên'),
      email: cleanString(m.email, 254), idm: cleanString(m.idm || m.joinCode || m.joincode, 80),
      role: cleanString(m.role || m.membership?.role || 'member', 40).toLowerCase(),
      xp: n(m.xp ?? stats.xp), level: n(m.level ?? stats.level), coin: n(m.coin ?? stats.coin),
      cp: n(m.contributionPoints ?? m.cp ?? stats.contributionPoints ?? stats.cp),
      piStar: n(metrics.piStar ?? metrics.PIStar ?? m.piStar ?? m.PIStar), pi: n(metrics.pi ?? metrics.PI ?? m.pi ?? m.PI), fi: n(metrics.fi ?? metrics.FI ?? m.fi ?? m.FI),
      TTFI: n(times.TTFI ?? times.TTF ?? m.TTFI), GV: n(times.GV ?? m.GV), CS: n(times.CS ?? m.CS),
      traits: {
        competitiveness: n(traits.competitiveness), creativity: n(traits.creativity),
        perfectionism: n(traits.perfectionism), playfulness: n(traits.playfulness),
        selfImprovement: n(traits.selfImprovement), sociability: n(traits.sociability)
      }, eventCount: eventCounts.get(doc.id) || 0,
      expiredUnfinishedCount: expiredCounts.get(doc.id) || 0
    };
  });
  const totalCp = members.reduce((sum, m) => sum + m.cp, 0);
  return { generatedAt: new Date().toISOString(), memberCount: members.length,
    eventCount: eventSnap.size, totalCp, expiredUnfinishedCount: expiredUnfinished,
    eventTypeCounts, members };
});

// ADMIN READ-ONLY: audience snapshot. Filters are applied in the Admin UI, never mutate member records.
exports.getAudienceSegments = onCall({ region: REGION, timeoutSeconds: 120 }, async request => {
  await requireAdmin(request);
  const [membersSnap, requestsSnap] = await Promise.all([
    db.collection('memberRequests').limit(1000).get(),
    db.collection('memberJoinRequests').limit(500).get()
  ]);
  const byUid = new Map();
  for (const doc of membersSnap.docs) {
    const m = doc.data() || {};
    byUid.set(doc.id, { uid: doc.id, displayName: cleanString(m.displayName || m.nickname || m.name || 'Chưa có tên'),
      email: cleanString(m.email, 254), role: cleanString(m.role || m.membership?.role || 'guest', 40).toLowerCase(),
      rank: cleanString(m.rank || m.membership?.rank, 40), status: cleanString(m.status || m.membership?.status || 'unknown', 40).toLowerCase(),
      idm: cleanString(m.idm || m.joinCode || m.joincode, 80), createdAt: m.createdAt || m.joinedAt || null,
      campaignTags: Array.isArray(m.campaignTags) ? m.campaignTags : [],
      audienceCampaignTags: Array.isArray(m.audience?.campaignTags) ? m.audience.campaignTags : [],
      campaignHistory: Array.isArray(m.campaignHistory) ? m.campaignHistory : (m.campaignHistory && typeof m.campaignHistory === 'object' ? Object.values(m.campaignHistory) : []) });
  }
  for (const doc of requestsSnap.docs) {
    const r = doc.data() || {};
    const uid = cleanString(r.uid || r.userId || doc.id, 128);
    if (!uid) continue;
    const old = byUid.get(uid) || { uid, displayName: cleanString(r.displayName || r.name || 'Chưa có tên'),
      email: cleanString(r.email, 254), role: 'guest', rank: '', status: 'unknown', idm: '', createdAt: r.createdAt || null,
      campaignTags: [], audienceCampaignTags: [], campaignHistory: [] };
    const requestStatus = cleanString(r.status || 'pending', 40).toLowerCase();
    if (['pending', 'submitted', 'under_review'].includes(requestStatus)) old.status = 'pending';
    else if (old.status === 'unknown' && ['rejected'].includes(requestStatus)) old.status = 'rejected';
    if (!old.email && r.email) old.email = cleanString(r.email, 254);
    if (old.displayName === 'Chưa có tên' && (r.displayName || r.name)) old.displayName = cleanString(r.displayName || r.name);
    byUid.set(uid, old);
  }
  const rows = [...byUid.values()].map(m => {
    const role = m.role;
    const rank = m.rank.toLowerCase();
    let group = 'guest';
    if (['admin', 'founder'].includes(role)) group = 'admin';
    else if (role === 'creator' || rank === 'creator') group = 'creator';
    else if (role === 'contributor' || rank === 'contributor') group = 'contributor';
    else if (['member', 'ceo'].includes(role)) group = 'member';
    const raw = m.status;
    let status = ['approved', 'normal', 'active'].includes(raw) ? 'active'
      : raw === 'pending' ? 'pending' : raw === 'rejected' ? 'rejected'
      : ['inactive', 'disabled', 'blocked'].includes(raw) ? 'inactive' : 'unknown';
    return { ...m, group, status, campaignTags: [...new Set([...(m.campaignTags || []), ...(m.audienceCampaignTags || []), ...(m.campaignHistory || []).map(x => typeof x === 'string' ? x : x?.tag || x?.campaignId).filter(Boolean)])] };
  });
  return { generatedAt: new Date().toISOString(), total: rows.length, rows };
});


// ============================================================
// XNC DAILY ATTENDANCE — 7-DAY REWARD CYCLE
// Admin configures each day's XP / Coin / CP reward.
// All check-in writes and reward ledgers are idempotent.
// Vietnam calendar (Asia/Ho_Chi_Minh) is authoritative.
// ============================================================
const ATTENDANCE_SETTINGS_DOC = db.doc('systemSettings/attendance');
const ATTENDANCE_TIME_ZONE = 'Asia/Ho_Chi_Minh';
const ATTENDANCE_REWARD_LIMITS = { xp: 5000, coin: 1000000, cp: 5000 };

function vietnamDateKey(date = new Date()) {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: ATTENDANCE_TIME_ZONE,
    year: 'numeric', month: '2-digit', day: '2-digit'
  }).formatToParts(date);
  const values = Object.fromEntries(parts.map(part => [part.type, part.value]));
  return `${values.year}-${values.month}-${values.day}`;
}

function dateKeyUtcOrdinal(key) {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(key || ''));
  if (!match) return NaN;
  return Math.floor(Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3])) / 86400000);
}

function attendanceDayFor(lastDateKey, todayKey, previousDay) {
  if (!lastDateKey) return 1;
  const gap = dateKeyUtcOrdinal(todayKey) - dateKeyUtcOrdinal(lastDateKey);
  if (gap === 1) return previousDay >= 1 && previousDay < 7 ? previousDay + 1 : 1;
  if (gap === 0) return previousDay;
  return 1;
}

function normalizeAttendanceRewards(input) {
  if (!Array.isArray(input) || input.length !== 7) {
    throw new HttpsError('invalid-argument', 'Cần cấu hình phần thưởng cho đủ 7 ngày.');
  }
  return input.map((item, index) => {
    // Backward compatibility: the previous schema was { xp, coin, cp }.
    const mode = item?.mode === 'random' ? 'random' : 'manual';
    const amount = (value, key) => {
      const n = Number(value ?? 0);
      if (!Number.isSafeInteger(n) || n < 0 || n > ATTENDANCE_REWARD_LIMITS[key]) {
        throw new HttpsError('invalid-argument', `Giá trị ${key.toUpperCase()} ngày ${index + 1} không hợp lệ.`);
      }
      return n;
    };
    const cleanGift = gift => {
      if (!gift || (!cleanString(gift.id, 100) && !cleanString(gift.name, 120))) return null;
      const id = cleanString(gift.id, 100);
      const name = cleanString(gift.name, 120);
      if (!name) throw new HttpsError('invalid-argument', `Quà ngày ${index + 1} cần có tên.`);
      return { id: id || `attendance-gift-${index + 1}`, name };
    };
    if (mode === 'manual') {
      const reward = {
        xp: amount(item?.xp, 'xp'),
        coin: amount(item?.coin, 'coin'),
        cp: amount(item?.cp, 'cp'),
        gift: cleanGift(item?.gift)
      };
      if (!(reward.xp || reward.coin || reward.cp || reward.gift)) {
        throw new HttpsError('invalid-argument', `Ngày ${index + 1} cần ít nhất một phần thưởng.`);
      }
      return { mode, ...reward };
    }
    const random = item?.random || {};
    const ranges = {};
    for (const key of ['xp', 'coin', 'cp']) {
      const min = amount(random?.[key]?.min, key);
      const max = amount(random?.[key]?.max, key);
      if (max < min) throw new HttpsError('invalid-argument', `Khoảng ${key.toUpperCase()} ngày ${index + 1} không hợp lệ.`);
      if (max > 0) ranges[key] = { min, max };
    }
    const giftPool = Array.isArray(random.giftPool) ? random.giftPool.map(cleanGift).filter(Boolean).slice(0, 30) : [];
    if (!Object.keys(ranges).length && !giftPool.length) {
      throw new HttpsError('invalid-argument', `Ngày ${index + 1} ở chế độ ngẫu nhiên cần ít nhất một khoảng điểm hoặc quà.`);
    }
    return { mode, random: { ...ranges, giftPool } };
  });
}

function resolveAttendanceReward(dayConfig) {
  if (!dayConfig || dayConfig.mode !== 'random') {
    return {
      xp: Number(dayConfig?.xp || 0), coin: Number(dayConfig?.coin || 0),
      cp: Number(dayConfig?.cp || 0), gift: dayConfig?.gift || null, mode: 'manual'
    };
  }
  const random = dayConfig.random || {};
  const choices = [];
  for (const key of ['xp', 'coin', 'cp']) if (random[key] && Number(random[key].max) > 0) choices.push({ type: key });
  (random.giftPool || []).forEach(gift => choices.push({ type: 'gift', gift }));
  if (!choices.length) throw new HttpsError('failed-precondition', 'Ngày điểm danh chưa có phần thưởng ngẫu nhiên hợp lệ.');
  const choice = choices[randomInt(choices.length)];
  const reward = { xp: 0, coin: 0, cp: 0, gift: null, mode: 'random' };
  if (choice.type === 'gift') reward.gift = choice.gift;
  else {
    const range = random[choice.type];
    reward[choice.type] = range.min === range.max ? range.min : randomInt(range.min, range.max + 1);
  }
  return reward;
}

function attendanceSettingsPayload(data = {}) {
  let rewards;
  try {
    rewards = Array.isArray(data.rewards) && data.rewards.length === 7
      ? normalizeAttendanceRewards(data.rewards)
      : Array.from({ length: 7 }, () => ({ mode: 'manual', xp: 0, coin: 0, cp: 0, gift: null }));
  } catch (_) {
    rewards = Array.from({ length: 7 }, () => ({ mode: 'manual', xp: 0, coin: 0, cp: 0, gift: null }));
  }
  return {
    enabled: data.enabled === true,
    cycleLength: 7,
    rewards,
    updatedAt: data.updatedAt?.toDate?.()?.toISOString?.() || null,
    updatedBy: data.updatedBy || null
  };
}

// Admin: read current 7-day attendance reward configuration.
exports.getAttendanceSettings = onCall({ region: REGION }, async request => {
  await requireAdmin(request);
  const snap = await ATTENDANCE_SETTINGS_DOC.get();
  return {
    configured: snap.exists && snap.data()?.enabled === true &&
      Array.isArray(snap.data()?.rewards) && snap.data().rewards.length === 7,
    settings: attendanceSettingsPayload(snap.exists ? snap.data() : {})
  };
});

// Admin: save the reward schedule. No member balances are changed here.
exports.saveAttendanceSettings = onCall({ region: REGION }, async request => {
  const auth = await requireAdmin(request);
  const rewards = normalizeAttendanceRewards(request.data?.rewards);
  const enabled = request.data?.enabled === true;
  await ATTENDANCE_SETTINGS_DOC.set({
    enabled,
    cycleLength: 7,
    rewards,
    updatedBy: auth.uid,
    updatedAt: FieldValue.serverTimestamp()
  }, { merge: true });
  await db.collection('approvalAudit').add({
    action: 'attendance_settings_updated',
    actorUid: auth.uid,
    enabled,
    rewards,
    createdAt: FieldValue.serverTimestamp()
  });
  return { ok: true, settings: { enabled, cycleLength: 7, rewards } };
});

// Member: get own attendance state and today's reward preview.
exports.getMyAttendanceStatus = onCall({ region: REGION }, async request => {
  const auth = requireAuth(request);
  await requireMissionMember(auth);
  const todayKey = vietnamDateKey();
  const [memberSnap, settingsSnap] = await Promise.all([
    db.doc(`memberRequests/${auth.uid}`).get(),
    ATTENDANCE_SETTINGS_DOC.get()
  ]);
  if (!memberSnap.exists) throw new HttpsError('not-found', 'Không tìm thấy hồ sơ thành viên.');
  const settings = attendanceSettingsPayload(settingsSnap.exists ? settingsSnap.data() : {});
  const member = memberSnap.data() || {};
  const lastDateKey = cleanString(member.attendance?.lastDateKey, 10);
  const lastDay = Number(member.attendance?.lastDay || 0);
  const alreadyCheckedIn = lastDateKey === todayKey;
  const nextDay = alreadyCheckedIn ? lastDay : attendanceDayFor(lastDateKey, todayKey, lastDay);
  return {
    today: todayKey,
    enabled: settings.enabled,
    configured: settings.rewards.some(x => x.mode === 'random' ? (Object.keys(x.random || {}).length > 0) : (x.xp > 0 || x.coin > 0 || x.cp > 0 || !!x.gift)),
    alreadyCheckedIn,
    cycleDay: alreadyCheckedIn ? lastDay : nextDay,
    currentStreak: alreadyCheckedIn ? lastDay : (lastDateKey && dateKeyUtcOrdinal(todayKey) - dateKeyUtcOrdinal(lastDateKey) === 1 ? lastDay : 0),
    reward: (() => { const d = settings.rewards[Math.max(0, Math.min(6, (alreadyCheckedIn ? lastDay : nextDay) - 1))] || {}; return d.mode === 'random' ? { xp: 0, coin: 0, cp: 0, mode: 'random', gift: null } : { xp: d.xp || 0, coin: d.coin || 0, cp: d.cp || 0, gift: d.gift || null, mode: 'manual' }; })(),
    rewardMode: settings.rewards[Math.max(0, Math.min(6, (alreadyCheckedIn ? lastDay : nextDay) - 1))]?.mode || 'manual',
    lastCheckInDate: lastDateKey || null
  };
});

// Member: atomically record one check-in per Vietnam calendar day and grant rewards once.
exports.checkInDaily = onCall({ region: REGION }, async request => {
  const auth = requireAuth(request);
  await requireMissionMember(auth);
  const todayKey = vietnamDateKey();
  const memberRef = db.doc(`memberRequests/${auth.uid}`);
  const recordRef = db.doc(`attendanceRecords/${auth.uid}_${todayKey}`);
  const settingsRef = ATTENDANCE_SETTINGS_DOC;
  let response = null;

  await db.runTransaction(async tx => {
    const [memberSnap, recordSnap, settingsSnap] = await Promise.all([
      tx.get(memberRef), tx.get(recordRef), tx.get(settingsRef)
    ]);
    if (!memberSnap.exists) throw new HttpsError('not-found', 'Không tìm thấy hồ sơ thành viên.');
    if (recordSnap.exists) {
      const old = recordSnap.data();
      response = {
        ok: true, alreadyCheckedIn: true, date: todayKey,
        cycleDay: Number(old.cycleDay || 0),
        reward: old.reward || { xp: 0, coin: 0, cp: 0 },
        message: 'Bạn đã điểm danh hôm nay rồi.'
      };
      return;
    }
    const settings = settingsSnap.exists ? settingsSnap.data() : {};
    if (settings.enabled !== true || !Array.isArray(settings.rewards) || settings.rewards.length !== 7) {
      throw new HttpsError('failed-precondition', 'Điểm danh chưa được Admin bật hoặc chưa cấu hình đủ 7 ngày.');
    }
    const rewards = normalizeAttendanceRewards(settings.rewards);
    const member = memberSnap.data() || {};
    const lastDateKey = cleanString(member.attendance?.lastDateKey, 10);
    const lastDay = Number(member.attendance?.lastDay || 0);
    const cycleDay = attendanceDayFor(lastDateKey, todayKey, lastDay);
    const reward = resolveAttendanceReward(rewards[cycleDay - 1]);
    const xp = Number(member.xp ?? member.stats?.xp ?? 0);
    const coin = Number(member.coin ?? member.stats?.coin ?? 0);
    const cp = Number(member.contributionPoints ?? member.cp ?? member.stats?.contributionPoints ?? member.stats?.cp ?? 0);
    const nextXp = xp + reward.xp;
    const nextCoin = coin + reward.coin;
    const nextCp = cp + reward.cp;
    if (![xp, coin, cp, nextXp, nextCoin, nextCp].every(Number.isSafeInteger) ||
        [xp, coin, cp].some(v => v < 0)) {
      throw new HttpsError('failed-precondition', 'Số dư XP, Coin hoặc CP trong hồ sơ không hợp lệ.');
    }
    const now = FieldValue.serverTimestamp();
    tx.update(memberRef, {
      xp: nextXp,
      coin: nextCoin,
      contributionPoints: nextCp,
      attendance: {
        lastDateKey: todayKey,
        lastDay: cycleDay,
        currentStreak: cycleDay,
        lastCheckInAt: now
      },
      updatedAt: now
    });
    tx.create(recordRef, {
      uid: auth.uid,
      dateKey: todayKey,
      timeZone: ATTENDANCE_TIME_ZONE,
      cycleDay,
      reward,
      status: 'completed',
      createdAt: now
    });
    if (reward.gift) {
      const giftRef = db.doc(`attendanceGiftGrants/${auth.uid}_${todayKey}`);
      tx.create(giftRef, {
        uid: auth.uid, dateKey: todayKey, cycleDay,
        giftId: reward.gift.id, giftName: reward.gift.name,
        source: 'daily_attendance', sourceId: recordRef.id,
        status: 'pending_fulfillment', createdAt: now
      });
    }
    if (reward.xp > 0) tx.create(db.doc(`xpTransactions/attendance_${auth.uid}_${todayKey}`), {
      uid: auth.uid, amount: reward.xp, type: 'daily_attendance',
      sourceId: recordRef.id, createdAt: now
    });
    if (reward.coin > 0) tx.create(db.doc(`shopTransactions/attendance_${auth.uid}_${todayKey}`), {
      uid: auth.uid, amount: reward.coin, currency: 'COIN', direction: 'credit',
      type: 'daily_attendance', sourceId: recordRef.id, createdAt: now
    });
    if (reward.cp > 0) tx.create(db.doc(`contributionTransactions/attendance_${auth.uid}_${todayKey}`), {
      uid: auth.uid, amount: reward.cp, type: 'daily_attendance',
      sourceId: recordRef.id, createdAt: now
    });
    tx.create(db.collection('memberBehaviorEvents').doc(), {
      uid: auth.uid, eventType: 'attendance_checkin',
      dateKey: todayKey, cycleDay, createdAt: now
    });
    response = {
      ok: true, alreadyCheckedIn: false, date: todayKey, cycleDay, reward,
      balances: { xp: nextXp, coin: nextCoin, cp: nextCp },
      message: `Điểm danh ngày ${cycleDay}/7 thành công.`
    };
  });
  return response;
});

// XNC Next — centralized account administration.
// Bootstrap administrator is restricted to the project owner's verified email.
const { getAuth } = require('firebase-admin/auth');
const XNC_BOOTSTRAP_ADMIN_EMAIL = 'sane.htth@gmail.com';
const XNC_ACCOUNT_ROLES = new Set(['guest', 'member', 'contributor', 'creator', 'ceo', 'admin', 'founder']);
const XNC_ACCOUNT_STATUSES = new Set(['none', 'pending', 'approved', 'rejected', 'blocked']);

function accountStatusForRole(role) {
  return role === 'guest' ? 'none' : 'approved';
}

async function requireXncAccountAdmin(request) {
  const auth = requireAuth(request);
  const email = String(auth.token.email || '').toLowerCase();
  if (!(email === XNC_BOOTSTRAP_ADMIN_EMAIL && auth.token.email_verified === true) && auth.token.xncAdmin !== true) {
    throw new HttpsError('permission-denied', 'Chỉ Admin/Founder được quản lý tài khoản.');
  }
  return auth;
}

function normalizeAccountRole(value) {
  const role = String(value || '').trim().toLowerCase();
  if (!XNC_ACCOUNT_ROLES.has(role)) throw new HttpsError('invalid-argument', `Vai trò không hợp lệ: ${role}`);
  return role;
}

exports.listXncAccounts = onCall({ region: REGION, timeoutSeconds: 120 }, async request => {
  await requireXncAccountAdmin(request);
  const authUsers = [];
  let pageToken;
  do {
    const page = await getAuth().listUsers(1000, pageToken);
    authUsers.push(...page.users);
    pageToken = page.pageToken;
  } while (pageToken && authUsers.length < 5000);

  const [memberSnap, usersSnap, legacySnap] = await Promise.all([
    db.collection('memberRequests').get(),
    db.collection('users').get(),
    db.collection('người dùng').get()
  ]);
  const memberMap = new Map(memberSnap.docs.map(d => [d.id, d.data()]));
  const usersMap = new Map(usersSnap.docs.map(d => [d.id, d.data()]));
  const legacyMap = new Map(legacySnap.docs.map(d => [d.id, d.data()]));

  return {
    totalAuthUsers: authUsers.length,
    accounts: authUsers.map(user => {
      const profile = memberMap.get(user.uid) || usersMap.get(user.uid) || legacyMap.get(user.uid) || {};
      const role = String(profile.role || profile.membership?.role || (user.email?.toLowerCase() === XNC_BOOTSTRAP_ADMIN_EMAIL ? 'admin' : 'guest')).toLowerCase();
      const status = String(profile.status || profile.membership?.status || (role === 'guest' ? 'none' : 'approved')).toLowerCase();
      return {
        uid: user.uid,
        email: user.email || '',
        displayName: user.displayName || profile.displayName || profile.name || '',
        photoURL: user.photoURL || profile.photoURL || '',
        disabled: user.disabled,
        creationTime: user.metadata.creationTime || '',
        lastSignInTime: user.metadata.lastSignInTime || '',
        role,
        status,
        hasMemberRequest: memberMap.has(user.uid),
        profileSource: memberMap.has(user.uid) ? 'memberRequests' : usersMap.has(user.uid) ? 'users' : legacyMap.has(user.uid) ? 'người dùng' : 'none'
      };
    }).sort((a, b) => a.email.localeCompare(b.email))
  };
});

exports.initializeXncAccountProfiles = onCall({ region: REGION, timeoutSeconds: 120 }, async request => {
  const actor = await requireXncAccountAdmin(request);
  const entries = Array.isArray(request.data?.accounts) ? request.data.accounts : [];
  if (!entries.length || entries.length > 200) throw new HttpsError('invalid-argument', 'Danh sách khởi tạo phải có từ 1 đến 200 tài khoản.');
  const results = [];
  for (const entry of entries) {
    const uid = cleanString(entry?.uid, 128);
    if (!uid) throw new HttpsError('invalid-argument', 'Thiếu UID tài khoản.');
    const user = await getAuth().getUser(uid).catch(() => null);
    if (!user) throw new HttpsError('not-found', `Không tìm thấy tài khoản UID ${uid}.`);
    let role = normalizeAccountRole(entry.role);
    if (String(user.email || '').toLowerCase() === XNC_BOOTSTRAP_ADMIN_EMAIL) role = 'admin';
    const ref = db.doc(`memberRequests/${uid}`);
    const userRef = db.doc(`users/${uid}`);
    const outcome = await db.runTransaction(async tx => {
      const [profileSnap, userSnap] = await Promise.all([tx.get(ref), tx.get(userRef)]);
      const old = profileSnap.exists ? profileSnap.data() : {};
      const oldStats = old.stats && typeof old.stats === 'object' ? old.stats : {};
      const oldMetrics = old.metrics && typeof old.metrics === 'object' ? old.metrics : {};
      const oldTraits = old.traits && typeof old.traits === 'object' ? old.traits : {};
      const oldTimes = old.times && typeof old.times === 'object' ? old.times : {};
      const defaults = {
        uid,
        email: user.email || '',
        displayName: user.displayName || user.email || 'Thành viên XNC',
        nickname: user.displayName || user.email || 'Thành viên XNC',
        photoURL: user.photoURL || '', bio: '', provider: 'google',
        role, status: role === 'guest' ? 'none' : (old.status || 'pending'), accountStatus: old.accountStatus || 'active',
        suspendedUntil: old.suspendedUntil || null, requestedAt: old.requestedAt || null, submittedAt: old.submittedAt || old.requestedAt || null, approvedAt: old.approvedAt || null,
        approvedBy: { uid: '', email: '' },
        permissions: { wall_post: true, submit_content: false, publish_content: false, approve_member: false, view_reports: false, import_export: false, shop_transactions: false, view_creator: ['contributor','creator','ceo','admin','founder'].includes(role) },
        xp: 0, level: 1, coin: 100, contributionPoints: 0,
            metrics: { fi: 0, pi: 0, piStar: 0 },
        traits: { competitiveness: 0, creativity: 0, perfectionism: 0, playfulness: 0, selfImprovement: 0, sociability: 0 },
        times: { CS: 0, GV: 0, TTF: 0 },
            lifecycle: { stage, approvalMode: 'auto_after_4h', autoApproveAfterHours: 4, idmImmutable: true },
        source: 'xnc_member_template_v2'
      };
      // Existing values always win. Fill only absent fields and nested template members.
      const patch = {};
      const legacyStats = old.stats && typeof old.stats === 'object' ? old.stats : {};
      for (const key of ['xp','level','coin','contributionPoints']) {
        if (old[key] === undefined || old[key] === null || old[key] === '') {
          patch[key] = legacyStats[key] !== undefined && legacyStats[key] !== null ? legacyStats[key] : ({ xp: 0, level: 1, coin: 100, contributionPoints: 0 }[key]);
        }
      }
      if (old.stats && typeof old.stats === 'object') patch.stats = FieldValue.delete();
      if (old.adminIndicators && typeof old.adminIndicators === 'object' && Object.prototype.hasOwnProperty.call(old.adminIndicators, 'contributionPoints')) {
        const cleanIndicators = { ...old.adminIndicators };
        delete cleanIndicators.contributionPoints;
        patch.adminIndicators = Object.keys(cleanIndicators).length ? cleanIndicators : FieldValue.delete();
      }
      for (const [key, value] of Object.entries(defaults)) {
        if (key === 'permissions' || key === 'metrics' || key === 'traits' || key === 'times') {
          const current = old[key] && typeof old[key] === 'object' ? old[key] : {};
          const merged = key === 'metrics' ? normalizeMetricObject(current) : { ...value, ...current };
          if (!profileSnap.exists || !Object.keys(current).length || Object.keys(value).some(k => current[k] === undefined || current[k] === null || current[k] === '')) patch[key] = merged;
        } else if (old[key] === undefined || old[key] === null || old[key] === '') patch[key] = value;
      }
      if (!profileSnap.exists) {
        patch.createdAt = FieldValue.serverTimestamp();
        patch.createdBy = { uid: actor.uid, email: actor.token.email || '' };
        patch.source = 'xnc_admin_initialization';
      }
      patch.updatedAt = FieldValue.serverTimestamp();
      tx.set(ref, patch, { merge: true });
      const existingUser = userSnap.exists ? userSnap.data() : {};
      const behavior = existingUser.behavior && typeof existingUser.behavior === 'object' ? existingUser.behavior : {};
      const behaviorDefaults = INITIAL_BEHAVIOR_PROFILE;
      const userPatch = {
        uid,
        email: existingUser.email || user.email || '',
        displayName: existingUser.displayName || user.displayName || user.email || '',
        photoURL: existingUser.photoURL || user.photoURL || '',
        provider: existingUser.provider || 'google',
        updatedAt: FieldValue.serverTimestamp()
      };
      if (!userSnap.exists) userPatch.createdAt = FieldValue.serverTimestamp();
      userPatch.behavior = { ...behaviorDefaults, ...behavior,
        traits: { ...behaviorDefaults.traits, ...(behavior.traits || {}) },
        metrics: normalizeMetricObject(behavior.metrics),
        initialized: true, initializedAt: behavior.initializedAt || FieldValue.serverTimestamp()
      };
      tx.set(userRef, userPatch, { merge: true });
      return { action: profileSnap.exists ? 'completed_missing_fields' : 'created', role: old.role || role };
    });
    results.push({ uid, email: user.email || '', ...outcome });
  }
  await db.collection('accountAuditLogs').add({
    action: 'initialize_account_profiles', actorUid: actor.uid, actorEmail: actor.token.email || '',
    createdCount: results.filter(x => x.action === 'created').length,
    repairedCount: results.filter(x => x.action === 'completed_missing_fields').length,
    results, createdAt: FieldValue.serverTimestamp()
  });
  return { success: true, created: results.filter(x => x.action === 'created').length,
    repaired: results.filter(x => x.action === 'completed_missing_fields').length, results };
});

exports.updateXncAccountRole = onCall({ region: REGION }, async request => {
  const actor = await requireXncAccountAdmin(request);
  const uid = cleanString(request.data?.uid, 128);
  if (!uid) throw new HttpsError('invalid-argument', 'Thiếu UID tài khoản.');
  const user = await getAuth().getUser(uid).catch(() => null);
  if (!user) throw new HttpsError('not-found', 'Không tìm thấy tài khoản Authentication.');
  const role = normalizeAccountRole(request.data?.role);
  if (String(user.email || '').toLowerCase() === XNC_BOOTSTRAP_ADMIN_EMAIL && role !== 'admin') {
    throw new HttpsError('failed-precondition', 'Không thể hạ quyền tài khoản Admin gốc.');
  }
  if (uid === actor.uid && !['admin', 'founder'].includes(role)) {
    throw new HttpsError('failed-precondition', 'Không thể tự hạ quyền quản trị của chính mình.');
  }
  const status = String(request.data?.status || accountStatusForRole(role)).toLowerCase();
  if (!XNC_ACCOUNT_STATUSES.has(status)) throw new HttpsError('invalid-argument', 'Trạng thái tài khoản không hợp lệ.');
  await db.collection('memberRequests').doc(uid).set({
    uid, email: user.email || '', displayName: user.displayName || '', photoURL: user.photoURL || '',
    role, status, updatedAt: FieldValue.serverTimestamp(),
    updatedBy: { uid: actor.uid, email: actor.token.email || '' }
  }, { merge: true });
  const existingUser = await getAuth().getUser(uid);
  const existingClaims = existingUser.customClaims || {};
  await getAuth().setCustomUserClaims(uid, {
    ...existingClaims,
    xncRole: role,
    xncAdmin: ['admin', 'founder'].includes(role) && status === 'approved'
  });
  await db.collection('accountAuditLogs').add({
    action: 'update_account_role', targetUid: uid, targetEmail: user.email || '', role, status,
    actorUid: actor.uid, actorEmail: actor.token.email || '', createdAt: FieldValue.serverTimestamp()
  });
  return { success: true, uid, email: user.email || '', role, status };
});


// ============================================================
// XNC SHARED CORE — FRIENDS MVP
// All relationship mutations are server-authoritative. Search returns
// minimal public fields only; friendship edges are symmetric subdocuments.
// ============================================================
async function requireActiveSocialMember(request) {
  const auth = requireAuth(request);
  const p = await profile(auth.uid);
  const role = String(p.role || p.membership?.role || '').toLowerCase();
  const status = String(p.status || p.membership?.status || '').toLowerCase();
  if (!['approved', 'normal'].includes(status) ||
      !['member', 'contributor', 'creator', 'ceo', 'admin', 'founder'].includes(role)) {
    throw new HttpsError('permission-denied', 'Friends chỉ dành cho tài khoản thành viên đang hoạt động.');
  }
  return { auth, profile: p };
}


// ============================================================
// XNC PRIVATE CHAT MVP — server-authoritative message creation.
// Only active members who are already mutual friends can exchange
// text messages. Message reads are governed by Firestore Rules.
// ============================================================
exports.xncChat = onCall({ region: REGION, maxInstances: 10 }, async request => {
  const { auth } = await requireActiveSocialMember(request);
  const uid = auth.uid;
  const action = cleanString(request.data?.action, 24);
  if (!['send', 'markRead'].includes(action)) throw new HttpsError('invalid-argument', 'Thao tác Chat không được hỗ trợ.');
  const targetUid = cleanString(request.data?.targetUid, 128);
  const body = cleanString(request.data?.text, 2000);
  if (!targetUid || targetUid === uid) throw new HttpsError('invalid-argument', 'Người nhận không hợp lệ.');
  if (action === 'send') {
    if (!body || !body.trim()) throw new HttpsError('invalid-argument', 'Tin nhắn không được để trống.');
    if (body.length > 2000) throw new HttpsError('invalid-argument', 'Tin nhắn tối đa 2.000 ký tự.');
  }

  const targetProfile = await profile(targetUid);
  const targetRole = String(targetProfile.role || targetProfile.membership?.role || '').toLowerCase();
  const targetStatus = String(targetProfile.status || targetProfile.membership?.status || '').toLowerCase();
  if (!['approved', 'normal'].includes(targetStatus) ||
      !['member', 'contributor', 'creator', 'ceo', 'admin', 'founder'].includes(targetRole)) {
    throw new HttpsError('not-found', 'Không tìm thấy thành viên đang hoạt động.');
  }

  const [a, b, blockedA, blockedB] = await Promise.all([
    db.doc(`friendships/${uid}/contacts/${targetUid}`).get(),
    db.doc(`friendships/${targetUid}/contacts/${uid}`).get(),
    db.doc(`userBlocks/${uid}/users/${targetUid}`).get(),
    db.doc(`userBlocks/${targetUid}/users/${uid}`).get()
  ]);
  if (!a.exists || !b.exists) throw new HttpsError('permission-denied', 'Chỉ bạn bè đã kết nối hai chiều mới có thể nhắn tin.');
  if (blockedA.exists || blockedB.exists) throw new HttpsError('permission-denied', 'Không thể nhắn tin với tài khoản này.');

  const participantUids = [uid, targetUid].sort();
  const conversationId = participantUids.map(v => v.replace(/[^a-zA-Z0-9_-]/g, '_')).join('__');
  const conversationRef = db.doc(`conversations/${conversationId}`);
  if (action === 'markRead') {
    await db.runTransaction(async tx => {
      const snap = await tx.get(conversationRef);
      if (!snap.exists) return;
      const data = snap.data();
      if (!Array.isArray(data.participantUids) || !participantUids.every(v => data.participantUids.includes(v))) {
        throw new HttpsError('permission-denied', 'Cuộc hội thoại không hợp lệ.');
      }
      tx.set(conversationRef, {
        unreadCounts: { ...(data.unreadCounts || {}), [uid]: 0 },
        lastReadAtByUid: { ...(data.lastReadAtByUid || {}), [uid]: FieldValue.serverTimestamp() },
        updatedAt: FieldValue.serverTimestamp()
      }, { merge: true });
    });
    return { success: true, conversationId, read: true };
  }
  const messageRef = conversationRef.collection('messages').doc();
  const now = Date.now();

  await db.runTransaction(async tx => {
    const conversationSnap = await tx.get(conversationRef);
    if (conversationSnap.exists) {
      const old = conversationSnap.data();
      if (!Array.isArray(old.participantUids) ||
          old.participantUids.length !== 2 ||
          !participantUids.every(v => old.participantUids.includes(v))) {
        throw new HttpsError('permission-denied', 'Cuộc hội thoại không hợp lệ.');
      }
      const lastSentAt = Number(old.lastSentAtMs || 0);
      if (now - lastSentAt < 700) throw new HttpsError('resource-exhausted', 'Bạn gửi quá nhanh. Hãy chờ một chút.');
      tx.update(conversationRef, {
        lastMessage: body,
        lastSenderUid: uid,
        lastSentAtMs: now,
        unreadCounts: {
          ...(old.unreadCounts || {}),
          [uid]: Number(old.unreadCounts?.[uid] || 0),
          [targetUid]: Number(old.unreadCounts?.[targetUid] || 0) + 1
        },
        updatedAt: FieldValue.serverTimestamp()
      });
    } else {
      tx.set(conversationRef, {
        participantUids,
        createdAt: FieldValue.serverTimestamp(),
        updatedAt: FieldValue.serverTimestamp(),
        lastMessage: body,
        lastSenderUid: uid,
        lastSentAtMs: now,
        unreadCounts: { [uid]: 0, [targetUid]: 1 }
      });
    }
    tx.set(messageRef, {
      senderUid: uid,
      recipientUid: targetUid,
      text: body,
      createdAt: FieldValue.serverTimestamp()
    });
  });
  return { success: true, conversationId, messageId: messageRef.id };
});

exports.xncFriends = onCall({ region: REGION, maxInstances: 10 }, async request => {
  const { auth } = await requireActiveSocialMember(request);
  const action = cleanString(request.data?.action, 32);
  const uid = auth.uid;

  if (action === 'list') {
    const [incomingSnap, outgoingSnap, friendsSnap] = await Promise.all([
      db.collection('friendRequests').where('recipientUid', '==', uid).limit(100).get(),
      db.collection('friendRequests').where('senderUid', '==', uid).limit(100).get(),
      db.collection(`friendships/${uid}/contacts`).limit(100).get()
    ]);
    const publicProfile = async otherUid => {
      const p = await profile(otherUid);
      return { uid: otherUid, displayName: cleanString(p.displayName || p.name || p.fullName || p.profile?.displayName, 100) || 'Thành viên XNC', idm: cleanString(p.idm || p.joinCode || p.joincode, 64) };
    };
    const incoming = await Promise.all(incomingSnap.docs.filter(d => d.data().status === 'pending').map(async d => ({ requestId: d.id, ...(await publicProfile(d.data().senderUid)) })));
    const outgoing = await Promise.all(outgoingSnap.docs.filter(d => d.data().status === 'pending').map(async d => ({ requestId: d.id, ...(await publicProfile(d.data().recipientUid)) })));
    const friends = await Promise.all(friendsSnap.docs.map(async d => await publicProfile(d.id)));
    return { incoming, outgoing, friends };
  }

  if (action === 'search') {
    const term = cleanString(request.data?.term, 80).toLowerCase();
    if (term.length < 2) throw new HttpsError('invalid-argument', 'Nhập ít nhất 2 ký tự.');
    const snap = await db.collection('memberRequests').where('status', 'in', ['approved', 'normal']).limit(300).get();
    const results = [];
    for (const d of snap.docs) {
      if (d.id === uid) continue;
      const p = d.data();
      const role = String(p.role || p.membership?.role || '').toLowerCase();
      if (!['member', 'contributor', 'creator', 'ceo', 'admin', 'founder'].includes(role)) continue;
      const name = cleanString(p.displayName || p.name || p.fullName || p.profile?.displayName, 100);
      const idm = cleanString(p.idm || p.joinCode || p.joincode, 64);
      if (`${name} ${idm}`.toLowerCase().includes(term)) {
        results.push({ uid: d.id, displayName: name || 'Thành viên XNC', idm, role });
      }
      if (results.length >= 20) break;
    }
    return { results };
  }

  if (action === 'send') {
    const targetUid = cleanString(request.data?.targetUid, 128);
    if (!targetUid || targetUid === uid) throw new HttpsError('invalid-argument', 'Tài khoản nhận không hợp lệ.');
    const target = await profile(targetUid);
    const targetRole = String(target.role || target.membership?.role || '').toLowerCase();
    const targetStatus = String(target.status || target.membership?.status || '').toLowerCase();
    if (!['approved', 'normal'].includes(targetStatus) ||
        !['member', 'contributor', 'creator', 'ceo', 'admin', 'founder'].includes(targetRole)) {
      throw new HttpsError('not-found', 'Không tìm thấy thành viên đang hoạt động.');
    }
    const blockedA = await db.doc(`userBlocks/${uid}/users/${targetUid}`).get();
    const blockedB = await db.doc(`userBlocks/${targetUid}/users/${uid}`).get();
    if (blockedA.exists || blockedB.exists) throw new HttpsError('failed-precondition', 'Không thể gửi lời mời tới tài khoản này.');
    const existing = await db.collection('friendRequests')
      .where('senderUid', '==', uid).where('recipientUid', '==', targetUid).where('status', '==', 'pending').limit(1).get();
    if (!existing.empty) throw new HttpsError('already-exists', 'Bạn đã gửi lời mời đang chờ.');
    const reverse = await db.collection('friendRequests')
      .where('senderUid', '==', targetUid).where('recipientUid', '==', uid).where('status', '==', 'pending').limit(1).get();
    if (!reverse.empty) throw new HttpsError('failed-precondition', 'Người này đã gửi lời mời cho bạn. Hãy chấp nhận lời mời đang chờ.');
    const friendA = await db.doc(`friendships/${uid}/contacts/${targetUid}`).get();
    if (friendA.exists) throw new HttpsError('already-exists', 'Hai bạn đã là bạn bè.');
    const ref = await db.collection('friendRequests').add({
      senderUid: uid, recipientUid: targetUid, status: 'pending',
      createdAt: FieldValue.serverTimestamp(), updatedAt: FieldValue.serverTimestamp()
    });
    return { success: true, requestId: ref.id };
  }

  if (action === 'respond') {
    const requestId = cleanString(request.data?.requestId, 128);
    const decision = cleanString(request.data?.decision, 16);
    if (!requestId || !['accept', 'reject'].includes(decision)) throw new HttpsError('invalid-argument', 'Yêu cầu không hợp lệ.');
    const ref = db.doc(`friendRequests/${requestId}`);
    await db.runTransaction(async tx => {
      const snap = await tx.get(ref);
      if (!snap.exists) throw new HttpsError('not-found', 'Lời mời không còn tồn tại.');
      const item = snap.data();
      if (item.recipientUid !== uid || item.status !== 'pending') throw new HttpsError('permission-denied', 'Bạn không thể xử lý lời mời này.');
      tx.update(ref, { status: decision === 'accept' ? 'accepted' : 'rejected', updatedAt: FieldValue.serverTimestamp() });
      if (decision === 'accept') {
        tx.set(db.doc(`friendships/${uid}/contacts/${item.senderUid}`), { uid: item.senderUid, since: FieldValue.serverTimestamp() });
        tx.set(db.doc(`friendships/${item.senderUid}/contacts/${uid}`), { uid, since: FieldValue.serverTimestamp() });
      }
    });
    return { success: true };
  }

  if (action === 'cancel') {
    const requestId = cleanString(request.data?.requestId, 128);
    const ref = db.doc(`friendRequests/${requestId}`);
    await db.runTransaction(async tx => {
      const snap = await tx.get(ref);
      if (!snap.exists) throw new HttpsError('not-found', 'Lời mời không còn tồn tại.');
      const item = snap.data();
      if (item.senderUid !== uid || item.status !== 'pending') throw new HttpsError('permission-denied', 'Không thể thu hồi lời mời này.');
      tx.update(ref, { status: 'cancelled', updatedAt: FieldValue.serverTimestamp() });
    });
    return { success: true };
  }

  if (action === 'unfriend') {
    const targetUid = cleanString(request.data?.targetUid, 128);
    if (!targetUid || targetUid === uid) throw new HttpsError('invalid-argument', 'Tài khoản không hợp lệ.');
    await db.runTransaction(async tx => {
      tx.delete(db.doc(`friendships/${uid}/contacts/${targetUid}`));
      tx.delete(db.doc(`friendships/${targetUid}/contacts/${uid}`));
    });
    return { success: true };
  }

  throw new HttpsError('invalid-argument', 'Thao tác Friends không được hỗ trợ.');
});
