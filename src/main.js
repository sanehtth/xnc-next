import {
  auth, googleProvider, onAuthStateChanged, signInWithPopup, signOut,
} from "./firebase/client.js";
import { readExistingProfile, resolveRole } from "./core/profile.js";

const $ = (id) => document.getElementById(id);
const loginButton = $("login-button");
const logoutButton = $("logout-button");
const connectionState = $("connection-state");
let toastTimer;

function toast(message) {
  const el = $("toast");
  el.textContent = message;
  el.classList.add("show");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove("show"), 3600);
}

function setConnection(label, state = "pending") {
  connectionState.innerHTML = `<i></i>${label}`;
  connectionState.dataset.state = state;
}

function showSignedOut() {
  loginButton.classList.remove("hidden");
  $("account-chip").classList.add("hidden");
  $("session-title").textContent = "Chưa đăng nhập";
  $("session-description").textContent = "Đăng nhập để kiểm tra kết nối Authentication và đọc hồ sơ hiện có.";
  $("auth-status").textContent = "Chưa đăng nhập";
  $("profile-status").textContent = "Hồ sơ: chưa đọc";
  ["profile-uid", "profile-email", "profile-name"].forEach(id => $(id).textContent = "—");
  $("profile-source").textContent = "Chưa truy vấn";
  $("profile-role").textContent = "Chưa xác định";
  $("profile-role-status").textContent = "Chưa xác định";
  $("profile-message").textContent = "Chưa thực hiện truy vấn hồ sơ.";
}

async function showSignedIn(user) {
  loginButton.classList.add("hidden");
  $("account-chip").classList.remove("hidden");
  $("user-avatar").src = user.photoURL || "";
  $("user-label").textContent = user.displayName || user.email || "Tài khoản";
  $("session-title").textContent = `Xin chào, ${user.displayName || "thành viên XNC"}`;
  $("session-description").textContent = "Authentication thành công. Đang đọc hồ sơ hiện có ở chế độ chỉ đọc.";
  $("auth-status").textContent = "Đã xác thực";
  $("profile-uid").textContent = user.uid;
  $("profile-email").textContent = user.email || "Không có email";
  $("profile-name").textContent = user.displayName || "Chưa thiết lập";
  try {
    const result = await readExistingProfile(user.uid);
    if (result.data) {
      const resolved = resolveRole(result.data);
      $("profile-source").textContent = result.collectionName;
      $("profile-role").textContent = resolved.role;
      $("profile-role-status").textContent = resolved.status;
      $("profile-status").textContent = `Hồ sơ: tìm thấy trong ${result.collectionName}`;
      $("profile-message").textContent = "Đã đọc hồ sơ thành công. Không có dữ liệu nào được ghi hoặc thay đổi.";
    } else {
      $("profile-source").textContent = "Không tìm thấy";
      $("profile-role").textContent = "guest (mặc định hiển thị)";
      $("profile-role-status").textContent = "Chưa có hồ sơ";
      $("profile-status").textContent = "Hồ sơ: chưa có document phù hợp";
      $("profile-message").textContent = "Tài khoản đã đăng nhập nhưng chưa tìm thấy document trùng UID trong 'người dùng' hoặc 'users'. Phiên bản này không tự tạo hồ sơ.";
    }
  } catch (error) {
    console.error("Profile read failed:", error);
    $("profile-source").textContent = "Đọc thất bại";
    $("profile-status").textContent = "Hồ sơ: lỗi truy cập";
    $("profile-message").textContent = `Không đọc được hồ sơ: ${error.code || error.message}. Kiểm tra Firestore Rules và document ID.`;
  }
}

loginButton.addEventListener("click", async () => {
  loginButton.disabled = true;
  try {
    await signInWithPopup(auth, googleProvider);
  } catch (error) {
    console.error(error);
    toast(`Đăng nhập thất bại: ${error.code || error.message}`);
  } finally {
    loginButton.disabled = false;
  }
});

logoutButton.addEventListener("click", async () => {
  try { await signOut(auth); toast("Đã đăng xuất."); }
  catch (error) { toast(`Đăng xuất thất bại: ${error.message}`); }
});

onAuthStateChanged(auth, async (user) => {
  if (user) {
    setConnection("Firebase đã kết nối", "ok");
    await showSignedIn(user);
  } else {
    setConnection("Firebase sẵn sàng", "ok");
    showSignedOut();
  }
});

document.querySelectorAll("[data-area]").forEach(button => {
  button.addEventListener("click", () => {
    const area = button.dataset.area;
    document.querySelectorAll(".nav-item").forEach(item => item.classList.toggle("active", item.dataset.area === area));
    const target = area === "creation" ? $("creation-area") : $("experience-area");
    target.scrollIntoView({ behavior: "smooth", block: "start" });
  });
});

setConnection("Đang kết nối Firebase", "pending");
