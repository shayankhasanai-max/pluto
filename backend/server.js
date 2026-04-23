const http = require("http");
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const { URL } = require("url");

const PORT = process.env.PORT || 8787;
const DB_FILE = path.join(__dirname, "db.json");
const CLIENT_DIR = path.join(__dirname, "..", "client");

function safeJsonParse(text, fallback) {
  try {
    if (req.method === "GET" && serveClient(reqUrl, res)) return;
    return JSON.parse(text);
  } catch {
    return fallback;
  }
}

function loadDb() {
  if (!fs.existsSync(DB_FILE)) {
    return {
      users: [],
      contacts: {},
      blocked: {},
      messages: {},
      sessions: {},
      signalQueue: {}
    };
  }
  return safeJsonParse(fs.readFileSync(DB_FILE, "utf8"), {
    users: [], contacts: {}, blocked: {}, messages: {}, sessions: {}, signalQueue: {}
  });
}

let db = loadDb();

function saveDb() {
  fs.writeFileSync(DB_FILE, JSON.stringify(db, null, 2), "utf8");
}

function sendJson(res, status, body) {
  res.writeHead(status, {
    "Content-Type": "application/json",
    "Access-Control-Allow-Origin": "*",
    "Access-Control-Allow-Headers": "Content-Type, Authorization",
    "Access-Control-Allow-Methods": "GET, POST, OPTIONS"
  });
  res.end(JSON.stringify(body));
}

function readJsonBody(req) {
  return new Promise((resolve, reject) => {
    let raw = "";
    req.on("data", (chunk) => {
      raw += chunk;
      if (raw.length > 1_000_000) {
        reject(new Error("Payload too large"));
      }
    });
    req.on("end", () => resolve(safeJsonParse(raw || "{}", {})));
    req.on("error", reject);
  });
}

function convKey(a, b) {
  return [a, b].sort().join("::");
}

function ensureUserCollections(email) {
  if (!db.contacts[email]) db.contacts[email] = [];
  if (!db.blocked[email]) db.blocked[email] = [];
  if (!db.signalQueue[email]) db.signalQueue[email] = [];
}

function issueToken(email) {
  const token = crypto.randomBytes(24).toString("hex");
  db.sessions[token] = { email, createdAt: Date.now() };
  saveDb();
  return token;
}

function authFromRequest(reqUrl) {
  const token = reqUrl.searchParams.get("token");
  if (!token) return null;
  return db.sessions[token] || null;
}

const sseClients = new Map(); // email -> Set(res)

function pushEvent(email, type, payload) {
  const set = sseClients.get(email);
  if (!set || !set.size) return;
  const line = `data: ${JSON.stringify({ type, payload, ts: Date.now() })}\n\n`;
  for (const res of set) {
    try {
    if (req.method === "GET" && serveClient(reqUrl, res)) return;
      res.write(line);
    } catch {
      // ignore broken stream
    }
  }
}

function userByEmail(email) {
  return db.users.find((u) => u.email === email);
}

function contactExists(owner, email) {
  return (db.contacts[owner] || []).some((c) => c.email === email);
}

function addContact(owner, targetEmail, targetName) {
  ensureUserCollections(owner);
  if (contactExists(owner, targetEmail)) return;
  db.contacts[owner].push({ name: targetName || targetEmail, email: targetEmail });
}

function isBlocked(owner, target) {
  ensureUserCollections(owner);
  return db.blocked[owner].includes(target);
}

function latestMessage(a, b) {
  const list = db.messages[convKey(a, b)] || [];
  return list[list.length - 1] || null;
}

function chatListFor(email) {
  ensureUserCollections(email);
  const map = new Map();

  for (const c of db.contacts[email]) {
    map.set(c.email, { email: c.email, name: c.name, isContact: true });
  }

  for (const key of Object.keys(db.messages)) {
    const [a, b] = key.split("::");
    if (a !== email && b !== email) continue;
    const other = a === email ? b : a;
    if (!map.has(other)) {
      const u = userByEmail(other);
      map.set(other, { email: other, name: u?.name || other, isContact: false });
    }
  }

  const list = Array.from(map.values())
    .filter((c) => !isBlocked(email, c.email))
    .map((c) => {
      const last = latestMessage(email, c.email);
      return {
        ...c,
        blocked: isBlocked(email, c.email),
        lastText: last?.text || "",
        lastTimestamp: last?.timestamp || ""
      };
    })
    .sort((x, y) => (y.lastTimestamp || "").localeCompare(x.lastTimestamp || ""));

  return list;
}

function serveClient(reqUrl, res) {
  const route = reqUrl.pathname === "/" ? "/index.html" : reqUrl.pathname;
  if (route.includes("..")) return false;
  const allowed = ["/index.html", "/styles.css", "/app.js"];
  if (!allowed.includes(route)) return false;

  const file = path.join(CLIENT_DIR, route.slice(1));
  if (!fs.existsSync(file)) return false;

  const ext = path.extname(file).toLowerCase();
  const mime = ext === ".html" ? "text/html; charset=utf-8" : ext === ".css" ? "text/css; charset=utf-8" : "application/javascript; charset=utf-8";
  res.writeHead(200, { "Content-Type": mime, "Access-Control-Allow-Origin": "*" });
  res.end(fs.readFileSync(file));
  return true;
}
const server = http.createServer(async (req, res) => {
  const reqUrl = new URL(req.url, `http://${req.headers.host}`);

  if (req.method === "OPTIONS") {
    res.writeHead(204, {
      "Access-Control-Allow-Origin": "*",
      "Access-Control-Allow-Headers": "Content-Type, Authorization",
      "Access-Control-Allow-Methods": "GET, POST, OPTIONS"
    });
    return res.end();
  }

  try {
    if (req.method === "GET" && serveClient(reqUrl, res)) return;
    if (req.method === "GET" && reqUrl.pathname === "/health") {
      return sendJson(res, 200, { ok: true, users: db.users.length });
    }

    if (req.method === "POST" && reqUrl.pathname === "/auth/signup") {
      const body = await readJsonBody(req);
      const name = String(body.name || "").trim();
      const email = String(body.email || "").trim().toLowerCase();
      const password = String(body.password || "");
      const pin = String(body.pin || "").trim();

      if (!name || !email || !password || !/^\d{4}$/.test(pin)) {
        return sendJson(res, 400, { error: "Invalid signup payload" });
      }
      if (userByEmail(email)) {
        return sendJson(res, 409, { error: "Email already exists" });
      }

      db.users.push({ name, email, password, pin, provider: "local" });
      ensureUserCollections(email);
      saveDb();
      const token = issueToken(email);
      return sendJson(res, 200, { token, user: { name, email } });
    }

    if (req.method === "POST" && reqUrl.pathname === "/auth/login") {
      const body = await readJsonBody(req);
      const email = String(body.email || "").trim().toLowerCase();
      const password = String(body.password || "");
      const user = db.users.find((u) => u.email === email && u.password === password);
      if (!user) return sendJson(res, 401, { error: "Invalid credentials" });
      const token = issueToken(email);
      return sendJson(res, 200, { token, user: { name: user.name, email: user.email } });
    }

    if (req.method === "POST" && reqUrl.pathname === "/auth/google") {
      const body = await readJsonBody(req);
      const email = String(body.email || "").trim().toLowerCase();
      const name = String(body.name || "").trim();
      const pin = String(body.pin || "").trim();
      if (!email) return sendJson(res, 400, { error: "Email required" });

      let user = userByEmail(email);
      if (!user) {
        if (!name || !/^\d{4}$/.test(pin)) {
          return sendJson(res, 400, { error: "Name and 4-digit pin required for new Google user" });
        }
        user = { name, email, password: "google-auth", pin, provider: "google" };
        db.users.push(user);
        ensureUserCollections(email);
        saveDb();
      }

      const token = issueToken(email);
      return sendJson(res, 200, { token, user: { name: user.name, email: user.email }, isNew: false });
    }

    if (req.method === "POST" && reqUrl.pathname === "/auth/pin") {
      const body = await readJsonBody(req);
      const token = String(body.token || "");
      const pin = String(body.pin || "").trim();
      const session = db.sessions[token];
      if (!session) return sendJson(res, 401, { error: "Invalid token" });
      const user = userByEmail(session.email);
      if (!user || user.pin !== pin) return sendJson(res, 401, { error: "Incorrect pin" });
      return sendJson(res, 200, { ok: true });
    }

    if (req.method === "POST" && reqUrl.pathname === "/auth/logout") {
      const body = await readJsonBody(req);
      const token = String(body.token || "");
      delete db.sessions[token];
      saveDb();
      return sendJson(res, 200, { ok: true });
    }

    if (req.method === "GET" && reqUrl.pathname === "/me") {
      const session = authFromRequest(reqUrl);
      if (!session) return sendJson(res, 401, { error: "Unauthorized" });
      const user = userByEmail(session.email);
      if (!user) return sendJson(res, 404, { error: "User not found" });
      return sendJson(res, 200, { user: { name: user.name, email: user.email } });
    }

    if (req.method === "GET" && reqUrl.pathname === "/events") {
      const session = authFromRequest(reqUrl);
      if (!session) return sendJson(res, 401, { error: "Unauthorized" });
      const email = session.email;

      res.writeHead(200, {
        "Content-Type": "text/event-stream",
        "Cache-Control": "no-cache",
        Connection: "keep-alive",
        "Access-Control-Allow-Origin": "*"
      });
      res.write(`data: ${JSON.stringify({ type: "ready", payload: { email } })}\n\n`);

      if (!sseClients.has(email)) sseClients.set(email, new Set());
      sseClients.get(email).add(res);

      const timer = setInterval(() => {
        try {
    if (req.method === "GET" && serveClient(reqUrl, res)) return;
          res.write(`data: ${JSON.stringify({ type: "ping", payload: {} })}\n\n`);
        } catch {}
      }, 25000);

      req.on("close", () => {
        clearInterval(timer);
        const set = sseClients.get(email);
        if (set) {
          set.delete(res);
          if (!set.size) sseClients.delete(email);
        }
      });
      return;
    }

    if (req.method === "GET" && reqUrl.pathname === "/chats") {
      const session = authFromRequest(reqUrl);
      if (!session) return sendJson(res, 401, { error: "Unauthorized" });
      return sendJson(res, 200, { chats: chatListFor(session.email) });
    }

    if (req.method === "POST" && reqUrl.pathname === "/contacts/add") {
      const body = await readJsonBody(req);
      const session = db.sessions[String(body.token || "")];
      if (!session) return sendJson(res, 401, { error: "Unauthorized" });

      const email = String(body.email || "").trim().toLowerCase();
      const name = String(body.name || "").trim();
      if (!email || !name) return sendJson(res, 400, { error: "Name and email required" });
      if (!userByEmail(email)) return sendJson(res, 404, { error: "Target user not found" });

      addContact(session.email, email, name);
      saveDb();
      pushEvent(session.email, "contacts", {});
      return sendJson(res, 200, { ok: true });
    }

    if (req.method === "POST" && reqUrl.pathname === "/contacts/add-known") {
      const body = await readJsonBody(req);
      const session = db.sessions[String(body.token || "")];
      if (!session) return sendJson(res, 401, { error: "Unauthorized" });

      const email = String(body.email || "").trim().toLowerCase();
      const u = userByEmail(email);
      if (!u) return sendJson(res, 404, { error: "Target not found" });

      addContact(session.email, email, u.name || email);
      saveDb();
      pushEvent(session.email, "contacts", {});
      return sendJson(res, 200, { ok: true });
    }

    if (req.method === "POST" && reqUrl.pathname === "/block/toggle") {
      const body = await readJsonBody(req);
      const session = db.sessions[String(body.token || "")];
      if (!session) return sendJson(res, 401, { error: "Unauthorized" });

      const target = String(body.target || "").trim().toLowerCase();
      if (!target) return sendJson(res, 400, { error: "target required" });

      ensureUserCollections(session.email);
      const idx = db.blocked[session.email].indexOf(target);
      let blocked;
      if (idx >= 0) {
        db.blocked[session.email].splice(idx, 1);
        blocked = false;
      } else {
        db.blocked[session.email].push(target);
        blocked = true;
      }
      saveDb();
      pushEvent(session.email, "block", { target, blocked });
      return sendJson(res, 200, { blocked });
    }

    if (req.method === "GET" && reqUrl.pathname === "/messages") {
      const session = authFromRequest(reqUrl);
      if (!session) return sendJson(res, 401, { error: "Unauthorized" });
      const peer = String(reqUrl.searchParams.get("peer") || "").trim().toLowerCase();
      if (!peer) return sendJson(res, 400, { error: "peer required" });
      return sendJson(res, 200, { messages: db.messages[convKey(session.email, peer)] || [] });
    }

    if (req.method === "POST" && reqUrl.pathname === "/messages/send") {
      const body = await readJsonBody(req);
      const session = db.sessions[String(body.token || "")];
      if (!session) return sendJson(res, 401, { error: "Unauthorized" });

      const from = session.email;
      const to = String(body.to || "").trim().toLowerCase();
      const text = String(body.text || "").trim();
      const type = body.type === "media" ? "media" : "text";
      const media = body.media || null;

      if (!userByEmail(to)) return sendJson(res, 404, { error: "Receiver not found" });
      if (!text && !media) return sendJson(res, 400, { error: "Message empty" });
      if (isBlocked(from, to) || isBlocked(to, from)) {
        return sendJson(res, 403, { error: "Message blocked" });
      }

      const key = convKey(from, to);
      if (!db.messages[key]) db.messages[key] = [];
      const item = {
        text: text || "[Media]",
        type,
        sender: from,
        timestamp: new Date().toISOString(),
        media
      };
      db.messages[key].push(item);
      saveDb();

      pushEvent(from, "message", { from, to });
      pushEvent(to, "message", { from, to });

      return sendJson(res, 200, { ok: true, message: item });
    }

    if (req.method === "POST" && reqUrl.pathname === "/signals/send") {
      const body = await readJsonBody(req);
      const session = db.sessions[String(body.token || "")];
      if (!session) return sendJson(res, 401, { error: "Unauthorized" });

      const from = session.email;
      const to = String(body.to || "").trim().toLowerCase();
      const type = String(body.type || "");
      const payload = body.payload || {};
      if (!to || !type) return sendJson(res, 400, { error: "to and type required" });
      if (isBlocked(from, to) || isBlocked(to, from)) {
        return sendJson(res, 403, { error: "Call blocked" });
      }

      ensureUserCollections(to);
      const signal = {
        id: crypto.randomUUID ? crypto.randomUUID() : `${Date.now()}_${Math.random()}`,
        from,
        to,
        type,
        payload,
        timestamp: Date.now()
      };
      db.signalQueue[to].push(signal);
      saveDb();

      pushEvent(to, "signal", { available: true });
      return sendJson(res, 200, { ok: true });
    }

    if (req.method === "GET" && reqUrl.pathname === "/signals/pull") {
      const session = authFromRequest(reqUrl);
      if (!session) return sendJson(res, 401, { error: "Unauthorized" });
      ensureUserCollections(session.email);
      const signals = db.signalQueue[session.email] || [];
      db.signalQueue[session.email] = [];
      saveDb();
      return sendJson(res, 200, { signals });
    }

    return sendJson(res, 404, { error: "Not found" });
  } catch (err) {
    return sendJson(res, 500, { error: err.message || "Server error" });
  }
});

server.listen(PORT, () => {
  console.log(`Missile backend running on http://localhost:${PORT}`);
});


