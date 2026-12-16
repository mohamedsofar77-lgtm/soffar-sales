#!/usr/bin/env node
/* صفار جروب · برنامج ربط أجهزة البصمة (Hikvision) بالبرنامج
   - بيشتغل على كمبيوتر جوه شبكة المصنع.
   - بيسحب البصمات من الأجهزة بنظام ISAPI (Digest) ويرفعها لقاعدة البيانات بمفتاح ربط مخصوص.
   - باسورد الأجهزة بيفضل في ملف config.json على الكمبيوتر ده بس، ومفيش أي حاجة بتتفتح على النت.
   التشغيل: node soffar-att-agent.js            (يفضل شغال ويسحب كل دقيقة)
            node soffar-att-agent.js --once     (مرة واحدة وبس، للتجربة)
            node soffar-att-agent.js --test     (يجرب الاتصال بالأجهزة والبرنامج من غير ما يرفع) */
"use strict";
const fs = require("fs"), path = require("path"), crypto = require("crypto"), http = require("http"), https = require("https");
const DIR = __dirname, CFG = path.join(DIR, "config.json"), LOG = path.join(DIR, "agent.log");
const SUPA = "https://jttsvackcwgidkxakwsg.supabase.co", PUB = "sb_publishable_vdtYmvNULPMtkHXK-ztYpg_7Bk4P36h";
const args = process.argv.slice(2), ONCE = args.includes("--once"), TEST = args.includes("--test");

function log(...a){ const l = `[${new Date().toISOString()}] ` + a.join(" "); console.log(l); try{ fs.appendFileSync(LOG, l + "\n"); const st = fs.statSync(LOG); if(st.size > 5e6) fs.renameSync(LOG, LOG + ".old"); }catch(e){} }
function loadCfg(){
  if(!fs.existsSync(CFG)){ console.error("مفيش config.json. انسخ config.example.json باسم config.json واملاه."); process.exit(2); }
  const c = JSON.parse(fs.readFileSync(CFG, "utf8").replace(/^\uFEFF/, ""));
  if(!c.agent_key || !/^att_[0-9a-f]{56}$/.test(c.agent_key)) throw new Error("agent_key ناقص أو غلط في config.json");
  if(!Array.isArray(c.devices) || !c.devices.length) throw new Error("مفيش أجهزة في config.json");
  c.devices.forEach(d => { if(!/^[A-Za-z0-9_.-]{1,40}$/.test(d.id||"")) throw new Error("id الجهاز لازم حروف إنجليزي وأرقام: " + d.id); });
  c.interval_sec = Math.max(30, +c.interval_sec || 60); c.backfill_days = Math.min(60, +c.backfill_days || 3);
  return c;
}
const md5 = s => crypto.createHash("md5").update(s).digest("hex");

/* طلب HTTP للجهاز مع Digest auth (والأجهزة القديمة Basic) */
function rawReq(dev, method, p, body, auth){
  return new Promise((ok, bad) => {
    const lib = dev.https ? https : http;
    const headers = { "Content-Type": "application/json" }; if(body) headers["Content-Length"] = Buffer.byteLength(body); if(auth) headers.Authorization = auth;
    const r = lib.request({ host: dev.ip, port: dev.port || (dev.https ? 443 : 80), path: p, method, headers, timeout: 15000, rejectUnauthorized: false }, res => {
      let d = ""; res.setEncoding("utf8"); res.on("data", c => d += c); res.on("end", () => ok({ status: res.statusCode, headers: res.headers, body: d })); });
    r.on("timeout", () => r.destroy(new Error("الجهاز مش بيرد (timeout)"))); r.on("error", bad); if(body) r.write(body); r.end(); });
}
const nonces = new Map();
async function devReq(dev, method, p, obj){
  const body = obj ? JSON.stringify(obj) : null;
  const make = ch => { const kv = {}; ch.replace(/(\w+)="?([^",]*)"?/g, (_, k, v) => kv[k] = v);
    if(/^Basic/i.test(ch)) return "Basic " + Buffer.from(dev.user + ":" + dev.pass).toString("base64");
    const st = nonces.get(dev.id) || { nc: 0 }; st.nc++; nonces.set(dev.id, st);
    const nc = st.nc.toString(16).padStart(8, "0"), cn = crypto.randomBytes(8).toString("hex"), qop = (kv.qop || "").split(",")[0].trim();
    const ha1 = md5(`${dev.user}:${kv.realm}:${dev.pass}`), ha2 = md5(`${method}:${p}`);
    const resp = qop ? md5(`${ha1}:${kv.nonce}:${nc}:${cn}:${qop}:${ha2}`) : md5(`${ha1}:${kv.nonce}:${ha2}`);
    return `Digest username="${dev.user}", realm="${kv.realm}", nonce="${kv.nonce}", uri="${p}", algorithm=MD5, response="${resp}"` + (kv.opaque ? `, opaque="${kv.opaque}"` : "") + (qop ? `, qop=${qop}, nc=${nc}, cnonce="${cn}"` : ""); };
  let r = await rawReq(dev, method, p, body, dev._auth ? make(dev._auth) : null);
  if(r.status === 401 && r.headers["www-authenticate"]){ dev._auth = [].concat(r.headers["www-authenticate"])[0]; nonces.set(dev.id, { nc: 0 }); r = await rawReq(dev, method, p, body, make(dev._auth)); }
  if(r.status === 401) throw new Error("اسم المستخدم أو الباسورد بتاع الجهاز غلط");
  let j = null; try{ j = JSON.parse(r.body); }catch(e){}
  if(r.status >= 400) throw new Error(`الجهاز رد ${r.status}: ${(j && (j.subStatusCode || j.statusString)) || r.body.slice(0, 120)}`);
  return j;
}
const pad = n => String(n).padStart(2, "0");
function devTime(d, tz){ const t = new Date(d.getTime() + tz * 60000); const s = tz >= 0 ? "+" : "-", a = Math.abs(tz);
  return `${t.getUTCFullYear()}-${pad(t.getUTCMonth()+1)}-${pad(t.getUTCDate())}T${pad(t.getUTCHours())}:${pad(t.getUTCMinutes())}:${pad(t.getUTCSeconds())}${s}${pad(Math.floor(a/60))}:${pad(a%60)}`; }

/* سحب كل الأحداث اللي فيها رقم موظف من وقت معين */
async function pullEvents(dev, from, to, tz){
  const out = []; const sid = crypto.randomBytes(6).toString("hex"); let pos = 0, conds = dev._cond ? [dev._cond] : [{ major: 0, minor: 0 }, { major: 5, minor: 0 }, { major: 5, minor: 75 }];
  for(let guard = 0; guard < 400; guard++){
    let j = null, err = null;
    for(const c of conds){
      try{ j = await devReq(dev, "POST", "/ISAPI/AccessControl/AcsEvent?format=json", { AcsEventCond: { searchID: sid, searchResultPosition: pos, maxResults: 30, major: c.major, minor: c.minor, startTime: devTime(from, tz), endTime: devTime(to, tz) } }); dev._cond = c; conds = [c]; break; }
      catch(e){ err = e; }
    }
    if(!j) throw err;
    const A = j.AcsEvent || {}, L = A.InfoList || [];
    for(const e of L){ const emp = e.employeeNoString || (e.employeeNo != null ? String(e.employeeNo) : ""); if(!emp || !e.time) continue;
      out.push({ emp: emp.trim(), ts: new Date(e.time).toISOString(), method: e.currentVerifyMode || (e.minor === 75 ? "face" : String(e.minor || "")), serial: e.serialNo ?? null }); }
    pos += L.length;
    if(A.responseStatusStrg !== "MORE" || !L.length) break;
  }
  return out;
}
function netErr(e){ const c = e && (e.cause || e); const code = (c && (c.code || c.errno)) || ""; const m = (c && c.message) || (e && e.message) || String(e);
  if(/CERT|certificate|issuer/i.test(code + m)) return `مشكلة شهادة أمان (${code || m}). غالبًا برنامج حماية أو فايروال بيفحص الإنترنت. شغّل بـ --use-system-ca`;
  if(/ENOTFOUND|EAI_AGAIN/.test(code)) return `الكمبيوتر مش لاقي عنوان السيرفر (${code}). اتأكد من الإنترنت أو DNS`;
  if(/TIMEOUT|ETIMEDOUT/.test(code)) return `الاتصال بالسيرفر خد وقت طويل (${code}). غالبًا فايروال بيمنع node.exe`;
  return `${m}${code ? " (" + code + ")" : ""}`; }
async function api(fn, body, sim){
  let last;
  for(let i = 0; i < 3; i++){
    try{ return await api1(fn, body, sim); }
    catch(e){ last = e; if(e.http) throw e; await new Promise(r => setTimeout(r, 3000)); }
  }
  throw new Error("مش قادر أوصل لبرنامج صفار: " + netErr(last));
}
async function api1(fn, body, sim){
  const r = await fetch(`${SUPA}/rest/v1/rpc/${sim ? "fxs_" : "fx_"}${fn}`, { method: "POST", headers: { apikey: PUB, Authorization: "Bearer " + PUB, "Content-Type": "application/json" }, body: JSON.stringify(body) });
  const t = await r.text(); let j = null; try{ j = JSON.parse(t); }catch(e){}
  if(!r.ok) throw Object.assign(new Error((j && j.message) === "AGENT_KEY" ? "مفتاح الربط غلط أو اتلغى. اعمل مفتاح جديد من تطبيق صفار" : `البرنامج رد ${r.status}: ${t.slice(0, 150)}`), { http: true });
  return j;
}
async function cycle(c){
  let st = { devices: [] };
  try{ st = await api("att_state", { p_key: c.agent_key }, c.sim); if(TEST) log("✓ الاتصال ببرنامج صفار شغال، ومفتاح الربط سليم"); }
  catch(e){ if(!TEST) throw e; log("✗ " + e.message); }
  const last = new Map((st.devices || []).map(d => [d.id, d.last_ts && new Date(d.last_ts)]));
  const now = new Date();
  for(const dev of c.devices){
    let rows = [], err = null;
    const from = new Date(Math.max((last.get(dev.id) || new Date(now - c.backfill_days * 864e5)).getTime() - 15 * 60000, now - 60 * 864e5));
    try{ rows = await pullEvents(dev, from, new Date(now.getTime() + 5 * 60000), dev.tz_offset_min ?? 120); }
    catch(e){ err = e.code ? netErr(e) : e.message; log(`✗ ${dev.id} (${dev.ip}): ${err}`); }
    if(TEST){ if(!err) log(`✓ ${dev.id}: لقيت ${rows.length} بصمة من ${from.toISOString()}${rows[0] ? " · مثال: " + JSON.stringify(rows[0]) : ""}`); continue; }
    let ins = 0;
    for(let i = 0; i < rows.length || (i === 0 && !rows.length); i += 500){
      const r = await api("att_push", { p_key: c.agent_key, p_device: dev.id, p_dir: dev.dir || "both", p_rows: rows.slice(i, i + 500), p_err: err }, c.sim); ins += r.inserted || 0;
      if(!rows.length) break; }
    if(rows.length || err) log(`${dev.id}: سحبت ${rows.length} · جديد ${ins}${err ? " · مشكلة: " + err : ""}`);
  }
}
(async () => {
  let c; try{ c = loadCfg(); }catch(e){ console.error("✗", e.message); process.exit(2); }
  log(`بدأ التشغيل · ${c.devices.length} جهاز · ${c.sim ? "المحاكاة" : "النسخة الأصلية"} · كل ${c.interval_sec} ثانية`);
  const run = async () => { try{ await cycle(c); }catch(e){ log("✗", e.message); } };
  await run(); if(ONCE || TEST) return;
  setInterval(run, c.interval_sec * 1000);
})();
