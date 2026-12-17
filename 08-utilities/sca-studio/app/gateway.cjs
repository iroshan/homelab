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
var import_node_http3 = __toESM(require("node:http"), 1);

// studio/deepseek.mjs
var models = ["deepseek-flash", "deepseek-v4-pro"];
var defaults = { model: models[1], effort: "auto", fallback: "off", daily: null, monthly: null, tasks: [] };
function usage(db3) {
  db3.exec("CREATE TABLE IF NOT EXISTS deepseek_usage(day TEXT,model TEXT,input INTEGER,cached INTEGER,output INTEGER,usd REAL,searched INTEGER)");
  return db3.prepare(`SELECT model,COUNT(*) calls,SUM(input) input,SUM(output) output,SUM(cached) cached,SUM(usd) usd,
    SUM(CASE WHEN day=date('now') THEN usd ELSE 0 END) today,SUM(searched) searches
    FROM deepseek_usage WHERE day>=date('now','start of month') GROUP BY model`).all();
}

// studio/model-policy.mjs
var initialAI = {
  paused: false,
  quality: "standard",
  allowEconomy: true,
  allowPlatinum: true,
  starterPence: 1e3,
  economy: {
    feedback: "deepseek-v4-pro",
    script: "deepseek-v4-pro",
    coach: "deepseek-flash",
    voice: "gemini_flash"
  },
  standard: {
    feedback: "gemini-3.8-flash",
    script: "gemini-3.8-flash",
    coach: "gemini-3.8-flash",
    voice: "gemini_flash"
  },
  enhanced: {
    feedback: "gemini-3.1-pro-preview",
    script: "gemini-3.1-pro-preview",
    coach: "gemini-3.1-pro-preview",
    voice: "gemini_flash"
  },
  platinum: {
    feedback: "gpt-5.4",
    script: "gemini-3.1-pro-preview",
    coach: "gpt-5.4",
    voice: "gemini_pro"
  }
};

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
    "CREATE TABLE IF NOT EXISTS incidents(bucket INTEGER,source TEXT,kind TEXT,n INTEGER,last INTEGER,PRIMARY KEY(bucket,source,kind))",
    "CREATE TABLE IF NOT EXISTS releases(revision TEXT,version TEXT,started INTEGER,built TEXT)",
    "CREATE TABLE IF NOT EXISTS ai_defaults(id INTEGER PRIMARY KEY CHECK(id=1), config TEXT NOT NULL)",
    "CREATE TABLE IF NOT EXISTS member_ai(user TEXT PRIMARY KEY REFERENCES users(id), quality TEXT NOT NULL, monthlyPence INTEGER)",
    "CREATE TABLE IF NOT EXISTS usage(user TEXT, day TEXT, kind TEXT, n INTEGER, PRIMARY KEY(user,day,kind))",
    `CREATE TABLE IF NOT EXISTS content_reports(
      id INTEGER PRIMARY KEY, author TEXT NOT NULL REFERENCES users(id), requestId TEXT NOT NULL,
      kind TEXT NOT NULL, sourceId TEXT NOT NULL, title TEXT NOT NULL, caseFile TEXT,
      category TEXT NOT NULL, comment TEXT NOT NULL, position INTEGER, created INTEGER NOT NULL,
      voice BLOB, voiceType TEXT, resolved INTEGER, UNIQUE(author,requestId))`,
    "CREATE TABLE IF NOT EXISTS submissions(id TEXT PRIMARY KEY, author TEXT, filename TEXT, content TEXT, status TEXT, UNIQUE(author,filename))",
    "CREATE TABLE IF NOT EXISTS credit_ledger(id INTEGER PRIMARY KEY AUTOINCREMENT, user TEXT NOT NULL REFERENCES users(id), units INTEGER NOT NULL, kind TEXT NOT NULL, note TEXT NOT NULL DEFAULT '', actor TEXT NOT NULL DEFAULT 'system', created INTEGER NOT NULL)",
    // The receipt and the debit commit together, including across worker restarts.
    "CREATE TABLE IF NOT EXISTS realtime_receipts(user TEXT REFERENCES users(id), station TEXT, response TEXT, created INTEGER NOT NULL DEFAULT 0, PRIMARY KEY(user,station,response))",
    "CREATE TABLE IF NOT EXISTS wallet_spent(user TEXT PRIMARY KEY REFERENCES users(id), units INTEGER NOT NULL DEFAULT 0)"
  ].join(";"));
  if (!db.prepare("PRAGMA table_info(realtime_receipts)").all().some((col) => col.name === "created")) {
    db.exec("ALTER TABLE realtime_receipts ADD COLUMN created INTEGER NOT NULL DEFAULT 0");
  }
  pruneRealtimeReceipts(db);
  const unmigrated = db.prepare("SELECT id FROM users WHERE id!='owner' AND id NOT IN (SELECT DISTINCT user FROM credit_ledger)").all();
  if (unmigrated.length) {
    const starterPence = aiDefaults().starterPence ?? 1e3;
    const starterUnits = starterPence * 1e7;
    const now = Date.now();
    const ins = db.prepare("INSERT INTO credit_ledger(user,units,kind,note,actor,created) VALUES(?,?,'grant',?,?,?)");
    for (const row of unmigrated) {
      ins.run(row.id, starterUnits, `Starter credit (\xA3${(starterPence / 100).toFixed(2)})`, "system", now);
    }
  }
  return db;
}
function pruneRealtimeReceipts(dbConn, maxAgeMs = 90 * 24 * 60 * 60 * 1e3, now = Date.now()) {
  const conn = dbConn || database();
  conn.prepare("UPDATE realtime_receipts SET created=? WHERE created=0").run(now);
  return conn.prepare("DELETE FROM realtime_receipts WHERE created > 0 AND created < ?").run(now - maxAgeMs).changes;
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
function aiDefaults() {
  const row = database().prepare("SELECT config FROM ai_defaults WHERE id=1").get();
  const parsed = row ? JSON.parse(row.config) : {};
  return {
    starterPence: parsed.starterPence ?? initialAI.starterPence ?? 1e3,
    allowEconomy: parsed.allowEconomy ?? initialAI.allowEconomy,
    allowPlatinum: parsed.allowPlatinum ?? initialAI.allowPlatinum,
    paused: parsed.paused ?? initialAI.paused,
    quality: parsed.quality ?? initialAI.quality,
    economy: { ...initialAI.economy, ...parsed.economy || {} },
    standard: { ...initialAI.standard, ...parsed.standard || {} },
    enhanced: { ...initialAI.enhanced, ...parsed.enhanced || {} },
    platinum: { ...initialAI.platinum, ...parsed.platinum || {} }
  };
}
function setDefaults(config) {
  const cur = aiDefaults();
  const feedbackModels = ["deepseek-flash", "deepseek-v4-pro", "gemini-3.8-flash", "gemini-3.1-pro-preview", "gpt-5.4"];
  const scriptModels = ["deepseek-flash", "deepseek-v4-pro", "gemini-3.8-flash", "gemini-3.1-pro-preview"];
  const valid = (p) => feedbackModels.includes(p?.feedback) && scriptModels.includes(p.script) && feedbackModels.includes(p.coach || p.feedback) && ["gemini_flash", "gemini_pro", "chirp_hd"].includes(p.voice);
  const econ = config?.economy ? config.economy : cur.economy;
  const plat = config?.platinum ? config.platinum : cur.platinum;
  requireValid(typeof config?.paused === "boolean" && ["standard", "enhanced"].includes(config.quality) && valid(econ) && valid(config.standard) && valid(config.enhanced) && valid(plat), "Check the quality settings.");
  const pick = ({ feedback, script, coach, voice }) => ({ feedback, script, coach: coach || feedback, voice });
  const starterPence = config.starterPence === void 0 ? cur.starterPence : config.starterPence;
  requireValid(Number.isSafeInteger(starterPence) && starterPence >= 0 && starterPence <= 1e6, "Check starter credit.");
  const allowEconomy = config.allowEconomy === void 0 ? cur.allowEconomy : Boolean(config.allowEconomy);
  const allowPlatinum = config.allowPlatinum === void 0 ? cur.allowPlatinum : Boolean(config.allowPlatinum);
  const safe = { starterPence, allowEconomy, allowPlatinum, paused: config.paused, quality: config.quality, economy: pick(econ), standard: pick(config.standard), enhanced: pick(config.enhanced), platinum: pick(plat) };
  database().prepare("INSERT OR REPLACE INTO ai_defaults VALUES(1,?)").run(JSON.stringify(safe));
}
function walletSummary(dbConn, id) {
  const conn = dbConn || database();
  const creditedUnits = conn.prepare("SELECT COALESCE(SUM(units),0) AS u FROM credit_ledger WHERE user=?").get(id)?.u || 0;
  const spentUnits = conn.prepare("SELECT COALESCE(units,0) AS u FROM wallet_spent WHERE user=?").get(id)?.u || 0;
  const balanceUnits = creditedUnits - spentUnits;
  const ledger = conn.prepare("SELECT id,units,kind,note,actor,created FROM credit_ledger WHERE user=? ORDER BY id DESC LIMIT 20").all(id);
  const pounds = (u) => (u / 1e9).toFixed(2);
  return {
    creditedUnits,
    spentUnits,
    balanceUnits,
    credited: pounds(creditedUnits),
    spent: pounds(spentUnits),
    balance: pounds(balanceUnits),
    balancePence: Math.round(balanceUnits / 1e7),
    ledger
  };
}
function addCredit(id, pence, { kind = "topup", note = "", actor = "owner" } = {}) {
  requireValid(typeof id === "string" && id && id !== "owner", "Invalid member account.");
  requireValid(Number.isSafeInteger(pence) && pence !== 0 && pence >= -1e6 && pence <= 1e6, "Enter a non-zero credit amount in pence.");
  requireValid(["topup", "grant", "adjustment", "refund"].includes(kind), "Invalid credit type.");
  const cleanNote = String(note || "").trim().slice(0, 160);
  const cleanActor = String(actor || "owner").trim().slice(0, 60) || "owner";
  const units = pence * 1e7;
  return transaction(() => {
    const exists = db.prepare("SELECT 1 FROM users WHERE id=?").get(id);
    requireValid(exists, "Unknown account.");
    db.prepare("INSERT INTO credit_ledger(user,units,kind,note,actor,created) VALUES(?,?,?,?,?,?)").run(id, units, kind, cleanNote, cleanActor, Date.now());
    return walletSummary(db, id);
  });
}
function memberAI(id) {
  const settings = aiDefaults();
  const row = database().prepare("SELECT quality FROM member_ai WHERE user=?").get(id);
  const quality = row?.quality || "default";
  const effective = quality === "default" ? settings.quality : quality;
  return { quality, effective, paused: settings.paused, ...settings[effective] };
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
      db.prepare("INSERT INTO users(id,username,email,password,daily,verified) VALUES(?,?,?,?,?,?)").run(userId, name, email, digest, null, Number(!owner && String(token).startsWith("mail-")));
      const defaults2 = aiDefaults();
      if (!owner && (defaults2.starterPence ?? 1e3) > 0) {
        db.prepare("INSERT INTO credit_ledger(user,units,kind,note,actor,created) VALUES(?,?,'grant',?,?,?)").run(userId, (defaults2.starterPence ?? 1e3) * 1e7, `Starter credit (\xA3${((defaults2.starterPence ?? 1e3) / 100).toFixed(2)})`, "system", Date.now());
      }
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
  const w = walletSummary(db3, id);
  const bal = w.balanceUnits / 1e9;
  const creditItem = bal <= 0 ? { level: 100, text: "Out of credit \xB7 \xA30.00 left \u2014 contact administrator to top up" } : bal < 0.5 ? { level: 90, text: "Low credit \xB7 \xA3" + bal.toFixed(2) + " left" } : bal < 2 ? { level: 75, text: "Credit \xB7 \xA3" + bal.toFixed(2) + " left" } : { level: 0, text: "Credit \xB7 \xA3" + bal.toFixed(2) + " left" };
  const { calls } = db3.prepare("SELECT COALESCE(SUM(n),0) calls FROM usage WHERE user=? AND day=?").get(id, date);
  return [creditItem, daily != null ? limit("Requests today", calls, daily, "") : null].filter(Boolean);
}
function ownerSettings(data) {
  const c = data?.deepseek || {};
  return data?.budgetV2 ? c : { ...c, daily: c.daily ?? 1, monthly: c.monthly ?? 10 };
}

// studio/clinical-index.json
var clinical_index_default = {
  "Asthma_New_Jake_Halliwell.md": [
    1,
    "PRIORITY",
    11,
    "0ad0c74e8da0155daaff06f8290efae580e258960ce33470f32394ade5ad1457"
  ],
  "Diabetes_review_following_blood_tests_Martin_Ellis.md": [
    2,
    "UNCERTAIN",
    1,
    "34eb13e44efd767ef975fdc9e696fd1b09e66f94137fe7d77c6b0d9d005d8e38"
  ],
  "025_Duty_of_Candour_Amanda_Coleman_caller.md": [
    7,
    "UNCERTAIN",
    6,
    "3db6d14f9ce7e5295c104a9321a4108c3e8dacc16b5f550fba94c0693908243b"
  ],
  "Booked_to_discuss_taking_over_her_ADHD_medication_prescriptions_Leah_Kowalski.md": [
    10,
    "UPDATE",
    9,
    "ecd2a0061c8b3d2de2aaed2afe7dfec8a83ac770c771d157e2ca7ac54de449cf"
  ],
  "Contraception_GLP-1_Amelia_Khan.md": [
    18,
    "UNCERTAIN",
    18,
    "4ed781ac49d01d4494ed91ce722cc81b848e80570bcee360aba2ce65553d1c1f"
  ],
  "093_Unwell_Patient_On_Lithium_Karen_Miller.md": [
    21,
    "PRIORITY",
    21,
    "c003e899ef3088182afc3d8b48a4fbdc2e89283fab6f90b0be77a1b346f24405"
  ],
  "NHS_Health_Check_follow_up_elevated_blood_pressure_Mr_Marcus_Edwards.md": [
    22,
    "UPDATE",
    22,
    "ca6f421bc1c4abf9852882330478ed8a9d2b3afd4327eb2fcff541767c8eb726"
  ],
  "Cauda_Equina_Syndrome_Jessica_Selby.md": [
    23,
    "UPDATE",
    23,
    "2bd47f4350b89a17f47d4ea7011ef85714ca09c59e5687bdbb8ea8590e94b472"
  ],
  "Red_eye_with_pain_and_photophobia_Sarah_Whitfield.md": [
    25,
    "UNCERTAIN",
    25,
    "a5b3ac0295a1edaa5766c218c0420797b514e6c79fcf9d7c44550c8db08081ff"
  ],
  "019_Type_2_Diabetes_in_a_Gypsy_Traveller_Shawn_OLeary.md": [
    26,
    "UPDATE",
    26,
    "264ede031afd3e3d9c189e245ff19512e3fdc45774c9788b1e548e41f221de7d"
  ],
  "It_says_I_have_chronic_kidney_disease_nobody_ever_told_me_Gerald_Foss.md": [
    27,
    "UPDATE",
    27,
    "c3141e1aa33bd527023e2cf5d2f9cd530bda9bb1a977ad1de43dc460633c18c2"
  ],
  "Requesting_weight_loss_injections_GLP_1_Gemma_Royle.md": [
    32,
    "UPDATE",
    32,
    "ff4beb7c88e6859a45f59373c5845230074c526a85069485171c3d152fb439ad"
  ],
  "Urgent_same_day_appointment_worsening_breathlessness_over_4_days_Derek_Hargreaves.md": [
    34,
    "PRIORITY",
    34,
    "391ebfc219c940e191d3e8ad8984d9a88878f719e1b8fdaa889edba72dad09f0"
  ],
  "066_Request_to_Amend_Medical_Records_Raj_Patel.md": [
    36,
    "UNCERTAIN",
    36,
    "a7b2933d39f4f42601d748d9d86feb6cb961ef318c9f201ceecbf2a7f323a3c5"
  ],
  "STI_14_year_old_Penelope_Cruze.md": [
    40,
    "UNCERTAIN",
    40,
    "dc6f906f4cfaa0f637c4a4848a9ea34738aea94e7728c30948d9482bd2d79436"
  ],
  "244_Suspected_Drug_Reaction_in_a_Patient_with_Gout_Richard_Brentwood.md": [
    44,
    "PRIORITY",
    44,
    "cc5ecc8359573db0b8cede896217aa69bd43a90e5e46e3d0bb068e6e2ef4aa7d"
  ],
  "Contraception_Emergency_&_Quick_Start_Fiona_Bruce.md": [
    45,
    "UPDATE",
    45,
    "cd5ec6921a7d24029dd364634af355ddf2277a2540e976f4a9452ff1e4733a9d"
  ],
  "Anticholinergic_Burden_Geri_Ackermann.md": [
    46,
    "UPDATE",
    46,
    "d1bb7268f9653b2d07ebbaa1b9e043d5fe56fb803eb440e785c7ad7efe2cf91d"
  ],
  "Medication_request_Mia_Callaghan.md": [
    47,
    "UPDATE",
    47,
    "24e504c35b9a48396647c8eebe562aa512c66332d6621a7e82639df1a4cbe9d7"
  ],
  "Fluoroquinolones_Suicide_Risk_James_Morgan.md": [
    48,
    "UPDATE",
    48,
    "0a0ac3c9893f5e71e78bba4c72713f6eca68478797b2df731b12ace17eaac4e3"
  ],
  "198_Unvaccinated_Child_with_Suspected_Whooping_Cough_David_Webster.md": [
    50,
    "UPDATE",
    50,
    "8129e8e49bf1731051c817ece4fbdf78ba7b9fd2893d6750d817c317e8892e69"
  ],
  "Newly_discovered_breast_lump_while_on_HRT_Claire_Mitchell.md": [
    52,
    "UPDATE",
    52,
    "3782d4f077b8fa19fe990229c374fe78ece0e4b8c975456e52e6a141e9dd2c70"
  ],
  "Early_opioid_request_Daniel_Mercer.md": [
    54,
    "UPDATE",
    54,
    "b584340b180de4d8c2fa6c95ce51e213969e27956d32b8ea1ae930dd793ae625"
  ],
  "004_Back_Pain_With_Abnormal_Blood_Test_Thomas_Hansford.md": [
    55,
    "UPDATE",
    55,
    "a7fdcb82c856dd1d62da19431ad23d2893b7432cb51ec60f2f627fa11524aec3"
  ],
  "Anorexia_Nervosa_Ellie_Ribbing.md": [
    59,
    "UPDATE",
    59,
    "cda845ddc1755493355d554865a5905da2ffafec42840e92adb21f9ecc21b6c1"
  ],
  "Mum_concerned_about_worsening_eczema_photo_sent_via_Accurx_Lily_Chen.md": [
    60,
    "UPDATE",
    60,
    "723aefa5357435b39441537ff7a1958eb0112214922be2d516771f973e5f004f"
  ],
  "Hypertension_Homeless_Michael_Thompson.md": [
    61,
    "UPDATE",
    61,
    "6cd0dfd3a17e1a81e333ca56e04e3b13c4aa13110a2b3da0784852b6df472f4c"
  ],
  "220_Parental_Anxiety_Following_Safeguarding_Referral_Toni_Beckham.md": [
    62,
    "UNCERTAIN",
    62,
    "a01ffdbd2566a279f0548a34da604ba8ba285db73b1d577bbb4e4e5ba1f2aec1"
  ],
  "Post_Partum_Psychosis_Angela_Joshua.md": [
    63,
    "UNCERTAIN",
    63,
    "994573d1d5bd0eb36a018c35feec6d27422065940927867ee470d0fd97660321"
  ],
  "197_UTI_in_a_Patient_with_Poorly_Controlled_Type_2_Diabetes_Elizabeth_Scott.md": [
    64,
    "PRIORITY",
    64,
    "3efd270bbeca05321579595421ae655aa14a7e8dcc574af40474908986799402"
  ],
  "HIV_Confidentiality_Patrick_Malone.md": [
    65,
    "PRIORITY",
    65,
    "412ddd4ab487035143a161c02f1eb4851cc46a1d63de7f2e530bbcb382a90d8b"
  ],
  "161_Crushing_Tablets_for_Elderly_Relative_Mrs_Karen_Camberwell.md": [
    66,
    "UPDATE",
    66,
    "c487966f2bfae59547854e348f38d412c6e00d4fc518c9eaead9e085b44abc1f"
  ],
  "Stress_can_t_sleep_fit_note_review_Jason_Cartwright.md": [
    67,
    "PRIORITY",
    67,
    "34159a61eb562b49e742b87e24f5df55bef5b6bc0f18fd6dccc03666c5d19793"
  ],
  "Dementia_Lewy_Body_Glenis_Steed.md": [
    70,
    "UPDATE",
    70,
    "21b6f2fec710dbb6e7b70655428923da6cdb1e1a8123bb6e8269e96c37d0dc9a"
  ],
  "Dementia_Driving_Concern_Margaret_Smith.md": [
    72,
    "UNCERTAIN",
    72,
    "13c101daa859835a1c82ab8f78b19682806eac453b0eb187d50866f2f558cf6d"
  ],
  "026_Mental_Health_Concerns_in_Military_Veteran_Joel_Plymouth.md": [
    75,
    "PRIORITY",
    75,
    "88ba47532943b6c0e2273966939a9b58a2133cd54063542b2b9fb8a13fc15919"
  ],
  "Post_A_E_follow_up_anaphylaxis_to_peanuts_mum_Lisa_Morgan_accompanying_Sophie_Morgan.md": [
    76,
    "UPDATE",
    76,
    "4dc96313aa0f8813652adcdc6f4e321d69e656ae856a3350244ee35e120cb5d1"
  ],
  "Sudden_testicular_pain_Jack_Marshall.md": [
    78,
    "UNCERTAIN",
    78,
    "b680ee595733afb5556349d7755e44e51fa0c4fe877be73c9a8feb9a2f67993e"
  ],
  "Alcohol_Misuse_Withdrawal_Olivia_Parker.md": [
    79,
    "UNCERTAIN",
    79,
    "48aae18eae7fb9b6f2423af5cc98873880caa86ede86a2b19f26aeeff30897a2"
  ],
  "127_Microcytic_Anaemia_In_A_Patient_On_Dual_Antiplatelet_Patrick_OSullivan.md": [
    80,
    "UNCERTAIN",
    80,
    "8785c37ce33fe94fb214a466718ab8f63dddc6cb01ef450611d3151f5b96baaf"
  ],
  "Suspected_Ovarian_Cancer_Claire_Hibbald.md": [
    81,
    "PRIORITY",
    81,
    "6720fae13b75e33bc09bb39ed824980b656b655b0e17be62eba6662672f7b547"
  ],
  "Assisted_Dying_Request_Bret_Gumming.md": [
    82,
    "UNCERTAIN",
    82,
    "b5438c37dcc6d4ed388d61b2d20ef6d49d0a951db38fb1111e43100d81782e31"
  ],
  "Addison's_Disease_Crisis_Andrea_Adamson.md": [
    86,
    "UPDATE",
    86,
    "ead409dd15f82f3aa93b2fff35e41bac8d7aefb6ff79cf407d417c78140eb341"
  ],
  "Concerns_about_daughter_being_taken_abroad_Mariam_Al_Hashimi.md": [
    87,
    "PRIORITY",
    87,
    "50e03a51b923e980ccf856997133aa293983fc2e0ba41cf4ed7945d78fa41618"
  ],
  "Heart_Failure_Deterioration_Margaret_Smith.md": [
    91,
    "UPDATE",
    91,
    "7014ee078d292d5c5d8c827c43ee85e2e3b44b8c57edda19e31dbd238331d3fa"
  ],
  "Booked_review_after_starting_sertraline_for_depression_Jamie_Foster.md": [
    93,
    "UNCERTAIN",
    93,
    "9174b00930ecbfef7f215fc08b780c8cd8366bd5ecb5c44f5cb4de4f97353ebe"
  ],
  "Brother_died_from_HCM_Daniel_Okoro.md": [
    97,
    "UNCERTAIN",
    97,
    "b6ca15636630a00408d314689bd0f647d26677be1d8b0e990accabe568cd06cf"
  ],
  "Heavy_Periods_Epilepsy_Katie_Gleeson.md": [
    98,
    "UNCERTAIN",
    98,
    "2ae5cf15a4c2276b77b674cf20df8840cc936f19b2c9b118ba0739744ecdef98"
  ],
  "011_Hypercalcaemia_in_Older_Female_with_Cancer_History_Margaret_English.md": [
    99,
    "UPDATE",
    99,
    "be7e540f37b7eb2f3645e56fbe3b1e616d4692a142c7db5129e0aa113ff404ba"
  ],
  "003_Ear_Discharge_in_a_Child_Connor_OSullivan.md": [
    102,
    "UPDATE",
    null,
    "3ba26e66323dfd19e4c617070bc9131d3a4a4b9a97a55cae82af1c2b3e2aa3cd"
  ],
  "005_COPD_Flare_Up_in_a_Smoker_Mark_Anderson.md": [
    103,
    "PRIORITY",
    null,
    "3cda55eb9e49b545c984c2b9f849a73bf17ef3ebc80d3c4207feaece0e291a3b"
  ],
  "008_Hair_Loss_in_Young_Female_Sabrina_Khan.md": [
    105,
    "UNCERTAIN",
    null,
    "7c6090b4b63b47c4d70a09e8c74426527aaf28a929ea73a164738d696d9adb06"
  ],
  "009_Drug_Abuse_in_Teenager_Chloe_Drinkwater.md": [
    106,
    "UPDATE",
    null,
    "725bc8311312bb89c97c0d4f9c66916803871bdbebf378cc799df418affc068f"
  ],
  "017_Severe_Leg_Pain_in_Palliative_Patient_Paul_Callaway.md": [
    110,
    "PRIORITY",
    null,
    "ca3f25fef261e712b1dede994c5172e942d136d8a89c6f290083a84f55593357"
  ],
  "021_Young_Adult_With_Blood_In_Semen_Adam_Walsh.md": [
    113,
    "UPDATE",
    null,
    "e5460995fd9f1cc06f236dc526f61b456ea233178f199d437da423ea80c201b7"
  ],
  "022_Teenager_Seeking_Abortion_Alisha_Shahid.md": [
    114,
    "UPDATE",
    null,
    "1f395eeb944add7d9745e2ff3fd1cf45e0be437f22a0c70c73c60fe2f67cab1b"
  ],
  "029_Microcytic_Anaemia_in_an_Older_Adult_Ameera_Khan.md": [
    119,
    "UPDATE",
    null,
    "ed39ee8a9c5f0828adb316f12b5c7ccfd5ab19616a093dafeb76bfa9cc1fc298"
  ],
  "031_Sick_Note_Request_for_Skin_Condition_Rose_Ashburn.md": [
    121,
    "UPDATE",
    null,
    "e1800f27dc7602a5fb214e42ed97ebfc883d9cb5bbc3c5fc0d8d8e39ea6f643b"
  ],
  "032_Prescription_Request_After_Release_from_Prison_Jason_Stubbs.md": [
    122,
    "PRIORITY",
    null,
    "53fbfd38dec45660c3c1688b606ac47b923d562da703725a04a3d14ff356bc3d"
  ],
  "033_Patient_Initiated_DNACPR_Request_Donald_Duke.md": [
    123,
    "UNCERTAIN",
    null,
    "74d1815abc39306f04fa029ccda40dffe45f9c602dd6995d4fb0f899585c1a80"
  ],
  "034_Medication_Request_in_Patient_with_Epilepsy_Michelle_Williams.md": [
    124,
    "PRIORITY",
    null,
    "2da98f803c63f53b512c5de24f976272a1111fa0fbae07412c6edb52f1c8b987"
  ],
  "036_Enuresis_Adam_Leatherhead.md": [
    126,
    "UPDATE",
    null,
    "2ef39249e423aad75f5f1ecb3f03b1dea01eeb6225051a8455b95495c995b818"
  ],
  "037_Uncontrolled_Asthma_in_a_Young_Adult_Adele_Anderson.md": [
    127,
    "PRIORITY",
    null,
    "a1e0fe1f1dc44b41de24f27fb8eaca206da8d92410b7310f41d96f3413653c96"
  ],
  "038_Visible_haematuria_in_Older_Adult_Leonard_Griffiths.md": [
    128,
    "PRIORITY",
    null,
    "da94109c197b39d0f220365bc23e6fbcdd6d541e4d3ca045309972d4dabaefa7"
  ],
  "039_Recurrent_Fracture_in_Female_Athlete_Emily_Johnson.md": [
    129,
    "PRIORITY",
    null,
    "33f0f8a7bbe78cd9a6418986e8a96845e7eb97b15cbcd1d016580f24783a3cbd"
  ],
  "042_Elevated_Blood_Pressure_in_Middle_Aged_Man_Andrew_Coleman.md": [
    132,
    "UPDATE",
    null,
    "7d6450a67d2050876959ece900a122066df1f8037360003daa400e388c6b3254"
  ],
  "045_Vitamin_B12_Deficiency_Sarah_Burkitt.md": [
    135,
    "UPDATE",
    null,
    "4d37afd612de82e616cf82a3c380bc9e1bd916c0389fd1fd37471f13c4470032"
  ],
  "048_Excessive_Sweating_in_a_Young_Adult_Anita_Bells.md": [
    138,
    "UPDATE",
    null,
    "3e3369ecc3ca4ae18413c8b68a254c13a72b5013b72fe4f192567c8321cdb4cb"
  ],
  "055_Transgender_Health_Lisa_Walters_previously_known_as_Andy_Walters.md": [
    144,
    "UNCERTAIN",
    null,
    "cc49427957b3d99b6861261cfe57dbfd964b02ef682a21e760081a77e0bc5ad3"
  ],
  "056_Knee_X_ray_results_Mohammed_Khan.md": [
    145,
    "UPDATE",
    null,
    "9981facb46c87549e2fe00368dffdbf34f6ea1e351dbcf81f4e49f532eb22b63"
  ],
  "059_Itching_in_Pregnancy_Jasmine_Walker.md": [
    148,
    "UPDATE",
    null,
    "549076fe0d374f576f9ffad660ff16cd59ece62c74afc0528a327b11a03dcdae"
  ],
  "060_Abnormal_Liver_function_and_Vitamin_D_levels_Olusegun_Arinze.md": [
    149,
    "UPDATE",
    null,
    "e9b11eaee45f1011e9be0e48085ca51bb1a525566432d732fee197a42183a064"
  ],
  "068_Teenager_with_Gender_dysphoria_Jessica_Barratt_Previously_known_as_Noah_Barrat.md": [
    156,
    "UPDATE",
    null,
    "93ecc2523dd5e67773918bccf5b736eea361241eb280ee30fe6459583fde92ea"
  ],
  "070_Abnormal_Thyroid_Function_Test_Priya_Patel.md": [
    158,
    "PRIORITY",
    null,
    "80734532506867a84bb72b77d338431f10e189d5a095b7edab8958bc20ce329b"
  ],
  "071_Chronic_Cough_in_an_Older_adult_Dorothy_Evans.md": [
    159,
    "UPDATE",
    null,
    "092dca68676849121c4dfe8655e115fca560da58fdcc5690e56c30814acfdbe7"
  ],
  "073_Poor_Pain_Control_in_Palliative_Patient_Edward_Brown.md": [
    161,
    "PRIORITY",
    null,
    "dc880a68c4dbc12bc7249aa40474cdb3b54f703ae317a3cee5e95b85a0cc97a5"
  ],
  "074_Chronic_Cough_in_a_Gypsy_Traveller_Michael_ODonoghue.md": [
    162,
    "PRIORITY",
    null,
    "f6b11fec1a2d60f1edf1b2e42ca8d5cd30bba0f128d77d30d6706c35fdff816c"
  ],
  "076_Recurrent_UTI_In_A_Child_Sophie_Walsh.md": [
    164,
    "UPDATE",
    null,
    "eb4d614bab2f7186dfa35109af658177e5c693d530d3b417c66649339a6e6344"
  ],
  "077_Haematuria_In_A_Young_Man_Damian_Brookes.md": [
    165,
    "PRIORITY",
    null,
    "a3e95a6856851de40172d8644033e0bf1555935777ddc635920823290e2e9479"
  ],
  "078_Gastroenteritis_Sabrina_Khan.md": [
    166,
    "UPDATE",
    null,
    "85329f8ceeaee73382bc2133beccc18cd392df1c25d35b6b5ccd3911a444b92f"
  ],
  "080_HIV_and_Death_Certificate_Robert_Jones.md": [
    168,
    "UPDATE",
    null,
    "e815173db6234ba71b567cd432129b64bfbc789ad8baa87bc95b0fc6c57f8d0f"
  ],
  "084_Depression_In_A_Teenager_Sarah_Thompson.md": [
    172,
    "UPDATE",
    null,
    "24a948997e9efa9aedadfa50ab1544c5a0002cc4689b4d8c8aa6056420227a76"
  ],
  "086_New_Diagnosis_Of_Type_2_Diabetes_Ahmed_Khan.md": [
    174,
    "UPDATE",
    null,
    "16d3a9ffd8e6fe99bab56a5e4286b40cd44e088590295474476542c495820a83"
  ],
  "089_Allergic_Reaction_After_Food_Ingestion_Gerald_Burke.md": [
    177,
    "PRIORITY",
    null,
    "934a58c68feaed5184dfbe29b1742c991133c1d169f0e849e60ec9d27e3e3a0c"
  ],
  "090_Male_Hair_Loss_Daniel_Parker.md": [
    178,
    "UPDATE",
    null,
    "9828a7687aa7de2f1ee273f9703bf55315145d0cf34a1c5826149f559eccec2b"
  ],
  "092_Tremors_In_Young_Adult_Jenniffer_Wilson.md": [
    180,
    "UNCERTAIN",
    null,
    "e7617c1f9a04b0827cb448052f061fbc80ee534507739ba40376e78b3c4112aa"
  ],
  "095_Polymyalgia_Rheumatica_Mary_Oldham.md": [
    182,
    "UPDATE",
    null,
    "001d66eb5ad55d8caf0ef264bcee630a3f5432335c60f15f4be7ac7f8b983d95"
  ],
  "096_Low_Mood_in_Younger_Adult_Ayesha_Malik.md": [
    183,
    "UPDATE",
    null,
    "71a0b4009a43c3637561494226b6f7b6b01d539559d0003257a962573a1023d9"
  ],
  "098_Penile_Curvature_in_Middle_Aged_Man_Adam_Hughes.md": [
    185,
    "UPDATE",
    null,
    "b530dae2062d50bb9515e2207d98cc60201cd988961df9f6233ec2d7c7975bff"
  ],
  "099_Hearing_Loss_Oliver_Ferguson.md": [
    186,
    "UPDATE",
    null,
    "bd5aa46a38032b6b28b64ecdeb5f498da1bb9ab364d60c754870dbbba7e3830d"
  ],
  "104_Erectile_Dysfunction_In_Gay_Man_James_Peterson.md": [
    191,
    "UPDATE",
    null,
    "78c0bde3c9b94ae50f9b1400c70fcc2b314edae4bf3b93fdb15a48c6cc00c8ac"
  ],
  "105_Eczema_Flare_In_A_Child_Kwame_Mensah.md": [
    192,
    "PRIORITY",
    null,
    "3f3ea2051b6c93c04b659258bd275ddc54c0870187eff94500faa8da825b546f"
  ],
  "106_Recurrent_Candida_In_A_Child_Anastasia_Petrenko.md": [
    193,
    "PRIORITY",
    null,
    "b225df80de02758ac4ee138e6d9db581aea3a43a04bccfb78dcccc1883e01e7b"
  ],
  "108_Unexplained_Bloody_Nasal_Discharge_Patrick_OToole.md": [
    195,
    "UPDATE",
    null,
    "19f878e9454d18313f91ef2969eb2dca441f4bc17676ae94c881c2c4f25aa639"
  ],
  "111_Recurrent_Falls_In_Elderly_Female_Mary_Trafford.md": [
    198,
    "UPDATE",
    null,
    "2ccc4d1e7847e7f2d4f04e3dc9340b003badabb7b93d8ae015e1586e927fdc08"
  ],
  "112_Patients_Complaints_About_Your_Colleague_Elizabeth_Freeman.md": [
    199,
    "UPDATE",
    null,
    "d1d684fd8b568bd9386d492066b21ce896700e121be3d90c2a95558895f1ad74"
  ],
  "115_Pregnant_woman_worried_about_Downs_Syndrome_Sarah_Olderman.md": [
    202,
    "UNCERTAIN",
    null,
    "119d98a3809037669a8a49182382e70a6ce68fcf862d0bfd4c30bda2a6b4a2ab"
  ],
  "120_Chronic_Kidney_Disease_George_Thompson.md": [
    207,
    "UPDATE",
    null,
    "74a0fd1cd86435e1466266282286063375bd2782044741349c2bb290d0500c49"
  ],
  "121_Heart_Failure_Mary_Johnson.md": [
    208,
    "UNCERTAIN",
    null,
    "621bfba32d8ac3e70ee7c20e2a6ea1dc1e734e62ab2d3e079170eb4f2693fd60"
  ],
  "124_Uncontrolled_Asthma_Alfred_Coleman.md": [
    211,
    "UNCERTAIN",
    null,
    "a18b44a12a3d13004814da4fe0221e42f8019bdfb0621db7d1e39cf596ef023e"
  ],
  "125_Eating_Disorder_Ava_Barnes.md": [
    212,
    "UPDATE",
    null,
    "d5f812237f262ba45e1940acbaf925d83c7bab3b1ef5a3b98e6a7dae36c52ebb"
  ],
  "128_Skin_Discolouration_on_Hands_in_Adult_Male_Kofi_Mensah.md": [
    214,
    "UPDATE",
    null,
    "f3a5561d38aa528c555ef33219de3f858027ce96198b332b0fac7b6ef775ed75"
  ],
  "135_Emergency_Contraception_Request_In_Teenager_Aminah_Aljazeera.md": [
    221,
    "PRIORITY",
    null,
    "67d3e8b82bfe52d3cd5831cc8c843e726ff0c7bc0906909984263ba733184419"
  ],
  "137_Chronic_Cough_in_Young_Adult_Emma_Roberts.md": [
    223,
    "UPDATE",
    null,
    "b530bfbdb31c6f99ca1e771088c61cadc538680eac364af2c205dfd38a340c71"
  ],
  "138_Hirsutism_Olivia_Whiteley.md": [
    224,
    "UNCERTAIN",
    null,
    "09df0ac046e846694ac69d1461f78161e91bc6e88d50c2b087f45d2f14dcec8f"
  ],
  "147_Candida_swab_results_in_Male_James_Coleman.md": [
    233,
    "UNCERTAIN",
    null,
    "e7d7e50e46630f738cf3afb3683f48eb2f4191df533f69fa4e3c716817f9ebc3"
  ],
  "148_Son_Concerned_About_Mums_Decline_Margaret_Lawson.md": [
    234,
    "UPDATE",
    null,
    "10a0e893f78e3f1ddc0008b38cdb8c331d2703eb50dba549e55fcb35f67de9c1"
  ],
  "149_Weight_Management_Andrew_Hall.md": [
    235,
    "UPDATE",
    null,
    "ef13675002c259d5c386c749e98a5de87b90b3e398a034fc7153937c366e9a34"
  ],
  "150_Request_To_Withhold_Sensitive_Information_Emma_Hawthorne.md": [
    236,
    "UPDATE",
    null,
    "76bdbd61f12eecb90a496ae6298baea78d1dc057cfc010d7614521a3805d0e55"
  ],
  "153_Diabetic_complication_in_Type_2_DM_Margaret_Walker.md": [
    239,
    "UPDATE",
    null,
    "48364f6462831bf11e697faf6dd3fc7b43501e6a21dd3da4e37acf3052084527"
  ],
  "155_Breathing_Difficulties_In_A_Child_Ryan_OSullivan.md": [
    241,
    "UPDATE",
    null,
    "258ae4672dd1b962c55caa2428c642ac9fc9f50144cea0e2841a287a8dc372f3"
  ],
  "157_Woman_Requesting_Sick_Note_Rachel_Morgan.md": [
    243,
    "UNCERTAIN",
    null,
    "4bc7269576129b44433320598a06d91c0f7695353506bfdedca38d746aee9dd2"
  ],
  "158_Pregnant_Lady_With_New_Onset_Headache_Priya_Sharma.md": [
    244,
    "UNCERTAIN",
    null,
    "400da658f4d3582e82110eaaed2a83c05ba9b8c161e019d8a830e3e0ddff6ea9"
  ],
  "159_Flare_of_Ulcerative_Colitis_Adam_Reynolds.md": [
    245,
    "PRIORITY",
    null,
    "88fc4180a2da155f49b42e3a65d5fab604501d79bf49940f2b90af235b04e055"
  ],
  "160_New_Onset_Facial_Weakness_Daniel_Atkinson.md": [
    246,
    "UPDATE",
    null,
    "244fecbe31d2944a08b1549b376a943d001ff0f1585b7d7659eb734450f99652"
  ],
  "162_Memory_screen_in_Older_Adult_David_Ward.md": [
    247,
    "UPDATE",
    null,
    "004afaf6fcc996e5ad586c7c9d119788481ff7d73362dda33a3605d4ab218c69"
  ],
  "163_Opioid_Request_Stanislaw_Kowalski.md": [
    248,
    "PRIORITY",
    null,
    "3a6379c11b99e34aa8b016273d48105267b34628ca14d97efc9b7ce58d18a093"
  ],
  "164_Methadone_Request_Leah_Hughes.md": [
    249,
    "PRIORITY",
    null,
    "89fd22b96ec715aa45c399e0eeece245aae37b9ba7afd8d8f986f4647739dbf3"
  ],
  "167_Abnormal_Cholesterol_Results_Daniel_White.md": [
    252,
    "UPDATE",
    null,
    "2b2e1e649f93ede875674f071c7d0479a07aa2f984f4c9df963e9afdc4358223"
  ],
  "170_Flight_Anxiety_James_Nolan.md": [
    255,
    "PRIORITY",
    null,
    "e2a7b7162bfc11f4fa01743f58d4cadbf3c741c95a5238034a6dc6f88b2cb86c"
  ],
  "171_Abnormal_Hba1c_Result_Alan_Gregory.md": [
    256,
    "UPDATE",
    null,
    "d69e6b81bdc2f4c3b2f2b655de743c6f6327d28c094c5b1dc03bcba22da5e20b"
  ],
  "174_Snoring_in_Young_Adult_James_Bennett.md": [
    259,
    "UPDATE",
    null,
    "4d948784542d1d55dee6208edf68b8bd3c6bf4f69012e326cd7a9ce82b90d208"
  ],
  "177_Abnormal_Random_Blood_Glucose_Result_Farzana_Chowdhury.md": [
    262,
    "UPDATE",
    null,
    "541365163ffcd40413be06cdc162b2f622c1bc16617344fc74c8cf2cacd9d220"
  ],
  "179_HIV_Test_Request_In_A_Teenager_Harry_Hackett.md": [
    264,
    "UPDATE",
    null,
    "9fc64320d9045001bb1dd033681d12e5fc4cf0e998ef1d7fd87795057479b3f5"
  ],
  "181_Poorly_Controlled_COPD_Damian_Downing.md": [
    266,
    "UPDATE",
    null,
    "7a73da710314a026b3095a98771cf933fb935dd0aa419743a0f9bb32b1e173b5"
  ],
  "182_Joint_Pain_After_Recent_Diarrhoeal_Illness_Oscar_Hughes.md": [
    267,
    "UPDATE",
    null,
    "5453125eba0462430feb9b5f2e9921bcf824ba082fbe2d88cc0b03e57d959715"
  ],
  "183_Persistent_Back_Pain_in_Young_Female_Nusrat_Rahman.md": [
    268,
    "PRIORITY",
    null,
    "f0cd19ab06cfe58128a05cb0860992a360c37f3d81805677fb7fb055478ad6a3"
  ],
  "184_Neonatal_Eye_Infection_Jack_Chambers.md": [
    269,
    "UPDATE",
    null,
    "31fe9bf25bafb439cb5566e177058b57d9e931475e1be0148409274400cd5760"
  ],
  "189_Intermittent_Diplopia_in_Young_Adult_Wayne_Jackson.md": [
    274,
    "PRIORITY",
    null,
    "12d86960324dcb23ac7a2601cabc86186a3a17d41c768ec8eb9ac338bac6e9c7"
  ],
  "193_Painful_Rash_on_Back_in_Middle_Aged_Man_Koffi_Addo.md": [
    277,
    "PRIORITY",
    null,
    "336dc3e125cf94dc9be4effd7babfad8b07e06bcd01e36f9d65bc39d68c970bc"
  ],
  "199_Medication_Review_Following_Recent_Myocardial_Infarction_Hilda_Henderson.md": [
    281,
    "UPDATE",
    null,
    "b5b1d44a93a42c14af1a11a35e3a7b638d7bcd82261766d4e22cc9e0428f6744"
  ],
  "202_Eye_Lump_in_a_Middle_Aged_Woman_Paige_White.md": [
    284,
    "UPDATE",
    null,
    "48a5a344e93009f044105ba566a6db5ec10e3d1c69d71b4d578282c2bb73fecd"
  ],
  "205_Request_for_Cervical_Screening_Tatyana_Bondarenko.md": [
    287,
    "UPDATE",
    null,
    "e182eb1e6b9bec2557bee9059338ee7410e3354db58db1e4f2d1ca0fed5452ae"
  ],
  "207_New_Back_Pain_and_Urinary_Symptoms_in_Middle_Aged_Man_Wesley_Winterbourne.md": [
    289,
    "UPDATE",
    null,
    "7333836aeac792c4ab240161200d0c044f6eb94759d539d8b46c7a340fac393e"
  ],
  "210_Safeguarding_Concerns_in_a_Female_Child_Pheobe_Welsh.md": [
    292,
    "UNCERTAIN",
    null,
    "4ad3314dcdddaef8b7e50eba343df29ce30ac6c2d322bd23e1fb5d6ca4027096"
  ],
  "211_Abnormal_Liver_Function_Tests_in_a_Young_male_Undergoing_DVLA_Assessment_Dylan_Alban.md": [
    293,
    "UNCERTAIN",
    null,
    "c9d098ddfb59821d42d8841a059f5555c7c13767a883ead9bd31ddb659dede71"
  ],
  "214_Parental_Request_for_Contraception_in_an_Adolescent_with_Learning_Disability_Charlotte_Barratt.md": [
    296,
    "UNCERTAIN",
    null,
    "c2a92bfc366498ce89ff85bb92441d54b8287299cfc0d0e49c378fdab19248ae"
  ],
  "215_Type_2_Diabetes_with_Microalbuminuria_Azad_Barzani.md": [
    297,
    "UPDATE",
    null,
    "776858af91799fee116e356e34656898b60d77ecb3f3347ed0f82021f0622d39"
  ],
  "216_Recurrent_Hypoglycaemia_in_a_Patient_with_Type_2_Diabetes_Heather_Brady.md": [
    298,
    "UNCERTAIN",
    null,
    "99c75ea347f9f9dda32e85930bc9d7bfe98d97310cb75c75c0ec5992cbb99407"
  ],
  "217_Chronic_Widespread_Pain_in_a_Military_Veteran_Peter_Clarkson.md": [
    299,
    "PRIORITY",
    null,
    "63bf731137358060a10e3a8c9d790340b0d2dbb44096bd1456b2d2cdeceae25a"
  ],
  "218_Haematemesis_Following_Acute_Alcohol_Binge_Liam_Osborne.md": [
    300,
    "UPDATE",
    null,
    "a93830f522649a66f5dbb045f0364aa5dec6ab98b746871352e3631584d87a6b"
  ],
  "223_Recurrent_Vomiting_in_a_Young_Adult_Bella_Beaconsfield.md": [
    303,
    "PRIORITY",
    null,
    "6b0d4c8ed7f6c88996bf6f176c0f241d069e92da483866c94264e5b264ab011c"
  ],
  "224_Persistent_Headache_in_a_Middle_Aged_Adult_Catherine_Birchwood.md": [
    304,
    "PRIORITY",
    null,
    "fc376a6c5d216176786eafc4f4e6ddb4272b52a52579d59c8a92c6258707fbd7"
  ],
  "230_Diagnosis_of_COPD_Following_Spirometry_Peter_Hunter.md": [
    310,
    "UPDATE",
    null,
    "6f113ced36de6072b5677dc82810af0c0f9a08ec1226b44fa8d0e03b2f7f1f84"
  ],
  "231_Infected_Eczema_with_Possible_Head_Lice_Demi_Fowler.md": [
    311,
    "PRIORITY",
    null,
    "6f6ddc2266efcc467f4b400054aa3016487f1b084f9cae7f7d51cb99c32fac73"
  ],
  "232_Paramedic_Query_on_Palpitations_Management_Graham_Telford.md": [
    312,
    "UNCERTAIN",
    null,
    "09655f77da19e9dfa03359921d65f1536e0cc301f2c7879f88f952d563a722fb"
  ],
  "234_Incidental_Pulmonary_Fibrosis_on_CT_Scan_Alice_Bedford.md": [
    314,
    "UPDATE",
    null,
    "b50166658670e07871d29fb3a59d4bcc9e277b79cd270022411229e6a67727c5"
  ],
  "235_Recurrent_Epistaxis_Juliana_Alban.md": [
    315,
    "UNCERTAIN",
    null,
    "7df73663f8d080179677833db281c7e629ed715d4ad619543087a42abe2eb974"
  ],
  "237_Rectal_Bleeding_in_Young_Male_Nick_Parsons.md": [
    317,
    "UPDATE",
    null,
    "35bb1d43ee27c7442e6dcb8d892c67427b6dc8e9821fb7eb242a108e085d8e6f"
  ],
  "238_Iron_Deficiency_and_Low_Folate_Patrick_Perkins.md": [
    318,
    "UPDATE",
    null,
    "3cb4d92886af2164806d54fb8f984fb17f60a5ffdd199b7ebe328aaa55f9331a"
  ],
  "239_Heavy_and_Painful_Periods_in_an_Adolescent_Samantha_White.md": [
    319,
    "UNCERTAIN",
    null,
    "c1587c596e2d7030f8ba544074e49e14389dea641d7e5be58a914b04840a935e"
  ],
  "246_Severe_Unilateral_Facial_Pain_Henry_Windsor.md": [
    325,
    "UPDATE",
    null,
    "f68823416350d5de8862e54354f5b2675ddfc928eb355a1ce58fe34bcf256bec"
  ],
  "Achilles_Tendinopathy_Sharon_Kelly.md": [
    329,
    "UNCERTAIN",
    null,
    "0339011c49a825516ed79c71f4b2e63cb8f3414ebfe3b4292933b23a7f1cc11a"
  ],
  "Acute_Crisis_Diazepam_Sarah_Hodge.md": [
    333,
    "PRIORITY",
    null,
    "2e8b8a8fbce748328edec63a41a5687ed98c8f262c5f313d3b22ec713d631ecc"
  ],
  "Acute_MI_1_Jack_Dawson.md": [
    335,
    "PRIORITY",
    null,
    "58adf6b64c0e543e2662a9db0f9a9990bff96c604a4fa8855759efdccc939554"
  ],
  "Alopecia_Areata_Amy_Bedford_.md": [
    340,
    "UPDATE",
    null,
    "dd19da3e3b006e81c48f46be1493da8596f9e2f80d45021895ed4de35188d7ed"
  ],
  "Anaemia_Iron_Deficiency_James_Patel.md": [
    342,
    "UPDATE",
    null,
    "83780230fcece5a56be39599ae57de26f32888d9768d1631e230abf835f3894c"
  ],
  "Androgenic_Alopecia_Jeremy_Crafter.md": [
    344,
    "PRIORITY",
    null,
    "53a977b449018ac965f7b2cd6da4865e680da507f4ce4a5d4ff67f5b12335d2e"
  ],
  "Anxiety_Panic_Disorder_Elsie_Parker.md": [
    349,
    "UPDATE",
    null,
    "92f7d967b6d0dbc590139d027ae9928c35c3cf8c7515b37e00710577db915363"
  ],
  "Atrial_Fibrillation_New_Diagnosis_John_Smith.md": [
    354,
    "UPDATE",
    null,
    "a3921e726af6092766ad445e6ab2a42e2fde8c5a772ac1f9f1e9ac0462bba31b"
  ],
  "B12_'Deficiency'_Sarah_Jennings.md": [
    357,
    "UPDATE",
    null,
    "ca660e41f5217fb0f6042bab8a4c0280f345eb3414b4bed3f6f3fc18f7076114"
  ],
  "Baby_Blues_Emily_Carter.md": [
    359,
    "UNCERTAIN",
    null,
    "76fea1a6f155296339ba53aa7b3c385de9603ee9c655d256f98bb32d1da53447"
  ],
  "Bereavement_John_Smith.md": [
    365,
    "UPDATE",
    null,
    "9a0510b24c03970ab3788679d4516bcdc4d4ee66ff8abb8b822c0a8c5062eb14"
  ],
  "Booked_to_give_blood_results_Lauren_Hobbs.md": [
    376,
    "UPDATE",
    null,
    "adfc39d72fdb91769dc92bd81e8f1308090e0f9b3c855376cfcf21825215a9a0"
  ],
  "Breast_Cancer_Genetics_Josephine_Jones.md": [
    377,
    "UNCERTAIN",
    null,
    "94832d329f1ccd8b928fa4052fbe564ed6885886285c6a08cd6737ebf7f6d722"
  ],
  "CLL_Peter_Chan.md": [
    380,
    "UPDATE",
    null,
    "fc5a998972483c97258320f08cb22a44acf40f8c769483c7e2774e5ed95e98e4"
  ],
  "COPD_Exacerbation_in_a_Homeless_Patient_John_Doe.md": [
    381,
    "PRIORITY",
    null,
    "c931424d25a5f3d37208e0f74787531f65fb35fb3ebb0c6227cb1904d82dc15c"
  ],
  "CVD_Risk_Primary_Prevention_Joan_Phillips.md": [
    383,
    "UPDATE",
    null,
    "29e8fda08ced89b743c79e0784b44a40c2ce8fc6af186e2e9cc85ed911b1d165"
  ],
  "Carer_Breakdown_Safeguarding_Jane_Smith.md": [
    386,
    "UNCERTAIN",
    null,
    "769fbff91636d195ca43ff817ea68288616c655a9e2b7d61b266d1d24bdadea0"
  ],
  "Carer_Strain_Affecting_Carer_Health_Roger_Smith.md": [
    387,
    "UPDATE",
    null,
    "57b72e4d84b524da6f15f742a15b0fdb10c666f34a46bc227565307edbf25de2"
  ],
  "Cellulitis_Spider_Bite_Lucy_Harper.md": [
    389,
    "UPDATE",
    null,
    "9b5beb3fb60459272afea5a0a8f77d6969ee30a8e7f6e7e2cf2ad1a3e2530a6b"
  ],
  "Chronic_Fatigue_Syndrome_(CFS)_Carol_Heath.md": [
    396,
    "UPDATE",
    null,
    "b9eee313bd795c09117dc1d69b04c05f100e59717716776e57f0fe3cda0838d0"
  ],
  "Chronic_Gout_Urate_Lowering_Therapy_Johnathan_Makeley.md": [
    397,
    "UPDATE",
    null,
    "34975fb757ce4d31b266de4aa7b0cfdaa53a183bb0bba37ad6b5ce858ec4259a"
  ],
  "Chronic_Migraine_Leanne_Rhymes.md": [
    398,
    "UPDATE",
    null,
    "000a5eeed5e0e187e977eb63cfef0edbdfe53f7a762ad5c7ee855021acabe87b"
  ],
  "Chronic_Pain_Management_Jenny_Kale.md": [
    400,
    "UNCERTAIN",
    null,
    "49a1bb88089a00d90c71a62398394e5a68a763965a34a6b17f18871931d2f168"
  ],
  "Colorectal_Cancer_Suspected_Jenna_Jenkins.md": [
    404,
    "PRIORITY",
    null,
    "3fd70891a9dc0b51491ae76e65214789ba08e68dceb60bc203cd7773b54b57ad"
  ],
  "Constipation_Cerebral_Palsy_Alice_Mitchell.md": [
    406,
    "PRIORITY",
    null,
    "46e51d04955bd457e8d1ee7e347c1a005c423cb22395cef996521cd09d100ca1"
  ],
  "Contraception_Emergency_(2)_Amelia_Rhodes.md": [
    409,
    "UPDATE",
    null,
    "1649e966d74c526cd60c8f591b94293c3e9343a54929aabcbfbd5d498f923c57"
  ],
  "Contraception_Later_Life_Geraldine_Adams.md": [
    410,
    "UNCERTAIN",
    null,
    "f9d4fb695600510e78f8f45803f541020e44a2e4d329c5549b53788b3b201380"
  ],
  "Contraception_Post_Breast_Cancer_Sara_Williams.md": [
    411,
    "PRIORITY",
    null,
    "c69c5cdeb9b9a08073f957f3dc7e11171b5af6bb48aae28679ab9aa9db1bb583"
  ],
  "Contraception_Teenager_Contraception_Teenager.md": [
    412,
    "UNCERTAIN",
    null,
    "cbb961dc581282276713fcb45374081def47a62eb9b616ab34dc2559c1755dcc"
  ],
  "Contraception_Teenager_Lacey_Clarke.md": [
    413,
    "UNCERTAIN",
    null,
    "1b4582ad87dc884f66bc43c637dfdcef52727f6f64c47b72efef413c976e69d1"
  ],
  "Cow_s_Milk_Protein_Allergy_Emily_Johnson.md": [
    415,
    "UPDATE",
    null,
    "ec68b01f17760d3f2221d5f99154add5c2357c03b8753ae12edf0352f96d52fb"
  ],
  "Daughter_noticed_irregular_pulse_palpitations_and_breathlessness_Margaret_Collins.md": [
    422,
    "PRIORITY",
    null,
    "e3e83705b5a61a488512034d00669fd3178c926b465566bbd7eb2d11d007ce56"
  ],
  "Dementia_Paramedic_Consultation_Delerium_Hilary_Rosebottom.md": [
    428,
    "PRIORITY",
    null,
    "19753117f85c2e0d41bcf72001df3a521058e8f7dd79120518428cd20c0b5f7e"
  ],
  "Dengue_Fever_Alex_Johnson.md": [
    430,
    "PRIORITY",
    null,
    "3358afb1a51b919981c53dbbd3a6fcef1b35ead532916cb1229b323b10817600"
  ],
  "Depression_Antenatal_Sarah_Wills.md": [
    432,
    "PRIORITY",
    null,
    "1eca45812a52486c95eaa428781eade9ae54c31c1cb33e104eea5044717aca64"
  ],
  "Depression_John_Smith.md": [
    433,
    "PRIORITY",
    null,
    "a875168a5382ea2e895e0ddaf03b25895a1c6406ec4258923bd41fb0bada8b9e"
  ],
  "Domestic_Abuse_Forced_Marriage_Aisha_Khan.md": [
    440,
    "PRIORITY",
    null,
    "7aa884cc2503c57d82ad99144b28cc1e8ac7abdc4fafc7a12e93d3a94908a8c8"
  ],
  "Domestic_Abuse_Joanna_Lumb.md": [
    441,
    "PRIORITY",
    null,
    "942b49ac5418bfc68d16e4648dc5f33c4b2f2d1734612748bb94b052a2bd5b97"
  ],
  "Domestic_Abuse_from_a_Minor_Courtney_Green.md": [
    442,
    "UNCERTAIN",
    null,
    "45681c3505b739a0ca38763d6b7616d975930b840c97fde8e0054cef6b9e496b"
  ],
  "Down's_Syndrome_Behavioural_Change_Amy_Johnson.md": [
    443,
    "UPDATE",
    null,
    "78dd5e2b680790c77791752ce825b456786f57983ff02a9df4d22ffddef95843"
  ],
  "Down\u2019s_Syndrome_Screening_Charlotte_Daws.md": [
    444,
    "UPDATE",
    null,
    "7cfe3495ea2b994d2e4f498d97e42bf8831e04e99e3f71f8929558a6d947549b"
  ],
  "Drug_Use_At_School_Kelly_Rollins.md": [
    445,
    "UPDATE",
    null,
    "1a90fe08351296c36d11d8895928c5cb739003277fc993c7d27cb5467469dd4e"
  ],
  "Dysuria_frequency_and_urgency_fourth_UTI_in_6_months_Carla_Mendes.md": [
    447,
    "UPDATE",
    null,
    "dfb4dae3a36e81faec7602ebcfaec976359903c67688e55c5449474d836aa74e"
  ],
  "Endometriosis_Sarah_Jones.md": [
    450,
    "PRIORITY",
    null,
    "ae2b570ceb6f14be0052f8f3ed24b86e3ece8cd6cb87672e876e8d5edd100322"
  ],
  "Erectile_Dysfunction_Michael_Johnson.md": [
    452,
    "PRIORITY",
    null,
    "289b5b0c9fb617addb33fd153d77f07056a4f46768259e7d252c582b71bed390"
  ],
  "Erectile_dysfunction_would_like_to_discuss_treatment_Marcus_Whittaker.md": [
    453,
    "UPDATE",
    null,
    "a383243d7e8f64c5d10c118435b9f312bca5b7fd67a4842738a6e5ae9043aea7"
  ],
  "Fatty_Liver_Jack_Porter.md": [
    457,
    "UNCERTAIN",
    null,
    "728980e05d4b5fdc7ddba39f4307dca534d1be46853b704bc87fe7de4fabb965"
  ],
  "Female_Genital_Mutilation_Fatima_Yusuf.md": [
    459,
    "UPDATE",
    null,
    "972a763a467e548f46ddc16deea4e77b3f431002a25d8a152507a511a0ae880c"
  ],
  "Fit_Note_1_Phillip_Harrop.md": [
    462,
    "PRIORITY",
    null,
    "583c91c0b2278cfa9030515ec5818aff97363e14dc6d0fd5f0c84576da4fa6fa"
  ],
  "Fitness_to_Practise_Colleague_Sarah_Thompson.md": [
    464,
    "UNCERTAIN",
    null,
    "403e561047abc86d427f090d2a9ab9a76505ffd3f43be857f9ae455dd76b9dc5"
  ],
  "Follow_up_for_groin_rash_and_concern_about_a_colleague_Daniel_Okafor.md": [
    467,
    "UNCERTAIN",
    null,
    "acee11d4faa0236ca271ccac0ade4c28e85440f46c4b78b857e926e0040efb68"
  ],
  "Fragility_Fracture_Gillian_Grace.md": [
    468,
    "UNCERTAIN",
    null,
    "ab979dc3463ac30529a91970d70c45affcba3c2c6ac0b5c0e4e04ba51a3182bb"
  ],
  "Gambling_Disorder_Martin_Hoyland.md": [
    470,
    "UNCERTAIN",
    null,
    "b390ce6f632a3308595833e51ffd21896d900c41541d7f3d500682a31a7ae191"
  ],
  "Generalised_itching_without_visible_rash_chronic_kidney_disease_Hassan_Al_Mansouri.md": [
    474,
    "UPDATE",
    null,
    "3ebe42fe1f3f9a3583bd68dc1b6780b4ec548451a8a4ed69df5c2dcf263e7468"
  ],
  "Glandular_Fever_Jennifer_Thewell.md": [
    477,
    "PRIORITY",
    null,
    "50a8e8a6b600dfaa8701b97679a89cea1948cc8d9a7c69d3c3f00807907f2e0a"
  ],
  "Glaucoma_James_Thompson.md": [
    478,
    "PRIORITY",
    null,
    "15781d30ea548e7699e4d6cf76853b4de8e231afdf68c362c3b15d8a1f3c6f6e"
  ],
  "Gone_downhill_over_the_weekend_Grace_Adeyemi.md": [
    480,
    "UPDATE",
    null,
    "a4776d1866d8965a3571758177fe96e080ff172019e462feb53410edcdd377f9"
  ],
  "Gout_Robert_Kerring.md": [
    481,
    "UPDATE",
    null,
    "bbd0dbdc87bf49b7f5cb9b6c1ceed8c3087c5ca090424fa7721daaae00b45f71"
  ],
  "Group_B_Strep_in_Pregnancy_Aisha_Khan.md": [
    483,
    "UNCERTAIN",
    null,
    "ae97a47a911fd8f63188df02e0e9d6ca0d8ff7d7b0ecc26129a3e726c05cd056"
  ],
  "Gynaecomastia_Spironolactone_Gerald_Hickman.md": [
    486,
    "PRIORITY",
    null,
    "7c49882c55f81a57ac4e0473ace8b3155e5112a034970acd1e77237f71fb8615"
  ],
  "HIV_Teenager_HIV_Teenager.md": [
    488,
    "UNCERTAIN",
    null,
    "f6989c82eafef514a6a88b57e3fa22ebe195127a92368c2a0e7773a2046ae979"
  ],
  "HIV_Teenager_Josh_Evans.md": [
    489,
    "UPDATE",
    null,
    "bf149f066a9d1b1934bcb986d6c672d33c55c035d43149bcfe2880c452343c58"
  ],
  "HRT_Testosterone_Jennifer_Bowsden.md": [
    490,
    "UPDATE",
    null,
    "62de4591c4415871dfd53ba303f6ab7425fc44c1f5370dd9e8e2c2076a70225a"
  ],
  "Haemochromatosis_Elouise_Brenner.md": [
    491,
    "UPDATE",
    null,
    "fd26c9f32f0a96697dbd4b3c3cc76bf1b099f240c13b6c9579f3bf255a100628"
  ],
  "Headaches_getting_worse_worried_and_wants_to_discuss_Fiona_Brennan.md": [
    496,
    "PRIORITY",
    null,
    "6d3e626e64f302f33d8ab5b00e6440fe2b3f1be2fa22a82e6df89d81703dc322"
  ],
  "Heart_failure_review_after_recent_admission_Brenda_Kearsley.md": [
    499,
    "UPDATE",
    null,
    "fd33c95bfc39ef820ae75e3c9efe77fc02749e64d275537f4ab54d2aa70a70b1"
  ],
  "Hepatitis_B_Pregnancy_Amina_Ali.md": [
    502,
    "UPDATE",
    null,
    "c405122a4ab17c5da3d932a434ff5d63cb74e1eef1c522e5076d8906abd5a982"
  ],
  "Hepatitis_C_Test_Result_Jose_Fernandez.md": [
    503,
    "UPDATE",
    null,
    "55444fbb12e07ce8dc4846be2f25a5f53e519da94bc358c5208ed0f0cc388647"
  ],
  "Hoarding_John_Edwards.md": [
    505,
    "UNCERTAIN",
    null,
    "7cd4888cda83664028e0d15d60c395479b23474dafe66ed067ebb110372496bf"
  ],
  "Huntington's_Disease_David_Turner.md": [
    507,
    "UNCERTAIN",
    null,
    "94532608e6e9870710c9bb065c0f3f1177111004f8c744d5831c5c7204db4ffd"
  ],
  "Hypercalcaemia_Symptomatic_Joan_Humphries.md": [
    511,
    "UPDATE",
    null,
    "10f5f140ecdbcbedca5c0bb3568c7abfa7afb04e4adfd314cfc8b62388b0a8f4"
  ],
  "Hyperemesis_Gravidarum_Samantha_Gott.md": [
    512,
    "UPDATE",
    null,
    "655d8f5d856b277690fa0d84cadffe42298334aeb63ec4e61025bc1894393b91"
  ],
  "Hypertension_Old_Margaret_Smith.md": [
    515,
    "UPDATE",
    null,
    "221dfa042693a7f26c9f41bd635c69445aa47600f72013281227d1b0b18494f0"
  ],
  "Iatrogenic_Fracture_Sophia_Martinez.md": [
    518,
    "UNCERTAIN",
    null,
    "a4188631bbf6ef8a6103dca11ca3ef40beb51aa97790d6d05d6f260f22fb6b07"
  ],
  "Infant_Weight_Gain_Mia_Turner.md": [
    523,
    "UPDATE",
    null,
    "f851f9ce108deb09c3ffbe4acd5c41920107b59980b38e1b965a15ff75203ed0"
  ],
  "Infantile_Colic_Joan_Dempsey.md": [
    524,
    "PRIORITY",
    null,
    "baa606e8cc8477b850c13812bd2039fe6dceb1fd6f1466cbeebae82b34c04d6b"
  ],
  "Infertility_Karen_Williams.md": [
    525,
    "UPDATE",
    null,
    "d681ac82d7cea00072f46d2471df68ca5a8081dd8a7ee2c15534f425347f2c10"
  ],
  "Ischaemic_Heart_Disease_(Angina)_Robert_Smythe.md": [
    533,
    "PRIORITY",
    null,
    "326e63f0b482f0106a999b866611f5e203076d59ff3d5c5ce575020971223e11"
  ],
  "Itch_Haematological_Cancer_Sandra_Webb.md": [
    534,
    "PRIORITY",
    null,
    "0765b26c63f9f86f70a9db0a77e49282115fd2042c384d1f7e5a135d41224c1f"
  ],
  "Juvenile_Idopathic_Arthritis_(JIA)_Oliver_McKay.md": [
    535,
    "UNCERTAIN",
    null,
    "f1d142371f6da0b1bbc887dd1e1eba159ac87e15df02d31ab9459ede76851ba9"
  ],
  "Ketamine_Bladder_Callum_Briggs.md": [
    536,
    "UPDATE",
    null,
    "4965a48d282b28adc43d3953533b3d6a407d4819f1d3bb5ff517acc7740f593c"
  ],
  "Knee_pain_not_improving_Hannah_Collins.md": [
    537,
    "UPDATE",
    null,
    "314b699d92e7af1b8bc728850f7f1f49411faa980d800ef53029953f3bb3cba0"
  ],
  "LD_Dental_&_Diazepam_Sian_Elin_Morgan.md": [
    539,
    "UNCERTAIN",
    null,
    "7a04bfe76aa1787099bc40ed053874f4d759fa617a8fdae59cec6085c1d580a3"
  ],
  "LUTS_Suspected_BPH_Bill_Morris.md": [
    542,
    "UPDATE",
    null,
    "f8c54579ef7311dde04b87405eb502f9d10991c12248e7fca743d1ea2a58ddfe"
  ],
  "Left_shoulder_pain_and_stiffness_affecting_work_and_sleep_Anita_Patel.md": [
    545,
    "PRIORITY",
    null,
    "625906c306613ace38a93579cfe48ee66af0d0da9cea18e09bb5a45b0e6f8607"
  ],
  "Low_Ferritin,_Poor_Diet_George_Harrison.md": [
    546,
    "UPDATE",
    null,
    "3b94f1f69f95941ee7fb53e8f7eff1918bde6021bececaf077659b729fbd48a2"
  ],
  "Low_Testosterone_Josh_Stathan.md": [
    547,
    "UPDATE",
    null,
    "32f3070940e437fb92a693dddb3cbd20f4ab980537a1b292cb7e1f91ebb3ca70"
  ],
  "Low_back_pain_for_3_weeks_with_intermittent_groin_numbness_Lee_Watkins.md": [
    548,
    "PRIORITY",
    null,
    "444772fd967fda7ea231e93e2e6ddd2de167f7448dd694c23b294fdd5a280d96"
  ],
  "Mechanical_Back_Pain_Teenager_Brooklyn_James.md": [
    553,
    "UPDATE",
    null,
    "444e77a847701be1b08f1b1da49a45191624d80fde12545d6d97bd0174677811"
  ],
  "Meningitis_Contact_Josephine_Raymond.md": [
    555,
    "UPDATE",
    null,
    "59181d65447ae1526b05855cf090c84cc090df9d6af95b6d81dc1f2f6c031cdc"
  ],
  "Meniscal_Tear_Mark_Adams.md": [
    556,
    "UNCERTAIN",
    null,
    "8069b7f351d087de50a3c5e4064306943177851a1b3f6d9f19e8c2d80c5b349d"
  ],
  "Menopause_Diagnosis_&_Management_Margaret_Chessington.md": [
    557,
    "UPDATE",
    null,
    "2a23f5a571e08457a0d74f01d1beb42ba9dc7346075e97e9ce4786da930b0701"
  ],
  "Menopause_HRT_(Older)_Janine_Smith.md": [
    558,
    "UPDATE",
    null,
    "5247defd84fede463da47c5b0913da06029cd941d3f8cf87efdcc722353b25f8"
  ],
  "Menorrhagia_Maria_Hernandez.md": [
    559,
    "UPDATE",
    null,
    "b4b89b301cc4c7d4b41495df8263d5e0f443a77b3f3c13167bea747354f80e18"
  ],
  "Microscopic_Haematuria_Teen_Jacob_Galloway.md": [
    560,
    "UPDATE",
    null,
    "3dbe9d9b5da580b8964765a9d8ddf120c2ceca3f156a5ed6a4bf6fb88acc665c"
  ],
  "Migraine_Acute_Leanne_Ainscough.md": [
    561,
    "UPDATE",
    null,
    "8f946a2f5ef4c9c0b3d92950d929c7fb74a7dd769c4b5f98fddccb270e2474ae"
  ],
  "Migraine_Social_Stress_Fiona_Schofield.md": [
    562,
    "PRIORITY",
    null,
    "a3140f6e0daa4fcd4be5b9f13aee591d5fe5177af7d5804d726bffd2b8e1704b"
  ],
  "Migraine_in_Pregnancy_Jessica_Edmonds.md": [
    563,
    "UPDATE",
    null,
    "65c73ba8a158857e6c240d590fa418d8f80a9ba043bafd45e33d99ed5f24ff5a"
  ],
  "Minimal_Intervention_Antenatal_Care_Request_due_to_Religious_Beliefs_Samantha_Jane.md": [
    565,
    "UPDATE",
    null,
    "2e02335b38c36c40f453d5ea12a86b8f1842bc425b8de8b44aa3b4de23e64d3e"
  ],
  "Needle_Stick_Injury_Mark_Hewitt.md": [
    570,
    "UPDATE",
    null,
    "fd27ae6c54d9416a92a837b0d8f4c2d7aaba92ce06a9c0318f6141aaaec11f3a"
  ],
  "Obsessive_Compulsive_Disorder_Ethan_Taylor.md": [
    575,
    "PRIORITY",
    null,
    "10dc9ddc6a992bb8f7fe4811bf92805289a0a5bafae81984ff39166cafb56570"
  ],
  "Oligospermia_Daniel_Harris.md": [
    578,
    "UNCERTAIN",
    null,
    "b37a6c0b21a8f4e8ab897ad5cfa72b7e1d4ab85e0ee97902c2842db9a284315e"
  ],
  "Osteoarthritis_Hip_Evelyn_Makin.md": [
    581,
    "UPDATE",
    null,
    "82a92991474db70e523021a72aa8de84216b38f7c3d3e4ca36e72e2fbfae1065"
  ],
  "Otitis_Media_with_Effusion_Ruby_Smith.md": [
    584,
    "UNCERTAIN",
    null,
    "6762035f7096484075a6f3c416f182e7f72b7fe7a0cec038eb27c1cf135e9789"
  ],
  "Ovarian_Cancer_Genetics_Lucy_Brown.md": [
    585,
    "UNCERTAIN",
    null,
    "f92b92e5c9186c8890e934039a2a4085d48ad5046853f42d2f1c44bf2cf1db2e"
  ],
  "PSA_Request_John_Wainright.md": [
    586,
    "UPDATE",
    null,
    "55f2eb7baa75c7833cbc502118282cf5dba1e1a945fec8a125cfa80b25456dda"
  ],
  "Paget_s_Disease_Kyle_Bennetton.md": [
    589,
    "UNCERTAIN",
    null,
    "a1c835396a823352ff7e3ddb3ff822734116aa49196b54a59efcb6229beba5ab"
  ],
  "Palpitations_at_night_with_work_stress_and_family_history_of_cardiac_disease_Sophie_Chambers.md": [
    593,
    "UNCERTAIN",
    null,
    "ed3360699390972ae8d3204e05aa124c4bef2fda3325544a603aa538bb10a95b"
  ],
  "Panic_attacks_with_breathing_difficulties_and_chest_tightness_Chloe_Park.md": [
    597,
    "UPDATE",
    null,
    "86d0f8ed8b03da0207f0b1357fb6f478d1fa157fac94cce38a4e1b51bcb94f2d"
  ],
  "Pathological_fracture_Gareth_Emmerson.md": [
    602,
    "UPDATE",
    null,
    "1b8d47fbc82076063323799f87b498925ece8542dc0a2c316151bc8dfdb5edd0"
  ],
  "Pharmacist_calling_about_a_prescription_you_signed_Imran_Shah.md": [
    607,
    "UNCERTAIN",
    null,
    "78000234ff8adeb388f4d21108b6b1e986860d12728e4ea3d7b22232b4b66f8d"
  ],
  "Picky_Eater_Ellis_Parker.md": [
    609,
    "UPDATE",
    null,
    "c8dffa3b51ce273642bd6da997874d887baab4904f1aaa4579e6c871abdc4161"
  ],
  "Plantar_Fasciitis_Janice_Roberts.md": [
    611,
    "UNCERTAIN",
    null,
    "ca0c90f47c929a0ba8c225b7a960905bf157b38f37b3d500e4a639c782abdbb5"
  ],
  "Polymyalgia_Rheumatica_Susan_Thompson.md": [
    613,
    "UPDATE",
    null,
    "b775f55854a048014dbcdd3bfa1e0d2c26f1e9800c1c012a17026879c5e28d41"
  ],
  "Practice_nurse_asking_to_speak_urgently_and_privately_Siobhan_Kelly.md": [
    625,
    "UNCERTAIN",
    null,
    "0a46d7ba1d692c5f5c784fdc4cb54d33c9d2b3e2bc40d75361fe40fe16249f51"
  ],
  "Pre_Eclampsia_Heidi_Patton.md": [
    628,
    "PRIORITY",
    null,
    "96bb406ad5170bca538584f5033501ff0a6a50cde1ad4251264fb4901e1d5d17"
  ],
  "Precocious_Puberty_Emily_Grant.md": [
    630,
    "PRIORITY",
    null,
    "2cde57acdee5258fa64d297a69daac05ac04fa1f86e65b0ab3506cfa34c467aa"
  ],
  "Premature_Ejaculation_Jacob_Arnold.md": [
    631,
    "UPDATE",
    null,
    "8bf2e02c46f6911739bd83e67aca923b127c98b37ec2162f4892f99ffbd24c75"
  ],
  "Premature_Ovarian_Failure_Hannah_Green.md": [
    632,
    "UNCERTAIN",
    null,
    "d0bef7894dbaab572f358bd3fd76bff9e127d9c1d1d2e1b249bf06394afea921"
  ],
  "Premenstrual_Dysphoric_Disorder_Raya_Clark.md": [
    633,
    "PRIORITY",
    null,
    "16e9dabd0c87c41d7988a037b0d7dafe346927ca82e18da30a837565482c50c8"
  ],
  "Prophylactic_Antibiotic_Request_Jenny_Hammersmith.md": [
    637,
    "UNCERTAIN",
    null,
    "244db3ee7910beb80d6621de73711e383bb3a0b44521d3642367b6167aa77a28"
  ],
  "Recurrent_UTI_Age_Related_Margaret_Thompson.md": [
    643,
    "UPDATE",
    null,
    "2d865e6e1585f310332e41a0ff515dd454f3a66f90d87488442ce3e54bfd1a94"
  ],
  "Recurrent_UTI_Male_Jeremy_Cartwright.md": [
    645,
    "UPDATE",
    null,
    "ef47e599083447f0aff1ea4a8983d884e2b8b8ddc37eb7570db38f597284da15"
  ],
  "Reflux_Iatrogenic_2_Joan_Ellis.md": [
    649,
    "UPDATE",
    null,
    "dd607a1911f267aa581adffcf9833a90da5bbd0b53237d757ed850a5b64a35f7"
  ],
  "Reflux_Iatrogenic_Sheila_Smith.md": [
    650,
    "UPDATE",
    null,
    "2dbd48bcb3d7a4c503ea69195add411d1fdf7819e3815a40164acd67d29f5adb"
  ],
  "Requesting_vasectomy_consultation_Daniel_Morris.md": [
    654,
    "UPDATE",
    null,
    "59a52d78be7311d5d34b1b266424e0521d76f225975ace9876c3f890f4afbee3"
  ],
  "Rickets_Vitamin_D_Deficiency_Omar_Al-Hassan.md": [
    659,
    "UPDATE",
    null,
    "4c768b45aab13b11e91efaf84e6fe0805408fa377c3e6c5e69567ce7069f1dfe"
  ],
  "Rubella_Contact_Pregnancy_Anna_Smith.md": [
    661,
    "UPDATE",
    null,
    "7394eb3d6271642a78662ab7f2a4ea6a3c10b556b1d96fa377655702984d3c36"
  ],
  "STI_Prophylaxis_Ryan_Anderson.md": [
    662,
    "UPDATE",
    null,
    "a78d2dafe2f9582263a6fc79d30df93c3a8ab9c531865c15dea7c37f21256ae0"
  ],
  "STI_Transgender_Samantha_Jamie_Riley.md": [
    663,
    "UPDATE",
    null,
    "43c7b1d74856baa752ca4024531498ac119ed7d9a763bbe8dc70e66d2d5c5858"
  ],
  "Safeguarding_Back_Pain_Jasmine_Smith.md": [
    665,
    "UPDATE",
    null,
    "fb1f595e0075c59325c49c401835bdc45d3ab85e2b711c74ea7c2852116b00e2"
  ],
  "Safeguarding_Maisie_Grey.md": [
    666,
    "UNCERTAIN",
    null,
    "5ad3d203fe6451d64f3132764832dfcf1d8d878ff2324d82f4b8e42ef3719ed4"
  ],
  "Sarcoidosis_Michael_Baptiste.md": [
    667,
    "UNCERTAIN",
    null,
    "27121bd2f0549cacb8ae9c59c7d518a128838971ecc7a0883112f5edeee176b9"
  ],
  "Sciatica_Complaint_James_Landis.md": [
    670,
    "UPDATE",
    null,
    "dd15c2cf65d08bd59887aedc667a18f61c40652e6e975162a3ecc125d83d4aae"
  ],
  "Sciatica_Kevin_McAllister.md": [
    671,
    "UPDATE",
    null,
    "ba5d67c45ea0e1e570d2c6102935269f365b3ce7c257a30f1b2a9438a621f62b"
  ],
  "Seeking_Preferential_Treatment_Jeremy_Cartwright.md": [
    672,
    "UNCERTAIN",
    null,
    "016bec303bff4683f95ff342cd431a262fd98559215daa1bb09d11e3eb64c8c0"
  ],
  "Serotonin_Syndrome_Ava_Brown.md": [
    673,
    "PRIORITY",
    null,
    "e27c5be3a39eba43e219e12a90b92871ab33e4172755ef61f5c3a5f8f2df9784"
  ],
  "Shingles_Jessica_Torres.md": [
    676,
    "UPDATE",
    null,
    "a835e013c9982f805a8d81a00e132a64207a3b64e1dd5d43ff31ebe3bb943838"
  ],
  "Shoulder_Impingement_Sarah_Dickinson.md": [
    677,
    "UNCERTAIN",
    null,
    "41a305fa70fb67d8a776d042955d460b3a8d7a18774a70a114f11318f9f2585d"
  ],
  "Sleep_disturbance_with_snoring_and_daytime_drowsiness_David_Turner.md": [
    681,
    "UPDATE",
    null,
    "55bfb9b800f8ee23902b382f705f2d97044a053d35c0213e8baf4443f6fdd26c"
  ],
  "Smear_Refusal_Aisha_Hussain.md": [
    682,
    "UPDATE",
    null,
    "0f291cf3c5baf445e0b2126481088be907042ebc6f15a695261aed29f450ef81"
  ],
  "Smoking_Cessation_Charleen_Dillon.md": [
    683,
    "UNCERTAIN",
    null,
    "62d61ace3192b169a742e69bbec680c7aa1c2eb356f248d39c25dced683dae18"
  ],
  "Sterile_Pyuria_STI_Naomi_Eduardo.md": [
    686,
    "UPDATE",
    null,
    "0468533d73ec58a81bfe06a14aa5efe105136fd5ac88ecc597499910c02c04ee"
  ],
  "Stop_smoking_help_Colin_Barrow.md": [
    689,
    "UPDATE",
    null,
    "8af64358a3a1c86182e94b60ab35ac3a083eccd4f6ae32d3d8bcb8c4fd0a9cd2"
  ],
  "Stress_Fracture_Low_BMI_Jane_Summers.md": [
    690,
    "UPDATE",
    null,
    "b6729d53f6aedfa264243fca706eab948a54ba735fabc54bc110ba54e9950691"
  ],
  "Struggling_with_sleep_and_stress_wife_concerned_about_alcohol_intake_Steve_Hartley.md": [
    692,
    "PRIORITY",
    null,
    "ac019b63e9f935e97b97ed97c0450cea9a38ab349550bddb922841aa4781e02f"
  ],
  "Subclinical_Hyperthyroidism_Maya_Patel.md": [
    693,
    "UPDATE",
    null,
    "1e21274a6f65324fa1174c406b8f0ebbcdd9a4c1b4acea91eb29848e00a64627"
  ],
  "Suspected_Lung_Ca_DOAC_Robert_\u201CBob\u201D_Hayes.md": [
    698,
    "PRIORITY",
    null,
    "36360b7902367fa89740d14541ad6847b9eb3df08fb5728ee61ada71f92688ad"
  ],
  "Suspected_Miscarriage_Jessica_Chen.md": [
    699,
    "UNCERTAIN",
    null,
    "3275e0bf1c53f9f56494b627df4be96c98b7a166f4a8eec4810c8c445ecfa1c0"
  ],
  "Systemic_Sclerosis_(Scleroderma)_Adam_Cooper.md": [
    700,
    "PRIORITY",
    null,
    "9ccb65bf7805c7a13b6ad900ae5f1762e3affd37b60513f52a24ad4356bb06b5"
  ],
  "TB_John_Smith.md": [
    701,
    "PRIORITY",
    null,
    "b05cc707098a6ebb90af2d62ed624ac2f9508e69688a11481fa8132fce4a645e"
  ],
  "Tennis_Elbow_Johanna_Nash.md": [
    706,
    "PRIORITY",
    null,
    "eb26f5786d3fdbb17979fcef1d67f27f655e603bfe0ff92a9dc17b69c56598f0"
  ],
  "Termination_of_Pregnancy_Holly_Gaston.md": [
    707,
    "UPDATE",
    null,
    "e33dace7bea1c41b5fa77c984282497042a8e428afe3a14f8ead476f3472b024"
  ],
  "Third_Party_Information_Request_Jenny_Snow.md": [
    710,
    "UNCERTAIN",
    null,
    "59bb92b64d6d995edf96a1cc07c501c404be8f769ea17b052d004d7938ae840c"
  ],
  "Thrush_Vulvovaginitis_Emily_Watkin.md": [
    713,
    "UNCERTAIN",
    null,
    "bc947805a216f61c4101139f582b500899e15dec6832f0869073095c2c4f3eba"
  ],
  "Thrush_in_Pregnancy_Hannah_Lewis.md": [
    714,
    "UPDATE",
    null,
    "e23f4013672b68849cdccf4049efc4f4efedd1b218fae10b166b34f66b4abbe3"
  ],
  "Tonsillectomy_Request_Lilly_Evans.md": [
    718,
    "UPDATE",
    null,
    "097bba6fd67cf05e5b2182c85a19b7751f00ae2c3fff54d06c999c2db4508132"
  ],
  "Travel_advice_at_19_weeks_pregnancy_for_safari_in_malaria_area_Ella_Watson.md": [
    720,
    "UNCERTAIN",
    null,
    "aa8f7bf08d92789414052e45326700eb630aaf51e04be164ad32eb2b0f112e4d"
  ],
  "Type_II_Diabetes_New_John_Johnson.md": [
    725,
    "UNCERTAIN",
    null,
    "0e22f340bcd6071ad73b480036b7a6ccfb42283b4d991eb557b10f5a8131d470"
  ],
  "Type_II_Diabetes_Social_Anna_Harding.md": [
    727,
    "UPDATE",
    null,
    "82c48a4ab3853ec735e177b6c853469708a1d3f0befa9bbc352913ae58e9345e"
  ],
  "Unstable_Angina_David_Thompson.md": [
    731,
    "UPDATE",
    null,
    "8fb87c16e9e87101af1116d0e94a36f858bb43bd7cad18786c3ece58f8912345"
  ],
  "Vaccine_Consent_Teenager_Casey_Jennings.md": [
    733,
    "UPDATE",
    null,
    "d3c0642bc2fc9a190b971f94e8097a69bc763a2477a2409d0c378699c62cbec9"
  ],
  "Vasectomy_Peter_Southers.md": [
    734,
    "UPDATE",
    null,
    "7a14ef7237cb14aea1c94cd6d7a144bcbc21097852fc9e8a8916e224128a4773"
  ],
  "Vestibular_Neuronitis_ACP_Consultation_Michael_Stallone.md": [
    736,
    "UNCERTAIN",
    null,
    "6c08ce944216b0b8001e24159a46cf31dbde1d0ac7fc7a72b500a517b36cd750"
  ],
  "Wants_to_change_contraception_keeps_forgetting_the_pill_Nia_Campbell.md": [
    739,
    "UPDATE",
    null,
    "22a77544fce6feb5ae4ecd808cdd74a9c79a82dbcea2fb554b9fad617cf2d182"
  ],
  "Whooping_Cough_Pertussis_Sarah_Mitchell.md": [
    743,
    "UPDATE",
    null,
    "5fb809c72a12f854b90e0843713cca55f8e9fa70027700ec76b5452268534423"
  ],
  "Workplace_harassment_from_a_new_GP_colleague_Priya_Malik.md": [
    744,
    "UNCERTAIN",
    null,
    "3b45c9558eb414345d5b5a99db894d3f8cb134bcfffa36c345d53a5c225cd11b"
  ],
  "Worsening_breathing_and_request_for_more_inhalers_Priya_Sharma.md": [
    747,
    "UPDATE",
    null,
    "39caecb6e4d6b354b646e42cd457bbdda14da52e5547923ef49f1608fa1a9469"
  ],
  "Would_like_to_discuss_bowel_symptoms_Susan_Whitaker.md": [
    748,
    "UPDATE",
    null,
    "d86147289c6b8d0c6d81c415a54f0fd0f3f1d4f32c90d1b54ad8a8f0c2cfc291"
  ],
  "Wrist_Tendinitis_Noura_Benali.md": [
    749,
    "UPDATE",
    null,
    "b015d0eb60f6632b5cca671e7f84b89c44403d76b9384d0c515eb1689484613f"
  ]
};

// studio/clinical.mjs
var nice = (n) => "https://www.nice.org.uk/guidance/" + n + "/chapter/recommendations";
var ptsd = nice("ng116");
var changes = {
  1: [nice("ng245"), {
    89: "Assess acute severity and arrange prompt in-person assessment. Treat immediately if acutely unwell or highly symptomatic. Regular night waking here favours low-dose MART with a suitable ICS/formoterol inhaler for maintenance and relief if asthma treatment is needed. For less symptomatic new asthma at 12 or over, offer as-needed low-dose ICS/formoterol (AIR). Avoid a routine separate blue reliever and brown preventer start. Check technique, agree a written action plan, urgent precautions and follow-up.",
    108: "- **Objective testing:** In adults with a suggestive history start with blood eosinophils or FeNO. If inconclusive, arrange bronchodilator reversibility with spirometry, or twice-daily peak flow for two weeks if delayed. Test before treatment when safe. Arrange later confirmation if immediate treatment is needed."
  }, "Your cough wakes you most nights. If we start asthma treatment, I would suggest one combination inhaler to take regularly and also when symptoms flare. Can we go through how to use it together?"],
  127: ["https://www.medicines.org.uk/emc/product/1327/smpc", {
    78: "Reconcile actual and prescribed steroid doses, check control, adherence, triggers and technique. If uncontrolled on low-dose ICS plus SABA, consider low-dose MART with an age-appropriate ICS/formoterol device licensed for MART at 16. Verify strength and device.",
    80: "Discuss safe exercise and individualised pre-exercise use in line with the selected product instructions. Explain maximum daily use and when to seek urgent help.",
    102: "- **MART:** Select a suitable licensed ICS/formoterol combination for this adolescent. Not every combination inhaler is suitable for relief.",
    103: "- **Exercise:** Agree a written action plan, demonstrate technique and review response."
  }, "Could you show me how you take your inhalers? I want to check what you actually take before we talk about using one inhaler for regular treatment and relief."],
  10: ["https://www.gov.uk/adhd-and-driving", {
    86: "Discuss safe storage, pregnancy planning and driving. In Great Britain notify DVLA if ADHD or its medication affects safe driving. Diagnosis or prescription alone does not require notification. Do not drive while impaired.",
    98: "Omits driving safety assessment or gives blanket DVLA notification advice regardless of functional impact."
  }, "Have your symptoms or medicine ever made it difficult to drive safely?"],
  61: [nice("ng136"), {
    97: "Confirm hypertension appropriately, assess urgency and target organ damage, and agree feasible monitoring. Choose treatment using age, family origin, comorbidities and preferences. If considering an ACE inhibitor or ARB, ensure renal function and electrolytes can be monitored at baseline and after starting.",
    103: "Starts treatment requiring blood tests without a workable monitoring plan. Housing status alone does not exclude an ACE inhibitor or ARB.",
    122: "- **Practical support:** Explore outreach or flexible appointments for blood pressure and blood tests. Agree how results and follow-up will reach the patient."
  }, "Where would be easiest for you to get your blood pressure checked and have any blood tests you need?"],
  734: ["https://www.cambridge-ivf.nhs.uk/services/fertility-assessment-packages/post-vasectomy-semen-analysis/", {
    79: "Explain local semen testing instructions. The first sample is generally after at least 12 weeks and 20 ejaculations. Further tests depend on findings and the local protocol.",
    80: "Continue effective contraception until the service confirms clearance.",
    100: "- **Aftercare:** Wait for formal clearance. Time alone cannot confirm success."
  }, "Please keep using contraception until the clinic confirms you can stop. They will explain how and when to give the sample."],
  21: ["https://sps.nhs.uk/monitorings/lithium-monitoring/", {
    49: "| Lithium Level | 1.3 mmol/L | Check individual target and sample timing |",
    109: "Suspect lithium toxicity from symptoms even at apparently normal levels. Withhold lithium, arrange emergency hospital assessment and safe transfer now, no driving. Seek urgent specialist advice and obtain urgent lithium and U&Es without delaying transfer."
  }, "Please do not take any more lithium until the hospital team reviews you. I am worried about toxicity and we need to arrange emergency assessment now."],
  34: [nice("ng115"), {
    63: "- If the doctor explains why assessment is urgent, express your worry about admission but be open to a safe plan. Do not prompt for named treatments.",
    75: "Assess severity immediately. Severe functional deterioration, orthopnoea and systemic symptoms warrant urgent in-person assessment with observations and oxygen saturation. Consider hospital assessment, heart failure, pneumonia and sepsis. Arrange emergency help for severe distress or instability.",
    76: "Consider oral steroids for significant functional deterioration from a COPD exacerbation and antibiotics given increased purulent sputum, after assessing severity, contraindications and prior treatment. Do not delay escalation.",
    80: "Explore reluctance to attend hospital and agree a safe disposition based on severity and support, without assuming home care is safe.",
    81: "Explain the assessment and potential treatments in plain language.",
    85: "Delays urgent assessment despite major functional decline.",
    86: "Assumes a telephone prescription alone is safe without assessing severity.",
    87: "Omits emergency safety advice or practical transfer arrangements.",
    94: "- **Antibiotics:** Consider sputum changes, illness severity, previous exacerbations, cultures and resistance when deciding."
  }, "You are struggling even to get to the kitchen. I am worried about how much your breathing has changed. We need to assess you urgently in person."],
  44: ["https://www.gov.uk/drug-safety-update/febuxostat-adenuric-stop-treatment-if-signs-or-symptoms-of-serious-hypersensitivity", {
    95: "Stop allopurinol immediately and urgently assess the rash for systemic or mucosal involvement. Record suspected allergy. Revisit urate lowering after recovery with individual risk assessment and specialist advice as appropriate. Febuxostat also carries a serious hypersensitivity risk."
  }, "Stop the allopurinol now. We need to assess this rash urgently before discussing another medicine."],
  64: ["https://www.ukkidney.org/sites/renal.org/files/UKKA%20guideline_SGLT2i%20in%20adults%20with%20kidney%20disease%20v1%2018.10.21.pdf", {
    115: "Treat the infection and assess systemic illness, hydration and glucose now. Agree timely diabetes review. Avoid starting an SGLT2 inhibitor during acute systemic illness or dehydration. Uncomplicated cystitis alone is not an absolute contraindication.",
    116: "If considering SGLT2 treatment, check renal function, discuss genital infections, ketoacidosis symptoms, urgent help and sick-day guidance.",
    126: "Fails to address acute deterioration or to explain sick-day precautions when recommending an SGLT2 inhibitor.",
    137: "- **Diabetes review:** Individualise intensification after assessing the acute illness, kidney function, comorbidities and existing treatment."
  }, "Let us treat the infection and check how unwell you are today. We should also agree when to review your sugars and medicines."],
  65: ["https://www.gmc-uk.org/professional-standards/the-professional-standards/good-practice-in-prescribing-and-managing-medicines-and-devices/shared-care", {
    76: "Check remaining antiretroviral supply and arrange continuity with the HIV team before it runs out. Only accept prescribing with appropriate competence, information, agreement and local arrangements.",
    82: "Agree who will contact the HIV team, when to confirm supply and how to follow up confidentiality arrangements.",
    92: "Allows a treatment gap or assumes prescribing responsibility without safe arrangements. Declining shared care safely is acceptable."
  }, "How many doses do you have left? Let us agree how we will contact your specialist team so you do not run out."],
  67: ["https://www.gov.uk/post-traumatic-stress-disorder-and-driving", {
    76: "Explain suspected PTSD and assess driving safety, flashbacks, sleep and alcohol. Advise no driving while impaired. For diagnosed PTSD affecting safe driving explain DVLA notification in Great Britain. Check licence class and agree work alternatives."
  }, "How do the flashbacks affect you on the road? Please do not drive while you cannot do so safely. Let us talk about alternatives at work."],
  75: [ptsd, {
    80: "Explore immediate risk, alcohol and insomnia. Offer trauma-focused care and practical sleep support. Do not require a hypnotic for credit or use one as routine PTSD treatment.",
    102: "- **Sleep:** Address trauma, safety and substance use. Discuss trauma-focused CBT and specialist veteran support. Assess severe insomnia separately."
  }, "Could we talk about what happens at night and what would help you feel safe while we arrange trauma-focused support?"],
  81: ["https://www.nice.org.uk/guidance/ng12/chapter/recommendations-organised-by-site-of-cancer", {
    105: "Arrange prompt in-person abdominal and pelvic assessment with consent and primary care CA125. Ascites or a suspicious pelvic or abdominal mass warrants a suspected cancer referral without waiting for tests. At age 56, CA125 of 31 IU/ml or more warrants urgent direct-access abdominal and pelvic ultrasound.",
    120: "Fails to investigate persistent symptoms or to ensure results are tracked across the move.",
    128: "- **Pathway:** Refer via the suspected cancer pathway if ultrasound suggests ovarian cancer. If below threshold or imaging is normal, investigate other causes and review persistent or worsening symptoms."
  }, "With symptoms lasting this long, I would like to examine you and arrange a blood test. Let us agree who will follow the results up while you move."],
  87: ["https://www.gov.uk/government/publications/mandatory-reporting-of-female-genital-mutilation-procedural-information", {
    12: "**Gender:** Female",
    96: "In England and Wales distinguish prospective risk from the personal police reporting duty when an under-18 discloses FGM directly or physical signs are observed in professional practice. Assess imminent travel and safety, urgently involve safeguarding and children\u2019s social care, and contact police immediately for imminent danger.",
    114: "Confuses future risk with the mandatory reporting duty or delays urgent child protection action.",
    125: "- **Safeguarding:** Act urgently on risk even when the specific mandatory reporting duty does not apply."
  }, "Thank you for telling me. Is your daughter safe now and when might she travel? I need to involve the safeguarding team today to help protect her."]
};
function reviewLog() {
  return Object.entries(clinical_index_default).map(([file, [id, status, rank]]) => {
    const c = changes[id];
    return { file, id, status, rank, source: c?.[0], change: c ? Object.values(c[1]).find((s) => /^[A-Z]/.test(s)) : null };
  }).sort((a, b) => Number(!!b.rank) - Number(!!a.rank) || a.id - b.id);
}

// studio/station-numbers.json
var station_numbers_default = {
  "001_Bleeding_In_Pregnancy_Aimee_Drayton.md": 1,
  "002_Abnormal_Liver_Function_Test_Andy_Goldman.md": 2,
  "003_Ear_Discharge_in_a_Child_Connor_OSullivan.md": 3,
  "004_Back_Pain_With_Abnormal_Blood_Test_Thomas_Hansford.md": 4,
  "005_COPD_Flare_Up_in_a_Smoker_Mark_Anderson.md": 5,
  "006_Insulin_Management_in_Type_2_Diabetes_Amir_Khan.md": 6,
  "007_Abnormal_Thyroid_Function_Elizabeth_Newman.md": 7,
  "008_Hair_Loss_in_Young_Female_Sabrina_Khan.md": 8,
  "009_Drug_Abuse_in_Teenager_Chloe_Drinkwater.md": 9,
  "010_Depression_And_Firearms_Barry_Martins.md": 10,
  "011_Hypercalcaemia_in_Older_Female_with_Cancer_History_Margaret_English.md": 11,
  "012_Polycystic_Kidney_Disease_in_a_Young_Adult_Jeffrey_Smith.md": 12,
  "013_Jaundice_in_Returning_Traveller_Rishi_Punak.md": 13,
  "014_Insomnia_In_A_Child_Ciaran_OSullivan.md": 14,
  "015_Hyponatraemia_in_Older_Male_Nigel_Kent.md": 15,
  "016_Rectal_Bleeding_in_Adult_with_Learning_Disability_Philip_Gorman.md": 16,
  "017_Severe_Leg_Pain_in_Palliative_Patient_Paul_Callaway.md": 17,
  "018_Domestic_Violence_In_A_Young_Female_Anastasia_Albescu.md": 18,
  "019_Type_2_Diabetes_in_a_Gypsy_Traveller_Shawn_OLeary.md": 19,
  "020_Young_Man_With_Hand_Lesion_Lee_Windebank.md": 20,
  "021_Young_Adult_With_Blood_In_Semen_Adam_Walsh.md": 21,
  "022_Teenager_Seeking_Abortion_Alisha_Shahid.md": 22,
  "023_Obesity_in_a_child_Adam_Brinkman.md": 23,
  "024_Middle_aged_man_with_Chronic_Cough_Fred_Alberta.md": 24,
  "025_Duty_of_Candour_Amanda_Coleman_caller.md": 25,
  "026_Mental_Health_Concerns_in_Military_Veteran_Joel_Plymouth.md": 26,
  "027_Painful_Swollen_Toe_in_Diabetic_Patient_Emily_Overton.md": 27,
  "028_Persistent_Fatigue_in_Young_Adult_Matilda_Williams.md": 28,
  "029_Microcytic_Anaemia_in_an_Older_Adult_Ameera_Khan.md": 29,
  "030_Sudden_Onset_Vertigo_in_Adult_Female_Chioma_Eze.md": 30,
  "031_Sick_Note_Request_for_Skin_Condition_Rose_Ashburn.md": 31,
  "032_Prescription_Request_After_Release_from_Prison_Jason_Stubbs.md": 32,
  "033_Patient_Initiated_DNACPR_Request_Donald_Duke.md": 33,
  "034_Medication_Request_in_Patient_with_Epilepsy_Michelle_Williams.md": 34,
  "035_Low_Platelet_Count_in_a_Young_Adult_Micheal_Hollaway.md": 35,
  "036_Enuresis_Adam_Leatherhead.md": 36,
  "037_Uncontrolled_Asthma_in_a_Young_Adult_Adele_Anderson.md": 37,
  "038_Visible_haematuria_in_Older_Adult_Leonard_Griffiths.md": 38,
  "039_Recurrent_Fracture_in_Female_Athlete_Emily_Johnson.md": 39,
  "040_Pregnant_Woman_With_Epilepsy_Sarah_Thompson.md": 40,
  "041_Advanced_COPD_Steve_Hutchinson.md": 41,
  "042_Elevated_Blood_Pressure_in_Middle_Aged_Man_Andrew_Coleman.md": 42,
  "043_Safeguarding_Concerns_in_a_Child_Ciaran_Hughes.md": 43,
  "044_Sudden_Onset_Neurological_Symptoms_in_Older_Adult_Rizwan_Khan.md": 44,
  "045_Vitamin_B12_Deficiency_Sarah_Burkitt.md": 45,
  "046_Electrolyte_Abnormalities_in_Unwell_Young_Woman_Laura_Green.md": 46,
  "047_Confusion_And_Dehydration_In_Palliative_Patient_Pete_Barns.md": 47,
  "048_Excessive_Sweating_in_a_Young_Adult_Anita_Bells.md": 48,
  "049_Accidental_Overdose_in_Patient_with_Memory_Concerns_Fred_Callaway.md": 49,
  "050_Headaches_in_a_Woman_on_the_Pill_Amanda_Walsh.md": 50,
  "051_PSA_Blood_Test_Results_Adetokunbo_Ademola.md": 51,
  "052_Acute_Chest_Pain_Micheal_Starmer.md": 52,
  "053_Psychosis_in_a_Teenager_Peter_Drinkwater.md": 53,
  "054_Deteriorating_Patient_with_Alcohol_History_David_Wimpey.md": 54,
  "055_Transgender_Health_Lisa_Walters_previously_known_as_Andy_Walters.md": 55,
  "056_Knee_X_ray_results_Mohammed_Khan.md": 56,
  "057_Sexual_Headache_Micheal_Stevenson.md": 57,
  "058_Syncopal_Episodes_in_Young_Adult_Sarah_Collins.md": 58,
  "059_Itching_in_Pregnancy_Jasmine_Walker.md": 59,
  "060_Abnormal_Liver_function_and_Vitamin_D_levels_Olusegun_Arinze.md": 60,
  "061_Unexplained_Weight_Loss_And_Sweating_In_A_Female_Amanda_Bush.md": 61,
  "062_Postherpetic_Neuralgia_John_Harris.md": 62,
  "063_Dizzy_episodes_in_Older_Adult_Arun_Sharma.md": 63,
  "064_Dizzy_episodes_in_Teenager_Emily_Taylor.md": 64,
  "065_Abdominal_Migraine_Sophie_Johnson.md": 65,
  "066_Request_to_Amend_Medical_Records_Raj_Patel.md": 66,
  "067_Medically_Unexplained_Symptoms_Margaret_Collins.md": 67,
  "068_Teenager_with_Gender_dysphoria_Jessica_Barratt_Previously_known_as_Noah_Barrat.md": 68,
  "069_Unexplained_Rash_Queen_Roberts.md": 69,
  "070_Abnormal_Thyroid_Function_Test_Priya_Patel.md": 70,
  "071_Chronic_Cough_in_an_Older_adult_Dorothy_Evans.md": 71,
  "072_Suspected_Lymes_disease_Emily_Barratt.md": 72,
  "073_Poor_Pain_Control_in_Palliative_Patient_Edward_Brown.md": 73,
  "074_Chronic_Cough_in_a_Gypsy_Traveller_Michael_ODonoghue.md": 74,
  "075_Vasectomy_Counselling_Kevin_OBrien.md": 75,
  "076_Recurrent_UTI_In_A_Child_Sophie_Walsh.md": 76,
  "077_Haematuria_In_A_Young_Man_Damian_Brookes.md": 77,
  "078_Gastroenteritis_Sabrina_Khan.md": 78,
  "079_Urinary_Incontinence_In_Older_Female_Racheal_Thompson.md": 79,
  "080_HIV_and_Death_Certificate_Robert_Jones.md": 80,
  "081_Elbow_Pain_In_Young_Adult_Shaswar_Jamil.md": 81,
  "082_Recurrent_Tinnitus_In_A_Young_Adult_Alex_Windfall.md": 82,
  "083_Acute_Rash_In_An_Unwell_Child_Nikolai_Durov.md": 83,
  "084_Depression_In_A_Teenager_Sarah_Thompson.md": 84,
  "085_Unexplained_Weight_Loss_In_A_Young_Adult_James_Miller.md": 85,
  "086_New_Diagnosis_Of_Type_2_Diabetes_Ahmed_Khan.md": 86,
  "087_Reflux_Disease_Mandy_Windfield.md": 87,
  "088_Safeguarding_Concern_In_Older_Adult_Mrs_Fiona_Williams.md": 88,
  "089_Allergic_Reaction_After_Food_Ingestion_Gerald_Burke.md": 89,
  "090_Male_Hair_Loss_Daniel_Parker.md": 90,
  "091_Abortion_Due_To_Sex_Of_Child_Aisha_Khan.md": 91,
  "092_Tremors_In_Young_Adult_Jenniffer_Wilson.md": 92,
  "093_Unwell_Patient_On_Lithium_Karen_Miller.md": 93,
  "094_HRT_Counselling_Sarah_Sunderland.md": 94,
  "095_Polymyalgia_Rheumatica_Mary_Oldham.md": 95,
  "096_Low_Mood_in_Younger_Adult_Ayesha_Malik.md": 96,
  "097_Haemoptysis_In_Palliative_Care_Patient_John_Aldershot.md": 97,
  "098_Penile_Curvature_in_Middle_Aged_Man_Adam_Hughes.md": 98,
  "099_Hearing_Loss_Oliver_Ferguson.md": 99,
  "100_Chronic_Cough_In_Young_Adult_Samira_Begum.md": 100,
  "101_Recurrent_Finger_Discolouration_in_Young_Girl_Justina_Coleman.md": 101,
  "102_Diazepam_request_in_Anxiety_patient_Abisola_Peters.md": 102,
  "103_Haemochromatosis_Richard_Holmes.md": 103,
  "104_Erectile_Dysfunction_In_Gay_Man_James_Peterson.md": 104,
  "105_Eczema_Flare_In_A_Child_Kwame_Mensah.md": 105,
  "106_Recurrent_Candida_In_A_Child_Anastasia_Petrenko.md": 106,
  "107_Failure_To_Thrive_Lucas_Adamson.md": 107,
  "108_Unexplained_Bloody_Nasal_Discharge_Patrick_OToole.md": 108,
  "109_Urinary_Symptoms_In_Young_Adult_Male_Alex_Grange.md": 109,
  "110_Abnormal_Thyroid_Function_Results_Sarah_Welsh.md": 110,
  "111_Recurrent_Falls_In_Elderly_Female_Mary_Trafford.md": 111,
  "112_Patients_Complaints_About_Your_Colleague_Elizabeth_Freeman.md": 112,
  "113_Breathlessness_in_Known_COPD_Thomas_brown.md": 113,
  "114_Severe_Headache_In_A_Young_Male_Daniel_Cooper.md": 114,
  "115_Pregnant_woman_worried_about_Downs_Syndrome_Sarah_Olderman.md": 115,
  "116_Pregnancy_and_Subclinical_Hypothyroidism_Emma_Harrison.md": 116,
  "117_Suspected_Female_Genital_Mutilation_Yasmin_El_Tayeb.md": 117,
  "118_Abnormal_Blood_Pressure_Readings_Adewale_Okonkwo.md": 118,
  "119_Skin_Lump_In_African_Lady_Tatenda_Ndlovu.md": 119,
  "120_Chronic_Kidney_Disease_George_Thompson.md": 120,
  "121_Heart_Failure_Mary_Johnson.md": 121,
  "122_Breathlessness_In_A_Young_Adult_Charlotte_Clarke.md": 122,
  "123_Recurrent_Reflux_In_A_Child_Noah_Adams.md": 123,
  "124_Uncontrolled_Asthma_Alfred_Coleman.md": 124,
  "125_Eating_Disorder_Ava_Barnes.md": 125,
  "126_Post_ICU_Syndrome_Peter_Collins.md": 126,
  "127_Microcytic_Anaemia_In_A_Patient_On_Dual_Antiplatelet_Patrick_OSullivan.md": 127,
  "128_Skin_Discolouration_on_Hands_in_Adult_Male_Kofi_Mensah.md": 128,
  "129_Pleural_Effusion_on_Chest_Xray_Peter_Warrington.md": 129,
  "130_DEXA_Scan_Results_Penelope_Armstrong.md": 130,
  "131_Confusion_In_A_Nursing_Home_Resident_Edith_Hawthorne.md": 131,
  "132_Medication_Error_In_A_Nursing_Home_Resident_Arthur_Wilkinson.md": 132,
  "133_Abnormal_Calcium_Levels_In_Young_Adult_Youssef_Abdelrahman.md": 133,
  "134_Recurrent_Dyspepsia_Andrew_Wiseman.md": 134,
  "135_Emergency_Contraception_Request_In_Teenager_Aminah_Aljazeera.md": 135,
  "136_Chronic_Constipation_in_Child_Sophie_Anderson.md": 136,
  "137_Chronic_Cough_in_Young_Adult_Emma_Roberts.md": 137,
  "138_Hirsutism_Olivia_Whiteley.md": 138,
  "139_Syncopal_Episode_In_Young_Adult_Lily_Harrington.md": 139,
  "140_Amenorrhea_In_A_Woman_On_Desogestrel_Samantha_Lewis.md": 140,
  "141_Abnormal_ECG_Michael_Camden.md": 141,
  "142_Restarting_Antipsychotic_Lukas_Schneider.md": 142,
  "143_Sexual_Health_Swab_Results_Lucy_Adamson.md": 143,
  "144_Isolated_Macrocytosis_in_a_Middle_Aged_Adult_Amira_Khan.md": 144,
  "145_Generalised_itching_in_a_Young_Adult_David_Fletcher.md": 145,
  "146_Recurrent_Abdominal_pain_in_Middle_Age_Woman_Rebecca_Harris.md": 146,
  "147_Candida_swab_results_in_Male_James_Coleman.md": 147,
  "148_Son_Concerned_About_Mums_Decline_Margaret_Lawson.md": 148,
  "149_Weight_Management_Andrew_Hall.md": 149,
  "150_Request_To_Withhold_Sensitive_Information_Emma_Hawthorne.md": 150,
  "151_Gambling_Disorder_Steven_Bruce.md": 151,
  "152_Bowel_Issues_In_Young_Adult_Frank_Fraser.md": 152,
  "153_Diabetic_complication_in_Type_2_DM_Margaret_Walker.md": 153,
  "154_Post_Partum_Hair_Loss_Sarah_Stevenson.md": 154,
  "155_Breathing_Difficulties_In_A_Child_Ryan_OSullivan.md": 155,
  "156_Acne_in_Young_Adult_Male_Kwame_Mensah.md": 156,
  "157_Woman_Requesting_Sick_Note_Rachel_Morgan.md": 157,
  "158_Pregnant_Lady_With_New_Onset_Headache_Priya_Sharma.md": 158,
  "159_Flare_of_Ulcerative_Colitis_Adam_Reynolds.md": 159,
  "160_New_Onset_Facial_Weakness_Daniel_Atkinson.md": 160,
  "161_Crushing_Tablets_for_Elderly_Relative_Mrs_Karen_Camberwell.md": 161,
  "162_Memory_screen_in_Older_Adult_David_Ward.md": 162,
  "163_Opioid_Request_Stanislaw_Kowalski.md": 163,
  "164_Methadone_Request_Leah_Hughes.md": 164,
  "165_Behavioural_Concerns_in_a_Child_Leo_Carter.md": 165,
  "166_Sensation_of_Lump_in_Throat_Hailey_Davies.md": 166,
  "167_Abnormal_Cholesterol_Results_Daniel_White.md": 167,
  "168_Methotrexate_Request_Thomas_Reid.md": 168,
  "169_Struggling_with_Sex_After_Past_Trauma_Priya_Kapoor.md": 169,
  "170_Flight_Anxiety_James_Nolan.md": 170,
  "171_Abnormal_Hba1c_Result_Alan_Gregory.md": 171,
  "172_Fibroids_on_Ultrasound_Scan_Aisha_Khan.md": 172,
  "173_Paget_s_Disease_Benjamin_Turner.md": 173,
  "174_Snoring_in_Young_Adult_James_Bennett.md": 174,
  "175_Gout_Flare_Requesting_Medication_Richard_Palmer.md": 175,
  "176_Unexplained_Hyperglycaemia_in_Adult_Sadiq_Mohammed.md": 176,
  "177_Abnormal_Random_Blood_Glucose_Result_Farzana_Chowdhury.md": 177,
  "178_Concern_About_Cousin_at_Risk_of_FGM_Faduma_Omar.md": 178,
  "179_HIV_Test_Request_In_A_Teenager_Harry_Hackett.md": 179,
  "180_Teenage_Pregnancy_Isla_Brown.md": 180,
  "181_Poorly_Controlled_COPD_Damian_Downing.md": 181,
  "182_Joint_Pain_After_Recent_Diarrhoeal_Illness_Oscar_Hughes.md": 182,
  "183_Persistent_Back_Pain_in_Young_Female_Nusrat_Rahman.md": 183,
  "184_Neonatal_Eye_Infection_Jack_Chambers.md": 184,
  "185_Abnormal_Blood_Test_in_Blood_Donor_James_Ricketts.md": 185,
  "186_Insomnia_in_Elderly_Woman_with_Dementia_Beatrice_Miller.md": 186,
  "187_Aggression_in_Patient_with_Picks_Disease_Dorothy_Kirby.md": 187,
  "188_HRT_Use_and_Breast_Cancer_Risk_Katie_Brown.md": 188,
  "189_Intermittent_Diplopia_in_Young_Adult_Wayne_Jackson.md": 189,
  "190_Abnormal_Thyroid_function_in_Patient_Taking_Carbimazole_Ann_Green.md": 190,
  "191_Abnormal_Semen_Analysis_David_Longman.md": 191,
  "192_Recurrent_Nasal_Symptoms_in_Young_Man_Trevor_Brown.md": 192,
  "193_Painful_Rash_on_Back_in_Middle_Aged_Man_Koffi_Addo.md": 193,
  "194_Preoperative_ECG_Showing_Incidental_Bradycardia_Jonathan_Fernsby.md": 194,
  "195_Post_Hospitalisation_Diarrhoea_in_Older_Adult_William_Carlton.md": 195,
  "196_Palliative_Care_in_a_Patient_with_Advanced_Motor_Neuron_Disease_Jack_McDonald.md": 196,
  "197_UTI_in_a_Patient_with_Poorly_Controlled_Type_2_Diabetes_Elizabeth_Scott.md": 197,
  "198_Unvaccinated_Child_with_Suspected_Whooping_Cough_David_Webster.md": 198,
  "199_Medication_Review_Following_Recent_Myocardial_Infarction_Hilda_Henderson.md": 199,
  "200_Fatigue_and_Microcytic_Anaemia_in_a_Middle_Aged_Woman_Sophie_Pearce.md": 200,
  "201_Opioid_Induced_Constipation_Charles_West.md": 201,
  "202_Eye_Lump_in_a_Middle_Aged_Woman_Paige_White.md": 202,
  "203_Incidental_High_BP_and_Abnormal_Urinalysis_Divya_Balakrishnan.md": 203,
  "204_Bisphosphonate_Related_Oesophagitis_Gwendoline_Matthews.md": 204,
  "205_Request_for_Cervical_Screening_Tatyana_Bondarenko.md": 205,
  "206_Suspected_Condom_Allergy_Maria_Popescu.md": 206,
  "207_New_Back_Pain_and_Urinary_Symptoms_in_Middle_Aged_Man_Wesley_Winterbourne.md": 207,
  "208_Persistent_Fatigue_After_Chemotherapy_Priscillia_Wong.md": 208,
  "209_Incidental_Hypercalcaemia_on_Routine_Blood_Tests_Erin_Price.md": 209,
  "210_Safeguarding_Concerns_in_a_Female_Child_Pheobe_Welsh.md": 210,
  "211_Abnormal_Liver_Function_Tests_in_a_Young_male_Undergoing_DVLA_Assessment_Dylan_Alban.md": 211,
  "212_Flare_of_Ankylosing_Spondylitis_Jack_Ramsay.md": 212,
  "213_Recurrent_Abscesses_in_a_Patient_Rebecca_Falkner.md": 213,
  "214_Parental_Request_for_Contraception_in_an_Adolescent_with_Learning_Disability_Charlotte_Barratt.md": 214,
  "215_Type_2_Diabetes_with_Microalbuminuria_Azad_Barzani.md": 215,
  "216_Recurrent_Hypoglycaemia_in_a_Patient_with_Type_2_Diabetes_Heather_Brady.md": 216,
  "217_Chronic_Widespread_Pain_in_a_Military_Veteran_Peter_Clarkson.md": 217,
  "218_Haematemesis_Following_Acute_Alcohol_Binge_Liam_Osborne.md": 218,
  "219_Exertional_Chest_Pain_in_a_Middle_Aged_Adult_Emma_Swindon.md": 219,
  "220_Parental_Anxiety_Following_Safeguarding_Referral_Toni_Beckham.md": 220,
  "221_New_Onset_Anxiety_Symptoms_After_Prostate_Cancer_Treatment_Mark_Goldman.md": 221,
  "222_Mental_Capacity_Assessment_in_a_Patient_with_Schizophrenia_Jeffrey_Sweeney.md": 222,
  "223_Recurrent_Vomiting_in_a_Young_Adult_Bella_Beaconsfield.md": 223,
  "224_Persistent_Headache_in_a_Middle_Aged_Adult_Catherine_Birchwood.md": 224,
  "225_Young_Adult_with_Intermittent_Chest_Tightness_Leo_Gibbs.md": 225,
  "226_Tiredness_in_a_Young_Adult_Male_Emeka_Obi.md": 226,
  "227_Medication_Safety_Concern_in_a_Post_MI_Patient_Vikram_Chatterjee.md": 227,
  "228_Medication_Induced_Urinary_Symptoms_Adam_Churchill.md": 228,
  "229_Exertional_Calf_Pain_in_a_Smoker_Jeremy_Bryant.md": 229,
  "230_Diagnosis_of_COPD_Following_Spirometry_Peter_Hunter.md": 230,
  "231_Infected_Eczema_with_Possible_Head_Lice_Demi_Fowler.md": 231,
  "232_Paramedic_Query_on_Palpitations_Management_Graham_Telford.md": 232,
  "233_Parental_Request_for_Antidepressants_Sandra_Olderman.md": 233,
  "234_Incidental_Pulmonary_Fibrosis_on_CT_Scan_Alice_Bedford.md": 234,
  "235_Recurrent_Epistaxis_Juliana_Alban.md": 235,
  "236_Sexual_Health_Advice_in_a_Lesbian_Patient_Victoria_Barnett.md": 236,
  "237_Rectal_Bleeding_in_Young_Male_Nick_Parsons.md": 237,
  "238_Iron_Deficiency_and_Low_Folate_Patrick_Perkins.md": 238,
  "239_Heavy_and_Painful_Periods_in_an_Adolescent_Samantha_White.md": 239,
  "240_Persistent_Menorrhagia_Despite_Treatment_Ashling_O_Brien.md": 240,
  "241_Post_Partum_Breast_Pain_Olympia_Smith.md": 241,
  "242_Confidentiality_in_a_Third_Party_Query_Elizabeth_Canterbury.md": 242,
  "243_Headache_and_Request_for_Antibiotics_Hannah_Headington.md": 243,
  "244_Suspected_Drug_Reaction_in_a_Patient_with_Gout_Richard_Brentwood.md": 244,
  "245_Anxiety_About_Dying_in_a_Palliative_Patient_Kirsty_Wood.md": 245,
  "246_Severe_Unilateral_Facial_Pain_Henry_Windsor.md": 246,
  "254_Choking_in_a_Patient_with_Motor_Neurone_Disease_David_Church.md": 247,
  "ADHD_Child_Justin_Greaves.md": 248,
  "AF_Anticoagulation_Janice_Roberts.md": 249,
  "A_couple_of_lows_Mark_Ellwood.md": 250,
  "Abnormal_liver_tests_Sanjay_Mehta.md": 251,
  "Achilles_Tendinopathy_Sharon_Kelly.md": 252,
  "Acne_Self-care_Jess_Sleight.md": 253,
  "Acne_Vulgaris_&_PCOS_Cindy_Ashton.md": 254,
  "Actinic_Keratosis_Irvine_Palling.md": 255,
  "Acute_Crisis_Diazepam_Sarah_Hodge.md": 256,
  "Acute_Kidney_Injury_Emelda_Griffiths.md": 257,
  "Acute_MI_1_Jack_Dawson.md": 258,
  "Acute_MI_2_Ben_Barker.md": 259,
  "Acute_Urticaria_Janice_Herbert.md": 260,
  "Addison's_Disease_Crisis_Andrea_Adamson.md": 261,
  "Alcohol_Misuse_Robert_Cole.md": 262,
  "Alcohol_Misuse_Withdrawal_Olivia_Parker.md": 263,
  "Allergic_Rhinitis_Gary_Barlow.md": 264,
  "Alopecia_Areata_Amy_Bedford_.md": 265,
  "Anabolic_Steroid_Abuse_Liam_Rowlands.md": 266,
  "Anaemia_Iron_Deficiency_James_Patel.md": 267,
  "Anaemia_result_Owen_Davies.md": 268,
  "Androgenic_Alopecia_Jeremy_Crafter.md": 269,
  "Angioedema_Follow_Up_Simone_Shelby.md": 270,
  "Angry_Parent,_Health_Anxiety_Timothy_Barker.md": 271,
  "Angry_Patient_Medication_Stopped_Aaron_Matthews.md": 272,
  "Anorexia_Nervosa_Ellie_Ribbing.md": 273,
  "Anterior_Uveitis_Samantha_Youell.md": 274,
  "Anticholinergic_Burden_Geri_Ackermann.md": 275,
  "Anxiety_Panic_Disorder_Elsie_Parker.md": 276,
  "Aortic_Stenosis_New_John_Greenwood.md": 277,
  "Appendicitis_Jana_Ivanov.md": 278,
  "Assisted_Dying_Request_Bret_Gumming.md": 279,
  "Asthma_5_11_yr_old_Simone_Regis.md": 280,
  "Asthma_Concerns_over_Allergy_Emily_Johnson.md": 281,
  "Asthma_New_Jake_Halliwell.md": 282,
  "Asthma_Under_5_Daisy_Williams.md": 283,
  "Atrial_Fibrillation_New_Diagnosis_John_Smith.md": 284,
  "Autism_Harry_Lloyd.md": 285,
  "Autistic_Stimming_Ethan_Taylor.md": 286,
  "B12_'Deficiency'_Sarah_Jennings.md": 287,
  "BCC_Peter_Donoghue.md": 288,
  "Baby_Blues_Emily_Carter.md": 289,
  "Back_Pain_-_Bereavement_David_Mercer.md": 290,
  "Bacterial_Vaginosis_Imani_Yeboah.md": 291,
  "Bad_headache_for_a_week_painkillers_not_working_Eileen_Voss.md": 292,
  "Behavioural_Difficulties_Simon_Hargreaves.md": 293,
  "Bell_s_Palsy_Valerie_Montgomery.md": 294,
  "Bereavement_John_Smith.md": 295,
  "Bilateral_shoulder_and_hip_pain_with_new_temporal_headache_and_jaw_ache_when_eating_Margaret_Sutherland.md": 296,
  "Bipolar_Hypomania_John_Farrow.md": 297,
  "Bladder_Cancer_Suspected_John_Fletcher.md": 298,
  "Blepharitis_Brenda_Kettlewell.md": 299,
  "Booked_a_routine_appointment_reception_note_says_a_small_personal_matter_not_urgent_Carol_Hutchinson.md": 300,
  "Booked_a_telephone_appointment_to_discuss_blood_test_results_Meera_Patel.md": 301,
  "Booked_for_a_painful_toe_David_Morgan.md": 302,
  "Booked_for_fertility_advice_Priya_Shah.md": 303,
  "Booked_medication_review_Adam_Clarke.md": 304,
  "Booked_review_after_starting_sertraline_for_depression_Jamie_Foster.md": 305,
  "Booked_to_discuss_ongoing_knee_pain_and_treatment_options_Evelyn_Grant.md": 306,
  "Booked_to_discuss_ongoing_period_pain_after_an_ultrasound_Aisha_Hussain.md": 307,
  "Booked_to_discuss_taking_over_her_ADHD_medication_prescriptions_Leah_Kowalski.md": 308,
  "Booked_to_give_blood_results_Lauren_Hobbs.md": 309,
  "Breast_Cancer_Genetics_Josephine_Jones.md": 310,
  "Breastfeeding_&_Thrush_Sophie_Patel.md": 311,
  "Brother_died_from_HCM_Daniel_Okoro.md": 312,
  "CKD_New_Sarah_Nicholson.md": 313,
  "CLL_Peter_Chan.md": 314,
  "COPD_Exacerbation_in_a_Homeless_Patient_John_Doe.md": 315,
  "CPR_Discussion_Jeffrey_Morgan.md": 316,
  "CVD_Risk_Primary_Prevention_Joan_Phillips.md": 317,
  "Can_t_sleep_need_something_to_help_Dominic_Reeve.md": 318,
  "Cannabis_Abuse_Tyler_Matthews.md": 319,
  "Care_Home_Nurse_Acute_Limb_Ischaemia_John_Dunn.md": 320,
  "Carer_Breakdown_Safeguarding_Jane_Smith.md": 321,
  "Carer_Strain_Affecting_Carer_Health_Roger_Smith.md": 322,
  "Carpal_Tunnel_Syndrome_Jenna_Phelps.md": 323,
  "Cauda_Equina_Syndrome_Jessica_Selby.md": 324,
  "Cellulitis_Spider_Bite_Lucy_Harper.md": 325,
  "Chest_Pain_Costochondritis_David_Williams.md": 326,
  "Chest_X_ray_result_Lorraine_Pike.md": 327,
  "Chest_tightness_on_exertion_for_4_weeks_worried_it_might_be_his_heart_Rajesh_Kumar.md": 328,
  "Chickenpox_Pregnancy_Sarah_Williams.md": 329,
  "Child_worse_after_review_Ruby_Bailey.md": 330,
  "Childhood_Vaccine_Refusal_Belief_Mila_Kowalski.md": 331,
  "Childhood_Vaccine_Refusal_Safeguarding_Maisie_Hartley.md": 332,
  "Chronic_Fatigue_Syndrome_(CFS)_Carol_Heath.md": 333,
  "Chronic_Gout_Urate_Lowering_Therapy_Johnathan_Makeley.md": 334,
  "Chronic_Migraine_Leanne_Rhymes.md": 335,
  "Chronic_Obstructive_Pulmonary_Disease_COPD_Alison_Fisher.md": 336,
  "Chronic_Pain_Management_Jenny_Kale.md": 337,
  "Chronic_Prostatitis_Mr._Thomas_\u201CTom\u201D_Lister.md": 338,
  "Coeliac_Disease_Emily_Johnson.md": 339,
  "Cold_Sore_(HSV-1)_Rebecca_Sealey.md": 340,
  "Colorectal_Cancer_Suspected_Jenna_Jenkins.md": 341,
  "Complaint_about_her_late_father_s_care_Dennis_Boyle.md": 342,
  "Concerned_mother_son_becoming_isolated_and_hearing_voices_Adam_Khan.md": 343,
  "Concerns_about_daughter_being_taken_abroad_Mariam_Al_Hashimi.md": 344,
  "Constipation_Cerebral_Palsy_Alice_Mitchell.md": 345,
  "Constipation_Toddler_Freya_Simmons.md": 346,
  "Contraception_Emergency_&_Quick_Start_Fiona_Bruce.md": 347,
  "Contraception_Emergency_(1)_Miranda_Kirk.md": 348,
  "Contraception_Emergency_(2)_Amelia_Rhodes.md": 349,
  "Contraception_GLP-1_Amelia_Khan.md": 350,
  "Contraception_Later_Life_Geraldine_Adams.md": 351,
  "Contraception_Post_Breast_Cancer_Sara_Williams.md": 352,
  "Contraception_Teenager_Contraception_Teenager.md": 353,
  "Contraception_Teenager_Lacey_Clarke.md": 354,
  "Contraception_request_Chloe_Martin.md": 355,
  "Cow_s_Milk_Protein_Allergy_Emily_Johnson.md": 356,
  "Crohn's_Disease_Flare_up_Samantha_Robertson.md": 357,
  "Cystic_Fibrosis_Lucy_Harper.md": 358,
  "DNACPR_Disagreement_John_Calvert.md": 359,
  "DVT_Risk_in_Travellers_Aisha_Morgan.md": 360,
  "Dad_hasn_t_been_himself_since_mum_died_please_check_on_him_Frank_Caldwell.md": 361,
  "Daughter_concerned_about_worsening_hallucinations_and_memory_Mrs_Farida_Ahmed.md": 362,
  "Daughter_noticed_irregular_pulse_palpitations_and_breathlessness_Margaret_Collins.md": 363,
  "De_Quervain's_Tenosynovitis_Sarah_Johnson.md": 364,
  "Debriefing_ANP_Managing_Mistakes_Joanna_Gray.md": 365,
  "Delay_Period_Liver_Disease_Emily_Carter.md": 366,
  "Dementia_Driving_Concern_Margaret_Smith.md": 367,
  "Dementia_Lewy_Body_Glenis_Steed.md": 368,
  "Dementia_Likely_Diagnosis_John_Bishop.md": 369,
  "Dementia_Managing_Aggression_Daphne_Docherty.md": 370,
  "Dementia_Paramedic_Consultation_Delerium_Hilary_Rosebottom.md": 371,
  "Dementia_Potential_Diagnosis_Edward_Phelps.md": 372,
  "Dengue_Fever_Alex_Johnson.md": 373,
  "Dental_Abscess_James_Smith.md": 374,
  "Depression_Antenatal_Sarah_Wills.md": 375,
  "Depression_John_Smith.md": 376,
  "Depression_Lifestyle_Intervention_Janice_Porter.md": 377,
  "Diabetes,_Insulin_and_Ramadan_Nisar_Ahmed.md": 378,
  "Diabetes_advice_before_Ramadan_Halima_Begum.md": 379,
  "Diabetes_review_following_blood_tests_Martin_Ellis.md": 380,
  "Diabulimia_Janine_Shaw.md": 381,
  "Diazepam_Addiction_Simone_Bately.md": 382,
  "Disability_Discrimination_James_Arthur.md": 383,
  "Disagreeing_with_Paramedic_PE_Elena_Morrison.md": 384,
  "Diverticulitis_Beryl_Handerson.md": 385,
  "Domestic_Abuse_Forced_Marriage_Aisha_Khan.md": 386,
  "Domestic_Abuse_Joanna_Lumb.md": 387,
  "Domestic_Abuse_from_a_Minor_Courtney_Green.md": 388,
  "Down's_Syndrome_Behavioural_Change_Amy_Johnson.md": 389,
  "Down\u2019s_Syndrome_Screening_Charlotte_Daws.md": 390,
  "Drug_Use_At_School_Kelly_Rollins.md": 391,
  "Dry_Eyes_Jane_Bloomer.md": 392,
  "Dysuria_frequency_and_urgency_fourth_UTI_in_6_months_Carla_Mendes.md": 393,
  "EOL_Care_End_Stage_COPD_Trevor_Bickerstaff.md": 394,
  "Early_opioid_request_Daniel_Mercer.md": 395,
  "Eczema_In_Children_Lottie_Brady.md": 396,
  "Ehlers-Danlos_Syndrome_Charlotte_Davies.md": 397,
  "Endometriosis_Sarah_Jones.md": 398,
  "Epidermoid_Cyst_Horacio_Santos.md": 399,
  "Epilepsy_medicine_ran_out_Samira_Haddad.md": 400,
  "Episode_of_blood_in_urine_5_days_ago_now_resolved_nearly_didn_t_come_Alan_Bridges.md": 401,
  "Erectile_Dysfunction_Michael_Johnson.md": 402,
  "Erectile_dysfunction_would_like_to_discuss_treatment_Marcus_Whittaker.md": 403,
  "Ethan_booked_an_appointment_to_discuss_his_skin_and_treatment_options_Ethan_Brooks.md": 404,
  "Eustachian_Tube_Dysfunction_Samantha_Jane.md": 405,
  "Faltering_Growth_Coeliac_Mia_Patel.md": 406,
  "Familial_Adenomatous_Polyposis_Robert_Johnson.md": 407,
  "Fatty_Liver_Jack_Porter.md": 408,
  "Febrile_Seizure_Joanna_Smyth.md": 409,
  "Female_Genital_Mutilation_Fatima_Yusuf.md": 410,
  "Fibroids_Priya_Kavanagh.md": 411,
  "Fibromyalgia_Carol_White.md": 412,
  "First_Seizure_Cillian_Murphy.md": 413,
  "Fit_Note_1_Phillip_Harrop.md": 414,
  "Fit_Note_2_James_McVittie.md": 415,
  "Fitness_to_Practise_Colleague_Sarah_Thompson.md": 416,
  "Fluoroquinolones_Suicide_Risk_James_Morgan.md": 417,
  "Follow_up_after_blood_tests_Bethan_Lewis.md": 418,
  "Follow_up_appointment_to_discuss_blood_test_results_Nasima_Begum.md": 419,
  "Follow_up_for_groin_rash_and_concern_about_a_colleague_Daniel_Okafor.md": 420,
  "Fragility_Fracture_Gillian_Grace.md": 421,
  "Fragility_fracture_please_assess_bone_health_and_treat_as_indicated_June_Aldridge.md": 422,
  "Gambling_Disorder_Martin_Hoyland.md": 423,
  "Gender_Dysphoria_Adolescent_James_Schofield.md": 424,
  "Gender_Dysphoria_Bridging_Medication_Joseph_Humvey.md": 425,
  "Gender_Dysphoria_Private_'Shared_Care'_Request_Rebecca_Spinney.md": 426,
  "Generalised_itching_without_visible_rash_chronic_kidney_disease_Hassan_Al_Mansouri.md": 427,
  "Genital_Herpes_Recurrent_Samantha_James.md": 428,
  "Genital_Herpes_Sarah_Martindale.md": 429,
  "Glandular_Fever_Jennifer_Thewell.md": 430,
  "Glaucoma_James_Thompson.md": 431,
  "Globus_Josephine_Riley.md": 432,
  "Gone_downhill_over_the_weekend_Grace_Adeyemi.md": 433,
  "Gout_Robert_Kerring.md": 434,
  "Graves'_Disease_Emily_White.md": 435,
  "Group_B_Strep_in_Pregnancy_Aisha_Khan.md": 436,
  "Growing_Pains_Oliver_Greenway.md": 437,
  "Gynaecomastia_Mark_Jacobs.md": 438,
  "Gynaecomastia_Spironolactone_Gerald_Hickman.md": 439,
  "HFpEF_Samantha_Jacobs.md": 440,
  "HIV_Confidentiality_Patrick_Malone.md": 441,
  "HIV_Teenager_HIV_Teenager.md": 442,
  "HIV_Teenager_Josh_Evans.md": 443,
  "HRT_Bleeding_Jennifer_Alderson.md": 444,
  "HRT_Testosterone_Jennifer_Bowsden.md": 445,
  "Haemochromatosis_Elouise_Brenner.md": 446,
  "Haemophilia_Genetics_Emma_Fowler.md": 447,
  "Haemorrhoids_Jack_Wilson.md": 448,
  "Halitosis_Callum_Goody.md": 449,
  "Hands_going_cold_and_changing_colour_Sarah_Mellor.md": 450,
  "Headaches_getting_worse_worried_and_wants_to_discuss_Fiona_Brennan.md": 451,
  "Health_Anxiety_Brian_Adams.md": 452,
  "Heart_Failure_Deterioration_Margaret_Smith.md": 453,
  "Heart_Failure_Moira_Fisher.md": 454,
  "Heart_failure_review_after_recent_admission_Brenda_Kearsley.md": 455,
  "Heavy_Periods_BMI_35_Erin_Buchanan_.md": 456,
  "Heavy_Periods_Epilepsy_Katie_Gleeson.md": 457,
  "Hepatitis_A_Jason_Young.md": 458,
  "Hepatitis_B_Pregnancy_Amina_Ali.md": 459,
  "Hepatitis_C_Test_Result_Jose_Fernandez.md": 460,
  "Heroin_Abuse_Pregnancy_Sarah_Johnson.md": 461,
  "Hoarding_John_Edwards.md": 462,
  "Human_Bite_Blood_Borne_Infection_Risk_Michael_Turner.md": 463,
  "Huntington's_Disease_David_Turner.md": 464,
  "Husband_calling_wife_had_a_funny_turn_last_night_with_face_droop_and_arm_weakness_Dorothy_Haines.md": 465,
  "Hyperactivity_and_difficulty_concentrating_Lucas_Turner.md": 466,
  "Hypercalcaemia_Borderline_&_Asymptomatic_Simon_Clark.md": 467,
  "Hypercalcaemia_Symptomatic_Joan_Humphries.md": 468,
  "Hyperemesis_Gravidarum_Samantha_Gott.md": 469,
  "Hyperhidrosis_Johnathan_Tiswick.md": 470,
  "Hyperkalaemia_Peter_Walters.md": 471,
  "Hypertension_Homeless_Michael_Thompson.md": 472,
  "Hypertension_New_James_Turner.md": 473,
  "Hypertension_Old_Margaret_Smith.md": 474,
  "Hypertension_in_Pregnancy_Traveller_Community_Vadoma_Gray.md": 475,
  "Hypothyroid_Sarah_Williams.md": 476,
  "Hypothyroid_Treatment_Failure_Jane_Cook.md": 477,
  "Iatrogenic_Fracture_Sophia_Martinez.md": 478,
  "Inappropriate_Patient_Behaviour_Gerald_Houghton.md": 479,
  "Incorrect_Prescribing_Duty_of_Candour_Margaret_Ellis.md": 480,
  "Increased_breathlessness_and_ankle_swelling_Margaret_Davies.md": 481,
  "Indigestion_since_this_morning_wants_something_stronger_Steve_Tanner.md": 482,
  "Infant_Reflux_Sienna_Sykes.md": 483,
  "Infant_Weight_Gain_Mia_Turner.md": 484,
  "Infantile_Colic_Joan_Dempsey.md": 485,
  "Infertility_Karen_Williams.md": 486,
  "Influenza_John_Harrington.md": 487,
  "Insomnia_Arthur_Wilson.md": 488,
  "Insomnia_Child_Emily_Carter.md": 489,
  "Insomnia_and_menopausal_symptoms_Patricia_Pat_Thompson.md": 490,
  "Intermenstrual_Bleeding_Claire_Jefferies.md": 491,
  "Intrusive_thoughts_about_germs_and_compulsive_rituals_Raj_Patel.md": 492,
  "Irritable_Bowel_Syndrome_(IBS)_Jenna_Marcus.md": 493,
  "Ischaemic_Heart_Disease_(Angina)_Robert_Smythe.md": 494,
  "It_says_I_have_chronic_kidney_disease_nobody_ever_told_me_Gerald_Foss.md": 495,
  "Itch_Haematological_Cancer_Sandra_Webb.md": 496,
  "Juvenile_Idopathic_Arthritis_(JIA)_Oliver_McKay.md": 497,
  "Ketamine_Bladder_Callum_Briggs.md": 498,
  "Knee_pain_not_improving_Hannah_Collins.md": 499,
  "LD_Constipation_&_Safeguarding_Megan_Louise_Harrington.md": 500,
  "LD_Dental_&_Diazepam_Sian_Elin_Morgan.md": 501,
  "LD_Reflux_in_a_Non_Verbal_Individual_Amir_Rahman.md": 502,
  "LD_UTI_&_Sexual_Health_Gemma_Tilbury.md": 503,
  "LUTS_Suspected_BPH_Bill_Morris.md": 504,
  "Laryngeal_Cancer_Suspected_Eric_Daniels.md": 505,
  "Latex_Allergy_Janice_Star.md": 506,
  "Left_shoulder_pain_and_stiffness_affecting_work_and_sleep_Anita_Patel.md": 507,
  "Lipid_Management_Secondary_Prevention_Jeremy_Hunt.md": 508,
  "Low_Ferritin,_Poor_Diet_George_Harrison.md": 509,
  "Low_Testosterone_Josh_Stathan.md": 510,
  "Low_back_pain_for_3_weeks_with_intermittent_groin_numbness_Lee_Watkins.md": 511,
  "Low_mood_3_months_postnatal_health_visitor_referral_Aiyana_Rodgers.md": 512,
  "Lung_Cancer_Jenson_Ackerman.md": 513,
  "Lymphadenopathy_Suspected_Cancer_Edith_Bollard.md": 514,
  "MMRV_hesitancy_Matei_Ionescu.md": 515,
  "MND_Bulbar_ALS_Arthur_Thompson.md": 516,
  "MS_Incontinence_Emily_Chapman.md": 517,
  "Mechanical_Back_Pain_Teenager_Brooklyn_James.md": 518,
  "Medication_Overuse_Headache_Sammy_Fielding.md": 519,
  "Medication_request_Mia_Callaghan.md": 520,
  "Meningitis_Contact_Josephine_Raymond.md": 521,
  "Meniscal_Tear_Mark_Adams.md": 522,
  "Menopause_Diagnosis_&_Management_Margaret_Chessington.md": 523,
  "Menopause_HRT_&_Contraception_Estelle_Morton.md": 524,
  "Menopause_HRT_(Older)_Janine_Smith.md": 525,
  "Menorrhagia_Maria_Hernandez.md": 526,
  "Methotrexate_monitoring_bloods_flagged_raised_ALT_Margaret_Ellison.md": 527,
  "Michelle_has_requested_a_same_day_telephone_call_about_her_son_wetting_the_bed_Jayden_Okafor.md": 528,
  "Microscopic_Haematuria_Teen_Jacob_Galloway.md": 529,
  "Migraine_Acute_Leanne_Ainscough.md": 530,
  "Migraine_Social_Stress_Fiona_Schofield.md": 531,
  "Migraine_in_Pregnancy_Jessica_Edmonds.md": 532,
  "Mild_Dyskaryosis,_HPV_Positive_Suzy_Collins.md": 533,
  "Minimal_Intervention_Antenatal_Care_Request_due_to_Religious_Beliefs_Samantha_Jane.md": 534,
  "Molluscum_Contagiosum_Theo_Okonkwo.md": 535,
  "Multiple_Sclerosis_Claire_Gerrard.md": 536,
  "Multiple_Verrucae_Isla_Fairweather.md": 537,
  "Mum_concerned_about_worsening_eczema_photo_sent_via_Accurx_Lily_Chen.md": 538,
  "Myeloma_Candice_Bartholomew.md": 539,
  "NHS_Health_Check_follow_up_elevated_blood_pressure_Mr_Marcus_Edwards.md": 540,
  "Needle_Stick_Injury_Mark_Hewitt.md": 541,
  "Neutropenia_Ethnic_Variation_Adewale_Okafor.md": 542,
  "Newly_discovered_breast_lump_while_on_HRT_Claire_Mitchell.md": 543,
  "Nocturnal_Enuresis_Desmopressin_Amelia_Addis.md": 544,
  "Nocturnal_Enuresis_Isabella_Jacobs.md": 545,
  "Not_sleeping_would_like_something_to_help_Pauline_Struthers.md": 546,
  "Obsessive_Compulsive_Disorder_Ethan_Taylor.md": 547,
  "Obstetric_Cholestasis_Catherine_Okafor.md": 548,
  "Occupational_Asthma_Reece_Whitlock.md": 549,
  "Oligospermia_Daniel_Harris.md": 550,
  "Ongoing_COVID19_Mitch_Campbell.md": 551,
  "Ongoing_abdo_pain_Megan_Hartley.md": 552,
  "Osteoarthritis_Hip_Evelyn_Makin.md": 553,
  "Osteoporosis_New_Jane_McMurty.md": 554,
  "Osteoporosis_Review_Georgina_Hackney_.md": 555,
  "Otitis_Media_with_Effusion_Ruby_Smith.md": 556,
  "Ovarian_Cancer_Genetics_Lucy_Brown.md": 557,
  "PMR_Flare_GCA_Brenda_Callaghan.md": 558,
  "PSA_Request_John_Wainright.md": 559,
  "PUPPP_Jennifer_Amberly.md": 560,
  "Paediatric_Migraine_Jeremy_Roberts.md": 561,
  "Paget_s_Disease_Kyle_Bennetton.md": 562,
  "Pain_in_hip_worried_Alison_Merrick.md": 563,
  "Palliative_Care_Islam_Ahmed_Khan.md": 564,
  "Palliative_Care_Nausea_Mary_Thompson.md": 565,
  "Palliative_Care_Nurse_Request_John_Riley.md": 566,
  "Palpitations_at_night_with_work_stress_and_family_history_of_cardiac_disease_Sophie_Chambers.md": 567,
  "Pancreatic_Cancer_Poor_Diabetic_Control_Jane_Morris.md": 568,
  "Pancreatitis_Acute_Jonathan_Ellis.md": 569,
  "Panic_Attack_Sarah_Ward.md": 570,
  "Panic_attacks_with_breathing_difficulties_and_chest_tightness_Chloe_Park.md": 571,
  "Paramedic_Consultation_Stroke_Derek_Lawson.md": 572,
  "Parkinson_s_Disease_Philip_Mason.md": 573,
  "Parvovirus_B19_Child_Emily_Ellison.md": 574,
  "Parvovirus_B19_Pregnancy_Emily_Johnson.md": 575,
  "Pathological_fracture_Gareth_Emmerson.md": 576,
  "Pelvic_Inflammatory_Disease_Sarah_Lewis.md": 577,
  "Periods_and_recent_blood_test_results_Amina_Rahman.md": 578,
  "Peripheral_Arterial_Disease_Jeremy_Jones.md": 579,
  "Personal_pregnancy_test_Chantelle_Brooks.md": 580,
  "Pharmacist_calling_about_a_prescription_you_signed_Imran_Shah.md": 581,
  "Phobia_Diazepam_Request_John_Carter.md": 582,
  "Picky_Eater_Ellis_Parker.md": 583,
  "Pityriasis_Rosea_James_Clarkson.md": 584,
  "Plantar_Fasciitis_Janice_Roberts.md": 585,
  "Polycystic_Kidney_Disease_Lucia_Fernandez_.md": 586,
  "Polymyalgia_Rheumatica_Susan_Thompson.md": 587,
  "Polyphagia_Margaret_Taylor.md": 588,
  "Poor_weight_gain_mum_worried_after_nurse_review_Leo_Ahmed.md": 589,
  "Possible_Cancer_Referral_Dilemma_Samantha_Barnes.md": 590,
  "Post_A_E_follow_up_anaphylaxis_to_peanuts_mum_Lisa_Morgan_accompanying_Sophie_Morgan.md": 591,
  "Post_Infections_Glomerulonephritis_Jade_Clarke.md": 592,
  "Post_Menopausal_Bleeding_Mair_Winters.md": 593,
  "Post_Myocardial_Infarction_Michael_Arnold.md": 594,
  "Post_Partum_Psychosis_Angela_Joshua.md": 595,
  "Post_Traumatic_Stress_Disorder_George_Sweeney.md": 596,
  "Post_concussion_Syndrome_Domestic_Abuse_Vernon_Jones.md": 597,
  "Postnatal_Depression_Hannah_Cooper.md": 598,
  "Postpartum_Thyroiditis_Emily_Thompson.md": 599,
  "Postpartum_calf_pain_and_breathlessness_Aisha_Khan.md": 600,
  "Postural_Hypotension_and_Dehydration_Margaret_Grey.md": 601,
  "Practice_nurse_asking_to_speak_urgently_and_privately_Siobhan_Kelly.md": 602,
  "Pre-Diabetes_II_Gilbert_Metcalf.md": 603,
  "Pre-Diabetes_I_John_Charles.md": 604,
  "Pre_Eclampsia_Heidi_Patton.md": 605,
  "Pre_pregnancy_advice_Amara_Nwosu.md": 606,
  "Precocious_Puberty_Emily_Grant.md": 607,
  "Premature_Ejaculation_Jacob_Arnold.md": 608,
  "Premature_Ovarian_Failure_Hannah_Green.md": 609,
  "Premenstrual_Dysphoric_Disorder_Raya_Clark.md": 610,
  "Pressure_Sore_Safeguarding_James_Sampson.md": 611,
  "Primary_Hyperaldosteronism_Liam_Carter.md": 612,
  "Prison_release_Piotr_Kowalski.md": 613,
  "Private_matter_Maisie_Turner.md": 614,
  "Prophylactic_Antibiotic_Request_Jenny_Hammersmith.md": 615,
  "Proxy_call_about_anticipatory_medicines_Margaret_Holt.md": 616,
  "Psoriasis_Jason_Parker.md": 617,
  "Psoriatic_Arthritis_Arjun_Kumar.md": 618,
  "Pubertal_Delay_CDGP_James_Phillips.md": 619,
  "Rachel_Carter_has_booked_to_discuss_her_son_Ben_s_bowel_problem_Ben_Carter.md": 620,
  "Rash_and_reduced_oral_intake_phone_consultation_with_mother_Leo_Baxter.md": 621,
  "Raynaud's_Juniper_Aeley_.md": 622,
  "Recurrent_UTI_Age_Related_Margaret_Thompson.md": 623,
  "Recurrent_UTI_Due_to_Sex_Sarah_Walker.md": 624,
  "Recurrent_UTI_Male_Jeremy_Cartwright.md": 625,
  "Recurrent_Viral_Infection_Faye_Gledhill.md": 626,
  "Recurrent_Vulvovaginal_Candidiasis_Sarah_Whitfield.md": 627,
  "Recurrent_falls_at_home_3_in_6_months_most_recent_yesterday_Edna_Whitfield.md": 628,
  "Recurrent_tonsillitis_parent_requesting_tonsillectomy_Lucas_Thompson.md": 629,
  "Red_eye_with_pain_and_photophobia_Sarah_Whitfield.md": 630,
  "Reflux_Iatrogenic_2_Joan_Ellis.md": 631,
  "Reflux_Iatrogenic_Sheila_Smith.md": 632,
  "Renal_Colic_Rhys_Caldwell.md": 633,
  "Repeat_contraceptive_pill_request_cervical_screening_overdue_Donna_Prescott.md": 634,
  "Requested_an_appointment_for_poor_sleep_and_stress_Rebecca_Morgan.md": 635,
  "Requesting_vasectomy_consultation_Daniel_Morris.md": 636,
  "Requesting_weight_loss_injections_GLP_1_Gemma_Royle.md": 637,
  "Restless_Legs_Pregnancy_Emily_Thompson.md": 638,
  "Results_appointment_blood_tests_show_hypothyroidism_Sophie_Bennett.md": 639,
  "Review_of_irregular_periods_and_fertility_related_blood_results_Zara_Mahmood.md": 640,
  "Rheumatoid_Arthritis_Patricia_McLennon.md": 641,
  "Rickets_Vitamin_D_Deficiency_Omar_Al-Hassan.md": 642,
  "Rosacea_David_Palmer.md": 643,
  "Rubella_Contact_Pregnancy_Anna_Smith.md": 644,
  "STI_14_year_old_Penelope_Cruze.md": 645,
  "STI_Prophylaxis_Ryan_Anderson.md": 646,
  "STI_Transgender_Samantha_Jamie_Riley.md": 647,
  "Safeguarding_Alcohol_Excess_Ronda_Jameson.md": 648,
  "Safeguarding_Back_Pain_Jasmine_Smith.md": 649,
  "Safeguarding_Maisie_Grey.md": 650,
  "Sarcoidosis_Michael_Baptiste.md": 651,
  "Scabies_Margaret_Smith.md": 652,
  "Schizophrenia_Relapse_Ama_Okoye.md": 653,
  "Sciatica_Complaint_James_Landis.md": 654,
  "Sciatica_Kevin_McAllister.md": 655,
  "Seeking_CT_Scan_as_Health_Check_Jure_Novak.md": 656,
  "Seeking_Preferential_Treatment_Jeremy_Cartwright.md": 657,
  "Serotonin_Syndrome_Ava_Brown.md": 658,
  "Severe_headache_and_fever_Callum_Reid.md": 659,
  "Sexual_health_question_Ryan_Calder.md": 660,
  "Shingles_Jessica_Torres.md": 661,
  "Shoulder_Impingement_Sarah_Dickinson.md": 662,
  "Sickle_Cell_Crisis_Daniel_Okoro.md": 663,
  "Sickle_cell_pain_Adeola_Okafor.md": 664,
  "Skin_Picking_Tommy_Pickling.md": 665,
  "Sleep_Apnoea_John_Roberts_.md": 666,
  "Sleep_disturbance_with_snoring_and_daytime_drowsiness_David_Turner.md": 667,
  "Smear_Refusal_Aisha_Hussain.md": 668,
  "Smoking_Cessation_Charleen_Dillon.md": 669,
  "Some_cramps_and_spotting_early_pregnancy_wants_advice_Sadia_Rahman.md": 670,
  "Son_calling_to_discuss_mother_s_care_urgently_Mrs_Ruth_Morrison.md": 671,
  "Staff_as_patient,_bullying_at_work_Georgianne_Leary.md": 672,
  "Statin_discussion_after_NHS_health_check_QRISK3_14_Raymond_Okafor.md": 673,
  "Sterile_Pyuria_STI_Naomi_Eduardo.md": 674,
  "Sterile_Pyuria_Schistosomiasis_Naomi_Duarte.md": 675,
  "Still_wetting_the_bed_most_nights_Nicola_Fenton.md": 676,
  "Stop_smoking_help_Colin_Barrow.md": 677,
  "Stress_Fracture_Low_BMI_Jane_Summers.md": 678,
  "Stress_Neil_Gledhill.md": 679,
  "Stress_can_t_sleep_fit_note_review_Jason_Cartwright.md": 680,
  "Struggling_with_sleep_and_stress_wife_concerned_about_alcohol_intake_Steve_Hartley.md": 681,
  "Subclinical_Hyperthyroidism_Maya_Patel.md": 682,
  "Suboptimal_INR_Margaret_Thompson_.md": 683,
  "Sudden_Cardiac_Death_Joseph_Mackevoy.md": 684,
  "Sudden_confusion_Beatrice_Mensah.md": 685,
  "Sudden_hearing_loss_Helen_Brooks.md": 686,
  "Sudden_testicular_pain_Jack_Marshall.md": 687,
  "Suspected_Lung_Ca_DOAC_Robert_\u201CBob\u201D_Hayes.md": 688,
  "Suspected_Miscarriage_Jessica_Chen.md": 689,
  "Suspected_Ovarian_Cancer_Claire_Hibbald.md": 690,
  "Systemic_Sclerosis_(Scleroderma)_Adam_Cooper.md": 691,
  "TB_John_Smith.md": 692,
  "TB_Pott's_Disease_David_Johnson.md": 693,
  "TIA_Jennifer_Goodling.md": 694,
  "TMJ_Disorder_Daniel_Watson.md": 695,
  "Telephone_appointment_for_dizziness_Margaret_Wilson.md": 696,
  "Telephone_appointment_to_discuss_a_swab_result_Sophie_Bennett.md": 697,
  "Telephone_consultation_concerned_about_husband_s_behaviour_Lakshmi_Reddy.md": 698,
  "Tennis_Elbow_Johanna_Nash.md": 699,
  "Termination_of_Pregnancy_Holly_Gaston.md": 700,
  "Testosterone_Replacement_Therapy_Blade_Samson.md": 701,
  "Thickened_Endometrium_Patricia_\u201CTrish\u201D_Bennett.md": 702,
  "Third_Party_Information_Request_Jenny_Snow.md": 703,
  "Thrombocytopenia_John_Smith.md": 704,
  "Thrombocytosis_Lung_Ca_Martin_Rees.md": 705,
  "Thrush_Vulvovaginitis_Emily_Watkin.md": 706,
  "Thrush_in_Pregnancy_Hannah_Lewis.md": 707,
  "Tinea_Pedis_Sarah_Jenkins.md": 708,
  "Tinnitus_Nathaniel_Birkenstock.md": 709,
  "Tired_all_the_time_gone_very_picky_with_food_Freya_Lund.md": 710,
  "Tom_has_requested_a_telephone_call_about_a_mark_on_his_babys_arm_Oliver_Bennett.md": 711,
  "Tonsillectomy_Request_Lilly_Evans.md": 712,
  "Transient_Global_Amnesia_Robert_Jenkins.md": 713,
  "Travel_advice_at_19_weeks_pregnancy_for_safari_in_malaria_area_Ella_Watson.md": 714,
  "Travel_advice_going_to_Africa_Becca_Whitlow.md": 715,
  "Trigeminal_Neuralgia_Margaret_Williams.md": 716,
  "Trouble_sleeping_Ellie_Dawson.md": 717,
  "Type_II_Diabetes_Diet_Dorothy_Bennet.md": 718,
  "Type_II_Diabetes_New_John_Johnson.md": 719,
  "Type_II_Diabetes_Review_Jeremy_Newsome.md": 720,
  "Type_II_Diabetes_Social_Anna_Harding.md": 721,
  "Type_I_Diabetes_DKA_Joss_Stone.md": 722,
  "Ulcerative_Colitis_New_Diagnosis_Flavio_Stoneaker.md": 723,
  "Ulcerative_colitis_flare_with_increased_bowel_frequency_Laura_Bennett.md": 724,
  "Unstable_Angina_David_Thompson.md": 725,
  "Urgent_appointment_requesting_to_speak_to_a_doctor_urgently_Colin_Harper.md": 726,
  "Urgent_same_day_appointment_worsening_breathlessness_over_4_days_Derek_Hargreaves.md": 727,
  "Urinary_Incontinence_Margery_Phillips.md": 728,
  "Vaccine_Consent_Teenager_Casey_Jennings.md": 729,
  "Vasectomy_Peter_Southers.md": 730,
  "Very_worried_about_husband_s_mood_Kirsty_Mahon.md": 731,
  "Vestibular_Neuronitis_ACP_Consultation_Michael_Stallone.md": 732,
  "Viral_Exanthem_Charlie_Smith.md": 733,
  "Viral_Gastroenteritis_Telephone_Assessment_Margaret_Maggie_Thompson.md": 734,
  "Wants_to_change_contraception_keeps_forgetting_the_pill_Nia_Campbell.md": 735,
  "Waterworks_finally_getting_it_seen_to_Sylvia_Trent.md": 736,
  "Waterworks_trouble_and_I_want_that_prostate_blood_test_my_mate_had_Terry_Mullins.md": 737,
  "Weight_Loss_Injections_Harriet_Jameson.md": 738,
  "Wellbeing_Burnout_'Dr'_Mark_Richardson.md": 739,
  "Wet_AMD_Mr._Frederick_Fred_Lawson_.md": 740,
  "Whooping_Cough_Pertussis_Sarah_Mitchell.md": 741,
  "Wife_concerned_about_a_changing_mole_photo_sent_via_Accurx_Graham_Moffat.md": 742,
  "Workplace_harassment_from_a_new_GP_colleague_Priya_Malik.md": 743,
  "Workplace_support_Jamal_Price.md": 744,
  "Worried_about_dad_please_don_t_say_I_rang_Joanne_Barker.md": 745,
  "Worsening_breathing_and_request_for_more_inhalers_Priya_Sharma.md": 746,
  "Would_like_to_discuss_bowel_symptoms_Susan_Whitaker.md": 747,
  "Wrist_Tendinitis_Noura_Benali.md": 748,
  "Zopiclone_withdrawal_after_abrupt_cessation_of_sleep_medication_Leonardo_Alessi.md": 749
};

// studio/usage-cost.mjs
var unitsPerPound = 1e9;
function usageSummary(db3, user, date) {
  const row = db3.prepare(
    `SELECT
    SUM(CASE WHEN day=? THEN units ELSE 0 END) AS today,
    SUM(CASE WHEN day>=? THEN units ELSE 0 END) AS month,
    SUM(units) AS total, MIN(day) AS first
    FROM estimated_charges WHERE user=? AND day<=?`
  ).get(date, date.slice(0, 7) + "-01", user, date);
  const pounds = (units) => (units / unitsPerPound).toFixed(2);
  return {
    day: date,
    first: row.first,
    today: pounds(row.today),
    month: pounds(row.month),
    total: pounds(row.total)
  };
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
var import_node_fs3 = __toESM(require("node:fs"), 1);
var import_node_path3 = __toESM(require("node:path"), 1);
var import_node_crypto3 = __toESM(require("node:crypto"), 1);
var import_node_child_process2 = require("node:child_process");

// studio/operations.mjs
var hour2 = 36e5;
function recordIncident(db3, source, kind, at = Date.now()) {
  try {
    const bucket = Math.floor(at / hour2);
    db3.prepare("INSERT INTO incidents VALUES(?,?,?,1,?) ON CONFLICT(bucket,source,kind) DO UPDATE SET n=n+1,last=excluded.last").run(bucket, source, kind, at);
    db3.prepare("DELETE FROM incidents WHERE bucket<?").run(bucket - 168);
  } catch {
    console.error("Incident counter unavailable");
  }
}
function noteRelease(db3, build2, at = Date.now()) {
  const previous = db3.prepare("SELECT revision FROM releases ORDER BY rowid DESC LIMIT 1").get();
  if (previous?.revision !== build2.revision) db3.prepare("INSERT INTO releases(revision,version,started,built) VALUES(?,?,?,?)").run(build2.revision, build2.version, at, build2.builtAt);
}
function overview(db3, now = Date.now()) {
  const incidents = db3.prepare("SELECT source,kind,SUM(n) n,MAX(last) last FROM incidents WHERE bucket>=? GROUP BY source,kind ORDER BY last DESC").all(Math.floor(now / hour2) - 23);
  return { incidents, releases: db3.prepare("SELECT * FROM releases ORDER BY rowid DESC LIMIT 12").all() };
}

// studio/preflight.mjs
var import_node_fs2 = __toESM(require("node:fs"), 1);
var import_node_path2 = __toESM(require("node:path"), 1);
var import_node_crypto2 = __toESM(require("node:crypto"), 1);
var import_node_http2 = __toESM(require("node:http"), 1);
function diskIdle(root2) {
  const members = import_node_path2.default.join(root2, "members");
  const dirs = [root2];
  if (import_node_fs2.default.existsSync(members)) for (const d of import_node_fs2.default.readdirSync(members, { withFileTypes: true })) {
    if (d.isDirectory()) dirs.push(import_node_path2.default.join(members, d.name));
  }
  for (const dir of dirs) {
    const journal = import_node_path2.default.join(dir, "practice.json"), queue = import_node_path2.default.join(dir, "episodes", "queue.json");
    if (import_node_fs2.default.existsSync(journal) && JSON.parse(import_node_fs2.default.readFileSync(journal, "utf8")).sessions.some((s) => s.stage !== "ended")) return false;
    if (import_node_fs2.default.existsSync(queue) && JSON.parse(import_node_fs2.default.readFileSync(queue, "utf8")).items.some((j) => ["queued", "running"].includes(j.status))) return false;
  }
  return true;
}
async function workerIdle({ child, ready }) {
  await ready;
  const key = import_node_crypto2.default.randomUUID();
  return new Promise((resolve) => {
    function finish(ok) {
      clearTimeout(timer);
      child.off("message", answer);
      resolve(ok);
    }
    function answer(m) {
      if (m?.preflight === key) finish(m.busy === false);
    }
    const timer = setTimeout(() => finish(false), 2e3);
    child.on("message", answer);
    child.send({ preflight: key }, (err) => {
      if (err) finish(false);
    });
  });
}
function releaseGuard(root2, workers2) {
  let active = 0, epoch = 0, until = 0;
  return {
    block(req, res) {
      if (req.method !== "POST") return false;
      if (Date.now() < until) return true;
      epoch++;
      active++;
      res.once("close", () => active--);
      return false;
    },
    locked: () => Date.now() < until,
    async acquire(hold) {
      const before = epoch;
      if (active || Date.now() < until || !diskIdle(root2)) return false;
      if (!(await Promise.all([...workers2.values()].map(workerIdle))).every(Boolean)) return false;
      if (before !== epoch || active || Date.now() < until || !diskIdle(root2)) return false;
      if (hold) until = Date.now() + 3e4;
      return true;
    }
  };
}
function startGuard(guard2) {
  const socket = "/tmp/sca-release.sock";
  if (import_node_fs2.default.existsSync(socket) && import_node_fs2.default.lstatSync(socket).isSocket()) import_node_fs2.default.unlinkSync(socket);
  const server2 = import_node_http2.default.createServer(async (req, res) => {
    try {
      const ready = await guard2.acquire(req.method === "POST");
      res.writeHead(ready ? 200 : 409).end(ready ? "Idle" : "Busy");
    } catch {
      res.writeHead(503).end("Unable to confirm idle");
    }
  });
  server2.on("error", () => console.error("Deployment guard unavailable"));
  server2.listen(socket, () => import_node_fs2.default.chmodSync(socket, 384));
}

// studio/gateway.mjs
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
var build = JSON.parse(import_node_fs3.default.readFileSync(import_node_path3.default.join(__dirname, "build-info.json")));
noteRelease(db2, build);
var guard = releaseGuard(root, workers);
if (process.platform === "linux" && root === "/data") startGuard(guard);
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
  const child = (0, import_node_child_process2.fork)(import_node_path3.default.join(__dirname, "server.cjs"), [], { env, stdio: ["ignore", "inherit", "inherit", "ipc"] });
  const ready = new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      child.kill();
      reject(Error("Startup timeout"));
    }, 3e4);
    child.once("message", ({ port }) => {
      clearTimeout(timer);
      resolve(port);
    });
    child.once("exit", (code, signal) => {
      if (code || signal === "SIGKILL") recordIncident(db2, "Account worker", "Unexpected exit");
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
    const { effective, paused } = memberAI(user.id);
    info.ai = { effective, paused, allowPlatinum: aiDefaults().allowPlatinum !== false };
    info.wallet = walletSummary(db2, user.id);
    return details;
  }
  details.ai = aiDefaults();
  details.operations = { ...overview(db2), workers: workers.size };
  details.clinical = reviewLog().filter((r) => station_numbers_default[r.file]).map((r) => ({ ...r, number: station_numbers_default[r.file] }));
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
    const journal = import_node_path3.default.join(accountDir(person.id), "practice.json");
    try {
      const stat = import_node_fs3.default.statSync(journal, { throwIfNoEntry: false, bigint: true });
      if (stat) {
        const version = [stat.ino, stat.mtimeNs, stat.ctimeNs, stat.size].join(":");
        const cached = journalCounts.get(person.id);
        if (cached?.version === version) {
          completed = cached.completed;
          caps = cached.caps;
        } else {
          const data = JSON.parse(import_node_fs3.default.readFileSync(journal, "utf8"));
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
      wallet: person.id === "owner" ? null : walletSummary(db2, person.id),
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
    throttle(action + ":" + import_node_crypto3.default.createHash("sha256").update(bucket).digest("hex"), 10, 6e5);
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
    const source = import_node_path3.default.join(accountDir(user.id), "custom-cases", file);
    requireValid(import_node_fs3.default.existsSync(source), "Save a private case before submitting it.");
    const content = import_node_fs3.default.readFileSync(source, "utf8");
    db2.prepare("INSERT INTO submissions VALUES(?,?,?,?,'pending') ON CONFLICT(author,filename) DO UPDATE SET content=excluded.content,status='pending'").run(import_node_crypto3.default.randomUUID(), user.id, file, content);
    return { submitted: true };
  }
  requireOwner(user);
  if (action === "aiDefaults") {
    setDefaults(body.config);
    return { saved: true };
  }
  if (action === "credit") {
    const wallet = addCredit(body.id, body.pence, { kind: body.kind || "topup", note: body.note || "", actor: user.username });
    return { saved: true, wallet };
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
      const { id, daily, plan, disabled, quality } = body;
      if (quality !== void 0) {
        requireValid(["default", "standard", "enhanced"].includes(quality), "Check quality setting.");
      }
      requireValid(typeof id === "string" && id !== "owner" && ["free", "premium"].includes(plan) && typeof disabled === "boolean" && (daily === null || Number.isInteger(daily) && daily >= 0 && daily <= 1e4), "Check the account and daily request limit.");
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
        if (body.quality !== void 0) db2.prepare("INSERT OR REPLACE INTO member_ai(user,quality,monthlyPence) VALUES(?,?,NULL)").run(id, body.quality);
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
      import_node_fs3.default.mkdirSync(dir, { recursive: true });
      const file = import_node_path3.default.join(dir, "shared_" + row.id + ".md");
      import_node_fs3.default.writeFileSync(file + ".tmp", row.content);
      import_node_fs3.default.renameSync(file + ".tmp", file);
      for (const { child } of workers.values()) if (child.connected) child.send({ reloadCases: true });
    }
    db2.prepare("UPDATE submissions SET status=? WHERE id=?").run(body.decision, row.id);
    return { saved: true };
  }
  requireValid(false, "Unknown account operation.");
}
function page(res, filename, type) {
  res.writeHead(200, { "Content-Type": type + "; charset=utf-8" });
  let content = import_node_fs3.default.readFileSync(import_node_path3.default.join(__dirname, filename));
  if (filename === "account.html") {
    const v = encodeURIComponent(build.revision || "dev");
    let html = content.toString("utf8");
    html = html.replace('href="/studio.css"', `href="/studio.css?v=${v}"`).replace('href="/account.css"', `href="/account.css?v=${v}"`).replace('src="/account.js"', `src="/account.js?v=${v}"`).replace('src="/pwa.js"', `src="/pwa.js?v=${v}"`);
    content = Buffer.from(html, "utf8");
  }
  res.end(content);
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
  if (guard.block(req, res)) return result(res, { error: "Studio is updating. Please retry in a few seconds." }, 503);
  const user = session(req);
  if (url.pathname === "/account/api") {
    if (!user && !db2.prepare("SELECT 1 FROM users WHERE id='owner'").get()) initialiseOwner();
    if (req.method === "GET") return result(res, user ? dashboard(user) : { mail: mailEnabled() });
    if (req.method !== "POST" || !req.headers["content-type"]?.startsWith("application/json")) return result(res, {}, 415);
    return result(res, await accountAction(req, res, user));
  }
  if (publicAssets.has(url.pathname)) {
    const content = import_node_fs3.default.readFileSync(import_node_path3.default.join(__dirname, url.pathname.slice(1)));
    const tag = '"' + import_node_crypto3.default.createHash("sha256").update(content).digest("hex") + '"';
    res.setHeader("Cache-Control", "private, no-cache");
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
  const outgoing = import_node_http3.default.request(proxyOptions(req, port), (incoming) => {
    const headers = { ...incoming.headers, "cache-control": "private, no-store" };
    if (incoming.headers.etag && /\.(js|css)$/.test(url.pathname)) headers["cache-control"] = "private, no-cache";
    if (incoming.headers["content-type"]?.startsWith("text/html")) headers["content-security-policy"] = "default-src 'self'; connect-src 'self' https://api.openai.com wss: ws:; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; media-src 'self' data: blob:; object-src 'none'; base-uri 'none'; frame-ancestors 'none'";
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
var server = import_node_http3.default.createServer((req, res) => route(req, res).catch((error) => fail(res, error)));
server.on("upgrade", async (req, socket, head) => {
  if (guard.locked()) return socket.destroy();
  socket.on("error", () => socket.destroy());
  try {
    const user = session(req);
    const url = new URL(req.url, origin);
    if (!user || url.origin !== origin.origin || req.headers.origin !== origin.origin || url.pathname !== "/ws/gemini-live" || url.searchParams.get("account") !== user.id || !req.headers["sec-websocket-key"]) return socket.destroy();
    const port = await workerFor(user.id);
    if (session(req)?.digest !== user.digest) return socket.destroy();
    track(socket, user);
    const outgoing = import_node_http3.default.request(proxyOptions(req, port, true));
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
  const queueFile = import_node_path3.default.join(accountDir(id), "episodes", "queue.json");
  if (!import_node_fs3.default.existsSync(queueFile)) continue;
  try {
    const queue = JSON.parse(import_node_fs3.default.readFileSync(queueFile, "utf8"));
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
