import { initializeApp } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-app.js";
import {
  getFirestore, collection, doc, onSnapshot, setDoc, updateDoc, deleteDoc, addDoc, getDoc, serverTimestamp
} from "https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js";
import {
  getAuth, GoogleAuthProvider, signInWithPopup, signOut, onAuthStateChanged
} from "https://www.gstatic.com/firebasejs/10.12.2/firebase-auth.js";
import { firebaseConfig } from "./config.js";

const app = initializeApp(firebaseConfig);
const db = getFirestore(app);
const auth = getAuth(app);

const $ = (s) => document.querySelector(s);
const el = (tag, props = {}, ...kids) => {
  const n = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (k === "class") n.className = v;
    else if (k.startsWith("on")) n.addEventListener(k.slice(2), v);
    else if (v !== undefined && v !== null && v !== false) n.setAttribute(k, v);
  }
  for (const c of kids.flat()) if (c != null && c !== false) n.append(c);
  return n;
};

let items = [];
let filter = "all";
let user = null;
let ownerUid = null;
let editingId = null;
let loaded = false;

const isOwner = () => !!user && !!ownerUid && user.uid === ownerUid;
const myToken = (() => {
  try {
    let t = localStorage.getItem("lp-token");
    if (!t) { t = crypto.randomUUID(); localStorage.setItem("lp-token", t); }
    return t;
  } catch { return "sem-storage-" + Math.random().toString(36).slice(2); }
})();

function toast(msg) {
  const t = $("#toast");
  t.textContent = msg; t.hidden = false;
  clearTimeout(toast._t); toast._t = setTimeout(() => (t.hidden = true), 2600);
}

const TAKEN = new Set(["gift", "donation", "bought", "home"]);
const isTaken = (i) => TAKEN.has(i.status);
const safeUrl = (u) => (typeof u === "string" && /^https:\/\//i.test(u) ? u : null);

/* ---------- Dados ---------- */
onSnapshot(doc(db, "settings", "main"), (s) => {
  const d = s.data() || {};
  if (d.title) { $("#title").textContent = d.title; document.title = d.title; }
  if (d.subtitle) $("#subtitle").textContent = d.subtitle;
  if (d.eyebrow) $("#eyebrow").textContent = d.eyebrow;
  if (isOwner()) renderAdmin();
});

onSnapshot(doc(db, "config", "owner"), (s) => {
  ownerUid = s.exists() ? s.data().uid : null;
  renderAdmin(); render();
});

const loadTimer = setTimeout(() => {
  if (!loaded) $("#list").replaceChildren(el("div", { class: "status" }, "Não foi possível carregar a lista agora. Verifique a conexão e recarregue a página."));
}, 10000);

onSnapshot(collection(db, "items"), (snap) => {
  loaded = true; clearTimeout(loadTimer);
  items = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
  items.sort((a, b) => (a.room || "").localeCompare(b.room || "", "pt") || (a.order ?? 0) - (b.order ?? 0) || (a.name || "").localeCompare(b.name || "", "pt"));
  render();
}, (err) => {
  clearTimeout(loadTimer);
  $("#list").replaceChildren(el("div", { class: "status" }, "Erro ao carregar a lista: " + err.code));
});

/* ---------- Lista ---------- */
function render() {
  if (!loaded) return;
  const total = items.length;
  const taken = items.filter((i) => isTaken(i)).length;
  $("#progress").hidden = total === 0;
  $("#barFill").style.width = total ? (taken / total) * 100 + "%" : "0";
  $("#progressText").textContent = `${taken} de ${total} presentes já garantidos`;

  const list = $("#list");
  if (total === 0) {
    list.replaceChildren(el("div", { class: "empty" }, "A lista ainda está vazia. Quem organiza pode adicionar itens em “Sou quem fez a lista”, no fim da página."));
    return;
  }
  const visible = items.filter((i) => {
    const t = isTaken(i);
    return filter === "all" || (filter === "free" ? !t : t);
  });
  if (!visible.length) {
    list.replaceChildren(el("div", { class: "empty" }, filter === "free" ? "Todos os itens já foram garantidos. Obrigado!" : "Nenhum item reservado ainda."));
    return;
  }
  const rooms = new Map();
  for (const i of visible) {
    const r = i.room || "Outros";
    if (!rooms.has(r)) rooms.set(r, []);
    rooms.get(r).push(i);
  }
  const frag = [];
  for (const [room, list] of rooms) {
    const free = list.filter((i) => !isTaken(i)).length;
    frag.push(el("section", { class: "room" },
      el("div", { class: "room-head" }, el("h2", {}, room), el("small", {}, `${free} disponíve${free === 1 ? "l" : "is"}`)),
      el("div", { class: "grid" }, list.map(card))
    ));
  }
  list.replaceChildren(...frag);
}

function card(i) {
  const taken = isTaken(i);
  const stores = (i.stores || []).map((s) => {
    const u = safeUrl(s.url);
    return u ? el("a", { href: u, target: "_blank", rel: "noopener noreferrer" }, s.label || "Ver loja") : null;
  }).filter(Boolean);

  const foot = el("div", { class: "card-foot" });
  if (taken) {
    const who = i.by ? i.by : "Alguém";
    foot.append(i.status === "donation" || i.status === "home"
      ? el("span", { class: "pill home" }, `Doação de ${who}`)
      : el("span", { class: "pill gift" }, `Presente de ${who}`));
    if (i.token === myToken || isOwner()) {
      foot.append(el("button", { class: "linkbtn", onclick: () => unmark(i) }, "Desfazer"));
    }
  } else {
    foot.append(el("button", { class: "btn primary", onclick: () => openMark(i) }, "Quero dar este"));
  }
  if (isOwner()) {
    foot.append(
      el("button", { class: "linkbtn", onclick: () => startEdit(i) }, "Editar"),
      el("button", { class: "linkbtn", onclick: () => removeItem(i) }, "Excluir")
    );
  }

  const imgUrl = safeUrl(i.image);
  const img = el("div", { class: "img" });
  if (imgUrl) {
    const im = el("img", { src: imgUrl, alt: i.name || "", loading: "lazy", referrerpolicy: "no-referrer" });
    im.addEventListener("error", () => { img.replaceChildren((i.name || "?").trim().charAt(0).toUpperCase()); });
    img.append(im);
  } else img.append((i.name || "?").trim().charAt(0).toUpperCase());

  return el("article", { class: "card" + (taken ? " taken" : "") },
    img,
    el("div", { class: "card-top" }, el("h3", {}, i.name || "Item"), i.price ? el("span", { class: "price" }, i.price) : null),
    i.note ? el("p", {}, i.note) : null,
    stores.length ? el("div", { class: "stores" }, el("span", {}, "Onde comprar:"), stores) : null,
    foot
  );
}

document.querySelectorAll(".chip").forEach((c) => c.addEventListener("click", () => {
  filter = c.dataset.f;
  document.querySelectorAll(".chip").forEach((x) => x.setAttribute("aria-pressed", String(x === c)));
  render();
}));

/* ---------- Marcar ---------- */
let marking = null;
function openMark(i) {
  marking = i;
  $("#markTitle").textContent = i.name;
  $("#kindGift").checked = true;
  try { $("#markName").value = localStorage.getItem("lp-name") || ""; } catch { $("#markName").value = ""; }
  $("#markDialog").showModal();
}
$("#markDialog").addEventListener("close", async () => {
  if ($("#markDialog").returnValue !== "ok" || !marking) return;
  const i = marking; marking = null;
  const kind = document.querySelector('input[name="kind"]:checked').value;
  const name = $("#markName").value.trim().slice(0, 60);
  try { localStorage.setItem("lp-name", name); } catch {}
  try {
    await updateDoc(doc(db, "items", i.id), { status: kind, by: name, token: myToken, markedAt: serverTimestamp() });
    toast(kind === "donation" ? "Marcado como doação. Obrigado!" : "Marcado como presente. Obrigado!");
  } catch (e) {
    toast("Não foi possível marcar. Tente de novo.");
    console.error(e);
  }
});

async function unmark(i) {
  try {
    await updateDoc(doc(db, "items", i.id), { status: "free", by: "", token: "", markedAt: null });
    toast("Marcação desfeita.");
  } catch (e) { toast("Não foi possível desfazer."); console.error(e); }
}

/* ---------- Admin ---------- */
$("#adminLink").addEventListener("click", async () => {
  if (user) { $("#adminPanel").hidden = false; renderAdmin(); $("#adminPanel").scrollIntoView({ behavior: "smooth" }); return; }
  try { await signInWithPopup(auth, new GoogleAuthProvider()); }
  catch (e) { toast("Login cancelado ou bloqueado."); console.error(e); }
});

onAuthStateChanged(auth, (u) => {
  user = u;
  $("#adminPanel").hidden = !u;
  $("#adminLink").textContent = u ? "Painel de quem fez a lista" : "Sou quem fez a lista";
  renderAdmin(); render();
});

function renderAdmin() {
  const p = $("#adminPanel");
  if (!user) { p.hidden = true; return; }
  p.hidden = false;
  const logout = el("button", { class: "btn ghost", onclick: () => signOut(auth) }, "Sair");

  if (!ownerUid) {
    p.replaceChildren(
      el("h2", {}, "Assumir a lista"),
      el("p", { class: "lead" }, `Você entrou como ${user.email}. Ninguém é dono desta lista ainda. Ao confirmar, só esta conta poderá adicionar, editar e excluir itens.`),
      el("div", { class: "row" }, logout, el("button", { class: "btn primary", onclick: claim }, "Sou o dono da lista"))
    );
    return;
  }
  if (!isOwner()) {
    p.replaceChildren(el("p", { class: "lead" }, `A conta ${user.email} não é a dona desta lista.`), el("div", { class: "row" }, logout));
    return;
  }

  const editing = editingId ? items.find((x) => x.id === editingId) : null;
  const rooms = [...new Set(items.map((i) => i.room).filter(Boolean))];
  const f = el("form", { id: "itemForm", class: "admin", style: "padding:0;border:0" },
    el("h2", {}, editing ? "Editar item" : "Adicionar item"),
    el("div", { class: "two" },
      el("label", { class: "field" }, "Nome do item", el("input", { type: "text", id: "fName", required: true, maxlength: 120 })),
      el("label", { class: "field" }, "Cômodo / categoria", el("input", { type: "text", id: "fRoom", list: "roomList", placeholder: "Cozinha", maxlength: 60 })),
      el("label", { class: "field" }, "Preço aproximado", el("input", { type: "text", id: "fPrice", placeholder: "R$ 120", maxlength: 40 }))
    ),
    el("datalist", { id: "roomList" }, rooms.map((r) => el("option", { value: r }))),
    el("label", { class: "field" }, "Link da imagem (botão direito na foto do produto → Copiar endereço da imagem)", el("input", { type: "url", id: "fImage", placeholder: "https://…/foto.jpg", maxlength: 1000 })),
    el("label", { class: "field" }, "Detalhes (cor, tamanho, voltagem…)", el("input", { type: "text", id: "fNote", maxlength: 300 })),
    el("label", { class: "field" }, "Onde comprar — uma loja por linha: Nome | https://link",
      el("textarea", { id: "fStores", rows: 3, placeholder: "Tok&Stok | https://www.tokstok.com.br/...\nAmazon | https://www.amazon.com.br/..." })),
    el("div", { class: "row" },
      editing ? el("button", { type: "button", class: "btn ghost", onclick: () => { editingId = null; renderAdmin(); } }, "Cancelar edição") : null,
      el("button", { class: "btn primary", type: "submit" }, editing ? "Salvar alterações" : "Adicionar à lista")
    )
  );
  f.addEventListener("submit", saveItem);

  const s = el("details", {},
    el("summary", { style: "cursor:pointer;font-weight:600" }, "Título da página"),
    el("div", { class: "two", style: "margin-top:12px" },
      el("label", { class: "field" }, "Etiqueta", el("input", { type: "text", id: "sEyebrow", maxlength: 40 })),
      el("label", { class: "field" }, "Título", el("input", { type: "text", id: "sTitle", maxlength: 80 })),
      el("label", { class: "field" }, "Texto de apoio", el("input", { type: "text", id: "sSub", maxlength: 200 }))
    ),
    el("div", { class: "row", style: "margin-top:12px" }, el("button", { class: "btn primary", type: "button", onclick: saveSettings }, "Salvar título"))
  );

  const imp = el("details", {},
    el("summary", { style: "cursor:pointer;font-weight:600" }, "Importar vários itens de uma vez"),
    el("div", { style: "display:flex;flex-direction:column;gap:10px;margin-top:12px" },
      el("p", { class: "hint" }, "Um item por linha, separando as colunas por | (ou colando direto de uma planilha). Colunas: Nome | Link da imagem | Link da loja | outro link…"),
      el("p", { class: "hint" }, el("code", {}, "Jogo de panelas | https://site.com/panela.jpg | https://www.amazon.com.br/... | https://www.magazineluiza.com.br/...")),
      el("label", { class: "field" }, "Cômodo / categoria destes itens", el("input", { type: "text", id: "iRoom", list: "roomList", placeholder: "Cozinha", maxlength: 60 })),
      el("textarea", { id: "iText", rows: 6, "aria-label": "Itens para importar" }),
      el("div", { class: "row" }, el("button", { class: "btn primary", type: "button", onclick: importItems }, "Importar itens"))
    )
  );

  p.replaceChildren(
    el("div", { class: "row", style: "justify-content:space-between;align-items:center" },
      el("span", { class: "eyebrow" }, "Painel de quem fez a lista"), logout),
    f, imp, s
  );

  if (editing) {
    $("#fName").value = editing.name || "";
    $("#fRoom").value = editing.room || "";
    $("#fPrice").value = editing.price || "";
    $("#fNote").value = editing.note || "";
    $("#fImage").value = editing.image || "";
    $("#fStores").value = (editing.stores || []).map((x) => `${x.label} | ${x.url}`).join("\n");
  }
  $("#sEyebrow").value = $("#eyebrow").textContent;
  $("#sTitle").value = $("#title").textContent;
  $("#sSub").value = $("#subtitle").textContent;
}

async function claim() {
  try { await setDoc(doc(db, "config", "owner"), { uid: user.uid }); toast("Pronto, a lista é sua."); }
  catch (e) { toast("Esta lista já tem dono."); console.error(e); }
}

function parseStores(txt) {
  return txt.split("\n").map((l) => l.trim()).filter(Boolean).map((l) => {
    const [a, b] = l.includes("|") ? l.split("|") : ["", l];
    const url = (b || "").trim();
    const label = (a || "").trim() || storeName(url);
    return { label: label.slice(0, 40), url };
  }).filter((s) => safeUrl(s.url)).slice(0, 6);
}

const KNOWN_STORES = {
  "amazon": "Amazon", "magazineluiza": "Magalu", "magalu": "Magalu", "mercadolivre": "Mercado Livre",
  "americanas": "Americanas", "casasbahia": "Casas Bahia", "pontofrio": "Ponto", "tokstok": "Tok&Stok",
  "camicado": "Camicado", "leroymerlin": "Leroy Merlin", "shopee": "Shopee", "carrefour": "Carrefour",
  "etna": "Etna", "mobly": "Mobly", "madeiramadeira": "MadeiraMadeira", "havan": "Havan", "zarahome": "Zara Home",
};
function storeName(url) {
  try {
    const host = new URL(url).hostname.replace(/^www\./, "");
    const key = host.split(".")[0];
    return KNOWN_STORES[key] || key.charAt(0).toUpperCase() + key.slice(1);
  } catch { return "Loja"; }
}

async function importItems() {
  const room = $("#iRoom").value.trim() || "Outros";
  const lines = $("#iText").value.split("\n").map((l) => l.trim()).filter(Boolean);
  const rows = lines.map((l) => l.split(l.includes("\t") ? "\t" : "|").map((c) => c.trim()))
    .filter((c) => c[0] && !/^nome$/i.test(c[0]));
  if (!rows.length) { toast("Cole pelo menos uma linha com o nome do item."); return; }
  let ok = 0;
  for (const [idx, c] of rows.entries()) {
    const [name, image, ...links] = c;
    const stores = links.map((u) => ({ label: storeName(u), url: u })).filter((s) => safeUrl(s.url)).slice(0, 6);
    try {
      await addDoc(collection(db, "items"), {
        name: name.slice(0, 120), room, price: "", note: "", image: safeUrl(image) || "",
        stores, status: "free", by: "", token: "", order: Date.now() + idx,
      });
      ok++;
    } catch (e) { console.error(e); }
  }
  toast(`${ok} de ${rows.length} itens importados.`);
  if (ok === rows.length) $("#iText").value = "";
}

async function saveItem(e) {
  e.preventDefault();
  const data = {
    name: $("#fName").value.trim(),
    room: $("#fRoom").value.trim() || "Outros",
    price: $("#fPrice").value.trim(),
    note: $("#fNote").value.trim(),
    image: safeUrl($("#fImage").value.trim()) || "",
    stores: parseStores($("#fStores").value),
  };
  if (!data.name) return;
  try {
    if (editingId) {
      await updateDoc(doc(db, "items", editingId), data);
      editingId = null; toast("Item atualizado.");
    } else {
      await addDoc(collection(db, "items"), { ...data, status: "free", by: "", token: "", order: Date.now() });
      toast("Item adicionado.");
    }
    renderAdmin();
  } catch (err) { toast("Não foi possível salvar."); console.error(err); }
}

function startEdit(i) {
  editingId = i.id; renderAdmin();
  $("#adminPanel").scrollIntoView({ behavior: "smooth" });
}

const pendingDelete = new Set();
async function removeItem(i) {
  if (!pendingDelete.has(i.id)) {
    pendingDelete.add(i.id);
    toast(`Clique em “Excluir” de novo para apagar “${i.name}”.`);
    setTimeout(() => pendingDelete.delete(i.id), 4000);
    return;
  }
  pendingDelete.delete(i.id);
  try { await deleteDoc(doc(db, "items", i.id)); toast("Item excluído."); }
  catch (e) { toast("Não foi possível excluir."); console.error(e); }
}

async function saveSettings() {
  try {
    await setDoc(doc(db, "settings", "main"), {
      eyebrow: $("#sEyebrow").value.trim(), title: $("#sTitle").value.trim(), subtitle: $("#sSub").value.trim()
    });
    toast("Título salvo.");
  } catch (e) { toast("Não foi possível salvar."); console.error(e); }
}
