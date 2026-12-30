import { db, doc, getDoc } from "../firebase/client.js";

// Read-only lookup. No profile creation, update, migration, or lastActiveAt write.
// The Console screenshot shows the existing collection named "người dùng".
// The earlier starter ZIP used "users", so this module checks it as a fallback.
const PROFILE_COLLECTIONS = ["memberRequests", "users", "người dùng"];

export async function readExistingProfile(uid) {
  for (const collectionName of PROFILE_COLLECTIONS) {
    const snapshot = await getDoc(doc(db, collectionName, uid));
    if (snapshot.exists()) {
      return { data: snapshot.data(), collectionName };
    }
  }
  return { data: null, collectionName: null };
}

export function resolveRole(profile) {
  if (!profile) return { role: "guest", status: "unknown" };
  const role = profile.role ?? profile.membership?.role ?? "guest";
  const status = profile.status ?? profile.membership?.status ?? "unknown";
  return { role: String(role), status: String(status) };
}
