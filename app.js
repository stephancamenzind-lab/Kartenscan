/* Kartenscan – App-Logik: Kamera, Texterkennung, Kartei (IndexedDB), Export */
(() => {
"use strict";
const $ = s => document.querySelector(s);
const FIELDS = ["vorname","nachname","firma","funktion","abteilung","mobil","telefon","email","web","strasse","plz","ort","land","fax","notiz"];
const state = { cards: [], cur: null, step: "front", stream: null, portrait: false, torch: false };
const fmtDate = new Intl.DateTimeFormat("de-CH", { day: "2-digit", month: "2-digit", year: "numeric" });

function setStatus(sel, msg, kind) { const el = $(sel); el.className = "status" + (kind ? " " + kind : ""); el.textContent = msg || ""; }
function show(id) { for (const s of ["home", "cam", "edit"]) $("#" + s).hidden = s !== id; if (id !== "cam") window.scrollTo(0, 0); }

/* ================= Speicher (IndexedDB) ================= */
let dbp = null;
function idb() {
  if (dbp) return dbp;
  dbp = new Promise((res, rej) => {
    const r = indexedDB.open("kartenscan", 1);
    r.onupgradeneeded = () => r.result.createObjectStore("cards", { keyPath: "id" });
    r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error);
  });
  return dbp;
}
async function tx(mode, fn) {
  const db = await idb();
  return new Promise((res, rej) => {
    const t = db.transaction("cards", mode), st = t.objectStore("cards"); let out;
    const r = fn(st); if (r) r.onsuccess = () => { out = r.result; };
    t.oncomplete = () => res(out); t.onerror = () => rej(t.error); t.onabort = () => rej(t.error);
  });
}
const dbAll = () => tx("readonly", st => st.getAll());
const dbPut = card => tx("readwrite", st => st.put(card));
const dbDel = id => tx("readwrite", st => st.delete(id));
async function loadCards() {
  try { state.cards = (await dbAll()).sort((a, b) => (b.updated || 0) - (a.updated || 0)); }
  catch (e) { state.cards = []; setStatus("#homeStatus", "Der Speicher ist nicht verfügbar (privates Fenster?). Karten werden nicht gespeichert.", "err"); }
  renderList();
}
if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(() => {});

/* ================= Kartei ================= */
const urls = new Map();
function blobUrl(key, blob) { if (!blob) return ""; let u = urls.get(key); if (!u || u.blob !== blob) { if (u) URL.revokeObjectURL(u.url); u = { blob, url: URL.createObjectURL(blob) }; urls.set(key, u); } return u.url; }
function nameOf(f) { return [f.vorname, f.nachname].filter(Boolean).join(" ") || f.firma || "Ohne Namen"; }
function renderList() {
  setTimeout(() => { try { backupHint(); } catch (e) {} }, 0);
  const norm = t => (t || "").toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/ß/g, "ss").replace(/[^a-z0-9@]+/g, " ").trim();
  const words = norm($("#q").value).split(" ").filter(Boolean);
  const box = $("#cards"); box.textContent = "";
  const n = state.cards.length;
  $("#countBadge").textContent = n + (n === 1 ? " Karte" : " Karten");
  $("#btnBackup").disabled = !n; // Export-Knöpfe bleiben aktiv und erklären, falls noch keine Karten da sind
  // Jedes Suchwort muss vorkommen; Bindestriche, Punkte, Umlaute und Gross-/Kleinschreibung spielen keine Rolle
  const list = state.cards.filter(c => {
    if (!words.length) return true;
    const f = c.f || {}, phones = [f.mobil, f.telefon, f.fax].filter(Boolean).map(t => t.replace(/^\+41\s?/, "0").replace(/\s/g, ""));
    const h = norm(Object.values(f).concat(phones).join(" ")), hc = h.replace(/ /g, "");
    return words.every(w => h.includes(w) || hc.includes(w)) || hc.includes(words.join(""));
  });
  if (!list.length) {
    const e = document.createElement("div"); e.className = "empty";
    e.textContent = n ? "Keine Karte passt zur Suche." : "Noch keine Karten. Tippe auf «Karte scannen» und halte die Visitenkarte in den Rahmen.";
    box.appendChild(e); return;
  }
  for (const c of list) {
    const f = c.f || {};
    const b = document.createElement("button"); b.className = "card"; b.type = "button";
    const th = document.createElement(c.thumb ? "img" : "div"); th.className = "th"; if (c.thumb) { th.src = blobUrl("t" + c.id, c.thumb); th.alt = ""; }
    const m = document.createElement("div"); m.className = "meta";
    const nm = document.createElement("div"); nm.className = "nm"; nm.textContent = nameOf(f);
    const co = document.createElement("div"); co.className = "co"; co.textContent = [f.funktion, f.firma].filter(Boolean).join(" · ") || f.email || "";
    const dt = document.createElement("div"); dt.className = "dt"; dt.textContent = fmtDate.format(new Date(c.created || Date.now()));
    m.append(nm, co, dt);
    const bd = document.createElement("span"); bd.className = "badge"; bd.textContent = c.back ? "2 Seiten" : "1 Seite";
    b.append(th, m, bd); b.addEventListener("click", () => openCard(c)); box.appendChild(b);
  }
}
$("#q").addEventListener("input", renderList);

/* ================= Kamera ================= */
let camTimer = null;
async function getStream() {
  const tries = [
    { audio: false, video: { facingMode: { ideal: "environment" }, width: { ideal: 1920 }, height: { ideal: 1080 } } },
    { audio: false, video: { facingMode: "environment" } },
    { audio: false, video: true },
  ];
  let last;
  for (let round = 0; round < 3; round++) {
    for (const c of tries) {
      try { return await navigator.mediaDevices.getUserMedia(c); }
      catch (e) { last = e; if (e && (e.name === "NotAllowedError" || e.name === "SecurityError")) break; }
    }
    // Android: Beim allerersten Mal meldet Chrome oft «abgelehnt», während die System-Freigabe noch läuft.
    // Darum still noch einmal versuchen, sobald die Seite wieder im Vordergrund ist.
    if ($("#cam").hidden) break;
    await new Promise(r => setTimeout(r, 1200));
    if (document.hidden) await new Promise(r => document.addEventListener("visibilitychange", function h() { if (!document.hidden) { document.removeEventListener("visibilitychange", h); r(); } }));
  }
  throw last;
}
let camStarting = false;
async function startCamera() {
  if (camStarting) return; camStarting = true;
  try { await startCameraInner(); } finally { camStarting = false; }
}
async function startCameraInner() {
  $("#camError").hidden = true;
  if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) return camFail("Dieser Browser gibt keinen Kamerazugriff. Nimm das Foto mit der Kamera-App auf.");
  clearTimeout(camTimer);
  // Kommt nach 12 Sekunden kein Bild, Alternativen anbieten
  camTimer = setTimeout(async () => {
    let perm = ""; try { perm = (await navigator.permissions.query({ name: "camera" })).state; } catch (e) {}
    if (perm === "prompt") return; // Nutzer entscheidet noch
    if (!$("#cam").hidden && !($("#video").videoWidth > 0)) camFail("Die Kamera startet nicht. Tipp: Oben im Menü (⋮) «In Chrome öffnen» wählen. Oder das Foto mit der Kamera-App aufnehmen."); }, 12000);
  try {
    const s = await getStream();
    if ($("#cam").hidden) { s.getTracks().forEach(t => t.stop()); return; }
    state.stream = s;
    const v = $("#video"); v.srcObject = s;
    await v.play().catch(() => {});
    const track = s.getVideoTracks()[0];
    try {
      const caps = track.getCapabilities ? track.getCapabilities() : {};
      $("#camTorch").hidden = !caps.torch;
      if (caps.focusMode && caps.focusMode.includes("continuous")) track.applyConstraints({ advanced: [{ focusMode: "continuous" }] }).catch(() => {});
    } catch (e) { $("#camTorch").hidden = true; }
  } catch (e) {
    clearTimeout(camTimer);
    lastCamErr = ((e && e.name) || "Fehler") + (e && e.message ? ": " + e.message : "");
    camFail(e && (e.name === "NotAllowedError" || e.name === "SecurityError")
      ? "Die Kamera ist blockiert. Tippe oben auf das Symbol links neben der Adresse, dann Berechtigungen, und erlaube die Kamera. Oder nimm das Foto mit der Kamera-App auf."
      : "Die Kamera liess sich nicht starten (" + ((e && e.name) || "Fehler") + "). Nimm das Foto mit der Kamera-App auf.");
  }
}
let lastCamErr = "";
async function camFail(msg) {
  $("#camErrorText").textContent = msg; $("#camError").hidden = false;
  let perm = "?";
  try { perm = (await navigator.permissions.query({ name: "camera" })).state; } catch (e) {}
  const ua = navigator.userAgent.match(/(Chrome|Firefox|SamsungBrowser|Version)\/[\d.]+/g) || [];
  $("#camDiag").textContent = "Diagnose: " + (lastCamErr || "kein Bild") + " · Berechtigung: " + perm + " · " + ua.join(" ") + (/; wv\)/.test(navigator.userAgent) ? " · WebView" : "") + " · App v34";
}
function stopCamera() {
  clearTimeout(camTimer);
  if (state.stream) { state.stream.getTracks().forEach(t => t.stop()); state.stream = null; }
  $("#video").srcObject = null; state.torch = false; $("#camTorch").classList.remove("on");
}
function openCam(step) {
  state.step = step;
  $("#camLabel").textContent = step === "front" ? "Vorderseite" : "Rückseite";
  $("#camHint").textContent = step === "front" ? "Vorderseite in den Rahmen legen" : "Karte umdrehen: Rückseite in den Rahmen";
  $("#camSkip").hidden = step !== "back";
  show("cam");
  if (!state.stream) startCamera();
  ocrWorker().catch(() => {}); // Texterkennung schon mal laden
}
function closeCam() { stopCamera(); }

$("#btnScan").addEventListener("click", () => { state.cur = newCard(); state.retake = false; openCam("front"); });
$("#camClose").addEventListener("click", () => { closeCam(); if (state.cur && state.cur.front) { showEdit(); } else show("home"); });
$("#camRetry").addEventListener("click", () => { stopCamera(); startCamera(); });
$("#camErrClose").addEventListener("click", () => { closeCam(); if (state.cur && state.cur.front) showEdit(); else show("home"); });
$("#camOrient").addEventListener("click", () => {
  state.portrait = !state.portrait; $("#frame").classList.toggle("portrait", state.portrait);
  $("#camOrient").textContent = state.portrait ? "Querformat" : "Hochformat";
});
$("#camTorch").addEventListener("click", async () => {
  const t = state.stream && state.stream.getVideoTracks()[0]; if (!t) return;
  state.torch = !state.torch;
  try { await t.applyConstraints({ advanced: [{ torch: state.torch }] }); $("#camTorch").classList.toggle("on", state.torch); } catch (e) { state.torch = false; }
});
$("#camSkip").addEventListener("click", () => { closeCam(); showEdit(); runOcr(); });

$("#shutter").addEventListener("click", async () => {
  state.smallWarn = false;
  const v = $("#video");
  if (!state.stream || !v.videoWidth) {
    if (!state.stream && $("#camError").hidden) camFail("Die Kamera ist noch nicht bereit. Hast du den Zugriff erlaubt? Sonst nimm das Foto mit der Kamera-App auf.");
    return;
  }
  const vw = v.videoWidth, vh = v.videoHeight, box = v.getBoundingClientRect(), fr = $("#frame").getBoundingClientRect();
  const scale = Math.max(box.width / vw, box.height / vh);
  const ox = (box.width - vw * scale) / 2, oy = (box.height - vh * scale) / 2;
  const pad = 0.04;
  let sx = (fr.left - box.left - ox) / scale, sy = (fr.top - box.top - oy) / scale, sw = fr.width / scale, sh = fr.height / scale;
  sx -= sw * pad; sy -= sh * pad; sw *= 1 + 2 * pad; sh *= 1 + 2 * pad;
  sx = Math.max(0, sx); sy = Math.max(0, sy); sw = Math.min(vw - sx, sw); sh = Math.min(vh - sy, sh);
  const c = $("#grab"); c.width = Math.round(sw); c.height = Math.round(sh);
  c.getContext("2d").drawImage(v, sx, sy, sw, sh, 0, 0, c.width, c.height);
  $("#cam").classList.remove("flash"); void $("#cam").offsetWidth; $("#cam").classList.add("flash");
  if (navigator.vibrate) navigator.vibrate(30);
  let out = c;
  if (state.portrait) out = rotateCanvas(c, -90);
  const blob = await new Promise(r => out.toBlob(r, "image/jpeg", 0.9));
  if (state.cur) state.cur["full_" + state.step] = null;
  captured(blob);
});

async function fromFile(input) {
  const f = input.files && input.files[0]; input.value = ""; if (!f) return;
  try {
    const bmp = await loadBitmap(f);
    const full = scaleToCanvas(bmp, 4000);
    const box = findCard(full);
    let c = full;
    if (box) {
      c = document.createElement("canvas"); c.width = box.w; c.height = box.h;
      c.getContext("2d").drawImage(full, box.x, box.y, box.w, box.h, 0, 0, box.w, box.h);
    }
    state.smallWarn = Math.max(c.width, c.height) < 900 || (!box && cardTooSmallGuess);
    if (Math.max(c.width, c.height) > 2400) c = scaleToCanvas(c, 2400);
    // Karte nicht sicher gefunden (oder nur ein kleiner Teil): ganzes Foto behalten, die Texterkennung sucht die Schrift darin
    if (state.cur) {
      state.cur["full_" + state.step] = !box || box.w * box.h < full.width * full.height * 0.5
        ? await new Promise(r => full.toBlob(r, "image/jpeg", 0.92)) : null;
      state.cur["box_" + state.step] = box;
    }
    captured(await new Promise(r => c.toBlob(r, "image/jpeg", 0.9)));
  } catch (e) { camFail("Das Bild liess sich nicht öffnen (" + (f.type || "unbekanntes Format") + "). Versuche ein anderes Foto."); }
}
// Karte im Foto finden: Bereich, der sich deutlich vom Hintergrund (Bildrand) abhebt
let cardTooSmallGuess = false;
function findCard(src) {
  cardTooSmallGuess = false;
  const W = 240, H = Math.max(1, Math.round(src.height * W / src.width));
  const c = document.createElement("canvas"); c.width = W; c.height = H;
  const x = c.getContext("2d"); x.drawImage(src, 0, 0, W, H);
  const d = x.getImageData(0, 0, W, H).data, N = W * H;
  // Hintergrundfarbe = Median der Randpixel
  const bw = Math.max(2, Math.round(Math.min(W, H) * 0.06)), rs = [], gs = [], bs = [];
  for (let yy = 0; yy < H; yy++) for (let xx = 0; xx < W; xx++) {
    if (xx >= bw && xx < W - bw && yy >= bw && yy < H - bw) continue;
    const i = (yy * W + xx) * 4; rs.push(d[i]); gs.push(d[i + 1]); bs.push(d[i + 2]);
  }
  const med = a => { a.sort((p, q) => p - q); return a[a.length >> 1]; };
  const mr = med(rs), mg = med(gs), mb = med(bs);
  let dist = new Float32Array(N);
  for (let i = 0; i < N; i++) { const j = i * 4; dist[i] = Math.abs(d[j] - mr) + Math.abs(d[j + 1] - mg) + Math.abs(d[j + 2] - mb); }
  // 5x5 Weichzeichnen gegen Holz-/Stoffmuster
  const blur = new Float32Array(N);
  for (let yy = 0; yy < H; yy++) for (let xx = 0; xx < W; xx++) {
    let sum = 0, n = 0;
    for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) { const X = xx + dx, Y = yy + dy; if (X >= 0 && Y >= 0 && X < W && Y < H) { sum += dist[Y * W + X]; n++; } }
    blur[yy * W + xx] = sum / n;
  }
  dist = blur;
  // Mehrere Schwellen probieren, beste kartenförmige Fläche (nicht am Bildrand) nehmen
  const sorted = Float32Array.from(dist).sort();
  const pct = p => sorted[Math.min(N - 1, Math.floor(N * p))];
  let bestC = null;
  const seen = new Uint8Array(N), q = new Int32Array(N), mask = new Uint8Array(N);
  for (const p of [0.6, 0.7, 0.8, 0.88, 0.93, 0.96, 0.98]) {
    const cut = Math.max(pct(p), 35);
    for (let i = 0; i < N; i++) mask[i] = dist[i] > cut ? 1 : 0;
    seen.fill(0);
    for (let s0 = 0; s0 < N; s0++) {
      if (!mask[s0] || seen[s0]) continue;
      let h = 0, t = 0; q[t++] = s0; seen[s0] = 1; let cnt = 0, x0 = W, y0 = H, x1 = 0, y1 = 0;
      while (h < t) {
        const pp = q[h++], px = pp % W, py = (pp / W) | 0; cnt++;
        if (px < x0) x0 = px; if (px > x1) x1 = px; if (py < y0) y0 = py; if (py > y1) y1 = py;
        if (px > 0 && mask[pp - 1] && !seen[pp - 1]) { seen[pp - 1] = 1; q[t++] = pp - 1; }
        if (px < W - 1 && mask[pp + 1] && !seen[pp + 1]) { seen[pp + 1] = 1; q[t++] = pp + 1; }
        if (py > 0 && mask[pp - W] && !seen[pp - W]) { seen[pp - W] = 1; q[t++] = pp - W; }
        if (py < H - 1 && mask[pp + W] && !seen[pp + W]) { seen[pp + W] = 1; q[t++] = pp + W; }
      }
      if (cnt < N * 0.003) continue;
      if (x0 <= 0 || y0 <= 0 || x1 >= W - 1 || y1 >= H - 1) continue; // berührt den Rand: Hintergrund
      const bw2 = x1 - x0 + 1, bh2 = y1 - y0 + 1, area = bw2 * bh2;
      const fill = cnt / area, ratio = Math.max(bw2, bh2) / Math.min(bw2, bh2), share = area / N;
      if (share > 0.8 || fill < 0.55 || ratio < 1.2 || ratio > 2.3) continue;
      const score = area * fill * fill;
      if (!bestC || score > bestC.score) bestC = { score, cnt, x0, y0, x1, y1 };
    }
  }
  if (!bestC) return null;
  const bwid = bestC.x1 - bestC.x0 + 1, bhei = bestC.y1 - bestC.y0 + 1;
  const k = src.width / W, m = 0.04;
  let bx = (bestC.x0 - bwid * m) * k, by = (bestC.y0 - bhei * m) * k, bW = bwid * (1 + 2 * m) * k, bH = bhei * (1 + 2 * m) * k;
  bx = Math.max(0, bx); by = Math.max(0, by); bW = Math.min(src.width - bx, bW); bH = Math.min(src.height - by, bH);
  return { x: Math.round(bx), y: Math.round(by), w: Math.round(bW), h: Math.round(bH) };
}
$("#inGallery").addEventListener("change", e => fromFile(e.target));
$("#inCamFallback").addEventListener("change", e => fromFile(e.target));

function captured(blob) {
  const card = state.cur; card[state.step] = blob; card.dirty = true;
  if (state.retake) { closeCam(); state.retake = false; showEdit(); runOcr(); return; }
  if (state.step === "front") { openCam("back"); }
  else { closeCam(); showEdit(); runOcr(); }
}

/* ================= Bilder ================= */
async function loadBitmap(src) {
  if (window.createImageBitmap) { try { return await createImageBitmap(src, { imageOrientation: "from-image" }); } catch (e) {} }
  return new Promise((res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = rej; i.src = URL.createObjectURL(src); });
}
function scaleToCanvas(bmp, maxDim) {
  const s = Math.min(1, maxDim / Math.max(bmp.width, bmp.height));
  const c = document.createElement("canvas"); c.width = Math.round(bmp.width * s); c.height = Math.round(bmp.height * s);
  c.getContext("2d").drawImage(bmp, 0, 0, c.width, c.height); return c;
}
function rotateCanvas(src, deg) {
  const c = document.createElement("canvas"); const swap = deg % 180 !== 0;
  c.width = swap ? src.height : src.width; c.height = swap ? src.width : src.height;
  const x = c.getContext("2d"); x.translate(c.width / 2, c.height / 2); x.rotate(deg * Math.PI / 180); x.drawImage(src, -src.width / 2, -src.height / 2);
  return c;
}
// Für die Texterkennung: Graustufen, Kontrast strecken, Grösse ~2000px
async function prepForOcr(blob, target = 1600, fix = false) {
  const bmp = await loadBitmap(blob);
  const s = Math.min(3, target / Math.max(bmp.width, bmp.height));
  const c = document.createElement("canvas"); c.width = Math.round(bmp.width * s); c.height = Math.round(bmp.height * s);
  const x = c.getContext("2d"); x.imageSmoothingQuality = "high"; x.drawImage(bmp, 0, 0, c.width, c.height);
  const img = x.getImageData(0, 0, c.width, c.height), d = img.data, hist = new Uint32Array(256);
  for (let i = 0; i < d.length; i += 4) { const g = (d[i] * 299 + d[i + 1] * 587 + d[i + 2] * 114) / 1000 | 0; d[i] = g; hist[g]++; }
  if (fix === "adapt") { // blasse, dünne Schrift: jede Stelle mit ihrer Umgebung vergleichen (adaptive Schwelle)
    adaptiveBinarize(d, c.width, c.height); x.putImageData(img, 0, 0);
    const a = skewAngle(c); if (Math.abs(a) < 0.02) return c;
    const sn = Math.abs(Math.sin(a)), cs = Math.cos(a);
    const r = document.createElement("canvas"); r.width = Math.round(c.width * cs + c.height * sn); r.height = Math.round(c.height * cs + c.width * sn);
    const g = r.getContext("2d"); g.fillStyle = "#fff"; g.fillRect(0, 0, r.width, r.height);
    g.translate(r.width / 2, r.height / 2); g.rotate(-a); g.drawImage(c, -c.width / 2, -c.height / 2); return r;
  }
  const n = d.length / 4; let lo = 0, hi = 255, acc = 0;
  for (let i = 0; i < 256; i++) { acc += hist[i]; if (acc > n * 0.01) { lo = i; break; } }
  acc = 0; for (let i = 255; i >= 0; i--) { acc += hist[i]; if (acc > n * 0.01) { hi = i; break; } }
  const k = 255 / Math.max(1, hi - lo);
  // Dunkler Grund (helle Schrift): umkehren
  let below = 0; for (let i = 0; i <= Math.min(255, lo + 110 / k); i++) below += hist[i];
  const inv = fix && below > n * 0.5;
  for (let i = 0; i < d.length; i += 4) { let g = Math.max(0, Math.min(255, (d[i] - lo) * k)); if (inv) g = 255 - g; d[i] = d[i + 1] = d[i + 2] = g; }
  x.putImageData(img, 0, 0);
  const ang = fix ? skewAngle(c) : 0;
  if (Math.abs(ang) < 0.02) return c;
  // Schräg fotografiert: gerade drehen
  const sn = Math.abs(Math.sin(ang)), cs = Math.cos(ang);
  const r = document.createElement("canvas"); r.width = Math.round(c.width * cs + c.height * sn); r.height = Math.round(c.height * cs + c.width * sn);
  const g = r.getContext("2d"); g.fillStyle = "#fff"; g.fillRect(0, 0, r.width, r.height);
  g.translate(r.width / 2, r.height / 2); g.rotate(-ang); g.drawImage(c, -c.width / 2, -c.height / 2);
  return r;
}
// Bradley-Schwelle: Pixel ist Schrift, wenn er deutlich dunkler (bzw. bei dunklem Grund heller) als seine Umgebung ist
function adaptiveBinarize(d, W, H) {
  const N = W * H, I = new Float64Array((W + 1) * (H + 1)), g = new Uint8Array(N);
  for (let i = 0; i < N; i++) g[i] = d[i * 4];
  for (let y = 0; y < H; y++) { let row = 0; for (let x = 0; x < W; x++) { row += g[y * W + x]; I[(y + 1) * (W + 1) + x + 1] = I[y * (W + 1) + x + 1] + row; } }
  const r = Math.max(8, Math.round(Math.max(W, H) / 40));
  let darkBg = 0; for (let i = 0; i < N; i += 7) darkBg += g[i] < 100 ? 1 : 0; const inv = darkBg > N / 7 * 0.5;
  for (let y = 0; y < H; y++) {
    const y0 = Math.max(0, y - r), y1 = Math.min(H, y + r + 1);
    for (let x = 0; x < W; x++) {
      const x0 = Math.max(0, x - r), x1 = Math.min(W, x + r + 1);
      const sum = I[y1 * (W + 1) + x1] - I[y0 * (W + 1) + x1] - I[y1 * (W + 1) + x0] + I[y0 * (W + 1) + x0];
      const m = sum / ((x1 - x0) * (y1 - y0)), v = g[y * W + x];
      const ink = inv ? v > m * 1.08 + 3 : v < m * 0.95 - 1;
      const o = (y * W + x) * 4; d[o] = d[o + 1] = d[o + 2] = ink ? 0 : 255;
    }
  }
}
// Schräglage der Schriftzeilen schätzen (Projektionsprofil): Winkel mit den schärfsten Zeilen gewinnt
function skewAngle(src) {
  const S = Math.min(1, 500 / Math.max(src.width, src.height)), W = Math.round(src.width * S), H = Math.round(src.height * S);
  const c = document.createElement("canvas"); c.width = W; c.height = H;
  const x = c.getContext("2d"); x.drawImage(src, 0, 0, W, H);
  const d = x.getImageData(0, 0, W, H).data, pts = [];
  for (let yy = 0; yy < H; yy++) for (let xx = 0; xx < W; xx++) if (d[(yy * W + xx) * 4] < 100) pts.push(xx - W / 2, yy - H / 2);
  if (pts.length < 200 || pts.length / 2 > W * H * 0.4) return 0;
  const score = a => {
    const sn = Math.sin(a), cs = Math.cos(a), off = Math.ceil(Math.hypot(W, H) / 2), bins = new Float32Array(off * 2 + 1);
    for (let i = 0; i < pts.length; i += 2) bins[Math.round(pts[i + 1] * cs - pts[i] * sn) + off]++;
    let v = 0; for (let i = 0; i < bins.length; i++) v += bins[i] * bins[i]; return v;
  };
  let best = 0, bs = score(0);
  for (let deg = -15; deg <= 15; deg += 1) { if (!deg) continue; const a = deg * Math.PI / 180, v = score(a); if (v > bs * 1.03 && v > (best ? score(best) : 0)) { best = a; } }
  if (!best) return 0;
  for (const dd of [-0.5, 0.5]) { const a = best + dd * Math.PI / 180; if (score(a) > score(best)) best = a; }
  return best;
}
async function makeThumb(blob) {
  const c = scaleToCanvas(await loadBitmap(blob), 360);
  return new Promise(r => c.toBlob(r, "image/jpeg", 0.75));
}

/* ================= Texterkennung ================= */
let workerP = null;
const base = new URL(".", location.href).href;
const ALL_LANGS = ["deu", "fra", "ita", "eng"];
function getLangs() {
  try { const v = JSON.parse(localStorage.getItem("ks-langs") || "null"); if (Array.isArray(v) && v.length) return v.filter(l => ALL_LANGS.includes(l)); } catch (e) {}
  return ["deu", "eng"];
}
function renderLangs() {
  const cur = getLangs();
  document.querySelectorAll("#langs input").forEach(i => i.checked = cur.includes(i.value));
}
document.querySelectorAll("#langs input").forEach(i => i.addEventListener("change", async () => {
  let sel = [...document.querySelectorAll("#langs input:checked")].map(x => x.value);
  if (!sel.length) { i.checked = true; sel = [i.value]; }
  try { localStorage.setItem("ks-langs", JSON.stringify(sel)); } catch (e) {}
  if (workerP) { const w = await workerP.catch(() => null); if (w) w.terminate().catch(() => {}); workerP = null; }
  setTimeout(() => ocrWorker().catch(() => {}), 300);
}));
renderLangs();
function ocrWorker() {
  if (workerP) return workerP;
  workerP = Tesseract.createWorker(getLangs(), 1, {
    workerPath: base + "vendor/tesseract/worker.min.js",
    corePath: base + "vendor/tesseract/",
    langPath: base + "vendor/lang",
    gzip: true,
    logger: m => onOcrLog(m),
  }).then(async w => { await w.setParameters({ preserve_interword_spaces: "1", user_defined_dpi: "300" }); return w; });
  workerP.catch(() => { workerP = null; });
  return workerP;
}
let ocrPhase = { base: 0, span: 1 };
function onOcrLog(m) {
  if ($("#ocrBox").hidden) return;
  let p = 0;
  if (m.status === "recognizing text") p = ocrPhase.base + ocrPhase.span * (m.progress || 0);
  else if (/loading|initializ/.test(m.status || "")) { p = 0.05 + 0.15 * (m.progress || 0); $("#ocrStatus").textContent = "Texterkennung wird geladen (nur beim ersten Mal etwas länger) …"; }
  if (p) $("#ocrBar").style.width = Math.round(p * 100) + "%";
}
async function recognize(blob, target, sparse, fix) {
  const w = await ocrWorker();
  const c = await prepForOcr(blob, target, fix);
  let r;
  if (sparse) { // verstreuter Text (ganzes Foto): jede Zeile einzeln suchen
    await w.setParameters({ tessedit_pageseg_mode: "11" });
    try { r = await w.recognize(c, {}, { text: true, blocks: true }); } finally { await w.setParameters({ tessedit_pageseg_mode: "3" }); }
    return cleanText(r.data);
  }
  r = await w.recognize(c, {}, { text: true, blocks: true });
  // Kopfüber? Nur bei fast keinem erkannten Text gedreht nochmals versuchen
  if ((r.data.confidence || 0) < 25 && (r.data.text || "").replace(/\W/g, "").length < 15) {
    const r2 = await w.recognize(rotateCanvas(c, 180), {}, { text: true, blocks: true });
    if ((r2.data.confidence || 0) > (r.data.confidence || 0) + 10) r = r2;
  }
  return cleanText(r.data);
}
// Wo im Foto steht Text? Gibt einen Zuschnitt rund um die sicher erkannten Wörter zurück (oder null)
async function cropToText(blob, box) {
  const w = await ocrWorker();
  const bmp = await loadBitmap(blob);
  // Schneller: bei gefundenem Kartenbereich nur dessen Umgebung durchsuchen statt des ganzen Fotos
  let rx = 0, ry = 0, rw = bmp.width, rh = bmp.height;
  if (box) { rx = Math.max(0, box.x - box.w * 0.8); ry = Math.max(0, box.y - box.h * 0.8); rw = Math.min(bmp.width, box.x + box.w * 1.8) - rx; rh = Math.min(bmp.height, box.y + box.h * 1.8) - ry; }
  const reg = document.createElement("canvas"); reg.width = Math.round(rw); reg.height = Math.round(rh);
  reg.getContext("2d").drawImage(bmp, rx, ry, rw, rh, 0, 0, reg.width, reg.height);
  const c = await prepForOcr(reg, box ? 1800 : 3200);
  let r;
  await w.setParameters({ tessedit_pageseg_mode: "11" });
  try { r = await w.recognize(c, {}, { blocks: true }); } finally { await w.setParameters({ tessedit_pageseg_mode: "3" }); }
  const k = reg.width / c.width, words = [];
  for (const b of r.data.blocks || []) for (const p of b.paragraphs || []) for (const l of p.lines || []) for (const wd of l.words || []) {
    const t = (wd.text || "").replace(/[^A-Za-zÀ-ÿ0-9@]/g, "");
    if (t.length >= 3 && (wd.confidence || 0) >= 55) words.push({ x0: wd.bbox.x0 * k + rx, y0: wd.bbox.y0 * k + ry, x1: wd.bbox.x1 * k + rx, y1: wd.bbox.y1 * k + ry, line: l });
  }
  let keep = words;
  if (box) { // nur Wörter auf der gefundenen Karte
    const ex = box.w * 0.8, ey = box.h * 0.8; // Zuschnitt kann auch nur ein Textblock der Karte sein
    keep = words.filter(b => { const cx = (b.x0 + b.x1) / 2, cy = (b.y0 + b.y1) / 2; return cx > box.x - ex && cx < box.x + box.w + ex && cy > box.y - ey && cy < box.y + box.h + ey; });
  } else if (words.length) { // Ausreisser weglassen: nur Wörter nahe beim Median
    const cx = words.map(b => (b.x0 + b.x1) / 2).sort((a, b) => a - b), cy = words.map(b => (b.y0 + b.y1) / 2).sort((a, b) => a - b);
    const mx = cx[cx.length >> 1], my = cy[cy.length >> 1], lim = Math.max(bmp.width, bmp.height) * 0.3;
    keep = words.filter(b => Math.abs((b.x0 + b.x1) / 2 - mx) < lim && Math.abs((b.y0 + b.y1) / 2 - my) < lim);
  }
  if (keep.length < 2) return null;
  let x0 = Math.min(...keep.map(b => b.x0)), y0 = Math.min(...keep.map(b => b.y0)), x1 = Math.max(...keep.map(b => b.x1)), y1 = Math.max(...keep.map(b => b.y1));
  const mx = (x1 - x0) * 0.3, my = (y1 - y0) * 0.2; // rechts fehlen oft schwach erkannte Wortenden
  x0 -= mx * 0.5; y0 -= my; x1 += mx * 1.6; y1 += my * 1.35;
  // Nur wenige Zeilen sicher erkannt (blasse Schrift)? Ausschnitt mindestens kartenhoch machen, vor allem nach unten
  const minH = (x1 - x0) * 0.62;
  if (y1 - y0 < minH) { const add = minH - (y1 - y0); y0 -= add * 0.35; y1 += add * 0.65; }
  if (!box) { // ohne Kartenrand grosszügiger (Zeilen mit schlechter Erkennung)
    const m2 = Math.max(x1 - x0, y1 - y0) * 0.1; x0 -= m2; y0 -= m2; x1 += m2; y1 += m2;
  }
  x0 = Math.max(0, x0); y0 = Math.max(0, y0); x1 = Math.min(bmp.width, x1); y1 = Math.min(bmp.height, y1);
  if ((x1 - x0) * (y1 - y0) > bmp.width * bmp.height * 0.8) return null; // füllt ohnehin das Bild
  const W0 = x1 - x0, H0 = y1 - y0, up = Math.min(3, Math.max(1, 1400 / Math.max(W0, H0)));
  const out = document.createElement("canvas"); out.width = Math.round(W0 * up); out.height = Math.round(H0 * up);
  const g = out.getContext("2d"); g.imageSmoothingQuality = "high";
  g.drawImage(bmp, x0, y0, W0, H0, 0, 0, out.width, out.height);
  state.smallWarn = Math.max(W0, H0) < 700;
  return new Promise(res => out.toBlob(res, "image/jpeg", 0.92));
}
// Wörter mit schlechter Erkennungsqualität weglassen (z. B. Muster aus QR-Code oder Logo)
function cleanText(data) {
  const blocks = data.blocks || [];
  if (!blocks.length) return data.text || "";
  const out = [];
  for (const b of blocks) for (const p of (b.paragraphs || [])) for (const l of (p.lines || [])) {
    const special = (l.words || []).some(wd => /@|www/i.test(wd.text || ""));
    const words = (l.words || []).filter(wd => {
      if (special) return (wd.confidence || 0) >= 10;
      const t = (wd.text || "").trim(), letters = t.replace(/[^A-Za-zÀ-ÿ0-9@.+]/g, "").length, conf = wd.confidence || 0;
      if (/@|www|[a-z]{2,}\.[a-z]{2,}/i.test(t) && t.length >= 6) return true;
      if (!t || conf < 30) return false;
      if (t.replace(/\D/g, "").length >= 2 && conf >= 40) return true;
      if (conf < 60 && (letters < 3 || t.length <= 3)) return false;
      if (conf < 70 && letters / t.length < 0.5) return false;
      return true;
    }).map(wd => wd.text.trim());
    if (words.length) out.push(words.join(" "));
  }
  return out.join("\n");
}
/* ================= QR-Code ================= */
let jsQRLoad = null;
async function qrInCanvas(c) {
  if ("BarcodeDetector" in window) {
    try { const r = await new BarcodeDetector({ formats: ["qr_code"] }).detect(c); if (r && r[0] && r[0].rawValue) return r[0].rawValue; } catch (e) {}
  }
  if (!window.jsQR) { jsQRLoad = jsQRLoad || loadScript("vendor/jsQR.js"); try { await jsQRLoad; } catch (e) { jsQRLoad = null; return ""; } }
  const d = c.getContext("2d").getImageData(0, 0, c.width, c.height);
  const r = window.jsQR(d.data, c.width, c.height, { inversionAttempts: "attemptBoth" });
  return r && r.data ? r.data : "";
}
function scaleUp(bmp, dim, maxUp) {
  const s = Math.min(maxUp, dim / Math.max(bmp.width, bmp.height));
  const c = document.createElement("canvas"); c.width = Math.round(bmp.width * s); c.height = Math.round(bmp.height * s);
  const x = c.getContext("2d"); x.imageSmoothingQuality = "high"; x.drawImage(bmp, 0, 0, c.width, c.height); return c;
}
async function scanQR(card) {
  // Kleine QR-Codes (wenige Pixel pro Punkt) werden erst vergrössert lesbar
  for (const side of ["front", "back"]) {
    if (!card[side]) continue;
    const bmp = await loadBitmap(card[side]);
    for (const dim of [1600, 2400]) { const t = await qrInCanvas(scaleUp(bmp, dim, 4)); if (t) return t; }
    const full = card["full_" + side];
    if (full) { const fb = await loadBitmap(full); const t = await qrInCanvas(scaleUp(fb, 3000, 1)); if (t) return t; }
  }
  return "";
}

/* ================= KI-Lesung (Claude, eigener Schlüssel) ================= */
const AI_MODEL = "claude-haiku-5-5";
function aiKey() { try { return localStorage.getItem("ks-ai-key") || ""; } catch (e) { return ""; } }
const AI_SCHEMA = { type: "object", additionalProperties: false, required: FIELDS.slice(), properties: {} };
const AI_DESC = { vorname: "Vorname(n) der Person", nachname: "Nachname der Person", firma: "Firma, Organisation oder Amt", funktion: "Funktion/Titel der Person, z. B. Geschäftsführer", abteilung: "Abteilung oder Bereich", mobil: "Handynummer", telefon: "Geschäftsnummer (Festnetz/Direktwahl)", email: "E-Mail-Adresse", web: "Website ohne https://", strasse: "Strasse mit Hausnummer, ggf. Postfach", plz: "Postleitzahl", ort: "Ort", land: "Land, nur wenn auf der Karte oder klar aus der Vorwahl/PLZ (z. B. Schweiz)", fax: "Faxnummer", notiz: "Weitere nützliche Angaben (weitere Nummern oder E-Mails, Social Media, Öffnungszeiten, Slogan nur wenn wichtig). Mehrere Zeilen mit \\n trennen" };
FIELDS.forEach(k => AI_SCHEMA.properties[k] = { type: "string", description: AI_DESC[k] });
const AI_SYSTEM = "Du liest Visitenkarten von Fotos ab und füllst die Felder einer Kontaktkartei. Regeln: Übernimm nur, was wirklich auf der Karte steht, nichts erfinden; leere Felder als \"\". Schreibe Namen, Firma und Funktion in normaler Gross-/Kleinschreibung, auch wenn sie auf der Karte in Grossbuchstaben stehen (Abkürzungen wie AG, GmbH, UBS, CEO bleiben gross). Telefonnummern im internationalen Format, z. B. +41 79 123 45 67; Schweizer Nummern mit 075 bis 079 sind Handynummern. Bei zwei Seiten: Angaben zusammenführen. Das Foto kann schief, klein, blass oder auf einem gemusterten Untergrund liegen; lies sorgfältig. Schweizer Schreibweise: ss statt ß.";
async function aiImage(card, side) {
  let src = card[side], box = card["box_" + side];
  const full = card["full_" + side];
  const bmp = await loadBitmap(full || src);
  let c;
  if (full && box) { // Kartenrand unsicher: grosszügigen Ausschnitt um die vermutete Karte schicken
    const ex = 0.5, x0 = Math.max(0, box.x - box.w * ex), y0 = Math.max(0, box.y - box.h * ex);
    const x1 = Math.min(bmp.width, box.x + box.w * (1 + ex)), y1 = Math.min(bmp.height, box.y + box.h * (1 + ex));
    const w = x1 - x0, h = y1 - y0, s = Math.min(1, 1568 / Math.max(w, h));
    c = document.createElement("canvas"); c.width = Math.round(w * s); c.height = Math.round(h * s);
    const g = c.getContext("2d"); g.imageSmoothingQuality = "high"; g.drawImage(bmp, x0, y0, w, h, 0, 0, c.width, c.height);
  } else c = scaleToCanvas(bmp, 1568);
  const url = c.toDataURL("image/jpeg", 0.88);
  return url.slice(url.indexOf(",") + 1);
}
function aiError(status, msg) {
  const m = (msg || "").toLowerCase();
  if (status === 401) return "Der KI-Schlüssel stimmt nicht. Bitte unter «KI-Lesung» neu einfügen.";
  if (status === 403) return "Der KI-Schlüssel hat keine Berechtigung.";
  if (/credit|balance|billing/.test(m)) return "Im Anthropic-Konto ist kein Guthaben mehr. Unter console.anthropic.com bei «Billing» aufladen.";
  if (status === 429) return "Zu viele Anfragen an die KI, bitte kurz warten.";
  if (status >= 500) return "Die KI ist gerade überlastet.";
  return "Die KI-Lesung hat nicht geklappt (" + status + (msg ? ": " + msg.slice(0, 80) : "") + ").";
}
async function aiCall(body, key, ms) {
  const ctl = new AbortController(), tm = setTimeout(() => ctl.abort(), ms || 60000);
  let res;
  try {
    res = await fetch("https://api.anthropic.com/v1/messages", { method: "POST", signal: ctl.signal, headers: {
      "content-type": "application/json", "x-api-key": key, "anthropic-version": "2026-10-21", "anthropic-dangerous-direct-browser-access": "true" }, body: JSON.stringify(body) });
  } catch (e) { throw new Error(e.name === "AbortError" ? "Die KI hat zu lange gebraucht." : "Keine Verbindung zur KI (Internet?)."); }
  finally { clearTimeout(tm); }
  let j = null; try { j = await res.json(); } catch (e) {}
  if (!res.ok) throw new Error(aiError(res.status, j && j.error && j.error.message));
  return j;
}
async function aiRead(card, key) {
  const content = [];
  for (const side of ["front", "back"]) {
    if (!card[side]) continue;
    content.push({ type: "text", text: side === "front" ? "Vorderseite:" : "Rückseite:" });
    content.push({ type: "image", source: { type: "base64", media_type: "image/jpeg", data: await aiImage(card, side) } });
  }
  content.push({ type: "text", text: "Lies diese Visitenkarte und fülle die Felder aus." });
  const j = await aiCall({ model: AI_MODEL, max_tokens: 4000, system: AI_SYSTEM,
    output_config: { effort: "low", format: { type: "json_schema", schema: AI_SCHEMA } },
    messages: [{ role: "user", content }] }, key);
  if (j.stop_reason === "refusal") throw new Error("Die KI hat diese Karte nicht gelesen.");
  const tb = (j.content || []).find(b => b.type === "text");
  let o; try { o = JSON.parse(tb.text); } catch (e) { throw new Error("Die KI-Antwort war unvollständig."); }
  const f = {}; FIELDS.forEach(k => f[k] = typeof o[k] === "string" ? o[k].replace(/ß/g, "ss").trim() : "");
  for (const k of ["mobil", "telefon", "fax"]) if (f[k]) f[k] = KSParse.normPhone(f[k]);
  if (f.telefon && !f.mobil && KSParse.isMobile(f.telefon)) { f.mobil = f.telefon; f.telefon = ""; }
  f.email = f.email.replace(/^mailto:/i, "").replace(/\s+/g, "").toLowerCase();
  f.web = f.web.replace(/^https?:\/\//i, "").replace(/\/$/, "");
  f.notiz = f.notiz.replace(/\\n/g, "\n");
  return f;
}

// Einstellungen KI-Lesung
function aiRender(msg, kind) {
  const has = !!aiKey();
  $("#aiSetup").hidden = has; $("#aiSave").hidden = has; $("#aiTest").hidden = !has; $("#aiOff").hidden = !has;
  setStatus("#aiStatus", msg || (has ? "KI-Lesung ist eingeschaltet. Der Schlüssel ist nur auf diesem Gerät gespeichert." : ""), kind || (has ? "ok" : ""));
}
async function aiCheck(key) {
  setStatus("#aiStatus", "Prüfe den Schlüssel …");
  try {
    await aiCall({ model: AI_MODEL, max_tokens: 64, output_config: { effort: "low" }, messages: [{ role: "user", content: "Antworte nur mit OK." }] }, key, 30000);
    return "";
  } catch (e) { return e.message; }
}
$("#aiSave").addEventListener("click", async () => {
  const k = ($("#aiKey").value || "").replace(/\s+/g, "");
  if (!/^sk-ant-/.test(k)) { setStatus("#aiStatus", "Das sieht nicht wie ein Anthropic-Schlüssel aus. Er beginnt mit «sk-ant-».", "warn"); return; }
  const err = await aiCheck(k);
  if (err && /stimmt nicht|Berechtigung/.test(err)) { setStatus("#aiStatus", err, "err"); return; }
  try { localStorage.setItem("ks-ai-key", k); } catch (e) { setStatus("#aiStatus", "Speichern ging nicht (privates Fenster?).", "err"); return; }
  $("#aiKey").value = "";
  aiRender(err ? "Schlüssel gespeichert. Hinweis: " + err : "Schlüssel gespeichert und geprüft. Ab jetzt liest die KI deine Karten.", err ? "warn" : "ok");
});
$("#aiTest").addEventListener("click", async () => { const err = await aiCheck(aiKey()); aiRender(err || "Der Schlüssel funktioniert.", err ? "err" : "ok"); });
$("#aiOff").addEventListener("click", () => { try { localStorage.removeItem("ks-ai-key"); } catch (e) {} aiRender("Schlüssel entfernt. Die App liest wieder nur auf dem Gerät."); });
aiRender();

async function ocrLocal(card, token) {
  let tf = "", tb = "";
  // Erst normal lesen. Nur wenn wenig herauskommt und der Kartenrand unsicher war:
  // Schrift im ganzen Foto suchen, dort zuschneiden, gerade drehen und vergrössert nochmals lesen
  const fieldsIn = t => { const f = KSParse.parse(t, ""); return FIELDS.filter(k => k !== "notiz" && k !== "land" && f[k]).length; };
  for (const side of ["front", "back"]) {
    if (!card[side]) continue;
    const isF = side === "front";
    ocrPhase = isF ? { base: 0.2, span: card.back ? 0.4 : 0.8 } : { base: card.front ? 0.6 : 0.2, span: card.front ? 0.4 : 0.8 };
    $("#ocrStatus").textContent = isF ? "Lese Vorderseite …" : "Lese Rückseite …";
    let t = await recognize(card[side], 1600, false, card["fix_" + side]);
    if (card.ocrToken !== token) return null;
    if (fieldsIn(t) < 4) { // wenig gefunden: mit adaptiver Schwelle nochmals (blasse Schrift, Fotos auf der Karte)
      $("#ocrStatus").textContent = "Blasse Schrift, lese genauer …";
      const t2 = await recognize(card[side], 2600, false, "adapt");
      if (card.ocrToken !== token) return null;
      if (fieldsIn(t2) > fieldsIn(t)) t = t2;
    }
    const full = card["full_" + side]; card["full_" + side] = null;
    if (full && fieldsIn(t) < 9) {
      $("#ocrStatus").textContent = "Suche die Karte genauer im Foto …";
      const crop = await cropToText(full, card["box_" + side]);
      if (card.ocrToken !== token) return null;
      if (crop) {
        let t2 = await recognize(crop, 1600, false, true);
        if (card.ocrToken !== token) return null;
        if (fieldsIn(t2) < 6) { // Ausschnitt auch mit adaptiver Schwelle lesen (blasse Schrift)
          const t3 = await recognize(crop, 2000, false, "adapt");
          if (card.ocrToken !== token) return null;
          if (fieldsIn(t3) > fieldsIn(t2)) t2 = t3;
        }
        if (fieldsIn(t2) >= fieldsIn(t)) {
          t = t2; card[side] = crop; card["fix_" + side] = true; card.dirty = true;
          $(isF ? "#imgFront" : "#imgBack").src = blobUrl(isF ? "ef" : "eb", crop);
        }
      }
    }
    if (isF) tf = t; else tb = t;
  }
  return { tf, tb };
}
async function runOcr() {
  const card = state.cur; if (!card || (!card.front && !card.back)) return;
  const token = card.ocrToken = Math.random();
  $("#ocrBox").hidden = false; $("#ocrBar").style.width = "3%"; setStatus("#ocrStatus", "Suche QR-Code …");
  const cnt = f => f ? FIELDS.filter(k => k !== "notiz" && k !== "land" && f[k]).length : 0;
  try {
    // 1. QR-Code (genau, hat Vorrang)
    let qrText = ""; try { qrText = await scanQR(card); } catch (e) { console.warn(e); }
    if (card.ocrToken !== token) return;
    const qr = qrText ? KSParse.parseQR(qrText) : null;
    const qrStrong = qr && (qr.vorname || qr.nachname) && cnt(qr) >= 3;
    let found = null, how = "", aiMsg = "", raw = qrText ? "— QR-Code —\n" + qrText.trim() : "";
    // 2. KI-Lesung mit eigenem Schlüssel
    const key = aiKey();
    if (key) {
      $("#ocrBar").style.width = "30%"; $("#ocrStatus").textContent = "KI liest die Karte …";
      try {
        found = await aiRead(card, key); how = "KI";
        raw += (raw ? "\n\n" : "") + "— KI-Lesung —\n" + FIELDS.filter(k => found[k]).map(k => k + ": " + found[k]).join("\n");
      } catch (e) { console.warn(e); aiMsg = e.message + " Lese stattdessen auf dem Gerät."; }
      if (card.ocrToken !== token) return;
    }
    // 3. Texterkennung auf dem Gerät (ohne Schlüssel oder wenn die KI nicht ging)
    if (!found && !qrStrong) {
      if (aiMsg) $("#ocrStatus").textContent = aiMsg;
      const r = await ocrLocal(card, token);
      if (!r || card.ocrToken !== token) return;
      found = KSParse.parse(r.tf, r.tb);
      raw += (raw ? "\n\n" : "") + (r.tf ? "— Vorderseite —\n" + r.tf.trim() : "") + (r.tb ? "\n\n— Rückseite —\n" + r.tb.trim() : "");
    }
    card.full_front = card.full_back = null;
    card.raw = raw.trim();
    $("#rawText").textContent = card.raw;
    found = found || {};
    const curF = getForm(), merged = {};
    FIELDS.forEach(k => merged[k] = curF[k] || (qr && qr[k]) || found[k] || "");
    if (qr && qr.notiz && found.notiz && !curF.notiz && qr.notiz !== found.notiz) merged.notiz = qr.notiz + "\n" + found.notiz;
    setForm(merged);
    $("#ocrBar").style.width = "100%";
    const n = FIELDS.filter(k => k !== "notiz" && merged[k] && !curF[k]).length;
    const src = [qrStrong ? "QR-Code" : "", how === "KI" ? "KI-Lesung" : ""].filter(Boolean).join(" und ");
    const small = !how && !qrStrong && state.smallWarn ? " Die Karte war sehr klein im Bild. Für ein gutes Ergebnis näher ran, sodass die Karte das Bild fast füllt." : "";
    const tip = !key && !qrStrong ? " Tipp: Mit der KI-Lesung (unten in der Kartei) werden Karten viel genauer gelesen." : "";
    let auto = false;
    if (useful(getForm())) try { auto = await saveCurrent(true); } catch (e) {}
    setStatus("#ocrStatus", (aiMsg ? aiMsg.replace(" Lese stattdessen auf dem Gerät.", " Auf dem Gerät gelesen.") + " " : "") +
      (n ? n + " Felder erkannt" + (src ? " (" + src + ")" : "") + (auto ? " und in der Kartei gespeichert" : "") + ". Bitte kurz prüfen, Änderungen mit «Speichern» sichern." : "Kaum Text erkannt. Bitte mit mehr Licht nochmals scannen oder Felder von Hand ausfüllen.") + small + (n < 6 ? tip : ""),
      aiMsg || small ? "warn" : n ? "ok" : "warn");
  } catch (e) {
    console.error(e);
    setStatus("#ocrStatus", "Die Texterkennung hat nicht geklappt. Prüfe die Internetverbindung (beim ersten Mal nötig) und versuche es nochmals.", "err");
  }
}

/* ================= Bearbeiten ================= */
function newCard() { return { id: "c" + Date.now().toString(36) + Math.random().toString(36).slice(2, 6), f: {}, front: null, back: null, isNew: true }; }
function getForm() { const o = {}; FIELDS.forEach(k => o[k] = ($("#f_" + k).value || "").trim()); return o; }
function setForm(o) { FIELDS.forEach(k => $("#f_" + k).value = (o && o[k]) || ""); }
function showEdit() {
  const c = state.cur;
  $("#imgFront").src = c.front ? blobUrl("ef", c.front) : ""; if (!c.front) $("#imgFront").removeAttribute("src");
  $("#imgBack").src = c.back ? blobUrl("eb", c.back) : ""; if (!c.back) $("#imgBack").removeAttribute("src");
  document.querySelectorAll("[data-retake]").forEach(b => b.textContent = c[b.dataset.retake] ? "Neu" : "Hinzufügen");
  $("#editBadge").textContent = c.isNew ? "Neue Karte" : "Gespeicherte Karte";
  $("#btnDel").hidden = !!c.isNew; $("#delConfirm").hidden = true;
  $("#rawText").textContent = c.raw || ""; $("#rawBox").hidden = !c.raw;
  setStatus("#editStatus", "");
  show("edit");
}
function openCard(c) {
  state.cur = { ...c, f: { ...(c.f || {}) }, isNew: false };
  setForm(state.cur.f); state.cur.savedJson = JSON.stringify(getForm()); $("#ocrBox").hidden = true; showEdit();
}
document.querySelectorAll("[data-retake]").forEach(b => b.addEventListener("click", () => { state.retake = true; openCam(b.dataset.retake); }));
$("#editBack").addEventListener("click", async () => {
  const c = state.cur;
  if (c && (c.dirty || c.isNew || c.savedJson !== JSON.stringify(getForm())) && (!c.isNew || useful(getForm()))) {
    try { if (await saveCurrent(true)) setStatus("#homeStatus", "«" + nameOf(getForm()) + "» automatisch gespeichert.", "ok"); } catch (e) {}
  }
  show("home");
});
$("#form").addEventListener("submit", e => e.preventDefault());

// Lohnt sich automatisches Speichern? (kein leeres Foto vom Boden o. ä.)
function useful(f) { return ["vorname", "nachname", "email", "mobil", "telefon", "web", "strasse"].some(k => f[k]) || (f.firma || "").replace(/\W/g, "").length >= 4; }
async function saveCurrent(quiet) {
  const c = state.cur; if (!c) return false; const f = getForm();
  if (!FIELDS.some(k => f[k]) && !c.front && !c.back) return false;
  const now = Date.now();
  const thumb = c.dirty || !c.thumb ? (c.front ? await makeThumb(c.front) : c.back ? await makeThumb(c.back) : null) : c.thumb;
  const rec = { id: c.id, f, front: c.front || null, back: c.back || null, thumb, raw: c.raw || "", created: c.created || now, updated: now };
  await dbPut(rec);
  if (window.KSDrive) KSDrive.changed();
  Object.assign(c, rec, { isNew: false, dirty: false });
  c.savedJson = JSON.stringify(f);
  $("#editBadge").textContent = "Gespeicherte Karte"; $("#btnDel").hidden = false;
  await loadCards();
  if (!quiet) setStatus("#homeStatus", "«" + nameOf(f) + "» gespeichert.", "ok");
  return true;
}
$("#btnSave").addEventListener("click", async () => {
  if (window.KSDrive) KSDrive.ensureToken(); // Anmeldung braucht einen Klick, darum hier
  try {
    if (!(await saveCurrent(false))) { setStatus("#editStatus", "Noch nichts zu speichern.", "warn"); return; }
    show("home");
  } catch (e) { setStatus("#editStatus", "Speichern hat nicht geklappt: " + (e && e.name === "QuotaExceededError" ? "Speicher voll." : "bitte nochmals versuchen."), "err"); }
});
$("#btnDel").addEventListener("click", () => { $("#delConfirm").hidden = false; $("#btnDel").hidden = true; });
$("#btnDelNo").addEventListener("click", () => { $("#delConfirm").hidden = true; $("#btnDel").hidden = false; });
$("#btnDelYes").addEventListener("click", async () => {
  if (window.KSDrive) KSDrive.ensureToken();
  try { await dbDel(state.cur.id); markDeleted([state.cur.id]); await loadCards(); if (window.KSDrive) KSDrive.changed(); setStatus("#homeStatus", "Karte gelöscht.", "ok"); show("home"); }
  catch (e) { setStatus("#editStatus", "Löschen hat nicht geklappt.", "err"); }
});

/* ================= vCard ================= */
function esc(v) { return String(v).replace(/\\/g, "\\\\").replace(/\n/g, "\\n").replace(/,/g, "\\,").replace(/;/g, "\\;"); }
function fold(line) {
  const out = []; let cur = "", bytes = 0; const enc = new TextEncoder();
  for (const ch of line) { const b = enc.encode(ch).length; if (bytes + b > (out.length ? 74 : 75)) { out.push(cur); cur = ""; bytes = 0; } cur += ch; bytes += b; }
  out.push(cur); return out.join("\r\n ");
}
function vcard(o, photoB64) {
  const L = ["BEGIN:VCARD", "VERSION:3.0"];
  const fn = [o.vorname, o.nachname].filter(Boolean).join(" ") || o.firma || "Kontakt";
  L.push("N:" + esc(o.nachname || "") + ";" + esc(o.vorname || "") + ";;;", "FN:" + esc(fn));
  if (o.firma || o.abteilung) L.push("ORG:" + esc(o.firma || "") + (o.abteilung ? ";" + esc(o.abteilung) : ""));
  if (o.funktion) L.push("TITLE:" + esc(o.funktion));
  if (o.mobil) L.push("TEL;TYPE=CELL:" + esc(o.mobil));
  if (o.telefon) L.push("TEL;TYPE=WORK,VOICE:" + esc(o.telefon));
  if (o.fax) L.push("TEL;TYPE=WORK,FAX:" + esc(o.fax));
  if (o.email) L.push("EMAIL;TYPE=INTERNET,WORK:" + esc(o.email));
  if (o.web) L.push("URL:" + esc(/^https?:\/\//i.test(o.web) ? o.web : "https://" + o.web));
  if (o.strasse || o.ort || o.plz || o.land) L.push("ADR;TYPE=WORK:;;" + esc(o.strasse || "") + ";" + esc(o.ort || "") + ";;" + esc(o.plz || "") + ";" + esc(o.land || ""));
  if (o.notiz) L.push("NOTE:" + esc(o.notiz));
  if (photoB64) L.push("PHOTO;ENCODING=b;TYPE=JPEG:" + photoB64);
  L.push("END:VCARD");
  return L.map(fold).join("\r\n") + "\r\n";
}
function fileBase(o) { return ([o.vorname, o.nachname].filter(Boolean).join(" ") || o.firma || "Kontakt").normalize("NFKD").replace(/[\u0300-\u036f]/g, "").replace(/[^A-Za-z0-9 _-]/g, "").trim().replace(/\s+/g, "_") || "Kontakt"; }
async function photoB64(blob) {
  if (!blob) return null;
  const c = scaleToCanvas(await loadBitmap(blob), 480);
  return c.toDataURL("image/jpeg", 0.7).split(",")[1];
}
function download(blob, name) {
  const a = document.createElement("a"); a.href = URL.createObjectURL(blob); a.download = name;
  document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 30000);
}
async function currentVcf() {
  const o = getForm(); const txt = vcard(o, await photoB64(state.cur.front));
  return new File([txt], fileBase(o) + ".vcf", { type: "text/vcard" });
}
$("#btnContact").addEventListener("click", async () => {
  const file = await currentVcf();
  download(file, file.name);
  setStatus("#editStatus", "vCard gespeichert. Tippe in der Download-Meldung auf «Öffnen» und wähle Kontakte.", "ok");
});
if (navigator.canShare) {
  try { if (navigator.canShare({ files: [new File(["x"], "t.vcf", { type: "text/vcard" })] })) $("#btnShare").hidden = false; } catch (e) {}
}
$("#btnShare").addEventListener("click", async () => {
  const file = await currentVcf();
  try { await navigator.share({ files: [file], title: file.name }); }
  catch (e) { if (e && e.name !== "AbortError") setStatus("#editStatus", "Teilen hat nicht geklappt. Nutze «Zu Kontakten».", "err"); }
});
$("#btnVcfAll").addEventListener("click", () => {
  if (noCards()) return;
  const txt = state.cards.map(c => vcard(c.f || {})).join("");
  download(new Blob([txt], { type: "text/vcard" }), "Visitenkarten.vcf");
  const n = state.cards.length;
  setStatus("#homeStatus", (n === 1 ? "1 Kontakt" : n + " Kontakte") + " als vCard heruntergeladen (Ordner «Downloads»). Am Computer nicht doppelklicken, sondern in Google Kontakte importieren: ", "ok");
  const a = document.createElement("a"); a.href = "https://contacts.google.com/"; a.target = "_blank"; a.rel = "noopener"; a.textContent = "Google Kontakte öffnen › Importieren";
  $("#homeStatus").appendChild(a);
});

/* ================= Excel ================= */
function loadScript(src) { return new Promise((res, rej) => { const s = document.createElement("script"); s.src = src; s.onload = res; s.onerror = rej; document.head.appendChild(s); }); }
const XCOLS = [["vorname", "Vorname"], ["nachname", "Nachname"], ["firma", "Firma"], ["funktion", "Funktion"], ["abteilung", "Abteilung"], ["mobil", "Mobile"], ["telefon", "Telefon Geschäft"], ["fax", "Fax"], ["email", "E-Mail"], ["web", "Website"], ["strasse", "Strasse"], ["plz", "PLZ"], ["ort", "Ort"], ["land", "Land"], ["notiz", "Notiz"]];
function stamp() { const d = new Date(); return d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0") + "-" + String(d.getDate()).padStart(2, "0"); }
function noCards() {
  if (state.cards.length) return false;
  setStatus("#homeStatus", "Auf diesem Gerät sind noch keine Karten. Jedes Gerät hat eigene Karten: auf dem Handy «Jetzt sichern» tippen, dann hier unter Google Drive «Aus Drive laden».", "warn");
  $("#homeStatus").scrollIntoView({ block: "center", behavior: "smooth" });
  return true;
}
$("#btnXlsx").addEventListener("click", async () => {
  if (noCards()) return;
  try {
    if (!window.XLSX) { setStatus("#homeStatus", "Excel wird vorbereitet …"); await loadScript("vendor/xlsx.full.min.js"); }
    const head = [...XCOLS.map(x => x[1]), "Erfasst am", "Rückseite"];
    const rows = state.cards.map(c => { const f = c.f || {}, r = {}; XCOLS.forEach(([k, h]) => r[h] = f[k] || ""); r["Erfasst am"] = fmtDate.format(new Date(c.created || Date.now())); r["Rückseite"] = c.back ? "ja" : "nein"; return r; });
    const ws = XLSX.utils.json_to_sheet(rows, { header: head });
    ws["!cols"] = [...XCOLS.map(([k]) => ({ wch: k === "notiz" ? 50 : ["strasse", "email", "firma"].includes(k) ? 28 : 16 })), { wch: 12 }, { wch: 10 }];
    ws["!autofilter"] = { ref: ws["!ref"] };
    const wb = XLSX.utils.book_new(); XLSX.utils.book_append_sheet(wb, ws, "Visitenkarten");
    const data = XLSX.write(wb, { type: "array", bookType: "xlsx" });
    const blob = new Blob([data], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" }), name = "Visitenkarten_" + stamp() + ".xlsx";
    download(blob, name);
    setStatus("#homeStatus", "Excel-Datei mit " + rows.length + (rows.length === 1 ? " Karte" : " Karten") + " heruntergeladen (Ordner «Downloads»). Nichts gekommen? ", "ok");
    // Ersatz-Link: ein echter Klick darauf lädt immer herunter, auch wenn der Browser den automatischen Download blockiert
    const a = document.createElement("a"); a.href = URL.createObjectURL(blob); a.download = name; a.textContent = "Hier klicken zum Herunterladen";
    $("#homeStatus").appendChild(a);
  } catch (e) { console.error(e); setStatus("#homeStatus", "Excel-Export hat nicht geklappt (" + (e && e.message || e) + "). Tippe unten auf «Neueste Version laden» und versuche es nochmals.", "err"); }
});

/* ================= Sicherung ================= */
const toDataUrl = b => b ? new Promise(r => { const fr = new FileReader(); fr.onload = () => r(fr.result); fr.readAsDataURL(b); }) : Promise.resolve(null);
const fromDataUrl = async d => d ? (await fetch(d)).blob() : null;
// Gelöschte Karten merken (id -> Zeitpunkt), damit die Löschung über Google Drive auf andere Geräte kommt
function getDeleted() { try { return JSON.parse(localStorage.getItem("ks-deleted") || "{}") || {}; } catch (e) { return {}; } }
function setDeleted(d) { try { localStorage.setItem("ks-deleted", JSON.stringify(d)); } catch (e) {} }
function markDeleted(ids, ts) { const d = getDeleted(), t = ts || Date.now(); ids.forEach(id => { if (!d[id] || d[id] < t) d[id] = t; }); setDeleted(d); }
async function buildBackup(extraDeleted) {
  const out = [];
  for (const c of state.cards) out.push({ ...c, front: await toDataUrl(c.front), back: await toDataUrl(c.back), thumb: await toDataUrl(c.thumb) });
  return { app: "kartenscan", version: 2, saved: Date.now(), cards: out, deleted: { ...getDeleted(), ...(extraDeleted || {}) } };
}
// Zusammenführen: neuere Fassung jeder Karte gewinnt, Löschungen werden übernommen. Gibt Anzahl neu/geändert und gelöscht zurück.
async function restoreBackup(j) {
  if (!j || j.app !== "kartenscan" || !Array.isArray(j.cards)) throw new Error("format");
  const remoteDel = j.deleted || {}, localDel = getDeleted();
  const have = new Map(state.cards.map(c => [c.id, c.updated || 0])); let n = 0, gone = 0;
  for (const [id, ts] of Object.entries(remoteDel)) {
    if (have.has(id) && have.get(id) <= ts) { await dbDel(id); have.delete(id); gone++; }
  }
  for (const [id, ts] of Object.entries(remoteDel)) if (!localDel[id] || localDel[id] < ts) localDel[id] = ts;
  setDeleted(localDel);
  const del = getDeleted();
  for (const c of j.cards) {
    if (!c.id || (del[c.id] && del[c.id] >= (c.updated || 0))) continue;
    if (have.has(c.id) && have.get(c.id) >= (c.updated || 0)) continue;
    await dbPut({ ...c, front: await fromDataUrl(c.front), back: await fromDataUrl(c.back), thumb: await fromDataUrl(c.thumb) }); n++;
  }
  await loadCards(); return { n, gone };
}
window.KS = { buildBackup, restoreBackup, setStatus, fmtDate, count: () => state.cards.length, ids: () => state.cards.map(c => c.id) };
$("#btnBackup").addEventListener("click", async () => {
  setStatus("#homeStatus", "Sicherung wird erstellt …");
  const out = [];
  for (const c of state.cards) out.push({ ...c, front: await toDataUrl(c.front), back: await toDataUrl(c.back), thumb: await toDataUrl(c.thumb) });
  const name = "Kartenscan_Sicherung_" + stamp() + ".json";
  const file = new File([JSON.stringify({ app: "kartenscan", version: 1, cards: out })], name, { type: "application/json" });
  // Direkt an Google Drive (Teilen-Menü) übergeben, sonst herunterladen
  let shared = false;
  try {
    if (navigator.canShare && navigator.canShare({ files: [file] })) {
      await navigator.share({ files: [file], title: name });
      shared = true;
    }
  } catch (e) { if (e && e.name === "AbortError") { setStatus("#homeStatus", "Sicherung abgebrochen."); return; } }
  if (!shared) download(file, name);
  try { localStorage.setItem("ks-lastBackup", String(Date.now())); localStorage.setItem("ks-lastBackupCount", String(out.length)); } catch (e) {}
  setStatus("#homeStatus", shared ? "Sicherung übergeben (" + out.length + " Karten). Wähle im Menü «Drive», dann landet sie in Google Drive." : "Sicherung gespeichert (" + out.length + " Karten). Lege die Datei in Google Drive ab.", "ok");
  backupHint();
});
function backupHint() {
  let last = 0, cnt = 0; try { last = +localStorage.getItem("ks-lastBackup") || 0; cnt = +localStorage.getItem("ks-lastBackupCount") || 0; } catch (e) {}
  const newCards = state.cards.length - cnt;
  const el = $("#backupInfo"); if (!el) return;
  if (!state.cards.length) { el.textContent = ""; el.className = "note"; return; }
  el.textContent = last ? "Letzte Sicherung: " + fmtDate.format(new Date(last)) + (newCards > 0 ? " · " + newCards + " neue Karte" + (newCards === 1 ? "" : "n") + " seither" : " · aktuell") : "Noch keine Sicherung gemacht.";
  el.className = "note" + (!last || newCards >= 5 ? " warnnote" : "");
}
$("#inRestore").addEventListener("change", async e => {
  const f = e.target.files && e.target.files[0]; e.target.value = ""; if (!f) return;
  try {
    const j = JSON.parse(await f.text()); if (!j || j.app !== "kartenscan" || !Array.isArray(j.cards)) throw new Error("format");
    let n = 0;
    const del = getDeleted();
    for (const c of j.cards) { if (!c.id) continue; delete del[c.id]; await dbPut({ ...c, front: await fromDataUrl(c.front), back: await fromDataUrl(c.back), thumb: await fromDataUrl(c.thumb) }); n++; }
    setDeleted(del); if (window.KSDrive) KSDrive.changed();
    await loadCards(); setStatus("#homeStatus", n + " Karten aus der Sicherung geladen.", "ok");
  } catch (err) { setStatus("#homeStatus", "Diese Datei ist keine Kartenscan-Sicherung.", "err"); }
});

/* ================= Installieren / Offline ================= */
let installEvt = null;
window.addEventListener("beforeinstallprompt", e => { e.preventDefault(); installEvt = e; $("#btnInstall").hidden = false; $("#installHint").textContent = ""; });
$("#btnInstall").addEventListener("click", async () => { if (!installEvt) return; installEvt.prompt(); await installEvt.userChoice.catch(() => {}); installEvt = null; $("#btnInstall").hidden = true; });
if (!matchMedia("(display-mode: standalone)").matches) $("#installHint").textContent = "Tipp: Im Chrome-Menü (⋮) «Zum Startbildschirm hinzufügen» wählen, dann startet Kartenscan wie eine normale App.";
if ("serviceWorker" in navigator && location.protocol === "https:") navigator.serviceWorker.register("sw.js").catch(() => {});
window.addEventListener("pagehide", stopCamera);
document.addEventListener("visibilitychange", () => { if (document.hidden && !$("#cam").hidden) stopCamera(); else if (!document.hidden && !$("#cam").hidden && !state.stream) startCamera(); });

$("#btnRefresh").addEventListener("click", async () => {
  setStatus("#homeStatus", "Lade neueste Version …");
  try { const regs = await navigator.serviceWorker.getRegistrations(); await Promise.all(regs.map(r => r.unregister())); } catch (e) {}
  try { const ks = await caches.keys(); await Promise.all(ks.filter(k => k.startsWith("ks-")).map(k => caches.delete(k))); } catch (e) {}
  location.replace(location.pathname + "?r=" + Date.now());
});
loadCards();
(window.requestIdleCallback || (f => setTimeout(f, 1500)))(() => ocrWorker().catch(() => {}));
})();
