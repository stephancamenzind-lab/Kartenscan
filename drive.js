/* Kartenscan – automatische Sicherung in Google Drive (Google Identity Services + Drive API v3, Scope drive.file) */
(() => {
"use strict";
const $ = s => document.querySelector(s);
const SCOPE = "https://www.googleapis.com/auth/drive.file";
const FILE_NAME = "Kartenscan_Sicherung.json", FOLDER_NAME = "Kartenscan";
const LS = {
  get(k) { try { return localStorage.getItem(k); } catch (e) { return null; } },
  set(k, v) { try { v == null ? localStorage.removeItem(k) : localStorage.setItem(k, v); } catch (e) {} },
};
let lastMerge = null, replaceNext = false, token = null, tokenExp = 0, tokenClient = null, gisP = null, pending = false, timer = null, busy = false, waiters = [];

const clientId = () => (window.KS_GOOGLE_CLIENT_ID || LS.get("ks-gClient") || "").trim();
const connected = () => LS.get("ks-gOn") === "1" && !!clientId();
const st = (m, k) => KS.setStatus("#driveStatus", m, k);

function loadGis() {
  if (gisP) return gisP;
  gisP = new Promise((res, rej) => {
    const s = document.createElement("script"); s.src = "https://accounts.google.com/gsi/client"; s.async = true;
    s.onload = res; s.onerror = () => { gisP = null; rej(new Error("gis")); }; document.head.appendChild(s);
  });
  return gisP;
}
function initClient() {
  if (tokenClient || !window.google || !google.accounts) return tokenClient;
  tokenClient = google.accounts.oauth2.initTokenClient({
    client_id: clientId(), scope: SCOPE,
    callback: r => {
      if (r && r.access_token) {
        token = r.access_token; tokenExp = Date.now() + ((+r.expires_in || 3600) - 120) * 1000;
        LS.set("ks-gOn", "1"); render();
        const w = waiters; waiters = []; w.forEach(f => f(true));
        if (pending) schedule(500);
      } else { const w = waiters; waiters = []; w.forEach(f => f(false)); }
    },
    error_callback: e => {
      const w = waiters; waiters = []; w.forEach(f => f(false));
      if (e && e.type === "popup_failed_to_open") st("Das Anmeldefenster wurde blockiert. Tippe auf «Jetzt sichern».", "warn");
      else if (e && e.type === "popup_closed") st("Anmeldung abgebrochen.", "warn");
    },
  });
  return tokenClient;
}
const valid = () => token && Date.now() < tokenExp;
// Muss direkt aus einem Klick aufgerufen werden (Popup)
function ensureToken(interactive) {
  if (!connected() && !interactive) return Promise.resolve(false);
  if (valid()) return Promise.resolve(true);
  if (!tokenClient) { loadGis().then(initClient).catch(() => {}); return Promise.resolve(false); }
  return new Promise(res => { waiters.push(res); tokenClient.requestAccessToken({ prompt: interactive && !connected() ? "consent" : "" }); });
}

async function api(path, opts = {}) {
  const r = await fetch("https://www.googleapis.com" + path, { ...opts, headers: { Authorization: "Bearer " + token, ...(opts.headers || {}) } });
  if (r.status === 401) { token = null; throw Object.assign(new Error("auth"), { code: 401 }); }
  if (!r.ok) throw Object.assign(new Error("http " + r.status), { code: r.status });
  return r.status === 204 ? null : r.json();
}
async function findId(name, mime, parent) {
  const q = "name='" + name + "' and trashed=false" + (mime ? " and mimeType='" + mime + "'" : "") + (parent ? " and '" + parent + "' in parents" : "");
  const r = await api("/drive/v3/files?spaces=drive&fields=files(id,modifiedTime)&orderBy=modifiedTime desc&q=" + encodeURIComponent(q));
  return r.files && r.files[0] ? r.files[0].id : null;
}
async function folderId() {
  let id = LS.get("ks-gFolder");
  if (id) { try { const f = await api("/drive/v3/files/" + id + "?fields=id,trashed"); if (!f.trashed) return id; } catch (e) { if (e.code === 401) throw e; } }
  id = await findId(FOLDER_NAME, "application/vnd.google-apps.folder");
  if (!id) id = (await api("/drive/v3/files?fields=id", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ name: FOLDER_NAME, mimeType: "application/vnd.google-apps.folder" }) })).id;
  LS.set("ks-gFolder", id); return id;
}
async function download(id) {
  const r = await fetch("https://www.googleapis.com/drive/v3/files/" + id + "?alt=media", { headers: { Authorization: "Bearer " + token } });
  if (r.status === 401) { token = null; throw Object.assign(new Error("auth"), { code: 401 }); }
  if (!r.ok) throw Object.assign(new Error("http " + r.status), { code: r.status });
  return r.json();
}
// replace = true: Drive wird mit dem Stand dieses Geräts ersetzt; Karten, die hier fehlen, gelten überall als gelöscht
async function upload(replace) {
  const folder = await folderId();
  let id = LS.get("ks-gFile");
  if (id) { try { const f = await api("/drive/v3/files/" + id + "?fields=id,trashed"); if (f.trashed) id = null; } catch (e) { if (e.code === 401) throw e; id = null; } }
  if (!id) id = await findId(FILE_NAME, null, folder);
  let extra = null;
  if (id) {
    let remote = null;
    try { remote = await download(id); } catch (e) { if (e.code === 401) throw e; }
    if (remote && remote.app === "kartenscan") {
      if (replace) {
        const here = new Set(KS.ids()), now = Date.now(); extra = {};
        (remote.cards || []).forEach(c => { if (c.id && !here.has(c.id)) extra[c.id] = now; });
      } else {
        lastMerge = await KS.restoreBackup(remote); // erst zusammenführen (auch Löschungen von anderen Geräten)
      }
    }
  }
  const data = JSON.stringify(await KS.buildBackup(extra));
  const boundary = "ks" + Math.random().toString(36).slice(2);
  const meta = id ? {} : { name: FILE_NAME, parents: [folder], mimeType: "application/json" };
  const body = "--" + boundary + "\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n" + JSON.stringify(meta) + "\r\n--" + boundary + "\r\nContent-Type: application/json\r\n\r\n" + data + "\r\n--" + boundary + "--";
  const r = await api("/upload/drive/v3/files" + (id ? "/" + id : "") + "?uploadType=multipart&fields=id", { method: id ? "PATCH" : "POST", headers: { "Content-Type": "multipart/related; boundary=" + boundary }, body });
  LS.set("ks-gFile", r.id); LS.set("ks-gLast", String(Date.now()));
  await account();
}
// Welches Google-Konto? (about.get braucht keinen zusätzlichen Scope)
async function account() {
  try { const a = await api("/drive/v3/about?fields=user(emailAddress,displayName)"); if (a && a.user) LS.set("ks-gUser", a.user.emailAddress || a.user.displayName || ""); } catch (e) { if (e.code === 401) throw e; }
}
async function run() {
  if (busy) { schedule(2000); return; }
  if (!connected()) return;
  if (!valid()) { pending = true; render(); return; }
  busy = true; st("Sichere in Google Drive …");
  const rep = replaceNext; replaceNext = false; lastMerge = null;
  try {
    await upload(rep); pending = false; LS.set("ks-gPending", null);
    const m = lastMerge, extra = m && (m.n || m.gone) ? " Von anderen Geräten übernommen: " + m.n + " neu oder geändert, " + m.gone + " gelöscht." : "";
    st((rep ? "Google Drive hat jetzt den Stand dieses Geräts (" : "In Google Drive gesichert (") + KS.count() + " Karten)." + extra, "ok");
  }
  catch (e) { pending = true; LS.set("ks-gPending", "1"); st(e.code === 401 ? "Anmeldung abgelaufen. Tippe auf «Jetzt sichern»." : "Sicherung fehlgeschlagen (" + (e.code || "offline") + "). Ich versuche es beim nächsten Speichern wieder.", "warn"); }
  finally { busy = false; render(); }
}
function schedule(ms) { clearTimeout(timer); timer = setTimeout(run, ms); }
function changed() { if (!connected()) return; pending = true; LS.set("ks-gPending", "1"); schedule(1500); }

function render() {
  const on = connected(), last = +LS.get("ks-gLast") || 0;
  $("#driveSetup").hidden = !!window.KS_GOOGLE_CLIENT_ID || on;
  $("#driveClient").value = LS.get("ks-gClient") || "";
  $("#driveConnect").hidden = on; $("#driveNow").hidden = $("#driveRestore").hidden = $("#driveOff").hidden = $("#driveReplace").hidden = !on;
  const user = LS.get("ks-gUser"), folder = LS.get("ks-gFolder");
  $("#driveOpen").hidden = !(on && folder);
  if (folder) $("#driveOpen").href = "https://drive.google.com/drive/folders/" + encodeURIComponent(folder);
  $("#driveInfo").textContent = on
    ? "Automatische Sicherung ist an (Ordner «Kartenscan» in «Meine Ablage»" + (user ? " von " + user : "") + ")." + (last ? " Zuletzt: " + KS.fmtDate.format(new Date(last)) + " " + new Date(last).toLocaleTimeString("de-CH", { hour: "2-digit", minute: "2-digit" }) + "." : "") + (pending || LS.get("ks-gPending") ? " Änderungen warten auf die Sicherung." : "")
    : "Automatische Sicherung nach jedem Speichern in deinen Google Drive (Ordner «Kartenscan»).";
}

$("#driveConnect").addEventListener("click", async () => {
  const v = ($("#driveClient").value || "").trim();
  if (!window.KS_GOOGLE_CLIENT_ID) {
    if (!/\.apps\.googleusercontent\.com$/.test(v)) { st("Bitte zuerst die Client-ID einfügen (endet auf .apps.googleusercontent.com).", "warn"); return; }
    LS.set("ks-gClient", v); tokenClient = null;
  }
  try { await loadGis(); } catch (e) { st("Google-Anmeldung konnte nicht geladen werden. Bist du online?", "err"); return; }
  initClient();
  waiters.push(ok => { if (ok) { st("Verbunden. Erste Sicherung läuft …"); pending = true; run(); } });
  tokenClient.requestAccessToken({ prompt: "consent" });
});
$("#driveNow").addEventListener("click", async () => {
  if (!tokenClient) { try { await loadGis(); initClient(); } catch (e) { st("Google-Anmeldung konnte nicht geladen werden.", "err"); return; } }
  pending = true;
  if (valid()) run(); else { waiters.push(ok => ok && run()); tokenClient.requestAccessToken({ prompt: "" }); }
});
$("#driveRestore").addEventListener("click", async () => {
  const go = async () => {
    try {
      st("Lade aus Google Drive …");
      const folder = await folderId();
      const id = LS.get("ks-gFile") || await findId(FILE_NAME, null, folder);
      if (!id) { st("In Drive gibt es noch keine Sicherung.", "warn"); return; }
      const m = await KS.restoreBackup(await download(id));
      await account(); render();
      st("Aus Google Drive übernommen: " + m.n + " Karten neu oder geändert" + (m.gone ? ", " + m.gone + " gelöscht" : "") + ". Jetzt " + KS.count() + " Karten.", "ok");
    } catch (e) { st("Laden aus Drive hat nicht geklappt.", "err"); }
  };
  if (!tokenClient) { try { await loadGis(); initClient(); } catch (e) { return; } }
  if (valid()) go(); else { waiters.push(ok => ok && go()); tokenClient.requestAccessToken({ prompt: "" }); }
});
$("#driveReplace").addEventListener("click", () => { $("#driveReplaceAsk").hidden = false; });
$("#driveReplaceNo").addEventListener("click", () => { $("#driveReplaceAsk").hidden = true; });
$("#driveReplaceYes").addEventListener("click", async () => {
  $("#driveReplaceAsk").hidden = true;
  if (!tokenClient) { try { await loadGis(); initClient(); } catch (e) { st("Google-Anmeldung konnte nicht geladen werden.", "err"); return; } }
  pending = true; replaceNext = true;
  if (valid()) run(); else { waiters.push(ok => ok && run()); tokenClient.requestAccessToken({ prompt: "" }); }
});
$("#driveOff").addEventListener("click", () => {
  if (token && window.google) try { google.accounts.oauth2.revoke(token, () => {}); } catch (e) {}
  token = null; LS.set("ks-gOn", null); LS.set("ks-gUser", null); LS.set("ks-gFolder", null); LS.set("ks-gFile", null); render(); st("Google Drive getrennt. Die Sicherung in Drive bleibt bestehen.");
});

window.KSDrive = { changed, ensureToken: () => { if (connected()) ensureToken(false); } };
render();
if (connected()) { loadGis().then(initClient).catch(() => {}); if (LS.get("ks-gPending")) pending = true; render(); }
})();
