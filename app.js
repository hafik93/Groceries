import { initializeApp } from "https://www.gstatic.com/firebasejs/11.0.2/firebase-app.js";
import {
  initializeFirestore, persistentLocalCache, persistentMultipleTabManager,
  collection, doc, setDoc, addDoc, updateDoc, deleteDoc, onSnapshot,
  query, orderBy, limit, writeBatch, increment
} from "https://www.gstatic.com/firebasejs/11.0.2/firebase-firestore.js";
import {
  getAuth, onAuthStateChanged, signInWithEmailAndPassword, signOut
} from "https://www.gstatic.com/firebasejs/11.0.2/firebase-auth.js";
import { firebaseConfig, EMAIL_DOMAIN, FAMILY_ID } from "./config.js";
import { SEED } from "./seed.js";

/* ---------- helpers ---------- */
const $ = (s, r = document) => r.querySelector(s);
const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const norm = s => String(s).toLowerCase().normalize("NFKD").replace(/[\u0300-\u036f]/g, "").trim();
const byName = (a, b) => a.name.localeCompare(b.name);

const CATS = [
  { id: "Vegetables", icon: "🥬" }, { id: "Fruits", icon: "🍎" }, { id: "Meat & Fish", icon: "🥩" },
  { id: "Dairy", icon: "🥛" }, { id: "Rice & Grains", icon: "🌾" }, { id: "Spices", icon: "🌶️" },
  { id: "Cooking Oil", icon: "🫒" }, { id: "Cleaning Products", icon: "🧼" },
  { id: "Personal Care", icon: "🧴" }, { id: "Other", icon: "🛍️" }
];
const catIcon = id => (CATS.find(c => c.id === id) || CATS[CATS.length - 1]).icon;
const catOptions = sel => CATS.map(c => `<option value="${esc(c.id)}"${c.id === sel ? " selected" : ""}>${c.icon} ${esc(c.id)}</option>`).join("");

function groupByCat(arr) {
  const m = new Map(CATS.map(c => [c.id, []]));
  for (const x of arr) (m.get(x.category) || m.get("Other")).push(x);
  return [...m].filter(([, a]) => a.length).map(([id, a]) => [id, a.sort(byName)]);
}
const catHeader = (id, n) => `<h3 class="cat"><span style="margin:0">${catIcon(id)}</span> ${esc(id)} <span>${n}</span></h3>`;

let toastTimer;
function toast(msg) {
  const t = $("#toast"); t.textContent = msg; t.classList.add("show");
  clearTimeout(toastTimer); toastTimer = setTimeout(() => t.classList.remove("show"), 2000);
}
const fail = e => { console.error(e); toast("Something went wrong: " + (e.code || e.message || e)); };

/* ---------- firebase ---------- */
const app = initializeApp(firebaseConfig);
const auth = getAuth(app);
const db = initializeFirestore(app, {
  // keeps working offline in the supermarket and syncs when the signal returns
  localCache: persistentLocalCache({ tabManager: persistentMultipleTabManager() })
});
const base = ["families", FAMILY_ID];
const colProducts = () => collection(db, ...base, "products");
const colItems = () => collection(db, ...base, "items");
const colHistory = () => collection(db, ...base, "history");
const itemRef = id => doc(db, ...base, "items", id);
const productRef = id => doc(db, ...base, "products", id);

/* ---------- state ---------- */
let products = [], items = [], history = [];
let loaded = { products: false, items: false, history: false };
let unsubs = [];
let tab = "add";
let addCat = "All", addQ = "", prodQ = "";
let builtTab = null;

const itemsById = () => new Map(items.map(i => [i.id, i]));

/* ---------- auth ---------- */
const loginEl = $("#login"), appEl = $("#app");

onAuthStateChanged(auth, user => {
  unsubs.forEach(u => u()); unsubs = [];
  loaded = { products: false, items: false, history: false };
  if (!user) { appEl.classList.add("hidden"); loginEl.classList.remove("hidden"); return; }
  loginEl.classList.add("hidden"); appEl.classList.remove("hidden");
  products = []; items = []; history = []; builtTab = null;
  render();
  const err = e => { console.error(e); toast("Sync problem: " + (e.code || e.message)); };
  unsubs.push(onSnapshot(colProducts(), snap => {
    products = snap.docs.map(d => ({ id: d.id, ...d.data(), _n: norm(d.data().name || "") }));
    if (!snap.metadata.fromCache || products.length) loaded.products = true;
    render();
  }, err));
  unsubs.push(onSnapshot(colItems(), snap => {
    items = snap.docs.map(d => ({ id: d.id, ...d.data() }));
    loaded.items = true; render();
  }, err));
  unsubs.push(onSnapshot(query(colHistory(), orderBy("completedAt", "desc"), limit(30)), snap => {
    history = snap.docs.map(d => ({ id: d.id, ...d.data() }));
    loaded.history = true; render();
  }, err));
});

$("#loginForm").addEventListener("submit", async e => {
  e.preventDefault();
  const u = $("#lu").value.trim().toLowerCase(), p = $("#lp").value;
  const email = u.includes("@") ? u : `${u}@${EMAIL_DOMAIN}`;
  const btn = $("#lbtn"), err = $("#lerr");
  err.textContent = ""; btn.disabled = true; btn.textContent = "Signing in…";
  try { await signInWithEmailAndPassword(auth, email, p); }
  catch (ex) {
    const bad = ["auth/invalid-credential", "auth/wrong-password", "auth/user-not-found", "auth/invalid-email"];
    err.textContent = bad.includes(ex.code) ? "Wrong username or password." :
      ex.code === "auth/network-request-failed" ? "No internet connection." :
      ex.code === "auth/too-many-requests" ? "Too many attempts. Try again in a few minutes." : "Sign-in failed: " + (ex.code || ex.message);
  }
  btn.disabled = false; btn.textContent = "Sign in";
});
$("#logout").addEventListener("click", () => { if (confirm("Sign out of this phone?")) signOut(auth); });

/* ---------- navigation ---------- */
$("#nav").addEventListener("click", e => {
  const b = e.target.closest("button[data-tab]"); if (!b) return;
  tab = b.dataset.tab; window.scrollTo(0, 0); render();
});
const view = $("#view");
function render() {
  document.querySelectorAll("#nav button").forEach(b => b.classList.toggle("active", b.dataset.tab === tab));
  const pending = items.filter(i => !i.checked).length;
  $("#b-list").textContent = items.length || "";
  $("#b-shop").textContent = pending || "";
  if (builtTab !== tab) { view.innerHTML = ""; builtTab = null; }
  ({ add: renderAdd, list: renderList, shop: renderShop, products: renderProducts, history: renderHistory })[tab]();
}
const loading = () => { view.innerHTML = `<div class="loading">Loading…</div>`; builtTab = null; };

/* ---------- search ---------- */
function filterProducts(q, cat) {
  q = norm(q);
  let r = products;
  if (cat && cat !== "All") r = r.filter(p => p.category === cat);
  if (q) {
    const toks = q.split(/\s+/);
    r = r.filter(p => toks.every(t => p._n.includes(t)));
    r = [...r].sort((a, b) => (b._n.startsWith(q) - a._n.startsWith(q)) || a.name.localeCompare(b.name));
  }
  return r;
}

/* ---------- ADD tab ---------- */
function renderAdd() {
  if (!loaded.products) return loading();
  if (builtTab !== "add") {
    view.innerHTML = `
      <div class="search"><input id="q" type="search" placeholder="Search products…" autocomplete="off" autocapitalize="none" autocorrect="off" spellcheck="false" enterkeyhint="search"><button id="qc" class="clear hidden" aria-label="Clear">✕</button></div>
      <div class="chips" id="chips">${["All", ...CATS.map(c => c.id)].map(c => `<button class="chip" data-c="${esc(c)}">${esc(c)}</button>`).join("")}</div>
      <div id="results"></div>`;
    const q = $("#q"); q.value = addQ;
    q.addEventListener("input", () => { addQ = q.value; $("#qc").classList.toggle("hidden", !addQ); updateAdd(); });
    $("#qc").addEventListener("click", () => { addQ = ""; q.value = ""; $("#qc").classList.add("hidden"); updateAdd(); q.focus(); });
    $("#chips").addEventListener("click", e => {
      const c = e.target.closest(".chip"); if (!c) return; addCat = c.dataset.c; updateAdd();
    });
    $("#results").addEventListener("click", e => {
      const n = e.target.closest("[data-new]");
      if (n) return openProductDialog(null, addQ.trim(), true);
      const seed = e.target.closest("[data-seed]");
      if (seed) return openSeedDialog();
      const r = e.target.closest("[data-pid]"); if (!r) return;
      const p = products.find(x => x.id === r.dataset.pid); if (!p) return;
      if (itemsById().has(p.id)) toast("Already on this week's list"); else addToList(p);
    });
    builtTab = "add";
  }
  updateAdd();
}
function updateAdd() {
  $("#qc").classList.toggle("hidden", !addQ);
  document.querySelectorAll("#chips .chip").forEach(c => c.classList.toggle("active", c.dataset.c === addCat));
  const inList = itemsById(), q = addQ.trim();
  const found = filterProducts(q, addCat);
  const row = p => {
    const it = inList.get(p.id);
    return `<button class="row${it ? " on" : ""}" data-pid="${p.id}">
      <span class="ico">${catIcon(p.category)}</span><span class="name">${esc(p.name)}</span>
      ${it ? `<span class="tag">✓ ${it.qty > 1 ? "×" + it.qty : "Added"}</span>` : `<span class="plus">+</span>`}</button>`;
  };
  let html = "";
  if (!products.length) {
    html = `<div class="empty"><div class="big">📦</div><p>Your product database is empty.</p>
      <button class="btn primary" data-seed>Load starter products</button>
      <p class="muted">or add your own with “Create” after typing a name.</p></div>`;
  } else if (q) {
    html = found.map(row).join("");
    if (!products.some(p => p._n === norm(q)))
      html += `<button class="row" data-new><span class="ico">➕</span><span class="name">Create “${esc(q)}” and add to list</span></button>`;
  } else {
    html = groupByCat(found).map(([id, arr]) => catHeader(id, arr.length) + arr.map(row).join("")).join("");
    if (!html) html = `<div class="empty">No products in this category yet.</div>`;
  }
  $("#results").innerHTML = html;
}

/* ---------- list actions ---------- */
function addToList(p) {
  if (itemsById().has(p.id)) return;
  setDoc(itemRef(p.id), { name: p.name, category: p.category, qty: 1, checked: false, addedAt: Date.now() }).catch(fail);
}
function changeQty(id, d) {
  const it = items.find(i => i.id === id); if (!it) return;
  if (it.qty + d < 1) return;
  updateDoc(itemRef(id), { qty: increment(d) }).catch(fail);
}
const removeItem = id => deleteDoc(itemRef(id)).catch(fail);
const setChecked = (id, v) => updateDoc(itemRef(id), { checked: v }).catch(fail);

/* ---------- LIST tab ---------- */
function renderList() {
  if (!loaded.items) return loading();
  if (builtTab !== "list") {
    view.innerHTML = `<div id="lst"></div>`;
    $("#lst").addEventListener("click", e => {
      const go = e.target.closest("[data-go]"); if (go) { tab = "add"; return render(); }
      const b = e.target.closest("[data-act]"); if (!b) return;
      const id = b.dataset.id;
      if (b.dataset.act === "inc") changeQty(id, 1);
      else if (b.dataset.act === "dec") changeQty(id, -1);
      else if (b.dataset.act === "rm") removeItem(id);
    });
    builtTab = "list";
  }
  if (!items.length) {
    $("#lst").innerHTML = `<div class="empty"><div class="big">📝</div><p>This week's list is empty.</p><button class="btn primary" data-go>Add products</button></div>`;
    return;
  }
  const row = i => `<div class="row${i.checked ? " done" : ""}">
      <span class="name">${esc(i.name)}${i.checked ? `<span class="sub">bought</span>` : ""}</span>
      <div class="stepper"><button data-act="dec" data-id="${i.id}" aria-label="Less">−</button><b>${i.qty}</b><button data-act="inc" data-id="${i.id}" aria-label="More">+</button></div>
      <button class="rm" data-act="rm" data-id="${i.id}" aria-label="Remove ${esc(i.name)}">✕</button></div>`;
  $("#lst").innerHTML = `<p class="muted" style="margin:4px 4px 0">${items.length} item${items.length === 1 ? "" : "s"} · shared live</p>` +
    groupByCat(items).map(([id, arr]) => catHeader(id, arr.length) + arr.map(row).join("")).join("") +
    `<button class="btn big" data-go style="margin-top:16px">➕ Add more products</button>`;
}

/* ---------- SHOP tab ---------- */
function renderShop() {
  if (!loaded.items) return loading();
  if (builtTab !== "shop") {
    view.innerHTML = `<div id="shp"></div>`;
    $("#shp").addEventListener("click", e => {
      const go = e.target.closest("[data-go]"); if (go) { tab = "add"; return render(); }
      if (e.target.closest("[data-finish]")) return openFinishDialog();
      const r = e.target.closest("[data-id]"); if (!r) return;
      const it = items.find(i => i.id === r.dataset.id); if (it) setChecked(it.id, !it.checked);
    });
    builtTab = "shop";
  }
  if (!items.length) {
    $("#shp").innerHTML = `<div class="empty"><div class="big">🛍️</div><p>Nothing to buy yet.</p><button class="btn primary" data-go>Add products</button></div>`;
    return;
  }
  const done = items.filter(i => i.checked), todo = items.filter(i => !i.checked);
  const pct = Math.round(done.length / items.length * 100);
  const row = i => `<button class="row${i.checked ? " done" : ""}" data-id="${i.id}">
      <span class="check">${i.checked ? "✓" : ""}</span><span class="name">${esc(i.name)}</span>
      ${i.qty > 1 ? `<span class="qty">×${i.qty}</span>` : ""}</button>`;
  let html = `<div class="progress"><div class="t"><span>${done.length} of ${items.length} bought</span><span>${pct}%</span></div>
    <div class="bar"><i style="width:${pct}%"></i></div></div>`;
  html += todo.length
    ? `<h3 class="cat">To buy <span>${todo.length}</span></h3>` + groupByCat(todo).map(([id, arr]) => `<h3 class="cat" style="margin-top:10px;font-size:13px">${catIcon(id)} ${esc(id)}</h3>` + arr.map(row).join("")).join("")
    : `<div class="empty" style="padding:24px"><div class="big">🎉</div><p><b>Everything is in the basket!</b></p></div>`;
  if (done.length) html += `<h3 class="cat">Purchased <span>${done.length}</span></h3>` + [...done].sort(byName).map(row).join("");
  html += `<button class="btn ${todo.length ? "" : "primary"} big" data-finish style="margin-top:22px">Complete Shopping &amp; Start New Week</button>`;
  $("#shp").innerHTML = html;
}

function openFinishDialog() {
  const done = items.filter(i => i.checked).length, left = items.length - done;
  openDialog(`<h2>Complete shopping?</h2>
    <p>${done} item${done === 1 ? "" : "s"} bought${left ? `, <b>${left} not bought</b>` : ""}.</p>
    <p class="muted">This week's list is saved to History and a fresh empty list starts. Your product database is not touched.</p>
    <div class="actions"><button class="btn" data-close>Cancel</button><button class="btn primary" id="go">Complete</button></div>`,
    d => $("#go", d).addEventListener("click", async () => {
      const list = items;
      if (!list.length) { d.close(); return toast("The list is empty"); }
      const batch = writeBatch(db);
      batch.set(doc(colHistory()), {
        completedAt: Date.now(),
        total: list.length, bought: list.filter(i => i.checked).length,
        items: list.map(i => ({ name: i.name, category: i.category, qty: i.qty, checked: !!i.checked }))
      });
      list.forEach(i => batch.delete(itemRef(i.id)));
      d.close(); tab = "add"; render();
      toast("Saved to History. New week started!");
      batch.commit().catch(fail);
    }));
}

/* ---------- PRODUCTS tab ---------- */
function renderProducts() {
  if (!loaded.products) return loading();
  if (builtTab !== "products") {
    view.innerHTML = `
      <div class="search"><input id="pq" type="search" placeholder="Search all products…" autocomplete="off" autocapitalize="none" autocorrect="off" spellcheck="false"><button id="pqc" class="clear hidden" aria-label="Clear">✕</button></div>
      <button class="btn primary big" id="newp" style="margin:0 0 4px">＋ New product</button>
      <div id="plist"></div>`;
    const q = $("#pq"); q.value = prodQ;
    q.addEventListener("input", () => { prodQ = q.value; updateProducts(); });
    $("#pqc").addEventListener("click", () => { prodQ = ""; q.value = ""; updateProducts(); q.focus(); });
    $("#newp").addEventListener("click", () => openProductDialog(null, prodQ.trim(), false));
    $("#plist").addEventListener("click", e => {
      const r = e.target.closest("[data-pid]"); if (!r) return;
      openProductDialog(products.find(p => p.id === r.dataset.pid), "", false);
    });
    builtTab = "products";
  }
  updateProducts();
}
function updateProducts() {
  $("#pqc").classList.toggle("hidden", !prodQ);
  const found = filterProducts(prodQ, "All");
  const row = p => `<button class="row" data-pid="${p.id}"><span class="ico">${catIcon(p.category)}</span><span class="name">${esc(p.name)}</span><span class="muted">Edit</span></button>`;
  let html = `<p class="muted" style="margin:8px 4px 0">${products.length} product${products.length === 1 ? "" : "s"}</p>`;
  if (!products.length) html += `<div class="empty"><div class="big">📦</div><p>No products yet.</p><button class="btn primary" id="seedbtn">Load starter products</button></div>`;
  else html += prodQ.trim() ? found.map(row).join("") : groupByCat(found).map(([id, arr]) => catHeader(id, arr.length) + arr.map(row).join("")).join("");
  $("#plist").innerHTML = html;
  const sb = $("#seedbtn"); if (sb) sb.addEventListener("click", openSeedDialog);
}

function openProductDialog(p, presetName, addAfter) {
  const isNew = !p;
  openDialog(`<h2>${isNew ? "New product" : "Edit product"}</h2>
    <form id="pf">
      <label for="pn">Name</label>
      <input id="pn" type="text" value="${esc(p ? p.name : presetName)}" maxlength="60" required autocapitalize="words" autocomplete="off">
      <label for="pc">Category</label>
      <select id="pc">${catOptions(p ? p.category : (addCat !== "All" ? addCat : "Other"))}</select>
      <div class="actions">
        ${isNew ? `<button type="button" class="btn" data-close>Cancel</button>` : `<button type="button" class="btn danger" id="del">Delete</button>`}
        <button type="submit" class="btn primary">${isNew && addAfter ? "Save & add" : "Save"}</button>
      </div>
      ${isNew ? "" : `<div class="actions" style="margin-top:8px"><button type="button" class="btn" data-close>Cancel</button></div>`}
    </form>`,
    d => {
      $("#pf", d).addEventListener("submit", async e => {
        e.preventDefault();
        const name = $("#pn", d).value.trim().replace(/\s+/g, " "), category = $("#pc", d).value;
        if (!name) return;
        const dup = products.find(x => x._n === norm(name) && (!p || x.id !== p.id));
        if (dup) { toast(`“${dup.name}” already exists`); return; }
        d.close();
        try {
          if (isNew) {
            const ref = doc(colProducts());
            const data = { name, category, createdAt: Date.now() };
            setDoc(ref, data).catch(fail);
            if (addAfter) { addToList({ id: ref.id, ...data }); addQ = ""; }
            toast(addAfter ? "Created and added" : "Product added");
          } else {
            updateDoc(productRef(p.id), { name, category }).catch(fail);
            toast("Saved");
          }
        } catch (ex) { fail(ex); }
      });
      const del = $("#del", d);
      if (del) del.addEventListener("click", () => {
        if (!confirm(`Delete “${p.name}” from the product database?\n(It stays on this week's list if already added.)`)) return;
        d.close(); deleteDoc(productRef(p.id)).then(() => toast("Deleted")).catch(fail);
      });
      setTimeout(() => { if (isNew) $("#pn", d).focus(); }, 50);
    });
}

function openSeedDialog() {
  const n = Object.values(SEED).reduce((a, l) => a + l.length, 0);
  openDialog(`<h2>Load starter products?</h2>
    <p>Adds about ${n} common grocery products across all categories. You can edit or delete any of them afterwards.</p>
    <div class="actions"><button class="btn" data-close>Cancel</button><button class="btn primary" id="go">Load</button></div>`,
    d => $("#go", d).addEventListener("click", async () => {
      const have = new Set(products.map(p => p._n));
      const batch = writeBatch(db); let c = 0;
      for (const [category, names] of Object.entries(SEED))
        for (const name of names) {
          if (have.has(norm(name))) continue;
          batch.set(doc(colProducts()), { name, category, createdAt: Date.now() }); c++;
        }
      d.close();
      if (!c) return toast("Already loaded");
      batch.commit().then(() => toast(`${c} products added`)).catch(fail);
    }));
}

/* ---------- HISTORY tab ---------- */
function renderHistory() {
  if (!loaded.history) return loading();
  builtTab = "history";
  if (!history.length) {
    view.innerHTML = `<div class="empty"><div class="big">🕘</div><p>No completed shopping trips yet.</p><p class="muted">Finished weeks appear here after you press “Complete Shopping &amp; Start New Week”.</p></div>`;
    return;
  }
  const open = new Set([...document.querySelectorAll("details.week[open]")].map(d => d.dataset.id));
  view.innerHTML = history.map(h => {
    const dt = new Date(h.completedAt);
    const date = dt.toLocaleDateString(undefined, { weekday: "short", day: "numeric", month: "short", year: "numeric" });
    const time = dt.toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit" });
    const lis = [...(h.items || [])].sort((a, b) => (b.checked - a.checked) || a.name.localeCompare(b.name))
      .map(i => `<li class="${i.checked ? "" : "no"}"><span>${i.checked ? "✅" : "⬜"}</span><span class="n">${esc(i.name)}</span>${i.qty > 1 ? `<span class="qty">×${i.qty}</span>` : ""}</li>`).join("");
    return `<details class="week" data-id="${h.id}"${open.has(h.id) ? " open" : ""}><summary><span style="flex:1">${esc(date)}<small>${esc(time)} · ${h.bought} of ${h.total} bought</small></span><span class="muted">▾</span></summary><ul>${lis}</ul></details>`;
  }).join("") + `<p class="muted" style="text-align:center">Showing the last 30 weeks.</p>`;
}

/* ---------- dialog helper ---------- */
const dlg = $("#dlg");
function openDialog(html, onMount) {
  dlg.innerHTML = html;
  dlg.querySelectorAll("[data-close]").forEach(b => b.addEventListener("click", () => dlg.close()));
  onMount && onMount(dlg);
  if (!dlg.open) dlg.showModal();
}
dlg.addEventListener("click", e => { if (e.target === dlg) dlg.close(); });

/* ---------- connection indicator ---------- */
const syncOnline = () => $("#offline").classList.toggle("hidden", navigator.onLine);
addEventListener("online", syncOnline); addEventListener("offline", syncOnline); syncOnline();
