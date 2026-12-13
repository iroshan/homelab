var __create = Object.create;
var __defProp = Object.defineProperty;
var __getOwnPropDesc = Object.getOwnPropertyDescriptor;
var __getOwnPropNames = Object.getOwnPropertyNames;
var __getProtoOf = Object.getPrototypeOf;
var __hasOwnProp = Object.prototype.hasOwnProperty;
var __copyProps = (to, from, except, desc) => {
  if (from && typeof from === "object" || typeof from === "function") {
    for (let key of __getOwnPropNames(from))
      if (!__hasOwnProp.call(to, key) && key !== except)
        __defProp(to, key, { get: () => from[key], enumerable: !(desc = __getOwnPropDesc(from, key)) || desc.enumerable });
  }
  return to;
};
var __toESM = (mod, isNodeMode, target) => (target = mod != null ? __create(__getProtoOf(mod)) : {}, __copyProps(
  // If the importer is in node compatibility mode or this is not an ESM
  // file that has been converted to a CommonJS file using a Babel-
  // compatible transform (i.e. "__esModule" has not been set), then set
  // "default" to the CommonJS "module.exports" for node compatibility.
  isNodeMode || !mod || !mod.__esModule ? __defProp(target, "default", { value: mod, enumerable: true }) : target,
  mod
));

// studio/gateway.mjs
var import_node_http2 = __toESM(require("node:http"), 1);

// studio/deepseek.mjs
var models = ["deepseek-flash", "deepseek-v4-pro"];
var defaults = { model: models[1], effort: "auto", fallback: "off", daily: null, monthly: null, tasks: [] };
function usage(db3) {
  db3.exec("CREATE TABLE IF NOT EXISTS deepseek_usage(day TEXT,model TEXT,input INTEGER,cached INTEGER,output INTEGER,usd REAL,searched INTEGER)");
  return db3.prepare(`SELECT model,COUNT(*) calls,SUM(input) input,SUM(output) output,SUM(cached) cached,SUM(usd) usd,
    SUM(CASE WHEN day=date('now') THEN usd ELSE 0 END) today,SUM(searched) searches
    FROM deepseek_usage WHERE day>=date('now','start of month') GROUP BY model`).all();
}

// studio/accounts.mjs
var import_node_fs = __toESM(require("node:fs"), 1);
var import_node_path = __toESM(require("node:path"), 1);
var import_node_crypto = __toESM(require("node:crypto"), 1);
var import_node_sqlite = require("node:sqlite");
var import_node_util = require("node:util");
var import_node_child_process = require("node:child_process");
var root = process.env.STUDIO_ACCOUNTS_DIR;
var accountDir = (id) => id === "owner" ? root : import_node_path.default.join(root, "members", id);
var shared = (name) => import_node_path.default.join(root, "published", name);
var hash = (value) => import_node_crypto.default.createHash("sha256").update(value).digest("hex");
var random = () => import_node_crypto.default.randomBytes(32).toString("base64url");
var scrypt = (0, import_node_util.promisify)(import_node_crypto.default.scrypt);
var hour = 36e5;
var sessionSeconds = 30 * 24 * 60 * 60;
var db;
function database() {
  if (db) return db;
  import_node_fs.default.mkdirSync(root, { recursive: true, mode: 448 });
  db = new import_node_sqlite.DatabaseSync(import_node_path.default.join(root, "accounts.sqlite"));
  db.exec("PRAGMA busy_timeout=5000; PRAGMA journal_mode=WAL; PRAGMA foreign_keys=ON;");
  db.exec([
    "CREATE TABLE IF NOT EXISTS users(id TEXT PRIMARY KEY, username TEXT UNIQUE COLLATE NOCASE, email TEXT UNIQUE COLLATE NOCASE, password TEXT, plan TEXT DEFAULT 'free', disabled INTEGER DEFAULT 0, daily INTEGER DEFAULT 100, verified INTEGER DEFAULT 0)",
    "CREATE TABLE IF NOT EXISTS tokens(digest TEXT PRIMARY KEY, purpose TEXT, email TEXT COLLATE NOCASE, expires INTEGER, UNIQUE(purpose,email))",
    "CREATE TABLE IF NOT EXISTS sessions(digest TEXT PRIMARY KEY, user TEXT REFERENCES users(id), expires INTEGER)",
    "CREATE TABLE IF NOT EXISTS estimated_charges(user TEXT REFERENCES users(id), day TEXT, units INTEGER NOT NULL, PRIMARY KEY(user,day))",
    "CREATE TABLE IF NOT EXISTS provider_charges(user TEXT REFERENCES users(id),day TEXT,provider TEXT,units INTEGER NOT NULL,PRIMARY KEY(user,day,provider))",
    "CREATE TABLE IF NOT EXISTS ai_defaults(id INTEGER PRIMARY KEY CHECK(id=1), config TEXT NOT NULL)",
    "CREATE TABLE IF NOT EXISTS member_ai(user TEXT PRIMARY KEY REFERENCES users(id), quality TEXT NOT NULL, monthlyPence INTEGER)",
    "CREATE TABLE IF NOT EXISTS usage(user TEXT, day TEXT, kind TEXT, n INTEGER, PRIMARY KEY(user,day,kind))",
    `CREATE TABLE IF NOT EXISTS content_reports(
      id INTEGER PRIMARY KEY, author TEXT NOT NULL REFERENCES users(id), requestId TEXT NOT NULL,
      kind TEXT NOT NULL, sourceId TEXT NOT NULL, title TEXT NOT NULL, caseFile TEXT,
      category TEXT NOT NULL, comment TEXT NOT NULL, position INTEGER, created INTEGER NOT NULL,
      voice BLOB, voiceType TEXT, resolved INTEGER, UNIQUE(author,requestId))`,
    "CREATE TABLE IF NOT EXISTS submissions(id TEXT PRIMARY KEY, author TEXT, filename TEXT, content TEXT, status TEXT, UNIQUE(author,filename))"
  ].join(";"));
  return db;
}
function transaction(fn) {
  database().exec("BEGIN IMMEDIATE");
  try {
    const result2 = fn();
    db.exec("COMMIT");
    return result2;
  } catch (e) {
    db.exec("ROLLBACK");
    throw e;
  }
}
function requireValid(condition, message) {
  if (!condition) throw Object.assign(Error(message), { public: true });
}
function day() {
  return (/* @__PURE__ */ new Date()).toISOString().slice(0, 10);
}
var initialAI = {
  paused: false,
  quality: "standard",
  standard: { feedback: "gemini-3.8-flash", script: "gemini-3.8-flash", voice: "gemini_flash" },
  enhanced: { feedback: "gemini-3.1-pro-preview", script: "gemini-3.1-pro-preview", voice: "gemini_flash" }
};
function aiDefaults() {
  const row = database().prepare("SELECT config FROM ai_defaults WHERE id=1").get();
  return { standardPence: 500, enhancedPence: 1e3, ...row ? JSON.parse(row.config) : initialAI };
}
function setDefaults(config) {
  const valid = (p) => ["gemini-3.8-flash", "gemini-3.1-pro-preview"].includes(p?.feedback) && ["gemini-3.8-flash", "gemini-3.1-pro-preview"].includes(p.script) && ["gemini_flash", "gemini_pro", "chirp_hd"].includes(p.voice);
  requireValid(typeof config?.paused === "boolean" && ["standard", "enhanced"].includes(config.quality) && valid(config.standard) && valid(config.enhanced), "Check the quality settings.");
  const pick = ({ feedback, script, voice }) => ({ feedback, script, voice });
  const newMemberPence = config.newMemberPence === void 0 ? aiDefaults().newMemberPence ?? null : config.newMemberPence;
  requireValid(newMemberPence === null || Number.isSafeInteger(newMemberPence) && newMemberPence >= 0 && newMemberPence <= 1e6, "Check the monthly limit.");
  const { standardPence = aiDefaults().standardPence, enhancedPence = aiDefaults().enhancedPence } = config;
  requireValid([standardPence, enhancedPence].every((n) => Number.isSafeInteger(n) && n >= 0 && n <= 1e6), "Check tier limits.");
  const safe = { standardPence, enhancedPence, newMemberPence, paused: config.paused, quality: config.quality, standard: pick(config.standard), enhanced: pick(config.enhanced) };
  database().prepare("INSERT OR REPLACE INTO ai_defaults VALUES(1,?)").run(JSON.stringify(safe));
}
function memberAI(id) {
  const settings = aiDefaults();
  const row = database().prepare("SELECT quality,monthlyPence FROM member_ai WHERE user=?").get(id);
  const quality = row?.quality || "default";
  const effective = quality === "default" ? settings.quality : quality;
  return { quality, effective, overridePence: row?.monthlyPence ?? null, monthlyPence: id === "owner" ? null : row?.monthlyPence ?? settings[effective + "Pence"], paused: settings.paused, ...settings[effective] };
}
function tokenFor(purpose, email, lifetime) {
  const value = (purpose === "invite" && mailEnabled() ? "mail-" : "") + random();
  database().prepare("INSERT OR REPLACE INTO tokens VALUES(?,?,?,?)").run(hash(value), purpose, email, Date.now() + lifetime);
  return value;
}
function initialiseOwner() {
  if (database().prepare("SELECT 1 FROM users WHERE id='owner'").get()) return;
  const file = import_node_path.default.join(root, ".first-owner");
  if (import_node_fs.default.existsSync(file) && validToken(import_node_fs.default.readFileSync(file, "utf8").trim(), "owner")) return;
  import_node_fs.default.writeFileSync(file, tokenFor("owner", "", 24 * hour), { mode: 384 });
}
function validToken(value, purpose) {
  return database().prepare("SELECT * FROM tokens WHERE digest=? AND purpose=? AND expires>?").get(hash(String(value)), purpose, Date.now());
}
function emailAddress(input) {
  const email = String(input || "").trim().toLowerCase();
  requireValid(email.length <= 254 && /^[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}$/i.test(email), "Enter a valid email address.");
  return email;
}
async function passwordHash(password, salt = import_node_crypto.default.randomBytes(16).toString("hex")) {
  const key = await scrypt(password, salt, 64, { N: 32768, r: 8, p: 2, maxmem: 64 * 1024 * 1024 });
  return salt + "." + key.toString("hex");
}
async function authenticate(login, password) {
  requireValid(typeof password === "string" && password.length <= 256, "Invalid sign-in.");
  const name = String(login || "").trim();
  const row = database().prepare("SELECT * FROM users WHERE username=? OR email=?").get(name, name);
  const actual = await passwordHash(password, row?.password?.split(".")[0]);
  const current = row && db.prepare("SELECT * FROM users WHERE id=?").get(row.id);
  requireValid(current && !current.disabled && current.password === row.password && typeof current.password === "string" && Buffer.byteLength(current.password) === Buffer.byteLength(actual) && import_node_crypto.default.timingSafeEqual(Buffer.from(actual), Buffer.from(current.password)), "Check your sign-in details or contact the administrator.");
  return current;
}
async function changePassword(user, current, replacement) {
  const original = await authenticate(user.username, current);
  requireValid(typeof replacement === "string" && replacement.length >= 12 && replacement.length <= 256, "Use a password of 12 to 256 characters.");
  const digest = await passwordHash(replacement);
  transaction(() => {
    const changed = db.prepare("UPDATE users SET password=? WHERE id=? AND password=? AND disabled=0").run(digest, user.id, original.password);
    requireValid(changed.changes === 1, "Sign in again before changing your password.");
    db.prepare("DELETE FROM sessions WHERE user=?").run(user.id);
    db.prepare("DELETE FROM tokens WHERE purpose='reset' AND email=?").run(user.email);
  });
}
async function redeem(body) {
  const { purpose, token, password } = body;
  const invalid = "This link has expired or has already been used.";
  requireValid(["owner", "invite", "reset"].includes(purpose) && validToken(token, purpose), invalid);
  requireValid(typeof password === "string" && password.length >= 12 && password.length <= 256, "Use a password of 12 to 256 characters.");
  const digest = await passwordHash(password);
  const id = transaction(() => {
    const record = validToken(token, purpose);
    requireValid(record, invalid);
    const email = purpose === "owner" ? emailAddress(body.email) : record.email;
    let userId;
    if (purpose === "reset") {
      const user = db.prepare("SELECT id FROM users WHERE email=? AND disabled=0").get(email);
      requireValid(user, invalid);
      userId = user.id;
      db.prepare("UPDATE users SET password=?,verified=1 WHERE id=?").run(digest, userId);
      db.prepare("DELETE FROM sessions WHERE user=?").run(userId);
    } else {
      const name = String(body.username || "").trim();
      requireValid(/^[a-zA-Z0-9][a-zA-Z0-9._-]{2,39}$/.test(name), "Choose a username of 3\u201340 letters, digits, dots, underscores or hyphens.");
      requireValid(!db.prepare("SELECT 1 FROM users WHERE username=? OR email=?").get(name, email), "Username or email already in use.");
      const owner = purpose === "owner";
      userId = owner ? "owner" : import_node_crypto.default.randomUUID();
      db.prepare("INSERT INTO users(id,username,email,password,daily,verified) VALUES(?,?,?,?,?,?)").run(userId, name, email, digest, owner ? null : 25, Number(!owner && String(token).startsWith("mail-")));
      const cap = aiDefaults().newMemberPence;
      if (!owner && cap != null) db.prepare("INSERT INTO member_ai VALUES(?,'default',?)").run(userId, cap);
    }
    db.prepare("DELETE FROM tokens WHERE digest=?").run(record.digest);
    return userId;
  });
  if (purpose === "owner") import_node_fs.default.rmSync(import_node_path.default.join(root, ".first-owner"), { force: true });
  return id;
}
function createSession(id) {
  const value = random();
  const now = Date.now();
  db.prepare("DELETE FROM sessions WHERE expires<=?").run(now);
  db.prepare("INSERT INTO sessions VALUES(?,?,?)").run(hash(value), id, now + sessionSeconds * 1e3);
  return value;
}
function session(req) {
  const cookie = /(?:^|;\s*)studio_session=([\w-]{43})(?:;|$)/.exec(req.headers.cookie || "");
  if (!cookie) return null;
  return database().prepare("SELECT u.id,u.username,u.email,u.plan,u.daily,u.verified,s.digest,s.expires FROM users u JOIN sessions s ON u.id=s.user WHERE s.digest=? AND expires>? AND disabled=0").get(hash(cookie[1]), Date.now());
}
var mailFile = import_node_path.default.join(root || ".", "connection", "smtp.enc");
function mailbox() {
  const { STUDIO_MXROUTE_HOST: host, STUDIO_MXROUTE_USER: address, SMTP_PASSWORD } = process.env;
  if (SMTP_PASSWORD || !/^[a-z0-9-]+\.mxrouting\.net$/.test(host) || !address) return null;
  return { host, address: emailAddress(address) };
}
function mailKey(config) {
  const key = import_node_fs.default.readFileSync(import_node_path.default.join(root, "connection", ".studio-key"));
  requireValid(key.length === 32, "Studio connection key unavailable.");
  return import_node_crypto.default.hkdfSync("sha256", key, Buffer.alloc(0), "studio-smtp-v1:" + config.host + ":" + config.address, 32);
}
function smtp(config, password) {
  return {
    SMTP_HOST: config.host,
    SMTP_PORT: "465",
    SMTP_USER: config.address,
    SMTP_FROM: "SCA Studio <" + config.address + ">",
    SMTP_PASSWORD: password
  };
}
function mailSettings() {
  const config = mailbox();
  if (!config) {
    const { SMTP_HOST, SMTP_USER, SMTP_PASSWORD, SMTP_FROM, SMTP_PORT } = process.env;
    return SMTP_HOST && SMTP_USER && SMTP_PASSWORD && SMTP_FROM ? { SMTP_HOST, SMTP_USER, SMTP_PASSWORD, SMTP_FROM, SMTP_PORT: SMTP_PORT || "465" } : null;
  }
  if (!import_node_fs.default.existsSync(mailFile)) return null;
  const raw = import_node_fs.default.readFileSync(mailFile);
  const decipher = import_node_crypto.default.createDecipheriv("aes-256-gcm", mailKey(config), raw.subarray(0, 12));
  decipher.setAuthTag(raw.subarray(12, 28));
  return smtp(config, Buffer.concat([decipher.update(raw.subarray(28)), decipher.final()]).toString("utf8"));
}
function mailEnabled() {
  try {
    return Boolean(mailSettings());
  } catch {
    return false;
  }
}
async function configureMailbox(password, stillOwner) {
  const config = mailbox();
  requireValid(config && typeof password === "string" && password.length > 0 && password.length <= 512 && !/[\0\r\n]/.test(password), "Check the mailbox settings.");
  const key = mailKey(config);
  try {
    await runMailer({ purpose: "check" }, smtp(config, password));
  } catch {
    requireValid(false, "Could not sign in to MXroute. Check the mailbox password and try again.");
  }
  requireValid(stillOwner(), "Sign in again.");
  const iv = import_node_crypto.default.randomBytes(12);
  const cipher = import_node_crypto.default.createCipheriv("aes-256-gcm", key, iv);
  const encrypted = Buffer.concat([cipher.update(password, "utf8"), cipher.final()]);
  const tmp = mailFile + "." + import_node_crypto.default.randomUUID();
  import_node_fs.default.writeFileSync(tmp, Buffer.concat([iv, cipher.getAuthTag(), encrypted]), { mode: 384, flag: "wx" });
  import_node_fs.default.renameSync(tmp, mailFile);
  return { connected: true };
}
async function runMailer(request, settings) {
  const child = (0, import_node_child_process.execFile)(
    process.env.STUDIO_PYTHON || "python3",
    [import_node_path.default.join(__dirname, "account-mail.py")],
    { timeout: 25e3, env: { PATH: process.env.PATH, ...settings } }
  );
  const sent = new Promise((resolve, reject) => {
    child.once("error", reject);
    child.once("exit", (code) => code === 0 ? resolve() : reject(Error("SMTP delivery failed")));
  });
  child.stdin.on("error", () => {
  });
  child.stdin.end(JSON.stringify(request));
  await sent;
}
async function deliver(purpose, email, origin2) {
  const settings = mailSettings();
  const previous = purpose === "invite" && settings ? db.prepare("SELECT digest,expires FROM tokens WHERE purpose='invite' AND email=? AND expires>?").get(email, Date.now()) : null;
  const token = tokenFor(purpose, email, purpose === "invite" ? 72 * hour : hour);
  const link = origin2 + "/account#" + purpose + "=" + token;
  if (!settings) return { link };
  try {
    await runMailer({ email, link, purpose }, settings);
  } catch {
    if (previous && previous.expires > Date.now()) {
      db.prepare("UPDATE tokens SET digest=?,expires=? WHERE digest=? AND purpose='invite' AND email=?").run(previous.digest, previous.expires, hash(token), email);
    } else db.prepare("DELETE FROM tokens WHERE digest=?").run(hash(token));
    requireValid(false, "Email delivery failed. Check the SMTP settings and try again.");
  }
  return { sent: true };
}
function verifyEmail(token) {
  transaction(() => {
    const record = validToken(token, "verify");
    requireValid(record, "Verification link expired or already used.");
    db.prepare("UPDATE users SET verified=1 WHERE email=?").run(record.email);
    db.prepare("DELETE FROM tokens WHERE digest=?").run(record.digest);
  });
}

// studio/budgets.mjs
function limit(label, spent, cap, symbol = "\xA3") {
  if (cap == null) return null;
  const level = spent >= cap ? 100 : spent >= cap * 0.9 ? 90 : spent >= cap * 0.75 ? 75 : 0;
  const money = (n) => symbol ? symbol + n.toFixed(2) : String(n);
  const prefix = level === 100 ? "Limit reached \xB7 " : level ? level + "% threshold \xB7 " : "";
  return { level, text: prefix + label + " \xB7 " + money(Math.max(0, cap - spent)) + " of " + money(cap) + " left" };
}
function allowances(db3, id, settings) {
  if (id === "owner") {
    const rows = usage(db3);
    const sum = (k) => rows.reduce((s, r) => s + r[k], 0);
    return [limit("DeepSeek today", sum("today"), settings.daily, "$"), limit("DeepSeek this month", sum("usd"), settings.monthly, "$")].filter(Boolean);
  }
  const date = day();
  const { daily } = db3.prepare("SELECT daily FROM users WHERE id=?").get(id);
  const { spent } = db3.prepare("SELECT COALESCE(SUM(units),0)/1e9 spent FROM estimated_charges WHERE user=? AND day BETWEEN ? AND ?").get(id, date.slice(0, 7) + "-01", date);
  const { calls } = db3.prepare("SELECT COALESCE(SUM(n),0) calls FROM usage WHERE user=? AND day=?").get(id, date);
  return [limit("This month", spent, memberAI(id).monthlyPence / 100), limit("Requests today", calls, daily, "")].filter(Boolean);
}
function ownerSettings(data) {
  const c = data?.deepseek || {};
  return data?.budgetV2 ? c : { ...c, daily: c.daily ?? 1, monthly: c.monthly ?? 10 };
}

// studio/usage-cost.mjs
var unitsPerPound = 1e9;
function usageSummary(db3, user, date) {
  const row = db3.prepare(`SELECT
    SUM(CASE WHEN day=? THEN units ELSE 0 END) AS today,
    SUM(CASE WHEN day>=? THEN units ELSE 0 END) AS month,
    SUM(units) AS total, MIN(day) AS first
    FROM estimated_charges WHERE user=? AND day<=?`).get(date, date.slice(0, 7) + "-01", user, date);
  const pounds = (units) => (units / unitsPerPound).toFixed(2);
  return { day: date, first: row.first, today: pounds(row.today), month: pounds(row.month), total: pounds(row.total) };
}

// studio/membership.mjs
var import_node_http = __toESM(require("node:http"), 1);
function syncRequest(socketPath2, emails) {
  return new Promise((resolve, reject) => {
    const req = import_node_http.default.request({ socketPath: socketPath2, path: "/sync", method: "POST", signal: AbortSignal.timeout(3e4) }, (res) => {
      res.resume();
      if (res.statusCode === 204) resolve();
      else reject(Error("Policy sync unavailable"));
    });
    req.on("error", reject);
    req.end(JSON.stringify(emails));
  });
}
function membership(db3, send) {
  let tail = Promise.resolve(), pending = false, checked = null, retryAt = 0, nextExpiry = 0;
  function serial(fn) {
    const run = tail.then(fn);
    tail = run.catch(() => {
    });
    return run;
  }
  async function refresh(extra) {
    if (!send) return true;
    try {
      if (!db3.prepare("SELECT 1 FROM users WHERE id='owner'").get()) throw Error("Owner missing");
      const members = db3.prepare("SELECT email FROM users WHERE id!='owner' AND disabled=0").all();
      const invites = db3.prepare("SELECT email,expires FROM tokens WHERE purpose='invite' AND expires>?").all(Date.now());
      const emails = new Set([...members, ...invites].map((row) => row.email));
      if (extra) emails.add(extra);
      await send([...emails]);
      pending = false;
      checked = Date.now();
      nextExpiry = Math.min(...invites.map((row) => row.expires), checked + 15 * 6e4);
      return true;
    } catch {
      pending = true;
      retryAt = Date.now() + 6e4;
      console.error("Cloudflare membership pending. Automatic retry scheduled.");
      return false;
    }
  }
  function due() {
    return send && Date.now() >= (pending ? retryAt : nextExpiry);
  }
  return {
    status: () => send ? { pending, checked } : void 0,
    tick: () => due() ? serial(() => due() && refresh()) : Promise.resolve(),
    run: (action, body, authorize, mutate) => serial(async () => {
      authorize();
      if (action === "syncAccess") return { pending: !await refresh() };
      const restoring = action === "manage" && body.disabled === false && db3.prepare("SELECT email FROM users WHERE id=? AND id!='owner' AND disabled=1").get(body.id);
      const extra = action === "invite" ? body.email : restoring?.email;
      if (extra && !await refresh(extra)) {
        throw Object.assign(Error("Cloudflare access could not be verified. No invitation or reactivation was issued. Please retry."), { public: true });
      }
      try {
        authorize();
        const result2 = await mutate();
        if (send && extra) {
          nextExpiry = Math.min(nextExpiry, Date.now() + 6e4);
        } else if (send && !await refresh()) result2.pending = true;
        return result2;
      } catch (error) {
        if (extra) await refresh();
        throw error;
      }
    })
  };
}

// studio/gateway.mjs
var import_node_fs2 = __toESM(require("node:fs"), 1);
var import_node_path2 = __toESM(require("node:path"), 1);
var import_node_crypto2 = __toESM(require("node:crypto"), 1);
var import_node_child_process2 = require("node:child_process");
var journalCounts = /* @__PURE__ */ new Map();
process.umask(63);
if (!root || !process.env.STUDIO_ORIGIN) throw Error("Set STUDIO_ACCOUNTS_DIR and STUDIO_ORIGIN.");
var origin = new URL(process.env.STUDIO_ORIGIN);
var local = ["127.0.0.1", "localhost", "[::1]"].includes(origin.hostname);
if (origin.protocol !== "https:" && !local) throw Error("Public Studio needs HTTPS.");
var db2 = database();
initialiseOwner();
var socketPath = process.env.STUDIO_ACCESS_SOCKET;
var access = membership(db2, socketPath ? (emails) => syncRequest(socketPath, emails) : null);
if (socketPath) {
  access.tick();
  setInterval(() => access.tick(), 15e3).unref();
}
var workers = /* @__PURE__ */ new Map();
var connections = /* @__PURE__ */ new Map();
var attempts = /* @__PURE__ */ new Map();
var secure = origin.protocol === "https:" ? "; Secure" : "";
var build = JSON.parse(import_node_fs2.default.readFileSync(import_node_path2.default.join(__dirname, "build-info.json")));
var publicAssets = /* @__PURE__ */ new Map([
  ["/manifest.json", "application/manifest+json"],
  ["/pwa.js", "text/javascript"],
  ["/sw.js", "text/javascript"],
  ["/icon-192.png", "image/png"],
  ["/icon-512.png", "image/png"],
  ["/maskable-512.png", "image/png"],
  ["/apple-touch-icon.png", "image/png"],
  ["/account.js", "text/javascript"],
  ["/account.css", "text/css"],
  ["/studio.css", "text/css"],
  ["/icon.svg", "image/svg+xml"]
]);
function result(res, payload, code = 200) {
  res.writeHead(code, { "Content-Type": "application/json; charset=utf-8" });
  res.end(JSON.stringify(payload));
}
function fail(res, error) {
  if (res.headersSent) return res.destroy();
  if (!error.public) console.error("Account request failed:", error.code || error.name);
  result(res, { error: error.public ? error.message : "Request failed. Please try again." }, error.public ? 400 : 500);
}
function setCookie(res, value) {
  res.setHeader("Set-Cookie", "studio_session=" + value + "; Path=/; HttpOnly; SameSite=Lax; Max-Age=" + (value ? sessionSeconds : 0) + secure);
}
function throttle(key, limit2, ms) {
  const now = Date.now();
  let bucket = attempts.get(key);
  if (!bucket || bucket.until <= now) {
    bucket = { until: now + ms, n: 0 };
    attempts.set(key, bucket);
  }
  requireValid(++bucket.n <= limit2, "Too many attempts. Try again later.");
}
function requireOwner(user) {
  requireValid(user?.id === "owner", "Administrator access required.");
}
function revoke(id, digest = null) {
  if (digest) db2.prepare("DELETE FROM sessions WHERE digest=?").run(digest);
  else db2.prepare("DELETE FROM sessions WHERE user=?").run(id);
  for (const [stream, info] of connections) {
    if (info.id === id && (!digest || digest === info.digest)) stream.destroy();
  }
}
function track(stream, user) {
  connections.set(stream, user);
  stream.once("close", () => connections.delete(stream));
}
setInterval(() => {
  const now = Date.now();
  for (const [stream, user] of connections) if (user.expires <= now) stream.destroy();
  for (const [key, bucket] of attempts) if (bucket.until <= now) attempts.delete(key);
}, 15e3).unref();
function workerFor(id) {
  const existing = workers.get(id);
  if (existing) return existing.ready;
  const env = {
    ...process.env,
    STUDIO_DATA_DIR: accountDir(id),
    STUDIO_USER_ID: id,
    STUDIO_HOST: "127.0.0.1",
    STUDIO_PORT: "0"
  };
  for (const key of Object.keys(env)) {
    if (key.startsWith("SMTP_") || id !== "owner" && /API_KEY|CREDENTIALS|TOKEN|SECRET/.test(key)) delete env[key];
  }
  const child = (0, import_node_child_process2.fork)(import_node_path2.default.join(__dirname, "server.cjs"), [], { env, stdio: ["ignore", "inherit", "inherit", "ipc"] });
  const ready = new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      child.kill();
      reject(Error("Startup timeout"));
    }, 3e4);
    child.once("message", ({ port }) => {
      clearTimeout(timer);
      resolve(port);
    });
    child.once("exit", () => {
      workers.delete(id);
      clearTimeout(timer);
      reject(Error("Account worker stopped"));
    });
  });
  workers.set(id, { child, ready });
  return ready;
}
function usageFor(user) {
  const counts = db2.prepare("SELECT kind,n FROM usage WHERE user=? AND day=?").all(user.id, day());
  const used = counts.reduce((sum, row) => sum + row.n, 0);
  return {
    id: user.id,
    username: user.username,
    email: user.email,
    plan: user.plan,
    verified: !!user.verified,
    disabled: !!user.disabled,
    daily: user.daily,
    used,
    counts
  };
}
function dashboard(user) {
  const info = usageFor(user);
  const submissions = db2.prepare("SELECT id,filename,status FROM submissions WHERE author=?").all(user.id);
  const details = { info, submissions, mail: mailEnabled() };
  if (user.id !== "owner") {
    const { effective, paused, monthlyPence } = memberAI(user.id);
    info.ai = { effective, paused, monthlyPence };
    return details;
  }
  details.ai = aiDefaults();
  details.reports = db2.prepare(`SELECT r.id,r.kind,r.sourceId,r.title,r.caseFile,r.category,r.comment,
    r.position,r.created,r.resolved,r.voiceType,u.username FROM content_reports r JOIN users u ON u.id=r.author
    WHERE r.resolved IS NULL ORDER BY r.created DESC`).all();
  details.resolvedReports = db2.prepare(`SELECT r.id,r.kind,r.sourceId,r.title,r.caseFile,r.category,r.comment,
    r.position,r.created,r.resolved,r.voiceType,u.username FROM content_reports r JOIN users u ON u.id=r.author
    WHERE r.resolved IS NOT NULL ORDER BY r.resolved DESC LIMIT 50`).all();
  details.mailbox = mailbox();
  details.access = access.status();
  details.people = db2.prepare("SELECT id,username,email,plan,verified,disabled,daily FROM users ORDER BY username").all().map((person) => {
    let completed = 0, journalError = false, caps = ownerSettings();
    const journal = import_node_path2.default.join(accountDir(person.id), "practice.json");
    try {
      const stat = import_node_fs2.default.statSync(journal, { throwIfNoEntry: false, bigint: true });
      if (stat) {
        const version = [stat.ino, stat.mtimeNs, stat.ctimeNs, stat.size].join(":");
        const cached = journalCounts.get(person.id);
        if (cached?.version === version) {
          completed = cached.completed;
          caps = cached.caps;
        } else {
          const data = JSON.parse(import_node_fs2.default.readFileSync(journal, "utf8"));
          completed = data.sessions.filter((station) => station.stage === "ended").length;
          const { daily, monthly } = ownerSettings(data);
          caps = { daily, monthly };
          journalCounts.set(person.id, { version, completed, caps });
        }
      } else journalCounts.delete(person.id);
    } catch {
      journalError = true;
      completed = null;
    }
    const date = day(), start = date.slice(0, 7) + "-01";
    const providers = db2.prepare("SELECT provider,SUM(units) units FROM provider_charges WHERE user=? AND day BETWEEN ? AND ? GROUP BY provider").all(person.id, start, date);
    const total = db2.prepare("SELECT COALESCE(SUM(units),0) units FROM estimated_charges WHERE user=? AND day BETWEEN ? AND ?").get(person.id, start, date).units;
    const legacy = total - providers.reduce((s, r) => s + r.units, 0);
    if (legacy > 0) providers.push({ provider: "Earlier usage without provider tags", units: legacy });
    return {
      ...usageFor(person),
      ai: memberAI(person.id),
      completed,
      journalError,
      providers,
      allowances: journalError && person.id === "owner" ? [] : allowances(db2, person.id, caps),
      charges: usageSummary(db2, person.id, date)
    };
  });
  details.pending = db2.prepare("SELECT email,expires FROM tokens WHERE purpose='invite' AND expires>?").all(Date.now());
  details.review = db2.prepare("SELECT s.id,s.filename,s.content,u.username FROM submissions s JOIN users u ON s.author=u.id WHERE status='pending'").all();
  return details;
}
async function accountAction(req, res, user) {
  const chunks = [];
  let bytes = 0;
  for await (const chunk of req) {
    bytes += chunk.length;
    requireValid(bytes < (user?.id === "owner" ? 524288 : 16384), "Form is too large.");
    chunks.push(chunk);
  }
  let body;
  try {
    body = JSON.parse(Buffer.concat(chunks).toString());
  } catch {
  }
  requireValid(body && typeof body.action === "string", "Invalid account request.");
  const action = body.action;
  if (["signin", "redeem", "forgot", "verify"].includes(action)) {
    throttle("public", 80, 6e4);
    const bucket = action === "signin" || action === "forgot" ? String((action === "signin" ? body.login : body.email) ?? "").trim().toLowerCase() : String(body.token ?? "");
    throttle(action + ":" + import_node_crypto2.default.createHash("sha256").update(bucket).digest("hex"), 10, 6e5);
    if (action === "forgot") {
      const email = emailAddress(body.email);
      requireValid(mailEnabled(), "Email recovery is awaiting SMTP setup. Contact the administrator.");
      const record = db2.prepare("SELECT id FROM users WHERE email=? AND disabled=0").get(email);
      if (record) deliver("reset", email, origin.origin).catch(() => console.error("Check SMTP delivery settings."));
      return { sent: true };
    }
    if (action === "verify") {
      verifyEmail(body.token);
      return { verified: true };
    }
    const id = action === "signin" ? (await authenticate(body.login, body.password)).id : await redeem(body);
    if (action === "redeem" && body.purpose === "reset") revoke(id);
    if (user) revoke(user.id, user.digest);
    setCookie(res, createSession(id));
    return { signedIn: true };
  }
  requireValid(user, "Sign in again.");
  requireValid(req.headers["x-studio-account"] === user.id, "Your signed-in account has changed. Reload this page.");
  if (action === "logout") {
    revoke(user.id, user.digest);
    setCookie(res, "");
    return { signedOut: true };
  }
  if (action === "changePassword") {
    throttle("change:" + user.id, 8, 6e5);
    await changePassword(user, body.current, body.password);
    revoke(user.id);
    setCookie(res, createSession(user.id));
    return { saved: true };
  }
  if (action === "verifyRequest") {
    requireValid(mailEnabled(), "Email verification is awaiting SMTP setup.");
    throttle("verify:" + user.id, 3, 6e5);
    return deliver("verify", user.email, origin.origin);
  }
  if (action === "submit") {
    const file = String(body.file || "");
    requireValid(/^[a-zA-Z0-9_-]+\.md$/.test(file), "Invalid custom case name.");
    const source = import_node_path2.default.join(accountDir(user.id), "custom-cases", file);
    requireValid(import_node_fs2.default.existsSync(source), "Save a private case before submitting it.");
    const content = import_node_fs2.default.readFileSync(source, "utf8");
    db2.prepare("INSERT INTO submissions VALUES(?,?,?,?,'pending') ON CONFLICT(author,filename) DO UPDATE SET content=excluded.content,status='pending'").run(import_node_crypto2.default.randomUUID(), user.id, file, content);
    return { submitted: true };
  }
  requireOwner(user);
  if (action === "aiDefaults") {
    setDefaults(body.config);
    return { saved: true };
  }
  if (action === "reportVoice") {
    requireValid(Number.isSafeInteger(body.id), "Invalid report.");
    const note = db2.prepare("SELECT voice,voiceType FROM content_reports WHERE id=?").get(body.id);
    requireValid(note?.voice, "Voice note unavailable.");
    return { audio: "data:" + note.voiceType + ";base64," + Buffer.from(note.voice).toString("base64") };
  }
  if (action === "reviewReport") {
    requireValid(Number.isSafeInteger(body.id) && typeof body.resolved === "boolean", "Invalid report.");
    const result2 = db2.prepare("UPDATE content_reports SET resolved=? WHERE id=?").run(body.resolved ? Date.now() : null, body.id);
    requireValid(result2.changes === 1, "Report unavailable.");
    return { saved: true };
  }
  if (action === "connectMailbox") {
    throttle("mailbox", 5, 6e5);
    return configureMailbox(body.mailboxPassword, () => session(req)?.digest === user.digest);
  }
  if (["invite", "cancelInvite", "manage", "syncAccess"].includes(action)) {
    if (action === "manage") {
      const { id, daily, plan, disabled, quality, monthlyPence } = body;
      if (quality !== void 0 || monthlyPence !== void 0) {
        requireValid(["default", "standard", "enhanced"].includes(quality) && (monthlyPence === null || Number.isSafeInteger(monthlyPence) && monthlyPence >= 0 && monthlyPence <= 1e6), "Check quality and monthly limit.");
      }
      requireValid(typeof id === "string" && id !== "owner" && ["free", "premium"].includes(plan) && typeof disabled === "boolean" && Number.isInteger(daily) && daily >= 0 && daily <= 1e4, "Check the account and daily request limit.");
    } else if (action === "syncAccess") {
      requireValid(socketPath, "Automatic access is not configured.");
      throttle("access", 6, 6e4);
    } else body.email = emailAddress(body.email);
    const authorize = () => {
      requireValid(session(req)?.digest === user.digest, "Sign in again.");
      if (action === "invite") requireValid(!db2.prepare("SELECT 1 FROM users WHERE email=?").get(body.email), "This email already has an account.");
    };
    return access.run(action, body, authorize, async () => {
      if (action === "invite") return deliver("invite", body.email, origin.origin);
      if (action === "cancelInvite") {
        db2.prepare("DELETE FROM tokens WHERE purpose='invite' AND email=?").run(body.email);
        return { cancelled: true };
      }
      const { id, daily, plan, disabled } = body;
      transaction(() => {
        const changed = db2.prepare("UPDATE users SET daily=?,plan=?,disabled=? WHERE id=?").run(daily, plan, Number(disabled), id);
        requireValid(changed.changes === 1, "Unknown account.");
        if (body.quality !== void 0) db2.prepare("INSERT OR REPLACE INTO member_ai VALUES(?,?,?)").run(id, body.quality, body.monthlyPence);
      });
      if (disabled) {
        revoke(id);
        db2.prepare("DELETE FROM tokens WHERE purpose='reset' AND email=(SELECT email FROM users WHERE id=?)").run(id);
        workers.get(id)?.child.kill();
      }
      return { saved: true };
    });
  }
  if (action === "moderate") {
    const row = db2.prepare("SELECT * FROM submissions WHERE id=? AND status='pending'").get(body.id);
    requireValid(row && ["approved", "declined"].includes(body.decision) && row.content === body.content, "Submission changed. Review the latest version.");
    if (body.decision === "approved") {
      const dir = shared("cases");
      import_node_fs2.default.mkdirSync(dir, { recursive: true });
      const file = import_node_path2.default.join(dir, "shared_" + row.id + ".md");
      import_node_fs2.default.writeFileSync(file + ".tmp", row.content);
      import_node_fs2.default.renameSync(file + ".tmp", file);
      for (const { child } of workers.values()) if (child.connected) child.send({ reloadCases: true });
    }
    db2.prepare("UPDATE submissions SET status=? WHERE id=?").run(body.decision, row.id);
    return { saved: true };
  }
  requireValid(false, "Unknown account operation.");
}
function page(res, filename, type) {
  res.writeHead(200, { "Content-Type": type + "; charset=utf-8" });
  res.end(import_node_fs2.default.readFileSync(import_node_path2.default.join(__dirname, filename)));
}
function proxyOptions(req, port, upgrade = false) {
  const headers = { host: "127.0.0.1:" + port };
  for (const key of ["range", "content-type", "content-length", "accept-encoding", "if-none-match"]) {
    if (req.headers[key]) headers[key] = req.headers[key];
  }
  if (upgrade) {
    headers.connection = "Upgrade";
    headers.upgrade = "websocket";
    headers["sec-websocket-key"] = req.headers["sec-websocket-key"];
    headers["sec-websocket-version"] = "13";
  }
  return { host: "127.0.0.1", port, method: req.method, path: req.url, headers };
}
async function route(req, res) {
  res.setHeader("Cache-Control", "private, no-store");
  res.setHeader("Referrer-Policy", "no-referrer");
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("X-Frame-Options", "DENY");
  const url = new URL(req.url, origin);
  if (url.pathname === "/health") {
    const ready = Boolean(db2.prepare("SELECT 1 FROM users WHERE id='owner'").get());
    if (!ready) initialiseOwner();
    return result(res, { ok: true, revision: build.revision, multiUser: true });
  }
  if (url.origin !== origin.origin || !["GET", "HEAD", "POST"].includes(req.method)) return result(res, {}, 403);
  if (req.method === "POST" && req.headers.origin !== origin.origin) return result(res, { error: "Check your Studio address." }, 403);
  const user = session(req);
  if (url.pathname === "/account/api") {
    if (!user && !db2.prepare("SELECT 1 FROM users WHERE id='owner'").get()) initialiseOwner();
    if (req.method === "GET") return result(res, user ? dashboard(user) : { mail: mailEnabled() });
    if (req.method !== "POST" || !req.headers["content-type"]?.startsWith("application/json")) return result(res, {}, 415);
    return result(res, await accountAction(req, res, user));
  }
  if (publicAssets.has(url.pathname)) {
    const content = import_node_fs2.default.readFileSync(import_node_path2.default.join(__dirname, url.pathname.slice(1)));
    const tag = '"' + import_node_crypto2.default.createHash("sha256").update(content).digest("hex") + '"';
    res.setHeader("Cache-Control", "public, no-cache");
    res.setHeader("ETag", tag);
    if (req.headers["if-none-match"] === tag && req.method !== "POST") return res.writeHead(304).end();
    res.setHeader("Content-Type", publicAssets.get(url.pathname));
    return res.end(content);
  }
  if (url.pathname === "/account.html") return res.writeHead(302, { Location: "/account" + url.search }).end();
  if (url.pathname === "/account") {
    res.setHeader("Content-Security-Policy", "default-src 'self'; media-src 'self' data:; base-uri 'none'; frame-ancestors 'none'; form-action 'self'");
    return page(res, "account.html", "text/html");
  }
  if (!user) {
    if (req.method === "GET" && req.headers.accept?.includes("text/html")) return res.writeHead(302, { Location: "/account" }).end();
    return result(res, { error: "Sign in required." }, 401);
  }
  if (req.method === "POST" && req.headers["x-studio-account"] !== user.id) return result(res, { error: "Reload to use the current account." }, 401);
  if (url.pathname === "/api/events" && url.searchParams.get("account") !== user.id) return res.writeHead(204).end();
  const port = await workerFor(user.id);
  if (session(req)?.digest !== user.digest) return res.writeHead(401).end();
  const outgoing = import_node_http2.default.request(proxyOptions(req, port), (incoming) => {
    const headers = { ...incoming.headers, "cache-control": "private, no-store" };
    if (incoming.headers.etag && /\.(js|css)$/.test(url.pathname)) headers["cache-control"] = "private, no-cache";
    if (incoming.headers["content-type"]?.startsWith("text/html")) headers["content-security-policy"] = "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; media-src 'self' data: blob:; object-src 'none'; base-uri 'none'; frame-ancestors 'none'";
    delete headers.connection;
    res.writeHead(incoming.statusCode, headers);
    incoming.on("error", () => res.destroy());
    incoming.pipe(res);
  });
  track(res, user);
  res.once("close", () => outgoing.destroy());
  outgoing.on("error", () => {
    if (!res.destroyed) fail(res, Error("Worker offline"));
  });
  req.pipe(outgoing);
}
var server = import_node_http2.default.createServer((req, res) => route(req, res).catch((error) => fail(res, error)));
server.on("upgrade", async (req, socket, head) => {
  socket.on("error", () => socket.destroy());
  try {
    const user = session(req);
    const url = new URL(req.url, origin);
    if (!user || url.origin !== origin.origin || req.headers.origin !== origin.origin || url.pathname !== "/ws/gemini-live" || url.searchParams.get("account") !== user.id || !req.headers["sec-websocket-key"]) return socket.destroy();
    const port = await workerFor(user.id);
    if (session(req)?.digest !== user.digest) return socket.destroy();
    track(socket, user);
    const outgoing = import_node_http2.default.request(proxyOptions(req, port, true));
    outgoing.once("upgrade", (reply, peer, rest) => {
      if (socket.destroyed) return peer.destroy();
      socket.write("HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: " + reply.headers["sec-websocket-accept"] + "\r\n\r\n");
      if (head.length) peer.write(head);
      if (rest.length) socket.write(rest);
      socket.on("close", () => peer.destroy());
      peer.on("error", () => socket.destroy());
      peer.on("close", () => socket.destroy());
      socket.pipe(peer).pipe(socket);
    });
    outgoing.on("error", () => socket.destroy());
    outgoing.on("response", (reply) => {
      reply.resume();
      socket.destroy();
    });
    outgoing.end();
  } catch {
    socket.destroy();
  }
});
for (const { id } of db2.prepare("SELECT id FROM users WHERE disabled=0").all()) {
  const queueFile = import_node_path2.default.join(accountDir(id), "episodes", "queue.json");
  if (!import_node_fs2.default.existsSync(queueFile)) continue;
  try {
    const queue = JSON.parse(import_node_fs2.default.readFileSync(queueFile, "utf8"));
    if (!queue.paused && queue.items?.some((item) => ["queued", "running"].includes(item.status))) {
      workerFor(id).catch(() => console.error("Could not resume episode worker."));
    }
  } catch {
    console.error("Could not read episode queue.");
  }
}
server.listen(Number(process.env.STUDIO_PORT || 3e3), process.env.STUDIO_HOST || "0.0.0.0");
for (const signal of ["SIGINT", "SIGTERM"]) process.once(signal, () => {
  server.close();
  for (const stream of connections.keys()) stream.destroy();
  for (const { child } of workers.values()) child.kill();
  setTimeout(() => process.exit(0), 4500).unref();
});
