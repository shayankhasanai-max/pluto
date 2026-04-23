
const API_BASE = localStorage.getItem("missile_api_base") || `${window.location.protocol}//${window.location.hostname || "localhost"}:8787`;
const SESSION_KEY = "missile_session";

const state = {
  mode: "login",
  user: null,
  token: null,
  unlocked: false,
  chats: [],
  activeEmail: null,
  messages: [],
  pendingMedia: null,
  mobileChatOpen: false,
  eventSource: null,
  pendingRemoteCandidates: [],
  call: {
    active: false,
    phase: "idle",
    targetEmail: null,
    mediaMode: "audio",
    muted: false,
    statusText: "Idle",
    startedAt: null,
    seconds: 0,
    timerId: null,
    peer: null,
    localStream: null,
    pendingOffer: null
  }
};

const el = {
  authScreen: document.getElementById("authScreen"),
  lockScreen: document.getElementById("lockScreen"),
  chatScreen: document.getElementById("chatScreen"),
  contactsList: document.getElementById("contactsList"),
  activeChatTitle: document.getElementById("activeChatTitle"),
  activeChatSubtitle: document.getElementById("activeChatSubtitle"),
  messages: document.getElementById("messages"),
  contactForm: document.getElementById("contactForm"),
  messageForm: document.getElementById("messageForm"),
  messageInput: document.getElementById("messageInput"),
  mediaInput: document.getElementById("mediaInput"),
  logoutBtn: document.getElementById("logoutBtn"),
  changePinBtn: document.getElementById("changePinBtn"),
  audioCallBtn: document.getElementById("audioCallBtn"),
  videoCallBtn: document.getElementById("videoCallBtn"),
  mobileBackBtn: document.getElementById("mobileBackBtn"),
  callOverlay: document.getElementById("callOverlay"),
  callTypeLabel: document.getElementById("callTypeLabel"),
  callContactName: document.getElementById("callContactName"),
  callStatus: document.getElementById("callStatus"),
  callTimer: document.getElementById("callTimer"),
  callVideoWrap: document.getElementById("callVideoWrap"),
  localVideo: document.getElementById("localVideo"),
  remoteVideo: document.getElementById("remoteVideo"),
  muteCallBtn: document.getElementById("muteCallBtn"),
  endCallBtn: document.getElementById("endCallBtn"),
  acceptCallBtn: document.getElementById("acceptCallBtn"),
  declineCallBtn: document.getElementById("declineCallBtn"),
  remoteAudio: document.getElementById("remoteAudio")
};

function escapeHtml(v) {
  return String(v)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

function setSession(token, user) {
  state.token = token;
  state.user = user;
  sessionStorage.setItem(SESSION_KEY, JSON.stringify({ token, user }));
}

function clearSession() {
  state.token = null;
  state.user = null;
  state.unlocked = false;
  sessionStorage.removeItem(SESSION_KEY);
}

function restoreSession() {
  const raw = sessionStorage.getItem(SESSION_KEY);
  if (!raw) return false;
  try {
    const parsed = JSON.parse(raw);
    state.token = parsed.token;
    state.user = parsed.user;
    return !!(state.token && state.user);
  } catch {
    return false;
  }
}

async function api(path, options = {}) {
  const method = options.method || "GET";
  const body = options.body ? JSON.stringify(options.body) : undefined;
  const res = await fetch(`${API_BASE}${path}`, {
    method,
    headers: {
      "Content-Type": "application/json"
    },
    body
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data.error || `Request failed (${res.status})`);
  }
  return data;
}

function isMobileView() {
  return window.matchMedia("(max-width: 860px)").matches;
}

function updateMobileLayout() {
  const listOpen = isMobileView() && !state.mobileChatOpen;
  const chatOpen = isMobileView() && state.mobileChatOpen;
  el.chatScreen.classList.toggle("mobile-list-open", listOpen);
  el.chatScreen.classList.toggle("mobile-chat-open", chatOpen);
  el.mobileBackBtn.classList.toggle("hidden", !chatOpen);
}

function activeChat() {
  return state.chats.find((c) => c.email === state.activeEmail) || null;
}

function ensureHeaderUtilityButtons() {
  const headerActions = document.querySelector(".header-actions");
  if (!headerActions) return;

  if (!document.getElementById("addKnownBtn")) {
    const addBtn = document.createElement("button");
    addBtn.id = "addKnownBtn";
    addBtn.type = "button";
    addBtn.className = "btn btn-ghost hidden";
    addBtn.textContent = "Add Contact";
    addBtn.onclick = addActiveToContacts;
    headerActions.appendChild(addBtn);
  }

  if (!document.getElementById("blockBtn")) {
    const blockBtn = document.createElement("button");
    blockBtn.id = "blockBtn";
    blockBtn.type = "button";
    blockBtn.className = "btn btn-ghost hidden";
    blockBtn.textContent = "Block";
    blockBtn.onclick = toggleBlockActiveContact;
    headerActions.appendChild(blockBtn);
  }
}

function renderAuth() {
  el.authScreen.classList.remove("hidden");
  el.lockScreen.classList.add("hidden");
  el.chatScreen.classList.add("hidden");

  const isSignup = state.mode === "signup";
  el.authScreen.innerHTML = `
    <div class="card auth-card">
      <h2>${isSignup ? "Create account" : "Welcome back"}</h2>
      <p class="meta">${isSignup ? "Sign up to start messaging" : "Log in to continue"}</p>
      <form id="authForm" class="stack">
        ${
          isSignup
            ? `<input id="signupName" type="text" placeholder="Name" required />
               <input id="signupPin" type="password" placeholder="4-digit PIN" maxlength="4" required />`
            : ""
        }
        <input id="authEmail" type="email" placeholder="Email" required />
        <input id="authPassword" type="password" placeholder="Password" required />
        <button class="btn" type="submit">${isSignup ? "Sign up" : "Login"}</button>
      </form>

      <section id="googlePanel" class="google-panel hidden">
        <p class="meta">Quick Google setup</p>
        <p class="google-note">No password needed for Google sign in.</p>
        <input id="googleEmailInput" type="email" placeholder="Google email" />
        <input id="googleNameInput" type="text" placeholder="Full name (new account only)" />
        <input id="googlePinInput" type="password" maxlength="4" placeholder="4-digit PIN (new account only)" />
        <div class="google-panel-actions">
          <button id="googleSubmitBtn" class="btn" type="button">Continue</button>
          <button id="googleCancelBtn" class="btn btn-ghost" type="button">Cancel</button>
        </div>
        <p id="googleError" class="error"></p>
      </section>

      <div class="google-row">
        <button id="googleAuthBtn" class="google-btn-fallback" type="button"><span>G</span> Continue with Google</button>
      </div>

      <p id="authError" class="error"></p>
      <p class="meta">
        ${isSignup ? "Already have an account?" : "New to Missile?"}
        <button id="toggleAuth" type="button" class="auth-toggle">${isSignup ? "Login" : "Sign up"}</button>
      </p>
    </div>
  `;

  wireAuthHandlers(isSignup);
}

function wireAuthHandlers(isSignup) {
  const authError = document.getElementById("authError");
  const toggleAuth = document.getElementById("toggleAuth");
  const authForm = document.getElementById("authForm");

  const googlePanel = document.getElementById("googlePanel");
  const googleBtn = document.getElementById("googleAuthBtn");
  const googleCancelBtn = document.getElementById("googleCancelBtn");
  const googleSubmitBtn = document.getElementById("googleSubmitBtn");
  const googleError = document.getElementById("googleError");
  const googleEmailInput = document.getElementById("googleEmailInput");
  const googleNameInput = document.getElementById("googleNameInput");
  const googlePinInput = document.getElementById("googlePinInput");

  toggleAuth.onclick = () => {
    state.mode = isSignup ? "login" : "signup";
    renderAuth();
  };

  googleBtn.onclick = () => {
    googlePanel.classList.remove("hidden");
    googleError.textContent = "";
    googleEmailInput.focus();
  };

  googleCancelBtn.onclick = () => {
    googlePanel.classList.add("hidden");
    googleError.textContent = "";
  };

  googleSubmitBtn.onclick = async () => {
    googleError.textContent = "";
    try {
      const email = googleEmailInput.value.trim().toLowerCase();
      const name = googleNameInput.value.trim();
      const pin = googlePinInput.value.trim();
      const res = await api("/auth/google", {
        method: "POST",
        body: { email, name, pin }
      });
      setSession(res.token, res.user);
      renderLock();
    } catch (err) {
      googleError.textContent = err.message;
    }
  };

  authForm.onsubmit = async (event) => {
    event.preventDefault();
    authError.textContent = "";

    try {
      if (isSignup) {
        const name = document.getElementById("signupName").value.trim();
        const email = document.getElementById("authEmail").value.trim().toLowerCase();
        const password = document.getElementById("authPassword").value;
        const pin = document.getElementById("signupPin").value.trim();

        const res = await api("/auth/signup", {
          method: "POST",
          body: { name, email, password, pin }
        });
        setSession(res.token, res.user);
        renderLock();
        return;
      }

      const email = document.getElementById("authEmail").value.trim().toLowerCase();
      const password = document.getElementById("authPassword").value;
      const res = await api("/auth/login", {
        method: "POST",
        body: { email, password }
      });
      setSession(res.token, res.user);
      renderLock();
    } catch (err) {
      authError.textContent = err.message;
    }
  };
}

function renderLock() {
  if (!state.user || !state.token) return renderAuth();

  el.authScreen.classList.add("hidden");
  el.lockScreen.classList.remove("hidden");
  el.chatScreen.classList.add("hidden");

  el.lockScreen.innerHTML = `
    <div class="card lock-card">
      <h2>App Locked</h2>
      <p class="meta">Enter PIN for ${state.user.email}</p>
      <form id="unlockForm" class="stack">
        <input id="unlockPin" type="password" placeholder="4-digit PIN" maxlength="4" required />
        <button class="btn" type="submit">Unlock</button>
      </form>
      <p id="lockError" class="error"></p>
    </div>
  `;

  document.getElementById("unlockForm").onsubmit = async (event) => {
    event.preventDefault();
    const lockError = document.getElementById("lockError");
    lockError.textContent = "";

    try {
      const pin = document.getElementById("unlockPin").value.trim();
      await api("/auth/pin", { method: "POST", body: { token: state.token, pin } });
      state.unlocked = true;
      await renderChatApp();
    } catch (err) {
      lockError.textContent = err.message;
    }
  };
}

async function refreshChats() {
  const data = await api(`/chats?token=${encodeURIComponent(state.token)}`);
  state.chats = data.chats || [];
  if (state.activeEmail && !state.chats.some((c) => c.email === state.activeEmail)) {
    state.activeEmail = null;
    state.messages = [];
  }
}

async function refreshMessages() {
  const active = activeChat();
  if (!active) {
    state.messages = [];
    return;
  }
  const data = await api(`/messages?token=${encodeURIComponent(state.token)}&peer=${encodeURIComponent(active.email)}`);
  state.messages = data.messages || [];
}

function renderContacts() {
  if (!state.chats.length) {
    el.contactsList.innerHTML = '<p class="empty">No chats yet.</p>';
    return;
  }

  el.contactsList.innerHTML = state.chats.map((chat) => `
    <article class="contact-item ${state.activeEmail === chat.email ? "active" : ""}" data-email="${chat.email}">
      <div class="contact-top">
        <h3>${escapeHtml(chat.name)}</h3>
        <span class="meta">${chat.lastTimestamp ? new Date(chat.lastTimestamp).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }) : ""}</span>
      </div>
      <div class="meta contact-sub">${escapeHtml(chat.lastText || (chat.isContact ? "Tap to start chatting" : "New chat"))}</div>
    </article>
  `).join("");

  el.contactsList.querySelectorAll(".contact-item").forEach((item) => {
    item.onclick = async () => {
      state.activeEmail = item.dataset.email;
      if (isMobileView()) state.mobileChatOpen = true;
      await refreshMessages();
      renderContacts();
      renderMessages();
      updateMobileLayout();
      renderCallOverlay();
    };
  });
}

function renderMessages() {
  const chat = activeChat();
  const addBtn = document.getElementById("addKnownBtn");
  const blockBtn = document.getElementById("blockBtn");

  if (!chat) {
    el.activeChatTitle.textContent = "Select a chat";
    el.activeChatSubtitle.textContent = "No chat selected";
    el.messages.innerHTML = '<p class="empty">Choose a chat to start messaging.</p>';
    el.messageInput.disabled = true;
    if (addBtn) addBtn.classList.add("hidden");
    if (blockBtn) blockBtn.classList.add("hidden");
    return;
  }

  el.activeChatTitle.textContent = chat.name;
  el.activeChatSubtitle.textContent = chat.email;

  if (addBtn) addBtn.classList.toggle("hidden", !!chat.isContact);
  if (blockBtn) {
    blockBtn.classList.remove("hidden");
    blockBtn.textContent = chat.blocked ? "Unblock" : "Block";
  }

  el.messageInput.disabled = !!chat.blocked;

  if (!state.messages.length) {
    el.messages.innerHTML = '<p class="empty">No messages yet.</p>';
    return;
  }

  el.messages.innerHTML = state.messages.map((m) => {
    const bubble = m.sender === state.user.email ? "sent" : "received";
    const media = m.type === "media" && m.media
      ? `<div class="media-chip">${escapeHtml(m.media.name)} (${escapeHtml(m.media.mime || "file")})</div>`
      : "";
    return `
      <div class="message ${bubble}">
        <div>${escapeHtml(m.text || "[Media]")}</div>
        ${media}
        <div class="time">${new Date(m.timestamp).toLocaleString()}</div>
      </div>
    `;
  }).join("");

  el.messages.scrollTop = el.messages.scrollHeight;
}

async function addActiveToContacts() {
  const chat = activeChat();
  if (!chat) return;
  try {
    await api("/contacts/add-known", { method: "POST", body: { token: state.token, email: chat.email } });
    await refreshChats();
    renderContacts();
    renderMessages();
  } catch (err) {
    alert(err.message);
  }
}

async function toggleBlockActiveContact() {
  const chat = activeChat();
  if (!chat) return;
  try {
    const result = await api("/block/toggle", { method: "POST", body: { token: state.token, target: chat.email } });
    if (result.blocked && state.call.active && state.call.targetEmail === chat.email) {
      endCall(true);
    }
    await refreshChats();
    await refreshMessages();
    renderContacts();
    renderMessages();
    renderCallOverlay();
  } catch (err) {
    alert(err.message);
  }
}

async function sendMessage(event) {
  event.preventDefault();
  const chat = activeChat();
  if (!chat) return;
  if (chat.blocked) {
    alert("Unblock this user to send messages.");
    return;
  }

  const text = el.messageInput.value.trim();
  const hasMedia = !!state.pendingMedia;
  if (!text && !hasMedia) return;

  try {
    await api("/messages/send", {
      method: "POST",
      body: {
        token: state.token,
        to: chat.email,
        text,
        type: hasMedia ? "media" : "text",
        media: hasMedia ? {
          name: state.pendingMedia.name,
          mime: state.pendingMedia.type || "unknown",
          size: state.pendingMedia.size
        } : null
      }
    });

    el.messageInput.value = "";
    el.mediaInput.value = "";
    state.pendingMedia = null;
    setMediaPreview(null);

    await refreshChats();
    await refreshMessages();
    renderContacts();
    renderMessages();
  } catch (err) {
    alert(err.message);
  }
}

async function addContact(event) {
  event.preventDefault();
  const name = document.getElementById("contactName").value.trim();
  const email = document.getElementById("contactEmail").value.trim().toLowerCase();
  if (!name || !email) return;

  try {
    await api("/contacts/add", { method: "POST", body: { token: state.token, name, email } });
    document.getElementById("contactName").value = "";
    document.getElementById("contactEmail").value = "";
    await refreshChats();
    if (!state.activeEmail) state.activeEmail = email;
    renderContacts();
    renderMessages();
  } catch (err) {
    alert(err.message);
  }
}

function setMediaPreview(file) {
  const old = document.getElementById("pendingMediaPreview");
  if (old) old.remove();
  if (!file) return;

  const wrapper = document.createElement("div");
  wrapper.id = "pendingMediaPreview";
  wrapper.className = "inline-preview";
  wrapper.innerHTML = `<strong>Pending media:</strong> ${escapeHtml(file.name)}`;
  el.messageForm.insertAdjacentElement("beforebegin", wrapper);
}

function clearCallTimer() {
  if (state.call.timerId) clearInterval(state.call.timerId);
  state.call.timerId = null;
}

function closePeer() {
  if (state.call.peer) {
    state.call.peer.onicecandidate = null;
    state.call.peer.ontrack = null;
    state.call.peer.onconnectionstatechange = null;
    state.call.peer.close();
  }
  state.call.peer = null;

  if (state.call.localStream) {
    state.call.localStream.getTracks().forEach((t) => t.stop());
  }
  state.call.localStream = null;
  state.pendingRemoteCandidates = [];

  el.remoteAudio.srcObject = null;
  if (el.localVideo) el.localVideo.srcObject = null;
  if (el.remoteVideo) el.remoteVideo.srcObject = null;
}

function resetCallState() {
  clearCallTimer();
  closePeer();
  state.call = {
    active: false,
    phase: "idle",
    targetEmail: null,
    mediaMode: "audio",
    muted: false,
    statusText: "Idle",
    startedAt: null,
    seconds: 0,
    timerId: null,
    peer: null,
    localStream: null,
    pendingOffer: null
  };
}

function formatDuration(sec) {
  const mm = String(Math.floor(sec / 60)).padStart(2, "0");
  const ss = String(sec % 60).padStart(2, "0");
  return `${mm}:${ss}`;
}

function renderCallOverlay() {
  const chat = activeChat();
  const canStart = !!chat && !chat.blocked && !state.call.active;
  el.audioCallBtn.disabled = !canStart;
  if (el.videoCallBtn) el.videoCallBtn.disabled = !canStart;

  if (!state.call.active) {
    el.callOverlay.classList.add("hidden");
    return;
  }

  el.callOverlay.classList.remove("hidden");
  el.callTypeLabel.textContent = state.call.mediaMode === "video" ? "Missile Video Call" : "Missile Audio Call";

  const target = state.chats.find((c) => c.email === state.call.targetEmail);
  el.callContactName.textContent = target?.name || state.call.targetEmail || "Unknown";
  el.callStatus.textContent = state.call.statusText;
  el.callTimer.textContent = formatDuration(state.call.seconds);
  el.muteCallBtn.textContent = state.call.muted ? "Unmute" : "Mute";

  const incoming = state.call.phase === "incoming";
  const connected = state.call.phase === "connected";

  el.acceptCallBtn.classList.toggle("hidden", !incoming);
  el.declineCallBtn.classList.toggle("hidden", !incoming);
  el.muteCallBtn.classList.toggle("hidden", incoming);
  el.endCallBtn.classList.toggle("hidden", incoming);
  el.muteCallBtn.disabled = !connected;

  if (el.callVideoWrap) {
    el.callVideoWrap.classList.toggle("hidden", state.call.mediaMode !== "video");
  }
}

async function sendSignal(to, type, payload = {}) {
  await api("/signals/send", { method: "POST", body: { token: state.token, to, type, payload } });
}

function ensurePeer(targetEmail) {
  if (state.call.peer) return state.call.peer;
  const peer = new RTCPeerConnection({ iceServers: [{ urls: "stun:stun.l.google.com:19302" }] });

  peer.onicecandidate = (event) => {
    if (event.candidate) sendSignal(targetEmail, "candidate", event.candidate).catch(() => {});
  };

  peer.ontrack = (event) => {
    const [stream] = event.streams;
    if (!stream) return;
    el.remoteAudio.srcObject = stream;
    if (state.call.mediaMode === "video" && el.remoteVideo) {
      el.remoteVideo.srcObject = stream;
    }
  };

  peer.onconnectionstatechange = () => {
    if (["disconnected", "failed", "closed"].includes(peer.connectionState)) {
      endCall(false);
    }
  };

  state.call.peer = peer;
  return peer;
}

async function ensureLocalMedia(mode) {
  if (state.call.localStream) {
    const hasVideo = state.call.localStream.getVideoTracks().length > 0;
    if ((mode === "video" && hasVideo) || (mode === "audio" && !hasVideo)) return state.call.localStream;
    state.call.localStream.getTracks().forEach((t) => t.stop());
    state.call.localStream = null;
  }

  const stream = await navigator.mediaDevices.getUserMedia(
    mode === "video" ? { audio: true, video: { facingMode: "user" } } : { audio: true, video: false }
  );

  state.call.localStream = stream;
  if (el.localVideo) el.localVideo.srcObject = mode === "video" ? stream : null;
  return stream;
}

function startCallTimer() {
  clearCallTimer();
  state.call.startedAt = Date.now();
  state.call.timerId = setInterval(() => {
    state.call.seconds = Math.floor((Date.now() - state.call.startedAt) / 1000);
    el.callTimer.textContent = formatDuration(state.call.seconds);
  }, 1000);
}

async function startCall(mode) {
  const chat = activeChat();
  if (!chat || chat.blocked || state.call.active) return;

  try {
    state.call.active = true;
    state.call.phase = "outgoing";
    state.call.targetEmail = chat.email;
    state.call.mediaMode = mode;
    state.call.statusText = mode === "video" ? "Starting video call..." : "Calling...";
    renderCallOverlay();

    const stream = await ensureLocalMedia(mode);
    const peer = ensurePeer(chat.email);
    stream.getTracks().forEach((track) => peer.addTrack(track, stream));

    const offer = await peer.createOffer();
    await peer.setLocalDescription(offer);
    await sendSignal(chat.email, "offer", { sdp: offer, mode });
  } catch (err) {
    alert(err.message || "Unable to start call");
    resetCallState();
    renderCallOverlay();
  }
}

async function startAudioCall() { await startCall("audio"); }
async function startVideoCall() { await startCall("video"); }

async function acceptIncomingCall() {
  if (state.call.phase !== "incoming" || !state.call.pendingOffer || !state.call.targetEmail) return;
  try {
    const stream = await ensureLocalMedia(state.call.mediaMode);
    const peer = ensurePeer(state.call.targetEmail);
    stream.getTracks().forEach((track) => peer.addTrack(track, stream));

    await peer.setRemoteDescription(new RTCSessionDescription(state.call.pendingOffer));
    for (const c of state.pendingRemoteCandidates) {
      await peer.addIceCandidate(new RTCIceCandidate(c));
    }
    state.pendingRemoteCandidates = [];

    const answer = await peer.createAnswer();
    await peer.setLocalDescription(answer);
    await sendSignal(state.call.targetEmail, "answer", { sdp: answer });

    state.call.phase = "connected";
    state.call.statusText = "Connected";
    startCallTimer();
    renderCallOverlay();
  } catch (err) {
    alert(err.message || "Failed to accept call");
    declineIncomingCall();
  }
}

async function declineIncomingCall() {
  if (!state.call.targetEmail) return;
  await sendSignal(state.call.targetEmail, "reject", {});
  resetCallState();
  renderCallOverlay();
}

function toggleMuteCall() {
  if (!state.call.localStream || !state.call.active) return;
  state.call.muted = !state.call.muted;
  state.call.localStream.getAudioTracks().forEach((t) => { t.enabled = !state.call.muted; });
  renderCallOverlay();
}

async function endCall(sendSignal = true) {
  if (!state.call.active) return;
  if (sendSignal && state.call.targetEmail) {
    await sendSignal(state.call.targetEmail, "end", { duration: state.call.seconds }).catch(() => {});
  }
  resetCallState();
  renderCallOverlay();
}

async function pullSignals() {
  const data = await api(`/signals/pull?token=${encodeURIComponent(state.token)}`);
  const signals = data.signals || [];

  for (const signal of signals) {
    if (signal.type === "offer") {
      if (state.call.active) {
        await sendSignal(signal.from, "reject", { reason: "busy" }).catch(() => {});
        continue;
      }

      const payload = signal.payload || {};
      state.call.active = true;
      state.call.phase = "incoming";
      state.call.targetEmail = signal.from;
      state.call.mediaMode = payload.mode === "video" ? "video" : "audio";
      state.call.pendingOffer = payload.sdp || payload;
      state.call.statusText = `Incoming ${state.call.mediaMode} call`;
      renderCallOverlay();
      continue;
    }

    if (!state.call.active || signal.from !== state.call.targetEmail) continue;

    if (signal.type === "answer" && state.call.peer) {
      await state.call.peer.setRemoteDescription(new RTCSessionDescription(signal.payload?.sdp || signal.payload));
      for (const c of state.pendingRemoteCandidates) {
        await state.call.peer.addIceCandidate(new RTCIceCandidate(c));
      }
      state.pendingRemoteCandidates = [];
      state.call.phase = "connected";
      state.call.statusText = "Connected";
      startCallTimer();
      renderCallOverlay();
      continue;
    }

    if (signal.type === "candidate") {
      if (state.call.peer && state.call.peer.remoteDescription) {
        await state.call.peer.addIceCandidate(new RTCIceCandidate(signal.payload));
      } else {
        state.pendingRemoteCandidates.push(signal.payload);
      }
      continue;
    }

    if (signal.type === "reject" || signal.type === "end") {
      resetCallState();
      renderCallOverlay();
      continue;
    }
  }
}

function connectEvents() {
  if (state.eventSource) {
    state.eventSource.close();
    state.eventSource = null;
  }

  state.eventSource = new EventSource(`${API_BASE}/events?token=${encodeURIComponent(state.token)}`);
  state.eventSource.onmessage = async (evt) => {
    const data = JSON.parse(evt.data || "{}");
    if (data.type === "ping" || data.type === "ready") return;

    if (data.type === "signal") {
      await pullSignals();
      return;
    }

    if (data.type === "message" || data.type === "contacts" || data.type === "block") {
      await refreshChats();
      await refreshMessages();
      renderContacts();
      renderMessages();
      renderCallOverlay();
    }
  };
}

async function renderChatApp() {
  el.authScreen.classList.add("hidden");
  el.lockScreen.classList.add("hidden");
  el.chatScreen.classList.remove("hidden");

  ensureHeaderUtilityButtons();
  await refreshChats();
  if (!state.activeEmail && state.chats.length && !isMobileView()) {
    state.activeEmail = state.chats[0].email;
  }
  if (state.activeEmail) {
    await refreshMessages();
  }

  state.mobileChatOpen = isMobileView() ? false : !!state.activeEmail;
  renderContacts();
  renderMessages();
  updateMobileLayout();
  renderCallOverlay();

  connectEvents();
  await pullSignals();
}

async function logout() {
  if (state.token) {
    await api("/auth/logout", { method: "POST", body: { token: state.token } }).catch(() => {});
  }
  if (state.eventSource) {
    state.eventSource.close();
    state.eventSource = null;
  }
  await endCall(false);
  clearSession();
  state.chats = [];
  state.messages = [];
  state.activeEmail = null;
  renderAuth();
}

function changePin() {
  alert("PIN change now requires backend endpoint. If needed, I can add it next.");
}

function boot() {
  el.contactForm.addEventListener("submit", addContact);
  el.messageForm.addEventListener("submit", sendMessage);
  el.logoutBtn.addEventListener("click", logout);
  el.changePinBtn.addEventListener("click", changePin);
  el.audioCallBtn.addEventListener("click", startAudioCall);
  if (el.videoCallBtn) el.videoCallBtn.addEventListener("click", startVideoCall);
  el.muteCallBtn.addEventListener("click", toggleMuteCall);
  el.endCallBtn.addEventListener("click", () => endCall(true));
  el.acceptCallBtn.addEventListener("click", acceptIncomingCall);
  el.declineCallBtn.addEventListener("click", declineIncomingCall);
  el.mobileBackBtn.addEventListener("click", goBackToContacts);

  el.mediaInput.addEventListener("change", (event) => {
    state.pendingMedia = event.target.files?.[0] || null;
    setMediaPreview(state.pendingMedia);
  });

  window.addEventListener("resize", updateMobileLayout);

  if (restoreSession()) {
    renderLock();
  } else {
    renderAuth();
  }

  updateMobileLayout();
  renderCallOverlay();
}

boot();

