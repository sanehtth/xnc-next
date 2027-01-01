import {
  auth, googleProvider, onAuthStateChanged, signInWithPopup, signOut,
  functions, httpsCallable, db, doc, getDoc, collection, getDocs, query, where, onSnapshot, orderBy, limit,
} from "./firebase/client.js";
import { readExistingProfile, resolveRole } from "./core/profile.js";

const $ = (id) => document.getElementById(id);
// Build Admin Center sub-tabs defensively. Never mark setup complete until required nodes exist.
function setupAdminTabs() {
  const admin = $("admin-area");
  if (!admin || admin.dataset.tabsReady === "true") return;
  const nav = admin.querySelector(".admin-tabs");
  if (!nav) {
    console.error("[XNC Admin] Missing .admin-tabs navigation.");
    return;
  }
  const toolbar = admin.querySelector(".admin-toolbar");
  const help = toolbar?.nextElementSibling;
  const audit = admin.querySelector('[aria-labelledby="profile-audit-title"]');
  const idm = admin.querySelector('[aria-labelledby="idm-audit-title"]');
  const approvals = admin.querySelector('[aria-labelledby="member-review-title"]');
  const missionManagement = $("admin-mission-management");
  const accountTable = admin.querySelector(":scope > .account-table-wrap");
  const adminResult = $("admin-result");
  const detail = $("member-detail-panel");
  const profile = admin.querySelector(".profile-panel:not(#member-detail-panel)");
  const makePanel = (name) => {
    const panel = document.createElement("div");
    panel.className = "admin-tab-panel";
    panel.dataset.adminPanel = name;
    panel.hidden = true;
    return panel;
  };
  const overview = makePanel("overview");
  const members = makePanel("members");
  const review = makePanel("approvals");
  const data = makePanel("data");
  nav.after(overview, members, review, data);
  [toolbar, help, adminResult, profile].filter(Boolean).forEach(node => overview.append(node));
  [accountTable, detail].filter(Boolean).forEach(node => members.append(node));
  if (approvals) review.append(approvals);
  if (missionManagement) review.append(missionManagement);
  [audit, idm].filter(Boolean).forEach(node => data.append(node));
  const activate = (name) => {
    const valid = ["overview", "members", "approvals", "data"].includes(name) ? name : "overview";
    admin.querySelectorAll("[data-admin-panel]").forEach(panel => {
      panel.hidden = panel.dataset.adminPanel !== valid;
    });
    nav.querySelectorAll("[data-admin-tab]").forEach(tab => {
      const active = tab.dataset.adminTab === valid;
      tab.classList.toggle("active", active);
      tab.setAttribute("aria-selected", String(active));
    });
  };
  nav.querySelectorAll("[data-admin-tab]").forEach(tab => {
    if (tab.dataset.adminBound === "true") return;
    tab.dataset.adminBound = "true";
    tab.addEventListener("click", () => activate(tab.dataset.adminTab));
  });
  admin.dataset.tabsReady = "true";
  activate("overview");
}

function setupSocialSpace() {
  const space = $("social-space");
  const open = $("open-social-space");
  if (!space || !open || space.dataset.ready === "true") return;
  space.dataset.ready = "true";
  const friendsPanel = space.querySelector('[data-social-panel="friends"]');
  const chatPanel = space.querySelector('[data-social-panel="chat"]');
  if (friendsPanel) {
    friendsPanel.innerHTML = `
      <div class="social-panel-intro"><div><h3 id="social-friends-title">Kết nối bạn bè</h3><p>Tìm thành viên XNC bằng tên hiển thị hoặc IDM. Chỉ tài khoản Member đang hoạt động mới sử dụng được.</p></div><span class="social-status" id="friends-status">Đang chờ đăng nhập</span></div>
      <div class="friends-test-tools">
        <label for="friend-search-input">Tìm thành viên</label>
        <div class="friends-search-row"><input id="friend-search-input" type="search" maxlength="80" placeholder="Nhập nickname hoặc IDM…"><button class="button button-primary" id="friend-search-button" type="button">Tìm</button></div>
        <div id="friend-search-results" class="friends-list" aria-live="polite"></div>
      </div>
      <div class="friends-columns">
        <section class="friends-list-section"><h4>Lời mời nhận được <span id="friend-incoming-count">0</span></h4><div id="friend-incoming-list" class="friends-list"></div></section>
        <section class="friends-list-section"><h4>Lời mời đã gửi <span id="friend-outgoing-count">0</span></h4><div id="friend-outgoing-list" class="friends-list"></div></section>
        <section class="friends-list-section"><h4>Bạn bè <span id="friend-list-count">0</span></h4><div id="friend-list" class="friends-list"></div></section>
      </div>
      <p class="social-safety-note">Lời mời và quan hệ bạn bè được xử lý phía máy chủ. Không chia sẻ email hoặc thông tin riêng tư trong kết quả tìm kiếm.</p>`;
  }
  if (chatPanel) {
    chatPanel.innerHTML = `
      <div class="social-panel-intro chat-panel-heading">
        <div><h3 id="social-chat-title">Tin nhắn riêng</h3><p>Khu vực hội thoại cá nhân giữa những người đã kết bạn trên XNC.</p></div>
        <span class="social-status chat-coming-status">Giao diện mới · Backend đang phát triển</span>
      </div>
      <div class="xnc-chat-shell">
        <aside class="xnc-chat-sidebar" aria-label="Danh sách bạn bè">
          <div class="xnc-chat-sidebar-head"><div><strong>Hội thoại</strong><small id="chat-contact-count">0 bạn bè</small></div><span class="chat-inbox-mark">✉</span></div>
          <label class="chat-filter"><span>⌕</span><input id="chat-contact-filter" type="search" placeholder="Tìm bạn bè…" autocomplete="off"></label>
          <div class="xnc-chat-contact-list" id="chat-contact-list"><div class="chat-list-empty">Danh sách bạn bè sẽ hiển thị tại đây.</div></div>
          <div class="chat-sidebar-foot"><span class="chat-status-dot"></span> Kết nối tài khoản XNC</div>
        </aside>
        <section class="xnc-chat-conversation" aria-label="Khung hội thoại">
          <header class="xnc-chat-topbar">
            <div class="chat-current-person"><div class="chat-avatar-placeholder" id="chat-current-avatar">✦</div><div><strong id="chat-current-name">Chọn một người bạn</strong><small id="chat-current-idm">Để xem không gian hội thoại</small></div></div>
            <span class="chat-private-label">♧ Riêng tư</span>
          </header>
          <div class="xnc-chat-thread" id="chat-thread" aria-live="polite">
            <div class="chat-welcome">
              <div class="chat-welcome-icon">✉</div>
              <h4>Không gian trò chuyện của XNC</h4>
              <p>Chọn một người bạn ở danh sách bên trái để mở hội thoại.</p>
              <span class="chat-backend-note">Tin nhắn riêng tư chỉ dành cho bạn bè đã kết nối.</span>
            </div>
          </div>
          <div class="xnc-chat-composer">
            <span class="chat-attach-button" aria-hidden="true" title="Đính kèm sẽ bổ sung ở giai đoạn sau">＋</span>
            <input id="chat-message-input" type="text" maxlength="2000" placeholder="Nhập tin nhắn…" disabled aria-label="Nội dung tin nhắn">
            <button class="chat-send-button" id="chat-send-button" type="button" disabled>Gửi</button>
          </div>
          <div class="chat-composer-caption">Tin nhắn cá nhân · Chỉ dành cho bạn bè đã kết nối</div>
        </section>
      </div>`;
  }
  const show = tab => {
    space.querySelectorAll("[data-social-panel]").forEach(panel => panel.classList.toggle("hidden", panel.dataset.socialPanel !== tab));
    space.querySelectorAll("[data-social-tab]").forEach(button => { const active = button.dataset.socialTab === tab; button.classList.toggle("active", active); button.setAttribute("aria-selected", String(active)); });
  };
  const openers = document.querySelectorAll("#open-social-space, [data-open-social-space]");
  let returnView = null;
  openers.forEach(trigger => trigger.addEventListener("click", () => {
    returnView = trigger.closest("#member-space-view") || trigger.closest(".module-grid");
    returnView?.classList.add("hidden");
    space.classList.remove("hidden");
    show("friends");
    space.scrollIntoView({ behavior: "smooth", block: "start" });
    refresh();
  }));
  $("close-social-space")?.addEventListener("click", () => {
    space.classList.add("hidden");
    returnView?.classList.remove("hidden");
    returnView?.scrollIntoView({ behavior: "smooth", block: "start" });
    returnView = null;
  });
  space.querySelectorAll("[data-social-tab]").forEach(button => button.addEventListener("click", () => show(button.dataset.socialTab)));

  const runFriends = async data => (await callable("xncFriends")(data)).data;
  const status = $("friends-status");
  const esc = value => escapeHTML(String(value ?? ""));
  const renderItems = (hostId, items, type) => {
    const host = $(hostId);
    if (!host) return;
    if (!items.length) { host.innerHTML = '<p class="friends-empty">Chưa có dữ liệu.</p>'; return; }
    host.innerHTML = items.map(item => {
      const label = `<div class="friend-person"><strong>${esc(item.displayName)}</strong><small>${esc(item.idm || item.uid)}</small></div>`;
      let action = "";
      if (type === "incoming") action = `<button class="button button-primary" data-friend-action="accept" data-id="${esc(item.requestId)}">Chấp nhận</button><button class="button button-outline" data-friend-action="reject" data-id="${esc(item.requestId)}">Từ chối</button>`;
      if (type === "outgoing") action = `<button class="button button-outline" data-friend-action="cancel" data-id="${esc(item.requestId)}">Thu hồi</button>`;
      if (type === "friends") action = `<button class="button button-primary" data-friend-action="message" data-uid="${esc(item.uid)}">Nhắn tin</button><button class="button button-outline" data-friend-action="unfriend" data-uid="${esc(item.uid)}">Hủy kết bạn</button>`;
      if (type === "search") action = `<button class="button button-primary" data-friend-action="send" data-uid="${esc(item.uid)}">Kết bạn</button>`;
      return `<div class="friend-row">${label}<div class="friend-actions">${action}</div></div>`;
    }).join("");
  };
  let chatFriends = [];
  let selectedChatFriend = null;
  let stopChatListener = null;
  let stopConversationListener = null;
  let stopUnreadListener = null;
  let activeConversationState = {};
  let latestChatSnapshot = null;
  let unreadByUid = {};
  const renderChatMessages = snapshot => {
    const host = $("chat-thread");
    if (!host) return;
    if (snapshot.empty) {
      host.innerHTML = `<div class="chat-welcome"><div class="chat-welcome-icon">✉</div><h4>Chưa có tin nhắn</h4><p>Hãy gửi lời chào đầu tiên để bắt đầu cuộc trò chuyện.</p></div>`;
      return;
    }
    host.innerHTML = `<div class="chat-message-list">${snapshot.docs.map(docSnap => {
      const item = docSnap.data();
      const mine = item.senderUid === currentUser?.uid;
      const time = item.createdAt?.toDate ? item.createdAt.toDate().toLocaleString("vi-VN", { dateStyle: "short", timeStyle: "short" }) : "";
      const readLabel = mine && selectedChatFriend ? (Number(activeConversationState.unreadCounts?.[selectedChatFriend.uid] || 0) === 0 ? " · Đã đọc" : " · Đã gửi") : "";
      return `<div class="chat-message-row ${mine ? "mine" : "theirs"}"><div class="chat-message-bubble">${esc(item.text || "")}</div><small>${mine ? "Bạn" : esc(selectedChatFriend?.displayName || "Bạn bè")} · ${esc(time)}${readLabel}</small></div>`;
    }).join("")}</div>`;
    host.scrollTop = host.scrollHeight;
  };
  const renderChatContacts = (friends, filter = "") => {
    chatFriends = friends || [];
    const host = $("chat-contact-list");
    if (!host) return;
    const q = filter.trim().toLocaleLowerCase("vi");
    const visible = chatFriends.filter(friend => `${friend.displayName || ""} ${friend.idm || ""}`.toLocaleLowerCase("vi").includes(q));
    $("chat-contact-count").textContent = `${chatFriends.length} bạn bè`;
    if (!visible.length) {
      host.innerHTML = `<div class="chat-list-empty">${chatFriends.length ? "Không tìm thấy bạn bè phù hợp." : "Bạn chưa có bạn bè. Hãy kết bạn trước để chuẩn bị trò chuyện."}</div>`;
      return;
    }
    host.innerHTML = visible.map(friend => `<button class="xnc-chat-contact ${selectedChatFriend?.uid === friend.uid ? "active" : ""}" type="button" data-chat-contact="${esc(friend.uid)}"><span class="chat-contact-avatar">${esc((friend.displayName || "X").trim().slice(0,1).toUpperCase())}</span><span class="chat-contact-meta"><strong>${esc(friend.displayName)}</strong><small>${esc(friend.idm || "Thành viên XNC")}</small></span><span class="chat-contact-state" aria-hidden="true"></span>${Number(unreadByUid[friend.uid] || 0) > 0 ? `<span class="chat-unread-badge">${Math.min(99, Number(unreadByUid[friend.uid]))}</span>` : ""}</button>`).join("");
  };
  const selectChatFriend = uid => {
    selectedChatFriend = chatFriends.find(friend => friend.uid === uid) || null;
    if (stopChatListener) { stopChatListener(); stopChatListener = null; }
    if (stopConversationListener) { stopConversationListener(); stopConversationListener = null; }
    activeConversationState = {};
    latestChatSnapshot = null;
    renderChatContacts(chatFriends, $("chat-contact-filter")?.value || "");
    $("chat-current-name").textContent = selectedChatFriend?.displayName || "Chọn một người bạn";
    $("chat-current-idm").textContent = selectedChatFriend?.idm || "Để xem không gian hội thoại";
    $("chat-current-avatar").textContent = selectedChatFriend ? (selectedChatFriend.displayName || "X").trim().slice(0,1).toUpperCase() : "✦";
    const input = $("chat-message-input");
    const send = $("chat-send-button");
    const enabled = Boolean(selectedChatFriend && currentUser);
    input.disabled = !enabled;
    send.disabled = !enabled;
    if (!selectedChatFriend || !currentUser) {
      $("chat-thread").innerHTML = `<div class="chat-welcome"><div class="chat-welcome-icon">✉</div><h4>Không gian trò chuyện của XNC</h4><p>Chọn một người bạn ở danh sách bên trái để mở hội thoại.</p></div>`;
      return;
    }
    $("chat-thread").innerHTML = `<div class="chat-welcome"><div class="chat-welcome-icon">✧</div><h4>Đang tải hội thoại…</h4><p>Lịch sử tin nhắn được đồng bộ từ Firebase.</p></div>`;
    const conversationId = [currentUser.uid, selectedChatFriend.uid].sort().map(v => v.replace(/[^a-zA-Z0-9_-]/g, "_")).join("__");
    const messages = query(collection(db, "conversations", conversationId, "messages"), orderBy("createdAt", "asc"), limit(100));
    stopConversationListener = onSnapshot(doc(db, "conversations", conversationId), snap => {
      activeConversationState = snap.exists() ? snap.data() : {};
      if (latestChatSnapshot) renderChatMessages(latestChatSnapshot);
    }, error => console.warn("XNC conversation status:", error));
    stopChatListener = onSnapshot(messages, snapshot => {
      latestChatSnapshot = snapshot;
      renderChatMessages(snapshot);
      callable("xncChat")({ action: "markRead", targetUid: selectedChatFriend.uid }).catch(error => console.warn("XNC mark-read:", error));
    }, error => {
      console.error("XNC chat listener:", error);
      $("chat-thread").innerHTML = `<div class="chat-welcome"><h4>Không tải được hội thoại</h4><p>${esc(error.message || error.code || "Lỗi quyền truy cập")}</p></div>`;
    });
  };
  $("chat-contact-list")?.addEventListener("click", event => {
    const contact = event.target.closest("[data-chat-contact]");
    if (contact) selectChatFriend(contact.dataset.chatContact);
  });
  $("chat-contact-filter")?.addEventListener("input", event => renderChatContacts(chatFriends, event.target.value));

  const sendChatMessage = async () => {
    const input = $("chat-message-input");
    const button = $("chat-send-button");
    const text = input?.value.trim() || "";
    if (!selectedChatFriend || !currentUser || !text) return;
    button.disabled = true;
    try {
      await (await callable("xncChat")({ action: "send", targetUid: selectedChatFriend.uid, text })).data;
      input.value = "";
    } catch (error) {
      toast(error.message || error.code || "Không gửi được tin nhắn.");
    } finally {
      button.disabled = !selectedChatFriend || !currentUser;
      input.focus();
    }
  };
  $("chat-send-button")?.addEventListener("click", sendChatMessage);
  $("chat-message-input")?.addEventListener("keydown", event => {
    if (event.key === "Enter" && !event.shiftKey) { event.preventDefault(); sendChatMessage(); }
  });

  const watchUnreadConversations = () => {
    if (stopUnreadListener) stopUnreadListener();
    if (!currentUser) return;
    const q = query(collection(db, "conversations"), where("participantUids", "array-contains", currentUser.uid));
    let firstUnreadSnapshot = true;
    stopUnreadListener = onSnapshot(q, snapshot => {
      const next = {};
      snapshot.docs.forEach(item => {
        const data = item.data();
        const peerUid = (data.participantUids || []).find(uid => uid !== currentUser.uid);
        const count = Number(data.unreadCounts?.[currentUser.uid] || 0);
        if (peerUid && count > 0) next[peerUid] = count;
      });
      if (!firstUnreadSnapshot) {
        Object.entries(next).forEach(([peerUid, count]) => {
          if (count > Number(unreadByUid[peerUid] || 0) && selectedChatFriend?.uid !== peerUid) {
            const peer = chatFriends.find(friend => friend.uid === peerUid);
            toast(`Tin nhắn mới từ ${peer?.displayName || "bạn bè"} (${count} chưa đọc).`);
          }
        });
      }
      firstUnreadSnapshot = false;
      unreadByUid = next;
      renderChatContacts(chatFriends, $("chat-contact-filter")?.value || "");
    }, error => console.warn("XNC unread listener:", error));
  };

  const refresh = async () => {
    if (!currentUser) { status.textContent = "Vui lòng đăng nhập"; return; }
    status.textContent = "Đang tải…";
    try {
      const data = await runFriends({ action: "list" });
      $("friend-incoming-count").textContent = data.incoming.length;
      $("friend-outgoing-count").textContent = data.outgoing.length;
      $("friend-list-count").textContent = data.friends.length;
      renderItems("friend-incoming-list", data.incoming, "incoming");
      renderItems("friend-outgoing-list", data.outgoing, "outgoing");
      renderItems("friend-list", data.friends, "friends");
      renderChatContacts(data.friends);
      watchUnreadConversations();
      status.textContent = "Đã kết nối Friends";
    } catch (error) {
      status.textContent = "Chưa thể tải dữ liệu";
      toast(`Friends: ${error.message || error.code}`);
    }
  };
  const search = async () => {
    const term = $("friend-search-input").value.trim();
    const host = $("friend-search-results");
    if (term.length < 2) { host.innerHTML = '<p class="friends-empty">Nhập ít nhất 2 ký tự.</p>'; return; }
    host.textContent = "Đang tìm thành viên…";
    try {
      const data = await runFriends({ action: "search", term });
      renderItems("friend-search-results", data.results, "search");
      if (!data.results.length) host.textContent = "Không tìm thấy thành viên phù hợp.";
    } catch (error) { host.textContent = `Không tìm được: ${error.message || error.code}`; }
  };
  $("friend-search-button")?.addEventListener("click", search);
  $("friend-search-input")?.addEventListener("keydown", event => { if (event.key === "Enter") search(); });
  friendsPanel?.addEventListener("click", async event => {
    const button = event.target.closest("[data-friend-action]");
    if (!button) return;
    button.disabled = true;
    try {
      const action = button.dataset.friendAction;
      if (action === "message") {
        show("chat");
        selectChatFriend(button.dataset.uid);
        return;
      }
      if (action === "accept" || action === "reject") await runFriends({ action: "respond", requestId: button.dataset.id, decision: action });
      else if (action === "cancel") await runFriends({ action: "cancel", requestId: button.dataset.id });
      else if (action === "send") await runFriends({ action: "send", targetUid: button.dataset.uid });
      else if (action === "unfriend") {
        if (!window.confirm("Bạn muốn hủy kết bạn với thành viên này?")) return;
        await runFriends({ action: "unfriend", targetUid: button.dataset.uid });
      }
      toast("Đã cập nhật lời mời / danh sách bạn bè.");
      await refresh();
      if (action === "send") await search();
    } catch (error) {
      toast(error.message || error.code || "Không thực hiện được thao tác.");
      button.disabled = false;
    }
  });
}

const loginButton = $("login-button");
const logoutButton = $("logout-button");
const connectionState = $("connection-state");
const BOOTSTRAP_ADMIN_EMAIL = "sane.htth@gmail.com";
const ROLES = ["guest", "member", "contributor", "creator", "ceo", "admin", "founder"];
const STATUSES = ["none", "pending", "approved", "rejected", "blocked"];
let toastTimer;
let accountCache = [];
let profileAuditResults = [];
let isAdmin = false;
let currentUser = null;
let currentProfileData = null;
let currentProfileSource = null;
let memberRequestState = "signed_out";
let canAccessCreation = false;
const ROLE_LEVEL = { guest: 0, member: 1, contributor: 2, creator: 3, ceo: 4, admin: 5, founder: 6 };

function setCreationAccess(enabled) {
  canAccessCreation = Boolean(enabled);
  $("creation-nav").classList.toggle("hidden", !canAccessCreation);
  $("open-creation-button").classList.toggle("hidden", !canAccessCreation);
  if (!canAccessCreation && !$("creation-area").classList.contains("hidden")) setActiveArea("experience");
}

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
function escapeHTML(value) {
  return String(value ?? "").replace(/[&<>"']/g, char => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[char]));
}
function callable(name) { return httpsCallable(functions, name); }
const AREA_STORAGE_KEY = "xnc-next-active-area";

function setActiveArea(area, { persist = true } = {}) {
  const allowedArea = area === "admin" && isAdmin ? "admin"
    : area === "creation" && canAccessCreation ? "creation"
    : area === "community" ? "community" : "experience";

  // Close nested Experience views when leaving Experience.
  if (allowedArea !== "experience") {
    $("member-space-view")?.classList.add("hidden");
    $("social-space")?.classList.add("hidden");
    document.querySelector("#experience-area .module-grid")?.classList.remove("hidden");
  }

  // Switch workspaces deterministically; do not rely on competing smooth-scroll calls.
  const isExperience = allowedArea === "experience";
  $("home")?.classList.toggle("hidden", !isExperience);
  document.querySelector(".status-panel")?.classList.toggle("hidden", !isExperience);

  document.querySelectorAll("[data-tab-panel]").forEach(panel => {
    panel.classList.toggle("hidden", panel.dataset.tabPanel !== allowedArea);
  });

  document.querySelectorAll(".nav-item").forEach(item => {
    const active = item.dataset.area === allowedArea;
    item.classList.toggle("active", active);
    item.setAttribute("aria-selected", String(active));
    item.tabIndex = active ? 0 : -1;
  });

  document.querySelectorAll("[data-area]:not(.nav-item)").forEach(button => {
    button.setAttribute("aria-pressed", String(button.dataset.area === allowedArea));
  });

  if (persist && ["experience", "community", "creation"].includes(allowedArea)) {
    try { localStorage.setItem(AREA_STORAGE_KEY, allowedArea); }
    catch (error) { console.warn("Could not save selected XNC area:", error); }
  }

  const targetPanel = document.querySelector(`[data-tab-panel="${allowedArea}"]`);
  if (targetPanel) {
    requestAnimationFrame(() => {
      const topbar = document.querySelector(".topbar");
      const top = targetPanel.getBoundingClientRect().top + window.scrollY - (topbar?.offsetHeight || 0) - 12;
      window.scrollTo({ top: Math.max(0, top), behavior: "auto" });
    });
  } else {
    console.error(`[XNC Navigation] Missing workspace panel: ${allowedArea}`);
  }
}
function showAdminAccess(enabled) {
  isAdmin = enabled;
  $("admin-nav").classList.toggle("hidden", !enabled);
  if (!enabled && $("admin-area").dataset.tabPanel === "admin" && !$("admin-area").classList.contains("hidden")) {
    setActiveArea("experience");
  }
}

function setupCommunityReader() {
  const content = $("reader-content");
  if (!content || content.dataset.readerReady === "true") return;
  content.dataset.readerReady = "true";
  let fontSize = 0;
  const applyFont = () => {
    content.classList.toggle("reader-size-small", fontSize < 0);
    content.classList.toggle("reader-size-large", fontSize > 0);
  };
  $("reader-font-down")?.addEventListener("click", () => { fontSize = Math.max(-1, fontSize - 1); applyFont(); });
  $("reader-font-up")?.addEventListener("click", () => { fontSize = Math.min(1, fontSize + 1); applyFont(); });
  $("reader-focus")?.addEventListener("click", event => {
    const active = document.body.classList.toggle("reader-focus-mode");
    event.currentTarget.setAttribute("aria-pressed", String(active));
    event.currentTarget.textContent = active ? "Thoát chế độ đọc" : "Tập trung đọc";
  });
  $("guideline-search")?.addEventListener("input", event => {
    const query = event.currentTarget.value.trim().toLocaleLowerCase("vi");
    content.querySelectorAll(".reader-chapter").forEach(chapter => {
      chapter.classList.toggle("search-hidden", Boolean(query) && !chapter.textContent.toLocaleLowerCase("vi").includes(query));
    });
  });
}



function firstExistingValue(data, keys, fallback = "") {
  for (const key of keys) { const value = data?.[key]; if (value !== undefined && value !== null && value !== "") return value; }
  return fallback;
}
function formatMemberValue(value, fallback = "Chưa có dữ liệu") {
  if (value === undefined || value === null || value === "") return fallback;
  return typeof value === "number" ? value.toLocaleString("vi-VN") : String(value);
}
function memberCardStatus(card, message, tone = "") {
  const status = card?.querySelector(".module-state");
  if (status) { status.textContent = message; status.dataset.tone = tone; }
}
function ensureMemberCardDetails(card, id) {
  if (!card) return null;
  let detail = card.querySelector(`#${id}`);
  if (!detail) { detail = document.createElement("div"); detail.className = "member-card-details"; detail.id = id; const state = card.querySelector(".module-state"); (state || card).before(detail); }
  return detail;
}
function renderMemberProfileCard(user, profile, source) {
  const card = document.querySelector(".member-space-profile"); if (!card) return;
  const role = resolveRole(profile || {});
  const idm = firstExistingValue(profile, ["idm", "joinCode", "joincode"], "Chưa được cấp");
  const name = firstExistingValue(profile, ["displayName", "name", "nickname"], user?.displayName || "Chưa thiết lập");
  const detail = ensureMemberCardDetails(card, "member-profile-live-details");
  if (detail) detail.innerHTML = `<div><span>Họ tên</span><strong>${escapeHTML(name)}</strong></div><div><span>Email</span><strong>${escapeHTML(user?.email || "—")}</strong></div><div><span>IDM</span><strong>${escapeHTML(idm)}</strong></div><div><span>Vai trò</span><strong>${escapeHTML(role.role)}</strong></div><div><span>Trạng thái</span><strong>${escapeHTML(role.status)}</strong></div><div><span>Nguồn hồ sơ</span><strong>${escapeHTML(source || "—")}</strong></div>`;
  memberCardStatus(card, profile ? "Đã đọc hồ sơ Firebase" : "Chưa có hồ sơ thành viên", profile ? "success" : "warning");
}
function renderMemberProgressCard(profile) {
  const card = [...document.querySelectorAll(".member-space-card")].find(item => item.querySelector("h3")?.textContent.trim() === "My Progress"); if (!card) return;
  const detail = ensureMemberCardDetails(card, "member-progress-live-details");
  const values = [["XP", profile?.xp], ["Level", profile?.level], ["Coin", profile?.coin], ["CP", profile?.contributionPoints]];
  if (detail) detail.innerHTML = values.map(([label, value]) => `<div><span>${label}</span><strong>${escapeHTML(formatMemberValue(value))}</strong></div>`).join("");
  const available = values.filter(([, value]) => value !== undefined && value !== null && value !== "").length;
  memberCardStatus(card, available ? `Đã đọc ${available}/4 chỉ số từ hồ sơ` : "Chưa có số liệu tiến độ trong hồ sơ", available ? "success" : "warning");
}
async function loadMemberMissionsCard(user) {
  const card = [...document.querySelectorAll(".member-space-card")].find(item => item.querySelector("h3")?.textContent.trim() === "Missions");
  if (!card) return;
  if (!user) { memberCardStatus(card, "Đăng nhập bằng tài khoản Member để xem nhiệm vụ", "warning"); return; }
  const detail = ensureMemberCardDetails(card, "member-missions-live-details");
  memberCardStatus(card, "Đang tải nhiệm vụ…");
  try {
    const [missionsSnap, submissionsSnap, participantSnap] = await Promise.all([
      getDocs(collection(db, "missions")),
      getDocs(query(collection(db, "missionSubmissions"), where("uid", "==", user.uid))),
      getDocs(query(collection(db, "missionParticipants"), where("uid", "==", user.uid)))
    ]);
    const allMissions = missionsSnap.docs.map(item => ({ id:item.id, ...item.data() }));
    const openMissions = allMissions.filter(item => ["approved","open"].includes(String(item.status||"").toLowerCase()));
    const submissions = submissionsSnap.docs.map(item => ({id:item.id,...item.data()}));
    const participations = participantSnap.docs.map(item => ({id:item.id,...item.data()}));
    const joinedIds = new Set(participations.filter(p => !["withdrawn","rejected","cancelled"].includes(p.status)).map(p=>p.missionId));
    const pending = submissions.filter(item => ["pending","submitted","under_review","ai_pending"].includes(String(item.status||"").toLowerCase())).length;
    const approved = submissions.filter(item => ["approved","accepted","completed"].includes(String(item.status||"").toLowerCase())).length;
    if (detail) detail.innerHTML = `<div><span>Nhiệm vụ đang mở</span><strong>${openMissions.length.toLocaleString("vi-VN")}</strong></div><div><span>Nhiệm vụ cá nhân</span><strong>${participations.length.toLocaleString("vi-VN")}</strong></div><div><span>Chờ duyệt</span><strong>${pending.toLocaleString("vi-VN")}</strong></div><div><span>Đã duyệt</span><strong>${approved.toLocaleString("vi-VN")}</strong></div>`;
    memberCardStatus(card, "Đã kết nối nhiệm vụ và danh sách cá nhân", "success");
    const hub = $("member-mission-hub");
    if (!hub) return;
    hub.dataset.loadedFor = user.uid;
    $("mission-hub-summary").innerHTML = `<span><strong>${openMissions.length}</strong> đang mở</span><span><strong>${participations.length}</strong> đã nhận</span><span><strong>${pending}</strong> chờ duyệt</span><span><strong>${approved}</strong> đã duyệt</span>`;
    const list = $("member-mission-list");
    list.innerHTML = openMissions.length ? openMissions.map(m => {
      const title = m.title || m.name || m.missionTitle || "Nhiệm vụ XNC";
      const description = m.description || m.instructions || m.content || "Xem yêu cầu nhiệm vụ và hoàn thành theo hướng dẫn.";
      const rewards = Array.isArray(m.rewardsPerParticipant) ? m.rewardsPerParticipant : [];
      const reward = m.rewards || m.reward || {};
      const rewardText = rewards.length ? rewards.map(r=>`${Number(r.amount).toLocaleString("vi-VN")} ${String(r.type).toUpperCase()}`).join(" + ") : [["XP",reward.xp], ["Coin",reward.coin]].filter(([,v])=>Number(v)>0).map(([k,v])=>`${k} +${Number(v).toLocaleString("vi-VN")}`).join(" · ") || "Phần thưởng sẽ được xác nhận";
      const max = m.participantPolicy?.unlimited ? null : Number(m.participantPolicy?.maxParticipants ?? 10);
      const joined = Number(m.participantsJoined || 0);
      const remaining = max === null ? "Không giới hạn" : `${Math.max(0,max-joined)} / ${max} suất còn lại`;
      const alreadyJoined = joinedIds.has(m.id);
      const creatorUid = m.createdBy?.uid || m.creatorUid || "";
      const canJoin = !alreadyJoined && creatorUid !== user.uid && (max === null || joined < max);
      return `<article class="mission-card" data-mission-card="${escapeHTML(m.id)}"><div class="mission-card-top"><span class="mission-category">${escapeHTML(m.missionCode || m.category || "Nhiệm vụ")}</span><span class="mission-open-tag">Đang mở</span></div><h3>${escapeHTML(title)}</h3><p>${escapeHTML(description)}</p><p><strong>Điều kiện:</strong> ${escapeHTML(m.participationConditions || "Không có điều kiện bổ sung")}</p><div class="mission-reward">✦ ${escapeHTML(rewardText)}</div><small class="mission-deadline">${escapeHTML(remaining)}</small>${alreadyJoined ? `<p class="mission-form-status">Bạn đã nhận nhiệm vụ này. Xem trong Nhiệm vụ cá nhân.</p>` : `<button class="button button-primary" type="button" data-join-mission="${escapeHTML(m.id)}" ${canJoin?"":"disabled"}>${canJoin?"Nhận nhiệm vụ":"Đã đủ người / Không thể nhận"}</button>`}</article>`;
    }).join("") : `<div class="mission-empty"><strong>Chưa có nhiệm vụ đang mở</strong><p>Nhiệm vụ mới sẽ xuất hiện tại đây khi được công bố.</p></div>`;
    const personal = $("my-mission-assignments");
    if (personal) personal.innerHTML = participations.length ? participations.sort((a,b)=>(b.joinedAt?.seconds||0)-(a.joinedAt?.seconds||0)).map(item=>{
      const status = item.status || "joined";
      const due = item.dueAt?.toDate ? item.dueAt.toDate().toLocaleString("vi-VN") : "Chưa bắt đầu tính hạn";
      const active = status === "in_progress";
      const submission = submissions.find(x=>x.missionId===item.missionId);
      return `<article class="mission-history-row"><div><strong>${escapeHTML(item.missionTitle || "Nhiệm vụ XNC")}</strong><small>Mã: ${escapeHTML(item.missionCode || item.missionId)}</small><span class="mission-status">${active?"Đang thực hiện":status==="submitted"?"Đã gửi minh chứng":"Đã nhận · Chưa bắt đầu"}</span><small>${active?`Hạn hoàn thành: ${escapeHTML(due)}`:"Thời hạn 5 ngày bắt đầu khi bạn nhấn Bắt đầu thực hiện."}</small>${active && !submission ? `<form class="mission-submit-form" data-mission-submit="${escapeHTML(item.missionId)}"><label>Liên kết minh chứng (HTTPS)<input name="evidenceUrl" type="url" required placeholder="https://…" maxlength="1200"></label><label>Ghi chú (không bắt buộc)<textarea name="note" rows="2" maxlength="1200"></textarea></label><button class="button button-primary" type="submit">Gửi minh chứng</button><p class="mission-form-status" aria-live="polite"></p></form>`:""}</div>${status==="joined"?`<button class="button button-primary" type="button" data-start-mission="${escapeHTML(item.missionId)}">Bắt đầu thực hiện</button>`:""}</article>`;
    }).join("") : `<p>Bạn chưa nhận nhiệm vụ nào.</p>`;
    const history = $("member-mission-submissions");
    if (history) history.innerHTML = submissions.length ? submissions.sort((a,b)=>(b.createdAt?.seconds||0)-(a.createdAt?.seconds||0)).map(item=>{
      const status=String(item.status||"pending").toLowerCase();
      const label=({pending:"Đang chờ duyệt",submitted:"Đã gửi",under_review:"Đang xem xét",approved:"Đã duyệt",accepted:"Đã duyệt",completed:"Hoàn thành",rejected:"Chưa được duyệt"})[status]||status;
      return `<article class="mission-history-row"><div><strong>${escapeHTML(item.missionTitle||"Nhiệm vụ XNC")}</strong><small>${item.createdAt?.toDate?item.createdAt.toDate().toLocaleString("vi-VN"):"Vừa gửi"}</small>${item.reviewNote?`<p>${escapeHTML(item.reviewNote)}</p>`:""}</div><span class="mission-status mission-status-${escapeHTML(status)}">${escapeHTML(label)}</span></article>`;
    }).join("") : `<p>Bạn chưa gửi minh chứng cho nhiệm vụ nào.</p>`;
  } catch(error) {
    console.error("Member missions read failed:",error);
    if(detail) detail.textContent="Không thể tải dữ liệu nhiệm vụ. Kiểm tra quyền đọc Firestore.";
    memberCardStatus(card,`Lỗi tải nhiệm vụ: ${error.code||"permission/connection"}`,"warning");
  }
}

function renderMemberCoreCards(user, profile, source) {
  renderMemberProfileCard(user, profile, source); renderMemberProgressCard(profile); void loadMemberMissionsCard(user);
}

// Member Space is a sub-view of Experience. Friends live in the personal area;
// Chat is a shared interaction service reachable here and from Game & Community.
function setupMemberSpace() {
  const view = $("member-space-view");
  const grid = $("experience-area")?.querySelector(":scope > .module-grid");
  if (!view || !grid) return;
  $("open-member-space")?.addEventListener("click", () => {
    grid.classList.add("hidden");
    view.classList.remove("hidden");
    view.scrollIntoView({ behavior: "smooth", block: "start" });
    renderMemberCoreCards(currentUser, currentProfileData, currentProfileSource);
  });
  $("close-member-space")?.addEventListener("click", () => {
    view.classList.add("hidden");
    $("member-mission-hub")?.classList.add("hidden");
    grid.classList.remove("hidden");
    $("experience-area").scrollIntoView({ behavior: "smooth", block: "start" });
  });
  const missionHub = $("member-mission-hub");
  let missionReturnTarget = "experience";
  const openMissions = (returnTarget = "experience") => {
    if (!currentUser) return toast("Vui lòng đăng nhập bằng tài khoản Member để xem và tham gia nhiệm vụ.");
    missionReturnTarget = returnTarget;
    view.classList.add("hidden");
    grid.classList.add("hidden");
    missionHub?.classList.remove("hidden");
    void loadMemberMissionsCard(currentUser);
    missionHub?.scrollIntoView({ behavior: "smooth", block: "start" });
  };
  $("open-missions-hub")?.addEventListener("click", () => openMissions("experience"));
  const missionCard = [...view.querySelectorAll(".member-space-card")].find(item => item.querySelector("h3")?.textContent.trim() === "Missions");
  if (missionCard && !missionCard.querySelector("[data-open-missions]")) {
    const button = document.createElement("button"); button.type = "button"; button.className = "button button-outline"; button.dataset.openMissions = "true"; button.textContent = "Mở nhiệm vụ"; missionCard.append(button);
  }
  missionCard?.querySelector("[data-open-missions]")?.addEventListener("click", () => openMissions("member"));
  $("mission-hub-close")?.addEventListener("click", () => {
    missionHub?.classList.add("hidden");
    if (missionReturnTarget === "member") {
      view.classList.remove("hidden");
      view.scrollIntoView({ behavior: "smooth", block: "start" });
    } else {
      view.classList.add("hidden");
      grid.classList.remove("hidden");
      $("experience-area")?.scrollIntoView({ behavior: "smooth", block: "start" });
    }
  });
  missionHub?.addEventListener("click", async event => {
    const joinButton = event.target.closest("[data-join-mission]");
    const startButton = event.target.closest("[data-start-mission]");
    const button = joinButton || startButton;
    if (!button) return;
    const missionId = joinButton?.dataset.joinMission || startButton?.dataset.startMission;
    button.disabled = true;
    try {
      if (joinButton) {
        await callable("joinMission")({ missionId });
        toast("Đã nhận nhiệm vụ và giữ chỗ. Nhiệm vụ đã được thêm vào danh sách cá nhân; thời hạn chưa bắt đầu.");
      } else {
        await callable("startMission")({ missionId });
        toast("Đã bắt đầu thực hiện. Thời hạn hoàn thành 5 ngày đã bắt đầu.");
      }
      await loadMemberMissionsCard(currentUser);
    } catch(error) {
      toast(error.message || "Không thể cập nhật nhiệm vụ.");
      button.disabled = false;
    }
  });
  missionHub?.addEventListener("submit", async event => {
    const form = event.target.closest("[data-mission-submit]");
    if (!form) return;
    event.preventDefault();
    const button = form.querySelector("button[type=submit]");
    const status = form.querySelector(".mission-form-status");
    const evidenceUrl = form.elements.evidenceUrl.value.trim();
    const note = form.elements.note.value.trim();
    if (!/^https:\/\/\S+$/i.test(evidenceUrl)) { status.textContent = "Vui lòng nhập liên kết HTTPS hợp lệ."; return; }
    button.disabled = true; status.textContent = "Đang gửi minh chứng…";
    try {
      await callable("submitMissionCompletion")({ missionId: form.dataset.missionSubmit, evidenceUrl, note });
      status.textContent = "Đã gửi minh chứng. Bài nộp đang chờ Admin xét duyệt.";
      form.reset();
      await loadMemberMissionsCard(currentUser);
    } catch (error) {
      status.textContent = error.message || "Không gửi được minh chứng.";
    } finally { button.disabled = false; }
  });
}

function setupCommunity() {
  setupCommunityReader();
  const slot = $("community-membership-slot");
  const joinCard = $("member-join-card");
  if (slot && joinCard && joinCard.parentElement !== slot) {
    slot.append(joinCard);
    const action = document.querySelector('[data-community-action="join"]');
    action?.addEventListener("click", event => {
      event.preventDefault();
      joinCard.scrollIntoView({ behavior: "smooth", block: "center" });
    });
  }
}

function renderMemberJoinState(state, details = {}) {
  memberRequestState = state;
  const title = $("member-join-title");
  const description = $("member-join-description");
  const feedback = $("member-join-feedback");
  const actions = $("member-join-actions");
  const checkbox = $("youtube-confirm");
  const submit = $("submit-member-request");
  if (!title || !description || !feedback || !actions || !checkbox || !submit) return;
  actions.classList.toggle("hidden", state === "signed_out" || state === "member" || state === "pending");
  checkbox.checked = false;
  submit.disabled = true;
  if (state === "signed_out") {
    title.textContent = "Đăng ký trở thành thành viên XNC";
    description.textContent = "Đăng nhập để gửi yêu cầu tham gia cộng đồng Xóm Ngàn Chuyện.";
    feedback.textContent = "Vui lòng đăng nhập trước khi đăng ký.";
  } else if (state === "member") {
    title.textContent = "Bạn đã là thành viên XNC";
    description.textContent = `Mã thành viên: ${details.member?.idm || "Đã được cấp"}. Các quyền Member đã được kích hoạt.`;
    feedback.textContent = `Trạng thái: ${details.member?.role || "member"} · approved.`;
  } else if (state === "pending") {
    title.textContent = "Yêu cầu đang chờ hệ thống xét duyệt";
    description.textContent = "XNC đã nhận yêu cầu. Nếu tài khoản hợp lệ và không bị khóa, hệ thống sẽ tự động duyệt sau 4 giờ.";
    feedback.textContent = "Trạng thái đăng ký: pending · thời gian xét duyệt tối đa 4 giờ.";
  } else if (state === "rejected") {
    title.textContent = "Yêu cầu đăng ký chưa được duyệt";
    description.textContent = details.reviewNote ? `Ghi chú từ Admin: ${details.reviewNote}` : "Bạn có thể gửi lại yêu cầu đăng ký để Admin xem xét.";
    feedback.textContent = "Trạng thái đăng ký: rejected.";
    actions.classList.remove("hidden");
  } else {
    title.textContent = "Đăng ký trở thành thành viên XNC";
    description.textContent = "Xác nhận đã theo dõi kênh YouTube Xóm Ngàn Chuyện rồi gửi yêu cầu. Hệ thống tự động duyệt sau 4 giờ nếu tài khoản đủ điều kiện; Admin có thể xử lý thủ công.";
    feedback.textContent = "Trạng thái đăng ký: chưa đăng ký.";
    actions.classList.remove("hidden");
  }
}

async function refreshMemberJoinState() {
  if (!currentUser) return renderMemberJoinState("signed_out");
  try {
    const result = await callable("checkMemberStatus")();
    renderMemberJoinState(result.data.state, result.data);
  } catch (error) {
    console.error("Member status check failed:", error);
    renderMemberJoinState("error");
    $("member-join-feedback").textContent = `Không kiểm tra được trạng thái: ${error.code || error.message}`;
  }
}

async function loadMemberJoinRequests() {
  if (!isAdmin) return;
  const body = $("member-request-table-body");
  $("refresh-member-requests").disabled = true;
  $("member-request-count").textContent = "Đang tải yêu cầu…";
  try {
    const result = await callable("getPendingMemberJoinRequests")();
    const requests = result.data.requests || [];
    $("member-request-count").textContent = `${requests.length} yêu cầu đang chờ duyệt` ;
    if (!requests.length) {
      body.innerHTML = '<tr><td colspan="5" class="table-empty">Hiện không có yêu cầu đăng ký chờ duyệt.</td></tr>';
      return;
    }
    body.innerHTML = requests.map(item => `<tr data-uid="${escapeHTML(item.uid)}">
      <td><div class="account-primary">${escapeHTML(item.displayName || "Chưa có tên")}</div><div class="account-secondary">UID: ${escapeHTML(item.uid)}</div></td>
      <td>${escapeHTML(item.email || "—")}</td>
      <td>${item.submittedAt ? new Date(item.submittedAt).toLocaleString("vi-VN") : "—"}</td>
      <td><span class="account-flag">pending</span></td>
      <td><div class="review-actions"><button class="button button-primary approve-member" type="button">Duyệt</button><button class="button button-outline reject-member" type="button">Từ chối</button></div></td>
    </tr>`).join("");
    $("member-request-result").textContent = "Danh sách yêu cầu được tải từ memberJoinRequests.";
  } catch (error) {
    console.error(error);
    $("member-request-count").textContent = "Không tải được yêu cầu";
    $("member-request-result").textContent = `Lỗi: ${error.code || error.message}`;
    body.innerHTML = '<tr><td colspan="5" class="table-empty">Không thể tải danh sách yêu cầu.</td></tr>';
  } finally { $("refresh-member-requests").disabled = false; }
}

function showSignedOut() {
  currentUser = null;
  currentProfileData = null;
  currentProfileSource = null;
  renderMemberProfileCard(null, null, null);
  renderMemberProgressCard(null);
  renderMemberJoinState("signed_out");
  showAdminAccess(false);
  setCreationAccess(false);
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
  currentUser = user;
  loginButton.classList.add("hidden");
  $("account-chip").classList.remove("hidden");
  $("user-avatar").src = user.photoURL || "";
  $("user-label").textContent = user.displayName || user.email || "Tài khoản";
  $("session-title").textContent = `Xin chào, ${user.displayName || "thành viên XNC"}`;
  $("session-description").textContent = "Authentication thành công. Đang đọc hồ sơ và kiểm tra quyền truy cập.";
  $("auth-status").textContent = "Đã xác thực";
  $("profile-uid").textContent = user.uid;
  $("profile-email").textContent = user.email || "Không có email";
  $("profile-name").textContent = user.displayName || "Chưa thiết lập";
  try {
    const result = await readExistingProfile(user.uid);
    currentProfileData = result.data || null;
    currentProfileSource = result.collectionName || null;
    renderMemberCoreCards(user, currentProfileData, currentProfileSource);
    if (result.data) {
      const resolved = resolveRole(result.data);
      setCreationAccess((ROLE_LEVEL[resolved.role] ?? 0) >= ROLE_LEVEL.contributor && resolved.status === "approved");
      $("profile-source").textContent = result.collectionName;
      $("profile-role").textContent = resolved.role;
      $("profile-role-status").textContent = resolved.status;
      $("profile-status").textContent = `Hồ sơ: tìm thấy trong ${result.collectionName}`;
      $("profile-message").textContent = "Đã đọc hồ sơ thành công.";
      const tokenResult = await user.getIdTokenResult();
      showAdminAccess((String(user.email || "").toLowerCase() === BOOTSTRAP_ADMIN_EMAIL && user.emailVerified) || tokenResult.claims.xncAdmin === true);
    } else {
      setCreationAccess(false);
      $("profile-source").textContent = "Không tìm thấy";
      $("profile-role").textContent = "guest (mặc định hiển thị)";
      $("profile-role-status").textContent = "Chưa có hồ sơ";
      $("profile-status").textContent = "Hồ sơ: chưa có document phù hợp";
      $("profile-message").textContent = "Tài khoản đã đăng nhập nhưng chưa tìm thấy hồ sơ. Không tự tạo hồ sơ.";
      const tokenResult = await user.getIdTokenResult();
      showAdminAccess((String(user.email || "").toLowerCase() === BOOTSTRAP_ADMIN_EMAIL && user.emailVerified) || tokenResult.claims.xncAdmin === true);
    }
    if (isAdmin) { await loadAccounts(); await loadAdminMissions(); }
  } catch (error) {
    console.error("Profile read failed:", error);
    setCreationAccess(false);
    $("profile-source").textContent = "Đọc thất bại";
    $("profile-status").textContent = "Hồ sơ: lỗi truy cập";
    $("profile-message").textContent = `Không đọc được hồ sơ: ${error.code || error.message}. Kiểm tra Firestore Rules.`;
    // Bootstrap admin can still enter the panel; the callable will enforce server authorization.
    const tokenResult = await user.getIdTokenResult();
    showAdminAccess((String(user.email || "").toLowerCase() === BOOTSTRAP_ADMIN_EMAIL && user.emailVerified) || tokenResult.claims.xncAdmin === true);
  }
  await refreshMemberJoinState();
  if (isAdmin) await loadMemberJoinRequests();
}

function defaultRoleFor(account) {
  if (account.email.toLowerCase() === BOOTSTRAP_ADMIN_EMAIL) return "admin";
  if (account.role && ROLES.includes(account.role)) return account.role;
  if (account.email.toLowerCase() === "test@gmail.com") return "guest";
  return "member";
}

async function openMemberDetail(uid) {
  if (!isAdmin) return toast("Bạn không có quyền xem hồ sơ thành viên.");
  const account = accountCache.find(item => item.uid === uid);
  if (!account) return;
  const panel = $("member-detail-panel");
  const summary = $("member-detail-summary");
  const sourcesHost = $("member-detail-sources");
  panel.classList.remove("hidden");
  summary.innerHTML = `<div class="detail-loading">Đang đọc hồ sơ ${escapeHTML(account.displayName || account.email || uid)}…</div>`;
  sourcesHost.innerHTML = "";
  panel.scrollIntoView({ behavior: "smooth", block: "start" });
  const collections = ["users", "memberRequests", "contributorProfiles", "người dùng"];
  const results = await Promise.all(collections.map(async collectionName => {
    try {
      const snapshot = await getDoc(doc(db, collectionName, uid));
      return { collectionName, exists: snapshot.exists(), data: snapshot.exists() ? snapshot.data() : null, error: null };
    } catch (error) {
      return { collectionName, exists: false, data: null, error: error.code || error.message };
    }
  }));
  const member = results.find(item => item.collectionName === "memberRequests" && item.exists)?.data || {};
  const user = results.find(item => item.collectionName === "users" && item.exists)?.data || {};
  const legacy = results.find(item => item.collectionName === "người dùng" && item.exists)?.data || {};
  const contributor = results.find(item => item.collectionName === "contributorProfiles" && item.exists)?.data || {};
  const role = member.role || member.membership?.role || user.role || legacy.role || account.role || "guest";
  const status = member.status || member.membership?.status || user.status || legacy.status || account.status || "unknown";
  const idm = member.idm || member.joinCode || member.joincode || user.idm || legacy.idm || "Chưa có IDM";
  summary.innerHTML = `
    <div class="member-detail-identity">
      ${account.photoURL ? `<img src="${escapeHTML(account.photoURL)}" alt="" referrerpolicy="no-referrer">` : `<div class="member-detail-avatar">${escapeHTML((account.displayName || account.email || "?").slice(0,1).toUpperCase())}</div>`}
      <div><h3>${escapeHTML(account.displayName || member.displayName || user.displayName || "Chưa có tên")}</h3><p>${escapeHTML(account.email || member.email || "Không có email")}</p><p class="detail-uid">UID: ${escapeHTML(uid)}</p></div>
    </div>
    <div class="member-detail-chips"><span>Role: <b>${escapeHTML(role)}</b></span><span>Status: <b>${escapeHTML(status)}</b></span><span>IDM: <b>${escapeHTML(idm)}</b></span><span>Account: <b>${escapeHTML(member.accountStatus || user.accountStatus || "Chưa xác định")}</b></span></div>`;
  sourcesHost.innerHTML = results.map(result => {
    const label = result.exists ? "Đã tồn tại" : result.error ? `Không đọc được: ${result.error}` : "Chưa có document";
    const content = result.exists ? escapeHTML(JSON.stringify(result.data, null, 2)) : "—";
    return `<article class="member-source-card"><header><strong>${escapeHTML(result.collectionName)}</strong><span class="${result.exists ? "source-exists" : "source-missing"}">${escapeHTML(label)}</span></header><pre>${content}</pre></article>`;
  }).join("");
}
$("close-member-detail")?.addEventListener("click", () => $("member-detail-panel").classList.add("hidden"));

function renderAccounts() {
  const body = $("account-table-body");
  if (!accountCache.length) {
    body.innerHTML = '<tr><td colspan="5" class="table-empty">Không tìm thấy tài khoản Authentication.</td></tr>';
    return;
  }
  body.innerHTML = accountCache.map(account => {
    const role = ROLES.includes(account.role) ? account.role : defaultRoleFor(account);
    const status = STATUSES.includes(account.status) ? account.status : (role === "guest" ? "none" : "approved");
    const roleOptions = ROLES.map(item => `<option value="${item}" ${item === role ? "selected" : ""}>${item}</option>`).join("");
    const statusOptions = STATUSES.map(item => `<option value="${item}" ${item === status ? "selected" : ""}>${item}</option>`).join("");
    const sourceLabel = account.hasMemberRequest ? "memberRequests" : account.profileSource === "none" ? "Chưa có hồ sơ" : `${account.profileSource} · chưa đồng bộ`;
    return `<tr data-uid="${escapeHTML(account.uid)}">
      <td><div class="account-primary">${escapeHTML(account.displayName || "Chưa có tên")}</div><div class="account-secondary">${escapeHTML(account.email || "Không có email")}</div><div class="account-secondary">UID: ${escapeHTML(account.uid)}</div></td>
      <td><span class="account-flag">${escapeHTML(sourceLabel)}</span></td>
      <td><select class="role-select" aria-label="Vai trò">${roleOptions}</select></td>
      <td><select class="status-select" aria-label="Trạng thái">${statusOptions}</select></td>
      <td><button class="button button-outline view-account-detail" type="button">Chi tiết</button> <button class="button button-outline save-account" ${account.email.toLowerCase() === BOOTSTRAP_ADMIN_EMAIL ? "disabled title=\"Tài khoản Admin gốc không thể hạ quyền\"" : ""}>Lưu quyền</button></td>
    </tr>`;
  }).join("");
}

async function loadAccounts() {
  if (!isAdmin) return;
  $("refresh-accounts").disabled = true;
  $("admin-count").textContent = "Đang tải tài khoản…";
  try {
    const result = await callable("listXncAccounts")();
    accountCache = result.data.accounts || [];
    $("admin-count").textContent = `${accountCache.length} tài khoản Authentication · ${accountCache.filter(a => !a.hasMemberRequest).length} hồ sơ cần khởi tạo`;
    $("admin-note").textContent = "Danh sách lấy trực tiếp từ Firebase Authentication; hồ sơ được đối chiếu với memberRequests, users và người dùng.";
    renderAccounts();
    $("admin-result").textContent = "Đã tải danh sách. Các document đã tồn tại trong memberRequests sẽ không bị ghi đè khi khởi tạo.";
  } catch (error) {
    console.error(error);
    $("admin-count").textContent = "Không tải được danh sách";
    $("admin-result").textContent = `Lỗi: ${error.code || error.message}. Kiểm tra Cloud Functions đã deploy và quyền Admin.`;
    toast("Không thể tải danh sách tài khoản.");
  } finally {
    $("refresh-accounts").disabled = false;
  }
}

loginButton.addEventListener("click", async () => {
  loginButton.disabled = true;
  try { await signInWithPopup(auth, googleProvider); }
  catch (error) { console.error(error); toast(`Đăng nhập thất bại: ${error.code || error.message}`); }
  finally { loginButton.disabled = false; }
});
logoutButton.addEventListener("click", async () => {
  try { await signOut(auth); toast("Đã đăng xuất."); }
  catch (error) { toast(`Đăng xuất thất bại: ${error.message}`); }
});

$("youtube-confirm").addEventListener("change", event => {
  $("submit-member-request").disabled = !event.target.checked;
});
$("submit-member-request").addEventListener("click", async () => {
  if (!currentUser) return toast("Vui lòng đăng nhập trước.");
  if (!$("youtube-confirm").checked) return toast("Vui lòng xác nhận đăng ký theo dõi kênh YouTube.");
  const button = $("submit-member-request");
  button.disabled = true;
  try {
    const result = await callable("submitMemberRequest")({ youtubeSubscribedConfirmed: true });
    toast(result.data.message || "Đã gửi yêu cầu đăng ký.");
    await refreshMemberJoinState();
  } catch (error) {
    console.error(error);
    toast(`Không gửi được yêu cầu: ${error.code || error.message}`);
    button.disabled = false;
  }
});
$("refresh-member-requests").addEventListener("click", loadMemberJoinRequests);
$("member-request-table-body").addEventListener("click", async event => {
  const approve = event.target.closest(".approve-member");
  const reject = event.target.closest(".reject-member");
  const button = approve || reject;
  if (!button) return;
  const row = button.closest("tr");
  const uid = row?.dataset.uid;
  if (!uid) return;
  const decision = approve ? "approve" : "reject";
  const note = decision === "reject" ? (window.prompt("Ghi chú từ chối (không bắt buộc):", "") || "") : "";
  if (decision === "reject" && !window.confirm("Xác nhận từ chối yêu cầu đăng ký này?")) return;
  if (decision === "approve" && !window.confirm("Xác nhận duyệt và cấp quyền Member cho tài khoản này?")) return;
  button.disabled = true;
  try {
    const result = await callable("reviewMemberJoinRequest")({ uid, decision, note });
    $("member-request-result").textContent = result.data.message || "Đã xử lý yêu cầu.";
    toast(result.data.message || "Đã xử lý yêu cầu.");
    await Promise.all([loadMemberJoinRequests(), loadAccounts()]);
  } catch (error) {
    console.error(error);
    $("member-request-result").textContent = `Xử lý thất bại: ${error.code || error.message}`;
    toast("Không thể xử lý yêu cầu đăng ký.");
    button.disabled = false;
  }
});

$("refresh-accounts").addEventListener("click", loadAccounts);
function renderProfileAudit() {
  const host = $("profile-audit-results");
  const rows = profileAuditResults.filter(item => item.missingFields?.length);
  if (!rows.length) { host.textContent = "Không tìm thấy field thiếu trong các hồ sơ đã quét."; $("update-selected-profiles").disabled = true; return; }
  host.innerHTML = `<div class="account-table-wrap"><table class="account-table"><thead><tr><th>Chọn</th><th>Tài khoản</th><th>Role / Status</th><th>Field thiếu</th></tr></thead><tbody>${rows.map(item => `<tr><td><input class="profile-audit-check" type="checkbox" value="${escapeHTML(item.uid)}" ${item.blocked || !item.memberExists ? "disabled" : ""}></td><td><strong>${escapeHTML(item.displayName || item.email || item.uid)}</strong><div class="account-secondary">${escapeHTML(item.email || item.uid)}</div></td><td>${escapeHTML(item.role || "guest")} / ${escapeHTML(item.status || "none")}${item.blocked ? " · Tài khoản đang khóa/tạm khóa" : ""}</td><td><div class="audit-field-list">${item.missingFields.map(field => `<code>${escapeHTML(field)}</code>`).join(" ")}${!item.memberExists ? "<small> · Dùng nút Khởi tạo hồ sơ riêng</small>" : ""}</div></td></tr>`).join("")}</tbody></table></div>`;
  $("update-selected-profiles").disabled = true;
  $("select-profile-audit-all").disabled = !rows.some(item => item.memberExists && !item.blocked);
  $("clear-profile-audit-selection").disabled = false;
}
$("audit-profile-fields")?.addEventListener("click", async () => {
  if (!isAdmin) return toast("Bạn không có quyền quản trị.");
  if (!accountCache.length) await loadAccounts();
  const button = $("audit-profile-fields"); button.disabled = true;
  $("profile-audit-results").textContent = "Đang quét field của từng UID…";
  try {
    const result = await callable("auditSelectedXncAccountProfiles")({ uids: accountCache.map(a => a.uid) });
    profileAuditResults = result.data.results || [];
    const count = profileAuditResults.filter(x => x.missingFields?.length).length;
    $("profile-audit-summary").textContent = `Đã kiểm tra ${result.data.totalChecked || 0} tài khoản · ${count} tài khoản có field thiếu · chưa ghi dữ liệu.`;
    renderProfileAudit();
  } catch (error) { console.error(error); $("profile-audit-results").textContent = `Kiểm tra thất bại: ${error.code || error.message}`; }
  finally { button.disabled = false; }
});
$("select-profile-audit-all")?.addEventListener("click", () => { document.querySelectorAll(".profile-audit-check:not(:disabled)").forEach(input => { input.checked = true; }); });
$("clear-profile-audit-selection")?.addEventListener("click", () => { document.querySelectorAll(".profile-audit-check").forEach(input => { input.checked = false; }); });
$("profile-audit-results")?.addEventListener("change", event => { if (event.target.matches(".profile-audit-check")) { const selected = document.querySelectorAll(".profile-audit-check:checked").length; $("update-selected-profiles").disabled = selected === 0; } });
$("update-selected-profiles")?.addEventListener("click", async () => {
  const uids = [...document.querySelectorAll(".profile-audit-check:checked:not(:disabled)")].map(input => input.value);
  if (!uids.length) return toast("Chưa chọn tài khoản nào.");
  const names = uids.map(uid => profileAuditResults.find(x => x.uid === uid)?.displayName || uid);
  if (!window.confirm(`Chỉ cập nhật ${uids.length} tài khoản đã chọn?\n\n${names.join("\n")}\n\nChỉ field đang thiếu được bổ sung. IDM và dữ liệu hiện có được giữ nguyên.`)) return;
  const button = $("update-selected-profiles"); button.disabled = true;
  try {
    const result = await callable("repairSelectedXncAccountProfiles")({ uids });
    const updated = result.data.updated || 0;
    $("profile-audit-results").textContent = `Hoàn tất: ${updated}/${uids.length} tài khoản được bổ sung field thiếu. Đang quét lại…`;
    const audit = await callable("auditSelectedXncAccountProfiles")({ uids });
    profileAuditResults = audit.data.results || [];
    $("profile-audit-summary").textContent = `Đã cập nhật ${updated} tài khoản · quét lại ${uids.length} tài khoản.`;
    renderProfileAudit();
    await loadAccounts();
  } catch (error) { console.error(error); $("profile-audit-results").textContent = `Cập nhật thất bại: ${error.code || error.message}`; }
  finally { button.disabled = false; }
});
$("initialize-accounts").addEventListener("click", async () => {
  if (!isAdmin) return toast("Bạn không có quyền quản trị.");
  const missing = accountCache.filter(account => !account.hasMemberRequest);
  if (!missing.length) return toast("Tất cả tài khoản đã có hồ sơ memberRequests.");
  const accounts = missing.map(account => ({ uid: account.uid, role: defaultRoleFor(account) }));
  const summary = accounts.map(item => {
    const account = missing.find(a => a.uid === item.uid);
    return `${account.email || item.uid} → ${item.role}`;
  }).join("\n");
  if (!window.confirm(`Tạo ${accounts.length} hồ sơ memberRequests còn thiếu?\n\n${summary}\n\nHồ sơ hiện có sẽ được giữ nguyên.`)) return;
  const button = $("initialize-accounts");
  button.disabled = true;
  try {
    const result = await callable("initializeXncAccountProfiles")({ accounts });
    $("admin-result").textContent = `Hoàn tất: tạo mới ${result.data.created}; giữ nguyên ${result.data.kept} hồ sơ đã tồn tại.`;
    toast(`Đã khởi tạo ${result.data.created} hồ sơ.`);
    await loadAccounts();
  } catch (error) {
    console.error(error);
    $("admin-result").textContent = `Khởi tạo thất bại: ${error.code || error.message}`;
    toast("Khởi tạo hồ sơ thất bại.");
  } finally { button.disabled = false; }
});

$("account-table-body").addEventListener("click", async event => {
  const detailButton = event.target.closest(".view-account-detail");
  if (detailButton) {
    const uid = detailButton.closest("tr")?.dataset.uid;
    if (uid) await openMemberDetail(uid);
    return;
  }
  const button = event.target.closest(".save-account");
  if (!button) return;
  const row = button.closest("tr");
  const uid = row.dataset.uid;
  const account = accountCache.find(item => item.uid === uid);
  if (!account) return;
  const role = row.querySelector(".role-select").value;
  const status = row.querySelector(".status-select").value;
  if (account.email.toLowerCase() === BOOTSTRAP_ADMIN_EMAIL && role !== "admin") return toast("Không thể hạ quyền Admin gốc.");
  button.disabled = true;
  try {
    await callable("updateXncAccountRole")({ uid, role, status });
    $("admin-result").textContent = `Đã cập nhật ${account.email}: role=${role}, status=${status}.`;
    toast("Đã cập nhật quyền tài khoản.");
    await loadAccounts();
  } catch (error) {
    console.error(error);
    $("admin-result").textContent = `Cập nhật thất bại: ${error.code || error.message}`;
    toast("Không thể cập nhật quyền.");
  } finally { button.disabled = false; }
});

async function loadCreatorMissions() {
  if (!currentUser) return; const host=$("creator-mission-list"); if(!host)return;
  try { const snap=await getDocs(query(collection(db,"missions"),where("createdBy.uid","==",currentUser.uid))); const rows=snap.docs.map(d=>({id:d.id,...d.data()}));
    host.innerHTML=rows.length?rows.map(m=>`<article class="mission-card"><div class="mission-card-top"><span>${escapeHTML(m.budget?.source||"creator")}</span><span>${escapeHTML(m.status||"draft")}</span></div><h3>${escapeHTML(m.title||"Nhiệm vụ")}</h3><p>${escapeHTML(m.description||"")}</p><small>Mã: ${escapeHTML(m.missionCode||m.id)}</small><p><strong>Điều kiện:</strong> ${escapeHTML(m.participationConditions||"Chưa khai báo")}</p><p><strong>Thưởng:</strong> ${(m.rewardsPerParticipant||[]).map(r=>`${Number(r.amount)} ${escapeHTML(r.type)}`).join(" + ")||"Chưa có"}</p></article>`).join(""):`<div class="mission-empty">Bạn chưa tạo nhiệm vụ nào.</div>`;
  } catch(e){host.textContent=`Lỗi tải: ${e.code||e.message}`;}
}
const rewardRowsHost = $("mission-reward-rows");
$("add-mission-reward")?.addEventListener("click", () => {
  if (!rewardRowsHost) return;
  const row = document.createElement("div");
  row.className = "mission-reward-row";
  row.innerHTML = `<label>Loại thưởng<select name="rewardType"><option value="coin">Coin</option><option value="xp">XP</option></select></label><label>Số lượng<input name="rewardAmount" type="number" min="1" max="1000000" value="100" required></label><button type="button" class="button button-outline remove-mission-reward">Xóa</button>`;
  rewardRowsHost.appendChild(row);
});
rewardRowsHost?.addEventListener("click", event => {
  const remove = event.target.closest(".remove-mission-reward");
  if (!remove) return;
  if (rewardRowsHost.querySelectorAll(".mission-reward-row").length <= 1) {
    toast("Nhiệm vụ cần ít nhất một loại phần thưởng.");
    return;
  }
  remove.closest(".mission-reward-row")?.remove();
});

$("creator-mission-form")?.addEventListener("submit", async event => {
  event.preventDefault();
  if (!currentUser || !canAccessCreation) return toast("Cần quyền Contributor trở lên.");
  const form = event.currentTarget;
  const data = new FormData(form);
  const budgetSource = String(data.get("budgetSource") || "creator");
  const maxParticipants = Number(data.get("maxParticipants"));
  const durationDays = Number(data.get("durationDays"));
  const rewardRows = [...form.querySelectorAll(".mission-reward-row")];
  const rewardsPerParticipant = rewardRows.map(row => ({
    type: String(row.querySelector('[name="rewardType"]')?.value || ""),
    amount: Number(row.querySelector('[name="rewardAmount"]')?.value)
  }));
  const validTypes = new Set(["coin", "xp"]);
  if (!rewardsPerParticipant.length || rewardsPerParticipant.some(r => !validTypes.has(r.type) || !Number.isSafeInteger(r.amount) || r.amount < 1 || r.amount > 1000000)) {
    $("creator-mission-feedback").textContent = "Phần thưởng không hợp lệ. Kiểm tra từng loại và số lượng.";
    return;
  }
  if (!Number.isInteger(maxParticipants) || maxParticipants < 1 || maxParticipants > 10) {
    $("creator-mission-feedback").textContent = "Số người tham gia phải từ 1 đến 10 ở bản thiết lập hiện tại.";
    return;
  }
  if (budgetSource === "creator" && ![3, 4, 5].includes(durationDays)) {
    $("creator-mission-feedback").textContent = "Nhiệm vụ dùng tài nguyên người tạo chỉ được chọn 3–5 ngày.";
    return;
  }
  const conditions = String(data.get("participationConditions") || "").trim();
  if (!conditions) {
    $("creator-mission-feedback").textContent = "Vui lòng nhập điều kiện tham gia.";
    return;
  }
  const button = form.querySelector('button[type="submit"]');
  button.disabled = true;
  $("creator-mission-feedback").textContent = "Đang lưu bản nháp…";
  try {
    const { addDoc, updateDoc } = await import("./firebase/client.js");
    const totalByType = Object.fromEntries(["coin", "xp"].map(type => [
      type,
      rewardsPerParticipant.filter(r => r.type === type).reduce((sum, r) => sum + r.amount, 0)
    ]));
    const created = await addDoc(collection(db, "missions"), {
      title: String(data.get("title") || "").trim(),
      description: String(data.get("description") || "").trim(),
      participationConditions: conditions,
      createdBy: { uid: currentUser.uid, email: currentUser.email || "", displayName: currentUser.displayName || "" },
      rewardsPerParticipant,
      budget: {
        source: budgetSource,
        totals: budgetSource === "creator" ? {
          coin: totalByType.coin * maxParticipants,
          xp: totalByType.xp * maxParticipants
        } : null,
        status: "not_reserved"
      },
      participantPolicy: { minParticipants: 1, maxParticipants: budgetSource === "creator" ? maxParticipants : null, unlimited: budgetSource === "system" },
      durationPolicy: budgetSource === "creator"
        ? { mode: "fixed", durationDays, editableBy: "creator_before_submission" }
        : { mode: "admin_controlled", durationDays: null, editableBy: "admin_founder" },
      status: budgetSource === "creator" ? "draft" : "pending_admin",
      createdAt: new Date(),
      updatedAt: new Date()
    });
    const now = new Date();
    const dateKey = `${now.getFullYear()}${String(now.getMonth()+1).padStart(2,"0")}${String(now.getDate()).padStart(2,"0")}`;
    const missionCode = `XNC-MSN-${dateKey}-${created.id.slice(0,6).toUpperCase()}`;
    await updateDoc(doc(db, "missions", created.id), { missionCode, updatedAt: new Date() });
    $("creator-mission-feedback").textContent = `Đã lưu nhiệm vụ ${missionCode}. Mã ID duy nhất: ${created.id}. Chưa khóa ngân sách và chưa mở cho người tham gia.`;
    form.reset();
    rewardRowsHost.innerHTML = `<div class="mission-reward-row"><label>Loại thưởng<select name="rewardType"><option value="coin">Coin</option><option value="xp">XP</option></select></label><label>Số lượng<input name="rewardAmount" type="number" min="1" max="1000000" value="100" required></label><button type="button" class="button button-outline remove-mission-reward">Xóa</button></div>`;
    await loadCreatorMissions();
  } catch (error) {
    console.error("Mission draft save failed:", error);
    $("creator-mission-feedback").textContent = `Không lưu được nhiệm vụ: ${error.code || error.message}`;
  } finally {
    button.disabled = false;
  }
});
async function loadAdminMissions(){
  if(!isAdmin)return;
  const host=$("admin-mission-list"); if(!host)return;
  host.textContent="Đang tải…";
  try{
    const snap=await getDocs(collection(db,"missions"));
    const rows=snap.docs.map(d=>({id:d.id,...d.data()}));
    host.innerHTML=rows.length?rows.map(m=>{
      const systemFunded=String(m.budget?.source||"")==="system";
      const rewards=(m.rewardsPerParticipant||[]).map(r=>`${Number(r.amount)||0} ${escapeHTML(r.type||"")}`).join(" + ")||"Chưa cấu hình";
      const base=(m.rewardsPerParticipant||[]).reduce((a,r)=>{const t=String(r.type||"").toLowerCase();if(["coin","xp"].includes(t))a[t]+=Number(r.amount)||0;return a;},{coin:0,xp:0});
      return `<article class="mission-card" data-admin-mission="${escapeHTML(m.id)}" data-system-funded="${systemFunded}">
        <div class="mission-card-top"><span>${systemFunded?"Ngân sách hệ thống":"Tài nguyên người tạo"}</span><span>${escapeHTML(m.status||"draft")}</span></div>
        <h3>${escapeHTML(m.title||"Nhiệm vụ")}</h3><p>${escapeHTML(m.description||"")}</p>
        <small>Người tạo: ${escapeHTML(m.createdBy?.displayName||m.createdBy?.email||m.createdBy?.uid||"—")}</small>
        <p><strong>Thưởng mỗi người:</strong> ${rewards}</p>
        ${systemFunded&&["draft","pending_admin","pending_review"].includes(m.status)?`<div class="creator-approval-config"><strong>Thưởng người tạo khi duyệt</strong><small>Tính trên phần thưởng của một người: ${base.coin} Coin + ${base.xp} XP</small>
          <label>Tỷ lệ thưởng<select class="creator-reward-mode"><option value="20">20%</option><option value="40">40%</option><option value="60">60%</option><option value="custom">Tùy chỉnh giá trị</option></select></label>
          <div class="creator-reward-custom hidden"><label>Coin<input class="creator-custom-coin" type="number" min="0" max="1000000" step="1" value="0"></label><label>XP<input class="creator-custom-xp" type="number" min="0" max="1000000" step="1" value="0"></label></div>
          <small class="creator-reward-preview">Dự kiến: ${Math.floor(base.coin*.2)} Coin + ${Math.floor(base.xp*.2)} XP</small></div>`:""}
        ${m.creatorApprovalReward?`<p><strong>Thưởng người tạo:</strong> ${Number(m.creatorApprovalReward.coin||0)} Coin + ${Number(m.creatorApprovalReward.xp||0)} XP (${escapeHTML(m.creatorApprovalReward.mode||"—")})</p>`:""}
        <div class="mission-admin-actions">${["draft","pending_admin","pending_auto_review","pending_review"].includes(m.status)?'<button class="button button-primary" data-mission-decision="approve">Duyệt & mở</button><button class="button button-outline" data-mission-decision="reject">Từ chối</button>':''}${m.status==="approved"&&systemFunded&&m.creatorRewardStatus!=="granted"?'<button class="button button-primary" data-mission-decision="grant_creator_reward">Cấp bù thưởng người tạo</button>':''}${!["cancelled","closed","rejected"].includes(m.status)?'<button class="button button-outline" data-mission-decision="cancel">Hủy</button>':''}</div>
      </article>`;
    }).join(""):`<div class="mission-empty">Chưa có nhiệm vụ.</div>`;
  }catch(e){host.textContent=`Lỗi tải: ${e.code||e.message}`;}
}
$("refresh-missions")?.addEventListener("click",loadAdminMissions);
$("admin-mission-list")?.addEventListener("change",e=>{
  const card=e.target.closest("[data-admin-mission]"); if(!card)return;
  const mode=card.querySelector(".creator-reward-mode");
  const custom=card.querySelector(".creator-reward-custom");
  const preview=card.querySelector(".creator-reward-preview");
  if(!mode||!preview)return;
  const base=(card.querySelector("p strong")?.parentElement?.textContent||"");
  const rewardLine=card.querySelector("p strong")?.parentElement;
  const txt=rewardLine?.textContent||"";
  const coin=Number((txt.match(/ (\d+)\s*Coin/i)||[])[1]||0);
  const xp=Number((txt.match(/ (\d+)\s*XP/i)||[])[1]||0);
  custom?.classList.toggle("hidden",mode.value!=="custom");
  if(mode.value==="custom") preview.textContent=`Tùy chỉnh: ${card.querySelector(".creator-custom-coin")?.value||0} Coin + ${card.querySelector(".creator-custom-xp")?.value||0} XP`;
  else preview.textContent=`Dự kiến: ${Math.floor(coin*Number(mode.value)/100)} Coin + ${Math.floor(xp*Number(mode.value)/100)} XP`;
});
$("admin-mission-list")?.addEventListener("input",e=>{
  if(!e.target.matches(".creator-custom-coin,.creator-custom-xp"))return;
  const card=e.target.closest("[data-admin-mission]");
  const preview=card?.querySelector(".creator-reward-preview");
  if(preview)preview.textContent=`Tùy chỉnh: ${card.querySelector(".creator-custom-coin")?.value||0} Coin + ${card.querySelector(".creator-custom-xp")?.value||0} XP`;
});
$("admin-mission-list")?.addEventListener("click",async e=>{
  const b=e.target.closest("[data-mission-decision]"); if(!b||!isAdmin)return;
  const card=b.closest("[data-admin-mission]"),id=card?.dataset.adminMission,decision=b.dataset.missionDecision;
  if(!id)return;
  let rewardMode="none",customRewards={coin:0,xp:0};
  if(["approve","grant_creator_reward"].includes(decision)&&card.dataset.systemFunded==="true"){
    rewardMode=card.querySelector(".creator-reward-mode")?.value||"20";
    if(rewardMode==="custom"){
      customRewards={coin:Number(card.querySelector(".creator-custom-coin")?.value||0),xp:Number(card.querySelector(".creator-custom-xp")?.value||0)};
      if(![customRewards.coin,customRewards.xp].every(v=>Number.isSafeInteger(v)&&v>=0&&v<=1000000))return toast("Giá trị thưởng tùy chỉnh không hợp lệ.");
    }
  }
  const summary=["approve","grant_creator_reward"].includes(decision)&&card.dataset.systemFunded==="true"?`\nThưởng người tạo: ${rewardMode==="custom"?`${customRewards.coin} Coin + ${customRewards.xp} XP`:`${rewardMode}% theo thưởng của một người`}`:"";
  if(!confirm(`Xác nhận ${decision} nhiệm vụ này?${summary}`))return;
  b.disabled=true;
  try{
    const {httpsCallable,functions}=await import("./firebase/client.js");
    const review=httpsCallable(functions,"reviewXncMission");
    const response=await review({missionId:id,decision,action:decision,rewardMode,customRewards});
    const data=response.data||{};
    $("admin-mission-feedback").textContent=["approve","grant_creator_reward"].includes(decision)?`Đã xử lý. Thưởng người tạo: ${Number(data.creatorReward?.coin||0)} Coin + ${Number(data.creatorReward?.xp||0)} XP.`:`Đã cập nhật: ${data.status||decision}`;
    await loadAdminMissions();
  }catch(err){console.error("Mission governance failed",err);$("admin-mission-feedback").textContent=`Không cập nhật được: ${err.code||err.message}`;}
  finally{b.disabled=false;}
});

onAuthStateChanged(auth, async user => {
  if (user) {
    setConnection("Firebase đã kết nối", "ok");
    await showSignedIn(user);
  } else {
    setConnection("Firebase sẵn sàng", "ok");
    showSignedOut();
  }
});

setupCommunity();
setupMemberSpace();
setupSocialSpace();

document.querySelectorAll("[data-area]").forEach(button => {
  button.addEventListener("click", () => {
    const area = button.dataset.area;
    if (area === "admin" && !isAdmin) return toast("Bạn không có quyền truy cập Admin.");
    if (area === "creation" && !canAccessCreation) return toast("Creation chỉ dành cho Contributor trở lên đã được duyệt.");
    setActiveArea(area);
    if (area === "creation") loadCreatorMissions();
    if (area === "admin" && isAdmin) { setupAdminTabs(); if (!accountCache.length) loadAccounts(); loadMemberJoinRequests(); loadAdminMissions(); }
  });
});

// Accessible keyboard navigation for the currently visible navigation tabs.
document.querySelectorAll(".nav-item").forEach(tab => {
  tab.addEventListener("keydown", event => {
    if (!["ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key)) return;
    const visibleTabs = [...document.querySelectorAll(".nav-item")]
      .filter(item => !item.classList.contains("hidden"));
    if (!visibleTabs.length) return;
    event.preventDefault();
    const currentIndex = visibleTabs.indexOf(tab);
    if (currentIndex < 0) return;
    let nextIndex = currentIndex;
    if (event.key === "ArrowRight") nextIndex = (currentIndex + 1) % visibleTabs.length;
    if (event.key === "ArrowLeft") nextIndex = (currentIndex - 1 + visibleTabs.length) % visibleTabs.length;
    if (event.key === "Home") nextIndex = 0;
    if (event.key === "End") nextIndex = visibleTabs.length - 1;
    const nextTab = visibleTabs[nextIndex];
    nextTab.focus();
    if (nextTab.dataset.area === "creation" && !canAccessCreation) return;
    setActiveArea(nextTab.dataset.area);
    if (nextTab.dataset.area === "admin" && isAdmin) { setupAdminTabs(); if (!accountCache.length) loadAccounts(); loadMemberJoinRequests(); loadAdminMissions(); }
  });
});


let missingIdmAudit = [];
async function checkMissingIdm() {
  if (!isAdmin) return;
  const checkButton = $("check-missing-idm");
  const backfillButton = $("backfill-missing-idm");
  const host = $("idm-audit-results");
  checkButton.disabled = true;
  backfillButton.disabled = true;
  host.textContent = "Đang kiểm tra các Member đã duyệt chưa có IDM…";
  try {
    const result = await callable("checkApprovedMembersMissingIdm")();
    missingIdmAudit = result.data.members || [];
    $("idm-audit-summary").textContent = `${result.data.totalApproved || 0} hồ sơ đã duyệt · ${missingIdmAudit.length} hồ sơ chưa có IDM.`;
    if (!missingIdmAudit.length) {
      host.textContent = "Không có hồ sơ thiếu IDM. Mọi mã XNC hiện có đang được khóa và giữ nguyên.";
      return;
    }
    host.innerHTML = `<div class="account-table-wrap"><table class="account-table"><thead><tr><th>Thành viên</th><th>Email</th><th>UID</th></tr></thead><tbody>${missingIdmAudit.map(item => `<tr><td>${escapeHTML(item.displayName)}</td><td>${escapeHTML(item.email || "—")}</td><td>${escapeHTML(item.uid)}</td></tr>`).join("")}</tbody></table></div>`;
    backfillButton.disabled = false;
  } catch (error) {
    host.textContent = `Không kiểm tra được IDM: ${error.code || error.message}`;
  } finally {
    checkButton.disabled = false;
  }
}
$("check-missing-idm")?.addEventListener("click", checkMissingIdm);
$("backfill-missing-idm")?.addEventListener("click", async event => {
  if (!isAdmin || !missingIdmAudit.length) return;
  const confirmed = window.confirm(`Sẽ cấp IDM cho ${missingIdmAudit.length} hồ sơ đã duyệt đang thiếu mã. Mọi mã bắt đầu bằng XNC được khóa vĩnh viễn và không bị thay đổi. Chỉ hồ sơ chưa có mã mới được cấp. Tiếp tục?`);
  if (!confirmed) return;
  const button = event.currentTarget;
  button.disabled = true;
  $("check-missing-idm").disabled = true;
  $("idm-audit-results").textContent = "Đang cấp IDM cho các hồ sơ còn thiếu…";
  try {
    const result = await callable("backfillMissingMemberIdm")();
    $("idm-audit-results").textContent = `Hoàn tất: đã cấp ${result.data.created || 0} IDM; bỏ qua ${result.data.skipped || 0} hồ sơ. Đang kiểm tra lại…`;
    await checkMissingIdm();
    await loadAccounts();
    toast(`Đã cấp ${result.data.created || 0} IDM mới.`);
  } catch (error) {
    $("idm-audit-results").textContent = `Không hoàn tất: ${error.code || error.message}`;
    button.disabled = false;
  } finally {
    $("check-missing-idm").disabled = false;
  }
});

let initialArea = "experience";
try {
  const savedArea = localStorage.getItem(AREA_STORAGE_KEY);
  if (savedArea === "experience" || savedArea === "creation") initialArea = savedArea;
} catch (error) {
  console.warn("Could not restore selected XNC area:", error);
}
setActiveArea(initialArea, { persist: false });
setConnection("Đang kết nối Firebase", "pending");
