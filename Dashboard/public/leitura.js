// Aba Leitura: um leitor pessoal, sem feed nem algoritmo (detox de redes).
// · Artigos: Reading List do Notion (fonte da verdade) + texto limpo guardado para ler offline (banco do painel + IndexedDB)
// · Vídeos: "assistir depois" e canais seguidos por RSS do YouTube, num player sem vídeos sugeridos
// · Podcasts: assinaturas por RSS (ou link do Apple Podcasts), episódios e mini-player que lembra onde parou
// · Livros: Book Tracker do Notion (lendo agora, página atual, próximos, lidos no ano)
(() => {
  const $ = id => document.getElementById(id);
  const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const NOTION = "Notion", T_QUERY = "notion-query-data-sources", T_UPDATE = "notion-update-page", T_CREATE = "notion-create-pages";
  const V_LIST = "https://www.notion.so/67bbdea7e5854b01af80fa802f678747?v=b70731265f284ffa893e6a5b7d015888"; // Reading List · All
  const DS_LIST = "1d5404dc-4ab7-4ddb-923a-87417262981c";
  const V_BOOK = "https://www.notion.so/1bcb0f63216781f99a4aef058031ed7d?v=1bcb0f63216781258823000cbfbe682e"; // Books · Active
  const P = { txt: "leitura/textos/itens", st: "leitura/estado/itens", vid: "leitura/videos/itens", ch: "leitura/canais/itens", pod: "leitura/podcasts/itens", art: "leitura/artigos/itens" };
  const SNAP = "painel.snap.leitura", PREF = "painel.leitura.pref";
  const L = { started: false, mcp: null, db: null, list: [], books: [], arts: [], vids: [], chans: [], pods: [], st: {}, chFeed: {}, podFeed: {}, seg: "fila", loading: false, loadedAt: null, err: null, open: null };
  let pref = { size: 19, font: "serif", seg: "fila" };
  try { pref = Object.assign(pref, JSON.parse(localStorage.getItem(PREF) || "{}")); } catch {}
  L.seg = pref.seg || "fila";
  const savePref = () => { try { localStorage.setItem(PREF, JSON.stringify(pref)); } catch {} };
  const todayISO = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`; };
  const pageId = url => { const x = String(url || "").split(/[?#]/)[0]; const u = x.match(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i); if (u) return u[0].replace(/-/g, ""); const m = [...x.matchAll(/[0-9a-f]{32}/gi)].pop(); return m ? m[0] : ""; };
  const host = u => { try { return new URL(u).hostname.replace(/^www\./, ""); } catch { return ""; } };
  const mins = w => Math.max(1, Math.round((w || 0) / 230));
  const hms = s => { s = Math.max(0, Math.round(s || 0)); const h = Math.floor(s / 3600), m = Math.floor(s % 3600 / 60), x = s % 60; return h ? `${h}:${String(m).padStart(2, "0")}:${String(x).padStart(2, "0")}` : `${m}:${String(x).padStart(2, "0")}`; };
  const when = iso => { if (!iso) return ""; const d = new Date(iso); if (isNaN(d)) return ""; const days = Math.round((Date.now() - d) / 864e5); return days <= 0 ? "hoje" : days === 1 ? "ontem" : days < 7 ? `há ${days} dias` : d.toLocaleDateString("pt-BR", { day: "2-digit", month: "short" }); };
  const hash = s => { let h = 0; for (const c of String(s)) h = (h * 31 + c.charCodeAt(0)) | 0; return (h >>> 0).toString(36); };
  let tt; const toast = (t, btn) => { const el = $("toast"); if (!el) return; el.innerHTML = esc(t) + (btn ? ` <button type="button" class="linkbtn" id="lt-toast-b">${esc(btn[0])}</button>` : ""); el.hidden = false; if (btn) $("lt-toast-b").onclick = btn[1]; clearTimeout(tt); tt = setTimeout(() => { el.hidden = true; }, 4200); };
  const setStatus = (t, k) => { const el = $("lt-status"); if (el) { el.textContent = t; el.className = "pill" + (k ? " " + k : ""); } };

  // ---------- IndexedDB: textos e capas para ler sem rede ----------
  const idb = (() => {
    let dbp = null;
    const open = () => dbp || (dbp = new Promise((ok, bad) => { const r = indexedDB.open("painel-leitura", 1); r.onupgradeneeded = () => r.result.createObjectStore("txt"); r.onsuccess = () => ok(r.result); r.onerror = () => bad(r.error); }));
    const tx = async (mode, fn) => { const db = await open(); return new Promise((ok, bad) => { const t = db.transaction("txt", mode), st = t.objectStore("txt"), r = fn(st); t.oncomplete = () => ok(r && r.result); t.onerror = () => bad(t.error); }); };
    return { get: k => tx("readonly", s => s.get(k)).catch(() => null), set: (k, v) => tx("readwrite", s => s.put(v, k)).catch(() => null), keys: () => tx("readonly", s => s.getAllKeys()).catch(() => []) };
  })();
  let offline = new Set();
  idb.keys().then(k => { offline = new Set(k || []); if (L.started) render(); });

  // ---------- servidor ----------
  async function fetchVia(url, mode) {
    const { api } = await import("/data.js");
    return api("fetch", { method: "POST", body: { url, mode } });
  }
  async function call(tool, input, opts) {
    try { return await L.mcp.callTool(NOTION, tool, input, opts); }
    catch (e) { if (e && e.retryable) { await new Promise(r => setTimeout(r, 1200)); return L.mcp.callTool(NOTION, tool, input, opts); } throw e; }
  }
  const payloadOf = res => { let p = res && (res.payload ?? res.content?.[0]?.text); if (typeof p === "string") { try { p = JSON.parse(p); } catch {} } return p; };
  async function queryView(view) {
    const out = []; let cursor = null, n = 0;
    do { const data = { mode: "view", view_url: view, page_size: 100 }; if (cursor) data.start_cursor = cursor; const p = payloadOf(await call(T_QUERY, { data }, { cache: { staleTime: 30000 } })); if (!p || !Array.isArray(p.results)) throw { code: "tool_error" }; out.push(...p.results); cursor = p.has_more ? p.next_cursor : null; n++; } while (cursor && n < 10);
    return out;
  }
  const errCopy = e => e && (e.code === "object_not_found" || /not.?found|404/i.test(e.message || "")) ? "O painel não tem acesso a essa base no Notion: compartilhe-a com a integração do painel." : (e && e.message) || "Falha ao ler o Notion.";

  // ---------- normalização ----------
  const KIND = t => /podcast/i.test(t || "") ? "podcast" : /film|tv/i.test(t || "") ? "tela" : "artigo";
  const ST_DONE = ["Finished"], ST_DOING = ["Reading", "Listening", "Watching"];
  function normItem(r) {
    const url = r.Link || r["userDefined:URL"] || "";
    return { id: pageId(r.url), page: r.url, title: (r.Name || "(sem título)").replace(/\*\*/g, ""), link: url, kind: KIND(r.Type), type: r.Type || "Article", status: r.Status || "Ready to Start", done: ST_DONE.includes(r.Status), doing: ST_DOING.includes(r.Status), site: r.Publisher || host(url), summary: r.Summary || "", added: r.createdTime || "" };
  }
  function normBook(r) { return { id: pageId(r.url), page: r.url, title: (r.Name || "(sem nome)").replace(/\*\*/g, ""), author: r.Author || "", status: r.Status || "", cur: +r["Current Page"] || 0, tot: +r["Total Page"] || 0, done: r.Status === "Read", reading: r.Status === "Reading", completed: r["date:Completed Date:start"] || null }; }
  // artigos salvos no painel quando o Notion não aceitou (mesma forma)
  const artItems = () => L.arts.map(a => ({ id: a.id, page: "", title: a.title, link: a.link, kind: "artigo", type: "Article", status: a.done ? "Finished" : a.doing ? "Reading" : "Ready to Start", done: !!a.done, doing: !!a.doing, site: a.site || host(a.link), summary: "", added: a.added, local: true }));
  const items = () => L.list.concat(artItems());
  const stOf = id => L.st[id] || {};

  // ---------- leitura dos dados ----------
  function snapLoad() { try { const j = JSON.parse(localStorage.getItem(SNAP) || "null"); if (j) { L.list = j.list || []; L.books = j.books || []; L.loadedAt = j.at || null; } } catch {} }
  function snapSave() { try { localStorage.setItem(SNAP, JSON.stringify({ at: Date.now(), list: L.list, books: L.books })); } catch {} }
  async function load(force) {
    if (L.loading) return; L.loading = true; setStatus(L.loadedAt ? "Atualizando…" : "Lendo o Notion…", ""); if (!L.loadedAt) render();
    try {
      const mcp = L.mcp || await window.claude?.use?.("mcp");
      if (!mcp) { setStatus("Sem conexão com o Notion", "warn"); return; }
      L.mcp = mcp; if (force) { try { await mcp.invalidate(NOTION, T_QUERY); } catch {} }
      const [a, b] = await Promise.allSettled([queryView(V_LIST), queryView(V_BOOK)]);
      if (a.status === "fulfilled") L.list = a.value.map(normItem).filter(x => x.id);
      if (b.status === "fulfilled") L.books = b.value.map(normBook).filter(x => x.id);
      L.err = a.status === "rejected" ? a.reason : b.status === "rejected" ? b.reason : null;
      if (a.status === "fulfilled" || b.status === "fulfilled") { L.loadedAt = Date.now(); snapSave(); }
      setStatus(L.err ? (a.status === "rejected" && b.status === "rejected" ? "Falha ao ler o Notion" : "Notion · leitura parcial") : `Notion · ${new Date().toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" })}`, L.err ? "warn" : "live");
    } finally { L.loading = false; render(); }
  }
  async function initDb() {
    const db = await window.claude?.use?.("db"); if (!db) return; L.db = db;
    const live = (path, key, fn) => db.collection(path).limit(2000).onSnapshot(q => { L[key] = q.docs.map(d => Object.assign({ id: d.id }, d.data())); if (fn) fn(); if (L.started) render(); }, () => {});
    live(P.vid, "vids"); live(P.ch, "chans", () => loadChannels()); live(P.pod, "pods", () => loadPods()); live(P.art, "arts");
    db.collection(P.st).limit(4000).onSnapshot(q => { L.st = Object.fromEntries(q.docs.map(d => [d.id, d.data()])); if (L.started) render(); }, () => {});
  }
  const setSt = (id, patch) => { L.st[id] = Object.assign({}, L.st[id], patch, { at: Date.now() }); if (L.db) L.db.doc(`${P.st}/${id}`).set(L.st[id]).catch(() => {}); };

  // ---------- render ----------
  const SEGS = [["fila", "Fila"], ["artigos", "Artigos"], ["videos", "Vídeos"], ["podcasts", "Podcasts"], ["livros", "Livros"]];
  const ICON = {
    artigo: `<svg viewBox="0 0 24 24"><path d="M6 4.5h9l3 3V19a.5.5 0 0 1-.5.5h-11A.5.5 0 0 1 6 19z M9 10h6M9 13.5h6M9 17h4" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"/></svg>`,
    video: `<svg viewBox="0 0 24 24"><rect x="3.5" y="5.5" width="17" height="13" rx="3" fill="none" stroke="currentColor" stroke-width="1.7"/><path d="M10.5 9.5v5l4-2.5z" fill="currentColor"/></svg>`,
    podcast: `<svg viewBox="0 0 24 24"><rect x="9" y="3.5" width="6" height="10" rx="3" fill="none" stroke="currentColor" stroke-width="1.7"/><path d="M6 11a6 6 0 0 0 12 0M12 17v3.5" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"/></svg>`,
    livro: `<svg viewBox="0 0 24 24"><path d="M12 7c-2-1.6-4.7-2-8-1.5v12.5c3.3-.5 6 0 8 1.5 2-1.5 4.7-2 8-1.5V5.5c-3.3-.5-6-.1-8 1.5zM12 7v12.5" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linejoin="round"/></svg>`,
    pdf: `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 3.5h8.5L18 7v13.5H6z M14.5 3.5V7H18" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round"/><path d="M9 12h6M9 15.5h4" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/></svg>`,
    off: `<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M8 2.5v7.5M5 7l3 3 3-3M3.5 12.5h9" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/></svg>`,
  };
  function render() {
    if (!L.started) return;
    document.querySelectorAll("#lt-seg [data-lseg]").forEach(b => b.setAttribute("aria-pressed", String(b.dataset.lseg === L.seg)));
    const body = $("lt-body"); if (!body) return;
    if (!L.loadedAt && L.loading && !items().length) { body.innerHTML = window.painelSkel ? window.painelSkel(5) : ""; return; }
    body.innerHTML = L.seg === "artigos" ? artigosHtml() : L.seg === "videos" ? videosHtml() : L.seg === "podcasts" ? podsHtml() : L.seg === "livros" ? livrosHtml() : filaHtml();
    fillCardImgs();
  }
  // ---------- cards em baralho (tons pastel, título em serifa, imagem que some na cor) ----------
  const PC = ["green", "pink", "blue", "peach", "lilac", "lemon"];
  const pcOf = id => PC[parseInt(hash(id), 36) % PC.length];
  const IC_EYE = `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M2.5 12s3.5-6.5 9.5-6.5S21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12z" fill="none" stroke="currentColor" stroke-width="1.6"/><circle cx="12" cy="12" r="2.8" fill="none" stroke="currentColor" stroke-width="1.6"/></svg>`;
  const IC_CLK = `<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="8.5" fill="none" stroke="currentColor" stroke-width="1.6"/><path d="M12 7.5V12l3 2" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/></svg>`;
  const pcard = ({ id, act, by, title, foot, pct, img, icon }) => `<button type="button" class="lt-pc pc-${pcOf(id)}" ${act}><span class="lt-pc-img" data-pcimg="${esc(id)}">${img ? `<img alt="" loading="lazy" src="${esc(img)}" onerror="this.remove()">` : ""}<span class="lt-pc-ic">${icon}</span></span><span class="lt-pc-by">${esc(by || "")}</span><span class="lt-pc-t">${esc(title)}</span><span class="lt-pc-f">${foot}</span>${pct > .02 && pct < 1 ? `<span class="lt-pc-bar"><i style="width:${Math.round(pct * 100)}%"></i></span>` : ""}</button>`;
  const artCard = it => { const s = stOf(it.id), p = it.done ? 1 : s.pos || 0;
    return pcard({ id: it.id, act: `data-lopen="${esc(it.id)}"`, by: s.pdf ? "PDF" : it.site, title: it.title, pct: p, img: s.img || "", icon: s.pdf ? ICON.pdf : ICON.artigo,
      foot: `${s.words ? `<span>${IC_CLK}${mins(s.words)} min</span>` : ""}<span>${IC_EYE}${it.done ? "lido" : p > .02 ? Math.round(p * 100) + "%" : "novo"}</span>${offline.has(it.id) ? `<span title="Disponível offline">${ICON.off}</span>` : ""}` }); };
  const bookPc = b => { const p = b.tot ? Math.min(1, b.cur / b.tot) : 0;
    return pcard({ id: b.id, act: `data-lbook="${esc(b.id)}"`, by: b.author, title: b.title, pct: p, img: "", icon: ICON.livro,
      foot: `${b.tot ? `<span>${ICON.livro}pág. ${b.cur} de ${b.tot}</span><span>${IC_EYE}${Math.round(p * 100)}%</span>` : `<span>${esc(b.status)}</span>`}` }); };
  // baralho: fechado, os cards ficam empilhados (aparece a faixa de cima de cada um); aberto, em lista
  L.decks = L.decks || {};
  const deck = (key, list, card, open0) => {
    if (!list.length) return "";
    const open = L.decks[key] ?? open0, n = list.length;
    return `<div class="lt-deck${open || n === 1 ? " open" : ""}" data-deck="${key}">${n > 1 ? `<button type="button" class="lt-deck-tg" data-ldeck="${key}" aria-expanded="${!!open}"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="${open ? "M6 9.5l6 6 6-6" : "M6 14.5l6-6 6 6"}" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>${open ? "Recolher" : `Mostrar todos (${n})`}</button>` : ""}<div class="lt-deck-c">${(open ? list : list.slice(0, 6)).map((x, i) => card(x).replace('class="lt-pc ', `style="--i:${i}" class="lt-pc `)).join("")}</div></div>`;
  };
  // imagem do artigo vem do texto salvo (IndexedDB); guarda no estado para os próximos desenhos
  function fillCardImgs() {
    document.querySelectorAll("#lt-body .lt-pc-img[data-pcimg]:not(:has(img))").forEach(el => {
      const id = el.dataset.pcimg; if (!offline.has(id) || stOf(id).noimg) return;
      idb.get(id).then(d => { if (d && d.image) { L.st[id] = Object.assign({}, L.st[id], { img: d.image }); if (el.isConnected && !el.querySelector("img")) el.insertAdjacentHTML("afterbegin", `<img alt="" src="${esc(d.image)}" onerror="this.remove()">`); } else L.st[id] = Object.assign({}, L.st[id], { noimg: 1 }); });
    });
  }
  const ytThumb = v => `https://i.ytimg.com/vi/${encodeURIComponent(v)}/mqdefault.jpg`;
  const vidRow = v => { const s = stOf("yt_" + v.vid), p = s.dur ? (s.pos || 0) / s.dur : 0; return `<button type="button" class="lt-vrow" data-lvid="${esc(v.vid)}"><span class="lt-thumb"><img loading="lazy" alt="" src="${ytThumb(v.vid)}">${s.dur ? `<span class="lt-dur">${hms(s.dur)}</span>` : ""}${p > .02 ? `<span class="lt-bar"><i style="width:${Math.round(p * 100)}%"></i></span>` : ""}</span><span class="lt-tx"><span class="lt-t">${esc(v.title || "Vídeo")}</span><span class="lt-m">${esc([v.channel, v.done ? "visto" : "", v.published ? when(v.published) : ""].filter(Boolean).join(" · "))}</span></span></button>`; };
  const epRow = (e, pod) => { const s = stOf("ep_" + hash(e.audio)), p = s.dur ? (s.pos || 0) / s.dur : 0; return `<button type="button" class="lt-row" data-lep="${esc(e.audio)}" data-lpod="${esc(pod.id)}"><span class="lt-ic p">${pod.image ? `<img alt="" loading="lazy" src="${esc(pod.image)}">` : ICON.podcast}</span><span class="lt-tx"><span class="lt-t">${esc(e.title)}</span><span class="lt-m">${esc([pod.title, when(e.date), e.dur ? hms(e.dur) : "", s.done ? "ouvido" : p > .02 ? `faltam ${hms((s.dur || 0) - (s.pos || 0))}` : ""].filter(Boolean).join(" · "))}</span>${p > .02 && !s.done ? `<span class="lt-bar"><i style="width:${Math.round(p * 100)}%"></i></span>` : ""}</span></button>`; };
  function filaHtml() {
    const arts = items().filter(i => i.kind === "artigo" && !i.done);
    const vids = L.vids.filter(v => !v.done);
    const eps = allEpisodes().filter(x => !stOf("ep_" + hash(x.e.audio)).done && stOf("ep_" + hash(x.e.audio)).pos > 0);
    const reading = L.books.filter(b => b.reading);
    // continuar: o último item aberto que não terminou
    const last = Object.entries(L.st).filter(([k, s]) => s.at && !s.done && (s.pos || 0) > 0).sort((a, b) => b[1].at - a[1].at)[0];
    let cont = "";
    if (last) {
      const [k] = last, it = items().find(i => i.id === k), v = k.startsWith("yt_") && L.vids.find(x => "yt_" + x.vid === k), ep = k.startsWith("ep_") && allEpisodes().find(x => "ep_" + hash(x.e.audio) === k);
      const s = last[1], pct = s.dur ? s.pos / s.dur : s.pos;
      if (it) cont = `<button type="button" class="lt-cont card" data-lopen="${esc(it.id)}"><span class="lt-ic a">${ICON.artigo}</span><span class="lt-tx"><span class="eyebrow">Continuar lendo</span><span class="lt-t">${esc(it.title)}</span><span class="lt-bar"><i style="width:${Math.round(pct * 100)}%"></i></span></span></button>`;
      else if (v) cont = `<button type="button" class="lt-cont card" data-lvid="${esc(v.vid)}"><span class="lt-thumb sm"><img alt="" src="${ytThumb(v.vid)}"></span><span class="lt-tx"><span class="eyebrow">Continuar assistindo</span><span class="lt-t">${esc(v.title)}</span><span class="lt-bar"><i style="width:${Math.round(pct * 100)}%"></i></span></span></button>`;
      else if (ep) cont = `<button type="button" class="lt-cont card" data-lep="${esc(ep.e.audio)}" data-lpod="${esc(ep.pod.id)}"><span class="lt-ic p">${ep.pod.image ? `<img alt="" src="${esc(ep.pod.image)}">` : ICON.podcast}</span><span class="lt-tx"><span class="eyebrow">Continuar ouvindo</span><span class="lt-t">${esc(ep.e.title)}</span><span class="lt-bar"><i style="width:${Math.round(pct * 100)}%"></i></span></span></button>`;
    }
    const words = arts.reduce((n, i) => n + (stOf(i.id).words || 0), 0);
    const stats = `<div class="lt-stats">${[["artigos", arts.length, arts.length === 1 ? "artigo" : "artigos", words ? `~${mins(words)} min` : ""], ["videos", vids.length, vids.length === 1 ? "vídeo" : "vídeos", ""], ["podcasts", eps.length, eps.length === 1 ? "episódio em curso" : "episódios em curso", ""], ["livros", reading.length, reading.length === 1 ? "livro lendo" : "livros lendo", ""]].map(([seg, n, l, x]) => `<button type="button" class="lt-stat" data-lseg="${seg}"><b>${n}</b><span>${l}${x ? ` · ${x}` : ""}</span></button>`).join("")}</div>`;
    const novos = channelVideos().filter(x => !L.vids.some(v => v.vid === x.vid)).slice(0, 4);
    return `${cont}${stats}
      <section class="card lt-sec"><div class="card-head"><div><h3>Para ler</h3><p class="hint">Da sua Reading List no Notion e do que você salvou aqui. Toque para abrir no leitor.</p></div>${arts.length ? `<button type="button" class="btn ghost sm" data-ldl>Baixar para offline</button>` : ""}</div>${arts.length ? `${deck("fila", arts.slice(0, 8), artCard, false)}${arts.length > 8 ? `<button type="button" class="linkbtn" data-lseg="artigos">Ver todos (${arts.length})</button>` : ""}` : `<p class="empty">Nada na fila. Use <b>+ Salvar</b> para guardar um link.</p>`}</section>
      ${vids.length ? `<section class="card lt-sec"><div class="card-head"><div><h3>Assistir depois</h3></div></div><div class="lt-vlist">${vids.slice(0, 4).map(vidRow).join("")}</div></section>` : ""}
      ${novos.length ? `<section class="card lt-sec"><div class="card-head"><div><h3>Novos dos seus canais</h3><p class="hint">Só dos canais que você segue, em ordem de publicação. Nada de recomendação.</p></div></div><div class="lt-vlist">${novos.map(vidRow).join("")}</div></section>` : ""}
      ${reading.length ? `<section class="card lt-sec"><div class="card-head"><div><h3>Lendo agora</h3></div></div><div class="lt-books">${reading.map(bookCard).join("")}</div></section>` : ""}`;
  }
  function artigosHtml() {
    const all = items().filter(i => i.kind === "artigo"), f = L.af || "fila";
    const list = all.filter(i => f === "fila" ? !i.done : f === "lidos" ? i.done : true).sort((a, b) => (b.doing - a.doing) || String(b.added).localeCompare(String(a.added)));
    const tela = items().filter(i => i.kind === "tela" && !i.done);
    return `<section class="card lt-sec"><div class="card-head"><div><h3>Artigos</h3><p class="hint">${all.filter(i => !i.done).length} na fila · ${all.filter(i => i.done).length} lidos · ${all.filter(i => offline.has(i.id)).length} offline</p></div><div class="seg" role="group">${[["fila", "Fila"], ["lidos", "Lidos"], ["todos", "Todos"]].map(([k, l]) => `<button type="button" data-laf="${k}" aria-pressed="${f === k}">${l}</button>`).join("")}</div></div>
      ${list.length ? deck("art", list, artCard, true) : `<p class="empty">Nada aqui.</p>`}</section>
      ${tela.length ? `<section class="card lt-sec"><div class="card-head"><div><h3>Filmes e séries</h3><p class="hint">Da Reading List (tipo Film/TV Series).</p></div></div><div class="lt-list">${tela.map(i => `<a class="lt-row" href="${esc(i.page)}" target="_blank" rel="noopener"><span class="lt-ic v">${ICON.video}</span><span class="lt-tx"><span class="lt-t">${esc(i.title)}</span><span class="lt-m">${esc([i.type, i.site].filter(Boolean).join(" · "))}</span></span></a>`).join("")}</div></section>` : ""}`;
  }
  function videosHtml() {
    const later = L.vids.filter(v => !v.done), seen = L.vids.filter(v => v.done);
    const novos = channelVideos().slice(0, 24);
    return `<section class="card lt-sec"><div class="card-head"><div><h3>Assistir depois</h3><p class="hint">O player abre sem vídeos sugeridos e para no fim. Retoma de onde você parou.</p></div></div>${later.length ? `<div class="lt-vlist">${later.map(vidRow).join("")}</div>` : `<p class="empty">Cole um link do YouTube em <b>+ Salvar</b>.</p>`}</section>
      <section class="card lt-sec"><div class="card-head"><div><h3>Canais que você segue</h3><p class="hint">Os vídeos novos chegam pelo RSS de cada canal, em ordem cronológica.</p></div></div>
        ${L.chans.length ? `<div class="lt-chips">${L.chans.map(c => `<span class="chip">${esc(c.name || c.cid)} <button type="button" class="linkbtn" data-lunch="${esc(c.id)}" aria-label="Deixar de seguir ${esc(c.name || "")}">✕</button></span>`).join("")}</div>` : `<p class="empty">Cole o link de um canal (youtube.com/@nome) em <b>+ Salvar</b> para segui-lo.</p>`}
        ${novos.length ? `<div class="lt-vlist">${novos.map(vidRow).join("")}</div>` : ""}</section>
      ${seen.length ? `<details class="card lt-sec"><summary><b>Vistos</b> · ${seen.length}</summary><div class="lt-vlist">${seen.slice(0, 30).map(vidRow).join("")}</div></details>` : ""}`;
  }
  function allEpisodes() { const out = []; for (const pod of L.pods) for (const e of (L.podFeed[pod.id] || {}).eps || []) out.push({ pod, e }); return out.sort((a, b) => String(b.e.date).localeCompare(String(a.e.date))); }
  function podsHtml() {
    const eps = allEpisodes().filter(x => !stOf("ep_" + hash(x.e.audio)).done).slice(0, 30);
    const notion = items().filter(i => i.kind === "podcast" && !i.done);
    return `<section class="card lt-sec"><div class="card-head"><div><h3>Episódios novos</h3><p class="hint">Das suas assinaturas. O mini-player lembra onde você parou.</p></div></div>${eps.length ? `<div class="lt-list">${eps.map(x => epRow(x.e, x.pod)).join("")}</div>` : `<p class="empty">${L.pods.length ? "Lendo os feeds…" : "Assine um podcast em <b>+ Salvar</b>: cole o RSS ou o link do Apple Podcasts, ou busque pelo nome."}</p>`}</section>
      ${L.pods.length ? `<section class="card lt-sec"><div class="card-head"><div><h3>Assinaturas</h3></div></div><div class="lt-pods">${L.pods.map(p => `<div class="lt-pod"><span class="lt-ic p">${p.image ? `<img alt="" loading="lazy" src="${esc(p.image)}">` : ICON.podcast}</span><span class="lt-tx"><span class="lt-t">${esc(p.title)}</span><span class="lt-m">${esc((n => `${n} ${n === 1 ? "episódio" : "episódios"}`)(((L.podFeed[p.id] || {}).eps || []).length))}</span></span><button type="button" class="linkbtn" data-lunpod="${esc(p.id)}">Remover</button></div>`).join("")}</div></section>` : ""}
      ${notion.length ? `<section class="card lt-sec"><div class="card-head"><div><h3>Da Reading List</h3><p class="hint">Itens do tipo Podcast no Notion.</p></div></div><div class="lt-list">${notion.map(i => `<a class="lt-row" href="${esc(i.link || i.page)}" target="_blank" rel="noopener"><span class="lt-ic p">${ICON.podcast}</span><span class="lt-tx"><span class="lt-t">${esc(i.title)}</span><span class="lt-m">${esc(i.site)}</span></span></a>`).join("")}</div></section>` : ""}`;
  }
  const bookCard = b => `<button type="button" class="lt-book" data-lbook="${esc(b.id)}"><span class="lt-ic b">${ICON.livro}</span><span class="lt-tx"><span class="lt-t">${esc(b.title)}</span><span class="lt-m">${esc([b.author, b.tot ? `pág. ${b.cur} de ${b.tot}` : b.status].filter(Boolean).join(" · "))}</span>${b.tot ? `<span class="lt-bar"><i style="width:${Math.min(100, Math.round(b.cur / b.tot * 100))}%"></i></span>` : ""}</span></button>`;
  function livrosHtml() {
    const y = String(new Date().getFullYear()), reading = L.books.filter(b => b.reading), next = L.books.filter(b => b.status === "To Read"), backlog = L.books.filter(b => b.status === "Backlog"), readY = L.books.filter(b => b.done && String(b.completed || "").startsWith(y));
    return `<div class="lt-stats"><div class="lt-stat"><b>${reading.length}</b><span>lendo</span></div><div class="lt-stat"><b>${readY.length}</b><span>lidos em ${y}</span></div><div class="lt-stat"><b>${next.length}</b><span>próximos</span></div></div>
      <section class="card lt-sec"><div class="card-head"><div><h3>Lendo agora</h3><p class="hint">Do Book Tracker no Notion. Toque para atualizar a página em que você está.</p></div></div>${reading.length ? deck("lendo", reading, bookPc, false) : `<p class="empty">Nenhum livro com status Reading.</p>`}</section>
      ${next.length ? `<section class="card lt-sec"><div class="card-head"><div><h3>Próximos</h3></div></div>${deck("prox", next, bookPc, false)}</section>` : ""}
      ${readY.length ? `<section class="card lt-sec"><div class="card-head"><div><h3>Lidos em ${y}</h3></div></div><div class="lt-books">${readY.map(bookCard).join("")}</div></section>` : ""}
      ${backlog.length ? `<details class="card lt-sec"><summary><b>Backlog</b> · ${backlog.length}</summary><div class="lt-books">${backlog.map(bookCard).join("")}</div></details>` : ""}`;
  }

  // ---------- folha inferior genérica ----------
  function sheet(html) {
    let sh = $("lt-sheet");
    if (!sh) { sh = document.createElement("div"); sh.id = "lt-sheet"; sh.className = "modal lt-sheet"; sh.setAttribute("role", "dialog"); sh.setAttribute("aria-modal", "true"); sh.innerHTML = `<div class="modal-box lt-sheet-box" id="lt-sheet-box"></div>`; document.body.appendChild(sh); sh.addEventListener("click", e => { if (e.target === sh) closeSheet(); }); }
    $("lt-sheet-box").innerHTML = html; sh.hidden = false;
  }
  function closeSheet() { const sh = $("lt-sheet"); if (sh) { sh.hidden = true; $("lt-sheet-box").innerHTML = ""; } }

  // ---------- salvar um link ----------
  function openAdd() {
    sheet(`<div class="lt-sh-h"><h3>Salvar</h3><button type="button" class="btn ghost" data-lclose>Fechar</button></div>
      <form id="lt-addf" class="lt-form"><label class="field wide">Link ou nome de um podcast<input id="lt-url" inputmode="url" autocomplete="off" placeholder="Cole um artigo, vídeo, canal, RSS… ou busque um podcast" required></label>
      <p class="hint" id="lt-kind">Artigos vão para a Reading List do Notion e ficam salvos para ler offline. Vídeos e canais do YouTube, e podcasts, ficam no painel.</p>
      <div class="c-actions"><button class="btn primary" type="submit">Salvar</button><label class="btn ghost lt-pdfbtn">${ICON.pdf}Escolher PDF<input type="file" id="lt-pdf" accept="application/pdf,.pdf" hidden></label></div>
      <p class="c-msg" id="lt-msg" hidden></p><div id="lt-found"></div></form>`);
    setTimeout(() => $("lt-url")?.focus(), 40);
    // colar do clipboard quando houver permissão (não pede: só tenta)
  }
  const ytId = u => { try { const x = new URL(u); if (/youtu\.be$/.test(x.hostname)) return x.pathname.slice(1, 12); if (/youtube\.com$/.test(x.hostname.replace(/^(www|m|music)\./, ""))) { if (x.searchParams.get("v")) return x.searchParams.get("v"); const m = x.pathname.match(/^\/(shorts|live|embed)\/([\w-]{11})/); if (m) return m[2]; } } catch {} return null; };
  const ytChannel = u => { try { const x = new URL(u); return /youtube\.com$/.test(x.hostname.replace(/^(www|m)\./, "")) && /^\/(@[^/]+|channel\/UC[\w-]{22}|c\/[^/]+|user\/[^/]+)/.test(x.pathname) && !ytId(u); } catch { return false; } };
  const msgEl = (t, ok) => { const el = $("lt-msg"); if (!el) return; el.innerHTML = t ? (ok ? "" : "") + t : ""; el.hidden = !t; el.classList.toggle("ok", !!ok); };
  async function addSubmit(f) {
    const v = $("lt-url").value.trim(); if (!v) return;
    const btn = f.querySelector("[type=submit]"); btn.disabled = true;
    try {
      if (!/^https?:\/\//i.test(v)) { await podSearch(v); return; }
      const id = ytId(v);
      if (id) { await addVideo(id, v); closeSheet(); toast("Salvo em Assistir depois"); return; }
      if (ytChannel(v)) { msgEl(window.painelSpin ? window.painelSpin("Procurando o canal…") : "Procurando o canal…", true); const c = await followChannel(v); closeSheet(); toast(`Seguindo ${c.name}`); return; }
      const apple = v.match(/podcasts\.apple\.com\/.*\/id(\d+)/);
      if (apple) { msgEl(window.painelSpin ? window.painelSpin("Lendo o podcast…") : "Lendo o podcast…", true); const lk = JSON.parse((await fetchVia(`https://itunes.apple.com/lookup?id=${apple[1]}&entity=podcast`, "raw")).raw); const r = lk.results && lk.results[0]; if (!r || !r.feedUrl) throw { message: "Não achei o RSS desse podcast." }; await subscribe(r.feedUrl, r.collectionName, r.artworkUrl100); closeSheet(); toast(`Assinado: ${r.collectionName}`); return; }
      msgEl(window.painelSpin ? window.painelSpin("Lendo a página…") : "Lendo a página…", true);
      // RSS de podcast?
      if (/\.(rss|xml)(\?|$)|\/feed\/?$|\/rss\/?$|feeds?\./i.test(v)) { try { const r = await fetchVia(v, "raw"); if (/<rss|<feed/i.test(r.raw) && /<enclosure/i.test(r.raw)) { const pod = parseFeed(r.raw); await subscribe(v, pod.title, pod.image); closeSheet(); toast(`Assinado: ${pod.title}`); return; } } catch {} }
      await addArticle(v);
      closeSheet();
    } catch (e) { msgEl(esc((e && e.message) || "Não consegui salvar esse link.")); }
    finally { if (btn.isConnected) btn.disabled = false; }
  }
  async function addArticle(url) {
    const a = await fetchVia(url, "article");
    const title = a.title || url, doc = { title, site: a.site || host(url), byline: a.byline || "", blocks: a.blocks || [], words: a.words || 0, image: a.image || "", link: a.url || url, at: Date.now() };
    await saveDoc(doc);
    toast(doc.blocks.length > 2 ? `Salvo para ler offline · ${mins(doc.words)} min` : "Salvo. A página não liberou o texto; ela abre no site.");
  }
  // cria o item (Reading List do Notion; sem Notion, no banco do painel) e guarda o texto
  async function saveDoc(doc) {
    const title = doc.title;
    let id = null;
    if (L.mcp) {
      try {
        const props = { Name: title, Type: "Article", Status: "Ready to Start" }; if (doc.link) props.Link = doc.link;
        const res = payloadOf(await call(T_CREATE, { parent: { data_source_id: DS_LIST }, pages: [{ properties: props }] }, { cache: false }));
        try { await L.mcp.invalidate(NOTION, T_QUERY); } catch {}
        const pg = res && res.pages && res.pages[0];
        if (pg) { id = pageId(pg.url || pg.id); L.list.unshift({ id, page: pg.url, title, link: doc.link, kind: "artigo", type: "Article", status: "Ready to Start", done: false, doing: false, site: doc.site, summary: "", added: new Date().toISOString() }); snapSave(); }
      } catch { /* sem Notion: fica no painel */ }
    }
    if (!id) { if (!L.db) throw { message: "Sem Notion e sem o banco do painel: não deu para salvar." }; const ref = await L.db.collection(P.art).add({ title, link: doc.link, site: doc.site, added: new Date().toISOString() }); id = ref.id; L.arts.unshift({ id, title, link: doc.link, site: doc.site, added: new Date().toISOString() }); }
    await keepText(id, doc);
    setSt(id, Object.assign({ words: doc.words, pos: 0 }, doc.pdf ? { pdf: true } : {}, doc.image ? { img: doc.image } : {}));
    render();
    return id;
  }
  // ---------- PDF: texto extraído no aparelho (pdf.js, servido pelo próprio painel) ----------
  // pdf.js: primeiro a cópia servida pelo painel (funciona offline); se falhar, a mesma versão no cdnjs
  const PDFJS = ["/vendor/pdfjs/", "https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/"];
  let pdfjsP = null;
  const loadScript = src => new Promise((ok, bad) => { const sc = document.createElement("script"); sc.src = src; sc.async = true; sc.onload = () => ok(); sc.onerror = () => { sc.remove(); bad(new Error("falhou: " + src)); }; document.head.appendChild(sc); });
  async function why(src) { try { const r = await fetch(src, { cache: "no-store" }); return r.ok ? (/html/i.test(r.headers.get("content-type") || "") ? "o servidor devolveu uma página em vez do script" : "") : "HTTP " + r.status; } catch (e) { return navigator.onLine ? "rede recusou" : "sem conexão"; } }
  const pdfjs = () => pdfjsP || (pdfjsP = (async () => {
    if (window.pdfjsLib) return window.pdfjsLib;
    const fails = [];
    for (const base of PDFJS) {
      try {
        await loadScript(base + "pdf.min.js");
        if (!window.pdfjsLib || !window.pdfjsLib.getDocument) { fails.push(base + ": " + ((await why(base + "pdf.min.js")) || "script sem pdfjsLib")); continue; }
        window.pdfjsLib.GlobalWorkerOptions.workerSrc = base + "pdf.worker.min.js";
        return window.pdfjsLib;
      } catch { fails.push((base.startsWith("/") ? "cópia do painel" : "cdnjs") + ": " + ((await why(base + "pdf.min.js")) || "erro ao carregar")); }
    }
    pdfjsP = null;
    throw { message: `Não consegui carregar o leitor de PDF (${fails.join("; ")}).` };
  })());
  async function pdfText(buf, onPage) {
    const lib = await pdfjs(), pdf = await lib.getDocument({ data: buf }).promise;
    let meta = {}; try { meta = (await pdf.getMetadata()).info || {}; } catch {}
    const pages = [];
    for (let n = 1; n <= pdf.numPages; n++) {
      onPage && onPage(n, pdf.numPages);
      const pg = await pdf.getPage(n), tc = await pg.getTextContent();
      const lines = []; let cur = null;
      for (const it of tc.items) {
        if (it.str === undefined) continue;
        const y = it.transform[5], h = Math.abs(it.transform[3]) || it.height || 10;
        if (!cur || Math.abs(y - cur.y) > h * .6) { if (cur && cur.x.trim()) lines.push(cur); cur = { y, h, x: "" }; }
        if (it.str) { const gap = cur.x && !/\s$/.test(cur.x) && !/^\s/.test(it.str) && cur.end != null && it.transform[4] - cur.end > h * .15; cur.x += (gap ? " " : "") + it.str; cur.h = Math.max(cur.h, h); cur.end = it.transform[4] + (it.width || 0); }
        if (it.hasEOL) { if (cur.x.trim()) lines.push(cur); cur = null; }
      }
      if (cur && cur.x.trim()) lines.push(cur);
      pages.push(lines.map(l => ({ y: l.y, h: l.h, x: l.x.replace(/\s+/g, " ").trim() })));
      pg.cleanup();
    }
    // cabeçalhos e rodapés que se repetem e números de página saem
    const key = x => x.toLowerCase().replace(/\d+/g, "#");
    const edge = (i, n) => i < 2 || i >= n - 2; // só as linhas do alto e do pé da página contam como cabeçalho/rodapé
    const freq = {}; pages.forEach(ls => new Set(ls.filter((l, i) => edge(i, ls.length)).map(l => key(l.x))).forEach(k => { freq[k] = (freq[k] || 0) + 1; }));
    const rep = k => pages.length >= 2 && freq[k] >= Math.max(2, Math.ceil(pages.length * .5));
    const all = pages.flatMap(ls => ls.filter((l, i) => !/^[-–—\s]*\d{1,4}[-–—\s]*$/.test(l.x) && !/^(p[aá]g(ina)?|page)\.?\s*\d+(\s*(de|of)\s*\d+)?$/i.test(l.x) && !(edge(i, ls.length) && rep(key(l.x)) && l.x.length < 90)).map((l, i) => Object.assign(l, { first: i === 0 })));
    const hs = all.map(l => l.h).sort((a, b) => a - b), body = hs[Math.floor(hs.length / 2)] || 10;
    const blocks = []; let para = null, prev = null;
    const flush = () => { if (para && para.x.trim()) blocks.push(para); para = null; };
    for (const l of all) {
      const head = l.h > body * 1.22 && l.x.length < 140;
      const gap = prev && !l.first ? prev.y - l.y : 0, brk = !para || l.first ? !para || /[.!?:"”)]$/.test(para.x) && (l.h !== prev.h || /^[A-ZÀ-Ý0-9•\-–“"(]/.test(l.x)) : gap > Math.max(prev.h, l.h) * 1.75 || gap < 0;
      if (head) { if (para && para.t === "h" && prev && prev.h === l.h && !l.first) { para.x += " " + l.x; prev = l; continue; } flush(); para = { t: "h", x: l.x }; prev = l; continue; }
      if (para && para.t === "h") flush();
      if (/^[•●▪◦\-–]\s+/.test(l.x)) { flush(); para = { t: "li", x: l.x.replace(/^[•●▪◦\-–]\s+/, "• ") }; prev = l; continue; }
      if (brk || !para) { flush(); para = { t: "p", x: l.x }; }
      else para.x = /[A-Za-zÀ-ÿ]-$/.test(para.x) && /^[a-zà-ÿ]/.test(l.x) ? para.x.slice(0, -1) + l.x : para.x + " " + l.x;
      prev = l;
    }
    flush();
    const words = blocks.reduce((n, b) => n + b.x.split(/\s+/).length, 0);
    return { meta, blocks, words, pages: pdf.numPages };
  }
  async function addPdf(file) {
    if (!file) return;
    if (!/pdf$/i.test(file.type) && !/\.pdf$/i.test(file.name)) { toast("Esse arquivo não é PDF."); return; }
    const say = t => { if ($("lt-msg")) msgEl(window.painelSpin ? window.painelSpin(t) : t, true); else toast(t); };
    say("Lendo o PDF…");
    try {
      const buf = await file.arrayBuffer();
      const r = await pdfText(buf.slice(0), (n, t) => say(`Lendo o PDF… página ${n} de ${t}`));
      const base = file.name.replace(/\.pdf$/i, "").replace(/[_]+/g, " ").trim();
      const mt = String(r.meta.Title || "").trim(), firstH = (r.blocks.find(b => b.t === "h") || {}).x;
      const title = mt.length > 3 && !/^(untitled|microsoft word|sem t[ií]tulo)|\.(docx?|pdf|tex)$/i.test(mt) ? mt : firstH && firstH.length < 160 ? firstH : base || "PDF";
      const doc = { title, site: "PDF", byline: String(r.meta.Author || "").trim(), blocks: r.blocks, words: r.words, image: "", link: "", pdf: true, file: file.name, pages: r.pages, at: Date.now() };
      // o banco do painel guarda até ~900 KB de texto por item; acima disso fica só neste aparelho
      const big = JSON.stringify(doc.blocks).length > 900000;
      const id = await saveDoc(big ? Object.assign({}, doc, { blocks: [] }) : doc);
      if (big) { await idb.set(id, doc); offline.add(id); }
      await idb.set("pdf:" + id, new Blob([buf], { type: "application/pdf" }));
      closeSheet(); render();
      toast(r.blocks.length > 2 ? `PDF salvo · ${r.pages} pág. · ${mins(r.words)} min${big ? " (texto só neste aparelho)" : ""}` : "PDF salvo, mas ele não tem texto selecionável (é imagem escaneada). Abra o original no leitor.");
    } catch (e) { const m = (e && e.message) || "Não consegui ler esse PDF."; if ($("lt-msg")) msgEl(esc(/password/i.test(m) ? "O PDF tem senha." : m)); else toast(m); }
  }
  async function openPdfFile(id) {
    const b = await idb.get("pdf:" + id);
    if (!b) { toast("O arquivo original ficou no aparelho onde o PDF foi salvo."); return; }
    const u = URL.createObjectURL(b); window.open(u, "_blank", "noopener"); setTimeout(() => URL.revokeObjectURL(u), 60000);
  }
  async function keepText(id, doc) { await idb.set(id, doc); offline.add(id); if (L.db && doc.blocks.length) { try { await L.db.doc(`${P.txt}/${id}`).set(doc); } catch {} } }
  async function getText(it) {
    let d = await idb.get(it.id); if (d && d.blocks) return d;
    if (L.db) { try { const s = await L.db.doc(`${P.txt}/${it.id}`).get(); if (s.exists) { d = s.data(); await idb.set(it.id, d); offline.add(it.id); return d; } } catch {} }
    if (!it.link) return null;
    const a = await fetchVia(it.link, "article");
    d = { title: a.title || it.title, site: a.site || it.site, byline: a.byline || "", blocks: a.blocks || [], words: a.words || 0, image: a.image || "", link: a.url || it.link, at: Date.now() };
    if (d.blocks.length) await keepText(it.id, d);
    return d;
  }
  async function downloadAll(btn) {
    const todo = items().filter(i => i.kind === "artigo" && !i.done && !offline.has(i.id) && i.link);
    if (!todo.length) { toast("Tudo já está offline."); return; }
    btn.disabled = true; let ok = 0;
    for (const [i, it] of todo.entries()) { btn.textContent = `Baixando ${i + 1}/${todo.length}…`; try { const d = await getText(it); if (d && d.blocks.length) { ok++; setSt(it.id, { words: d.words }); } } catch {} }
    btn.disabled = false; btn.textContent = "Baixar para offline"; toast(`${ok} de ${todo.length} prontos para ler offline`); render();
  }

  // ---------- leitor ----------
  async function openReader(id) {
    const it = items().find(i => i.id === id); if (!it) return;
    let rd = $("lt-reader");
    if (!rd) { rd = document.createElement("div"); rd.id = "lt-reader"; rd.className = "lt-reader"; rd.setAttribute("role", "dialog"); rd.setAttribute("aria-modal", "true"); document.body.appendChild(rd); }
    rd.innerHTML = `<div class="lt-rbar"><button type="button" class="btn ghost" data-lrclose>‹ Leitura</button><span class="lt-rprog"><i id="lt-rp"></i></span><div class="lt-rtools"><button type="button" class="iconbtn" data-lfs="-1" aria-label="Letra menor">A−</button><button type="button" class="iconbtn" data-lfs="1" aria-label="Letra maior">A+</button><button type="button" class="iconbtn" data-lfont aria-label="Trocar fonte">${pref.font === "serif" ? "Aa" : "𝐀𝐚"}</button></div></div><article class="lt-art" id="lt-art"><div class="lt-load">${window.painelSpin ? window.painelSpin("Abrindo…") : "Abrindo…"}</div></article>`;
    rd.hidden = false; document.documentElement.classList.add("lt-reading"); L.open = id;
    applyType();
    let d = null; try { d = await getText(it); } catch {}
    if (L.open !== id) return;
    const art = $("lt-art");
    if ((!d || !d.blocks || d.blocks.length < 2) && (stOf(id).pdf || (d && d.pdf))) { art.innerHTML = `<p class="lt-kicker">PDF</p><h1>${esc(it.title)}</h1><p>Este PDF não tem texto selecionável (provavelmente é uma digitalização), então não dá para mostrá-lo no leitor.</p><p><button type="button" class="btn" data-lpdf="${esc(id)}">Abrir o PDF original</button></p>${readActions(it)}`; return; }
    if (!d || !d.blocks || d.blocks.length < 2) { art.innerHTML = `<h1>${esc(it.title)}</h1><p class="lt-meta">${esc(it.site)}</p><p>Não consegui o texto desta página (pode exigir login ou ser montada por JavaScript).</p><p><a class="btn" href="${esc(it.link || it.page)}" target="_blank" rel="noopener">Abrir no site ↗</a></p>${readActions(it)}`; return; }
    const B = d.blocks.slice(); if (B[0] && B[0].t === "h" && B[0].x.trim().toLowerCase() === String(d.title).trim().toLowerCase()) B.shift();
    art.innerHTML = `<p class="lt-kicker">${esc(d.pdf ? "PDF" : d.site || it.site)}</p><h1>${esc(d.title || it.title)}</h1><p class="lt-meta">${esc([d.byline, d.pages ? `${d.pages} páginas` : "", `${mins(d.words)} min de leitura`].filter(Boolean).join(" · "))}</p>`
      + B.map(b => b.t === "h" ? `<h2>${esc(b.x)}</h2>` : b.t === "li" ? `<p class="lt-li">${esc(b.x)}</p>` : b.t === "q" ? `<blockquote>${esc(b.x)}</blockquote>` : b.t === "pre" ? `<pre>${esc(b.x)}</pre>` : b.t === "img" ? (navigator.onLine ? `<figure><img loading="lazy" alt="${esc(b.alt)}" src="${esc(b.src)}" onerror="this.parentNode.remove()"></figure>` : "") : `<p>${esc(b.x)}</p>`).join("")
      + (d.pdf ? `<p class="lt-src"><button type="button" class="linkbtn" data-lpdf="${esc(id)}">PDF original${d.file ? ` · ${esc(d.file)}` : ""} ↗</button></p>` : `<p class="lt-src"><a href="${esc(d.link || it.link)}" target="_blank" rel="noopener">Original em ${esc(host(d.link || it.link))} ↗</a></p>`) + readActions(it);
    setSt(id, { words: d.words });
    // volta para onde parou
    const s = stOf(id); requestAnimationFrame(() => { if (s.pos > .02 && s.pos < .98) rd.scrollTop = s.pos * (rd.scrollHeight - rd.clientHeight); progress(); });
    if (!it.doing && !it.done) markStatus(it, "Reading");
  }
  const readActions = it => `<div class="lt-ract"><button type="button" class="btn primary" data-ldone="${esc(it.id)}">${it.done ? "Marcar como não lido" : "Terminei ✓"}</button></div>`;
  function applyType() { const rd = $("lt-reader"); if (!rd) return; rd.style.setProperty("--lt-fs", pref.size + "px"); rd.classList.toggle("sans", pref.font !== "serif"); }
  let saveT;
  function progress() {
    const rd = $("lt-reader"); if (!rd || rd.hidden || !L.open) return;
    const p = rd.scrollHeight > rd.clientHeight ? rd.scrollTop / (rd.scrollHeight - rd.clientHeight) : 1;
    const bar = $("lt-rp"); if (bar) bar.style.width = Math.round(p * 100) + "%";
    clearTimeout(saveT); const id = L.open; saveT = setTimeout(() => setSt(id, { pos: Math.min(1, p) }), 700);
  }
  function closeReader() { const rd = $("lt-reader"); if (rd) { progress(); rd.hidden = true; } document.documentElement.classList.remove("lt-reading"); L.open = null; render(); }
  async function markStatus(it, status) {
    it.status = status; it.done = ST_DONE.includes(status); it.doing = ST_DOING.includes(status);
    if (it.local) { const a = L.arts.find(x => x.id === it.id); if (a && L.db) L.db.doc(`${P.art}/${it.id}`).update({ done: it.done, doing: it.doing }).catch(() => {}); return; }
    const row = L.list.find(x => x.id === it.id); if (row) Object.assign(row, { status, done: it.done, doing: it.doing }); snapSave();
    if (L.mcp && it.page) { try { await call(T_UPDATE, { page_id: it.id, command: "update_properties", properties: { Status: status } }, { cache: false }); try { await L.mcp.invalidate(NOTION, T_QUERY); } catch {} } catch (e) { toast("O Notion não aceitou a mudança de status."); } }
  }

  // ---------- vídeos ----------
  async function addVideo(vid, url) {
    if (!L.db) throw { message: "Banco do painel indisponível." };
    if (L.vids.some(v => v.vid === vid)) return;
    let meta = {}; try { meta = JSON.parse((await fetchVia(`https://www.youtube.com/oembed?url=${encodeURIComponent("https://www.youtube.com/watch?v=" + vid)}&format=json`, "raw")).raw); } catch {}
    const doc = { vid, title: meta.title || "Vídeo do YouTube", channel: meta.author_name || "", added: new Date().toISOString(), done: false };
    await L.db.doc(`${P.vid}/${vid}`).set(doc); L.vids.unshift(Object.assign({ id: vid }, doc)); render();
  }
  async function followChannel(url) {
    if (!L.db) throw { message: "Banco do painel indisponível." };
    let cid = (url.match(/channel\/(UC[\w-]{22})/) || [])[1], name = "";
    const r = await fetchVia(url, "raw");
    cid = cid || (r.raw.match(/"(?:channelId|externalId)":"(UC[\w-]{22})"/) || r.raw.match(/channel\/(UC[\w-]{22})/) || [])[1];
    name = (r.raw.match(/<meta property="og:title" content="([^"]+)"/) || [])[1] || "";
    if (!cid) throw { message: "Não achei o canal nessa página." };
    name = name.replace(/&amp;/g, "&").replace(/&#39;/g, "'").replace(/&quot;/g, '"');
    await L.db.doc(`${P.ch}/${cid}`).set({ cid, name, added: new Date().toISOString() });
    return { cid, name: name || cid };
  }
  async function loadChannels() {
    for (const c of L.chans) {
      const k = c.cid || c.id; if (L.chFeed[k] && Date.now() - L.chFeed[k].at < 30 * 60000) continue;
      L.chFeed[k] = { at: Date.now(), list: (L.chFeed[k] || {}).list || [] };
      fetchVia(`https://www.youtube.com/feeds/videos.xml?channel_id=${k}`, "raw").then(r => {
        const x = new DOMParser().parseFromString(r.raw, "text/xml");
        L.chFeed[k].list = [...x.getElementsByTagName("entry")].map(e => ({ vid: (e.getElementsByTagName("yt:videoId")[0] || {}).textContent, title: (e.getElementsByTagName("title")[0] || {}).textContent, published: (e.getElementsByTagName("published")[0] || {}).textContent, channel: c.name, short: /\/shorts\//.test((e.getElementsByTagName("link")[0] || { getAttribute: () => "" }).getAttribute("href")) })).filter(v => v.vid && !v.short);
        if (L.started) render();
      }).catch(() => {});
    }
  }
  const channelVideos = () => Object.values(L.chFeed).flatMap(f => f.list || []).sort((a, b) => String(b.published).localeCompare(String(a.published))).slice(0, 60);
  // player sem sugestões: youtube-nocookie + API do iframe; ao terminar, a tela do player some (não aparece a grade de sugestões)
  let ytApi = null;
  const loadYT = () => ytApi || (ytApi = new Promise(ok => { if (window.YT && window.YT.Player) return ok(window.YT); const prev = window.onYouTubeIframeAPIReady; window.onYouTubeIframeAPIReady = () => { if (prev) prev(); ok(window.YT); }; const s = document.createElement("script"); s.src = "https://www.youtube.com/iframe_api"; document.head.appendChild(s); }));
  let ytTimer = null, ytPlayer = null;
  async function openVideo(vid) {
    const v = L.vids.find(x => x.vid === vid) || channelVideos().find(x => x.vid === vid) || { vid, title: "Vídeo" };
    const saved = !!L.vids.find(x => x.vid === vid), s = stOf("yt_" + vid);
    sheet(`<div class="lt-sh-h"><div><span class="eyebrow">${esc(v.channel || "YouTube")}</span><h3>${esc(v.title)}</h3></div><button type="button" class="btn ghost" data-lclose>Fechar</button></div>
      <div class="lt-player"><div id="lt-yt"></div><div class="lt-ended" id="lt-ended" hidden><b>Fim do vídeo</b><span>Sem sugestões por aqui.</span>${saved ? `<button type="button" class="btn primary" data-lvdone="${esc(vid)}">Marcar como visto</button>` : ""}</div></div>
      <div class="c-actions">${saved ? `<button type="button" class="btn ghost" data-lvdone="${esc(vid)}">${v.done ? "Voltar para a fila" : "Marcar como visto"}</button><button type="button" class="btn ghost c-danger" data-lvdel="${esc(vid)}">Remover</button>` : `<button type="button" class="btn primary" data-lvadd="${esc(vid)}">Assistir depois</button>`}</div>`);
    if (!navigator.onLine) { $("lt-yt").innerHTML = `<p class="empty">Sem internet: o vídeo precisa de conexão.</p>`; return; }
    const YT = await loadYT(); if (!$("lt-yt")) return;
    ytPlayer = new YT.Player("lt-yt", { host: "https://www.youtube-nocookie.com", videoId: vid, playerVars: { rel: 0, modestbranding: 1, playsinline: 1, iv_load_policy: 3, start: Math.floor(s.pos && s.dur && s.pos < s.dur - 10 ? s.pos : 0) }, events: {
      onStateChange: e => {
        clearInterval(ytTimer);
        if (e.data === 1) ytTimer = setInterval(() => { try { setSt("yt_" + vid, { pos: ytPlayer.getCurrentTime(), dur: ytPlayer.getDuration() }); } catch {} }, 5000);
        if (e.data === 2) { try { setSt("yt_" + vid, { pos: ytPlayer.getCurrentTime(), dur: ytPlayer.getDuration() }); } catch {} }
        if (e.data === 0) { const fr = document.querySelector("#lt-sheet .lt-player iframe"); if (fr) fr.style.visibility = "hidden"; const en = $("lt-ended"); if (en) en.hidden = false; setSt("yt_" + vid, { pos: 0, dur: ytPlayer.getDuration(), done: true }); if (saved) L.db?.doc(`${P.vid}/${vid}`).update({ done: true }).catch(() => {}); }
      },
    } });
  }
  function stopVideo() { clearInterval(ytTimer); try { if (ytPlayer) { const id = ytPlayer.getVideoData?.().video_id; if (id) setSt("yt_" + id, { pos: ytPlayer.getCurrentTime(), dur: ytPlayer.getDuration() }); ytPlayer.destroy(); } } catch {} ytPlayer = null; }

  // ---------- podcasts ----------
  function parseFeed(xml) {
    const x = new DOMParser().parseFromString(xml, "text/xml"), ch = x.querySelector("channel") || x;
    const txt = (el, sel) => { const n = el.getElementsByTagName(sel)[0]; return n ? n.textContent.trim() : ""; };
    const img = (ch.getElementsByTagName("itunes:image")[0] || { getAttribute: () => "" }).getAttribute("href") || txt(ch.getElementsByTagName("image")[0] || ch, "url");
    const durOf = s => { if (!s) return 0; if (/^\d+$/.test(s)) return +s; return s.split(":").reduce((a, v) => a * 60 + +v, 0); };
    const eps = [...x.getElementsByTagName("item")].slice(0, 40).map(it => ({ title: txt(it, "title"), date: (() => { const d = new Date(txt(it, "pubDate")); return isNaN(d) ? "" : d.toISOString(); })(), audio: (it.getElementsByTagName("enclosure")[0] || { getAttribute: () => "" }).getAttribute("url"), dur: durOf(txt(it, "itunes:duration")), desc: txt(it, "itunes:summary") || txt(it, "description") })).filter(e => e.audio);
    return { title: txt(ch, "title") || "Podcast", image: img, eps };
  }
  async function subscribe(feed, title, image) {
    if (!L.db) throw { message: "Banco do painel indisponível." };
    const id = hash(feed);
    await L.db.doc(`${P.pod}/${id}`).set({ feed, title: title || "Podcast", image: image || "", added: new Date().toISOString() });
  }
  async function loadPods() {
    for (const p of L.pods) {
      if (L.podFeed[p.id] && Date.now() - L.podFeed[p.id].at < 30 * 60000) continue;
      L.podFeed[p.id] = Object.assign({ eps: [] }, L.podFeed[p.id], { at: Date.now() });
      try { const c = JSON.parse(localStorage.getItem("painel.snap.pod." + p.id) || "null"); if (c && !L.podFeed[p.id].eps.length) L.podFeed[p.id].eps = c; } catch {}
      fetchVia(p.feed, "raw").then(r => { const f = parseFeed(r.raw); L.podFeed[p.id].eps = f.eps; try { localStorage.setItem("painel.snap.pod." + p.id, JSON.stringify(f.eps.slice(0, 25))); } catch {} if (L.started) render(); }).catch(() => {});
    }
  }
  async function podSearch(q) {
    msgEl(window.painelSpin ? window.painelSpin("Buscando…") : "Buscando…", true);
    const r = JSON.parse((await fetchVia(`https://itunes.apple.com/search?media=podcast&limit=8&term=${encodeURIComponent(q)}`, "raw")).raw);
    msgEl("");
    $("lt-found").innerHTML = (r.results || []).length ? `<div class="lt-list">${r.results.filter(x => x.feedUrl).map(x => `<button type="button" class="lt-row" data-lsub="${esc(x.feedUrl)}" data-ln="${esc(x.collectionName)}" data-li="${esc(x.artworkUrl100 || "")}"><span class="lt-ic p"><img alt="" src="${esc(x.artworkUrl100 || "")}"></span><span class="lt-tx"><span class="lt-t">${esc(x.collectionName)}</span><span class="lt-m">${esc(x.artistName || "")} · Assinar</span></span></button>`).join("")}</div>` : `<p class="empty">Nada encontrado.</p>`;
  }
  // mini-player (fica sobre as abas e continua tocando ao trocar de aba)
  const audio = new Audio(); audio.preload = "metadata";
  let cur = null, apT = null;
  function playEp(podId, url) {
    const pod = L.pods.find(p => p.id === podId), ep = ((L.podFeed[podId] || {}).eps || []).find(e => e.audio === url); if (!pod || !ep) return;
    const key = "ep_" + hash(url), s = stOf(key);
    if (!cur || cur.url !== url) { audio.src = url; cur = { url, key, pod, ep }; audio.currentTime = 0; audio.addEventListener("loadedmetadata", () => { if (s.pos && s.pos < (audio.duration || 0) - 5) audio.currentTime = s.pos; }, { once: true }); }
    audio.playbackRate = pref.rate || 1; audio.play().catch(() => {});
    if ("mediaSession" in navigator) { try { navigator.mediaSession.metadata = new MediaMetadata({ title: ep.title, artist: pod.title, artwork: pod.image ? [{ src: pod.image, sizes: "512x512" }] : [] }); navigator.mediaSession.setActionHandler("seekbackward", () => { audio.currentTime -= 15; }); navigator.mediaSession.setActionHandler("seekforward", () => { audio.currentTime += 30; }); } catch {} }
    miniPlayer();
  }
  function miniPlayer() {
    let mp = $("lt-mini");
    if (!cur) { if (mp) mp.remove(); document.documentElement.classList.remove("lt-playing"); return; }
    if (!mp) { mp = document.createElement("div"); mp.id = "lt-mini"; mp.className = "lt-mini"; document.body.appendChild(mp); }
    document.documentElement.classList.add("lt-playing");
    const p = audio.duration ? audio.currentTime / audio.duration : 0;
    mp.innerHTML = `<span class="lt-ic p">${cur.pod.image ? `<img alt="" src="${esc(cur.pod.image)}">` : ICON.podcast}</span><span class="lt-tx"><span class="lt-t">${esc(cur.ep.title)}</span><span class="lt-m">${hms(audio.currentTime)} / ${hms(audio.duration || cur.ep.dur)}</span><span class="lt-bar"><i style="width:${Math.round(p * 100)}%"></i></span></span><button type="button" class="iconbtn" data-lap="-15" aria-label="Voltar 15 segundos">−15</button><button type="button" class="iconbtn lt-pp" data-lpp aria-label="${audio.paused ? "Tocar" : "Pausar"}">${audio.paused ? "▶" : "❚❚"}</button><button type="button" class="iconbtn" data-lap="30" aria-label="Avançar 30 segundos">+30</button><button type="button" class="iconbtn" data-lrate aria-label="Velocidade">${pref.rate || 1}×</button><button type="button" class="iconbtn" data-lstop aria-label="Fechar o player">✕</button>`;
  }
  audio.addEventListener("timeupdate", () => { if (!cur) return; const mp = $("lt-mini"); if (mp) { const m = mp.querySelector(".lt-m"), b = mp.querySelector(".lt-bar i"); if (m) m.textContent = `${hms(audio.currentTime)} / ${hms(audio.duration || cur.ep.dur)}`; if (b && audio.duration) b.style.width = Math.round(audio.currentTime / audio.duration * 100) + "%"; } clearTimeout(apT); apT = setTimeout(() => setSt(cur.key, { pos: audio.currentTime, dur: audio.duration || cur.ep.dur }), 4000); });
  ["play", "pause"].forEach(ev => audio.addEventListener(ev, () => { miniPlayer(); if (cur && ev === "pause") setSt(cur.key, { pos: audio.currentTime, dur: audio.duration || cur.ep.dur }); }));
  audio.addEventListener("ended", () => { if (cur) setSt(cur.key, { pos: 0, dur: audio.duration, done: true }); miniPlayer(); render(); });

  // ---------- livros ----------
  function openBook(id) {
    const b = L.books.find(x => x.id === id); if (!b) return;
    sheet(`<div class="lt-sh-h"><div><span class="eyebrow">${esc(b.status)}${b.author ? " · " + esc(b.author) : ""}</span><h3>${esc(b.title)}</h3></div><button type="button" class="btn ghost" data-lclose>Fechar</button></div>
      <form id="lt-bookf" class="lt-form" data-id="${esc(b.id)}">${b.tot ? `<div class="lt-bprog"><span class="lt-bar big"><i style="width:${Math.min(100, Math.round(b.cur / b.tot * 100))}%"></i></span><span>${Math.round(b.cur / b.tot * 100)}% · faltam ${Math.max(0, b.tot - b.cur)} páginas</span></div>` : ""}
      <div class="cal-fr"><label class="field">Página atual<input id="lt-bcur" type="number" inputmode="numeric" min="0" value="${b.cur || ""}"></label><label class="field">Total de páginas<input id="lt-btot" type="number" inputmode="numeric" min="0" value="${b.tot || ""}"></label></div>
      <div class="lt-steps"><button type="button" class="btn ghost" data-lbstep="10">+10</button><button type="button" class="btn ghost" data-lbstep="25">+25</button><button type="button" class="btn ghost" data-lbstep="50">+50</button></div>
      <div class="c-actions"><button class="btn primary" type="submit">Salvar no Notion</button>${!b.reading && !b.done ? `<button type="button" class="btn ghost" data-lbst="Reading">Comecei a ler</button>` : ""}${!b.done ? `<button type="button" class="btn ghost" data-lbst="Read">Terminei ✓</button>` : ""}<a class="c-link" href="${esc(b.page)}" target="_blank" rel="noopener">Abrir no Notion ↗</a></div><p class="c-msg" id="lt-bmsg" hidden></p></form>`);
  }
  async function saveBook(id, props, local) {
    const b = L.books.find(x => x.id === id); if (!b || !L.mcp) { toast("Sem conexão com o Notion."); return; }
    const was = Object.assign({}, b); Object.assign(b, local); render(); closeSheet();
    try { await call(T_UPDATE, { page_id: id, command: "update_properties", properties: props }, { cache: false }); try { await L.mcp.invalidate(NOTION, T_QUERY); } catch {} snapSave(); toast("Salvo no Book Tracker"); }
    catch { Object.assign(b, was); render(); toast("O Notion não aceitou a mudança."); }
  }

  // ---------- eventos ----------
  document.addEventListener("click", e => {
    const t = e.target;
    if (t.closest("[data-lclose]")) { stopVideo(); closeSheet(); return; }
    if (t.closest("#lt-add")) { openAdd(); return; }
    const sg = t.closest("[data-lseg]"); if (sg && (sg.closest("#view-leitura"))) { L.seg = sg.dataset.lseg; pref.seg = L.seg; savePref(); render(); scrollTo({ top: 0 }); return; }
    const dk = t.closest("[data-ldeck]"); if (dk) { const k = dk.dataset.ldeck, el = dk.closest(".lt-deck"); L.decks[k] = !(L.decks[k] ?? el.classList.contains("open")); render(); return; }
    const af = t.closest("[data-laf]"); if (af) { L.af = af.dataset.laf; render(); return; }
    const pk = t.closest(".lt-deck:not(.open) .lt-pc:not(:last-child)"); if (pk) { const el = pk.closest(".lt-deck"); L.decks[el.dataset.deck] = true; render(); return; } // faixa de um card empilhado: abre o baralho
    const op = t.closest("[data-lopen]"); if (op) { openReader(op.dataset.lopen); return; }
    const pf = t.closest("[data-lpdf]"); if (pf) { openPdfFile(pf.dataset.lpdf); return; }
    if (t.closest("[data-lrclose]")) { closeReader(); return; }
    const fs = t.closest("[data-lfs]"); if (fs) { pref.size = Math.max(15, Math.min(26, pref.size + +fs.dataset.lfs)); savePref(); applyType(); return; }
    if (t.closest("[data-lfont]")) { pref.font = pref.font === "serif" ? "sans" : "serif"; savePref(); applyType(); t.closest("[data-lfont]").textContent = pref.font === "serif" ? "Aa" : "𝐀𝐚"; return; }
    const dn = t.closest("[data-ldone]"); if (dn) { const it = items().find(i => i.id === dn.dataset.ldone); if (it) { const was = it.done; markStatus(it, was ? "Reading" : "Finished"); setSt(it.id, { done: !was, pos: was ? stOf(it.id).pos : 1 }); closeReader(); toast(was ? "Voltou para a fila" : "Lido ✓", was ? null : ["Desfazer", () => { markStatus(it, "Reading"); setSt(it.id, { done: false }); render(); }]); } return; }
    const dl = t.closest("[data-ldl]"); if (dl) { downloadAll(dl); return; }
    const vd = t.closest("[data-lvid]"); if (vd) { openVideo(vd.dataset.lvid); return; }
    const va = t.closest("[data-lvadd]"); if (va) { const v = channelVideos().find(x => x.vid === va.dataset.lvadd); addVideo(va.dataset.lvadd).then(() => { if (v && L.db) L.db.doc(`${P.vid}/${v.vid}`).update({ title: v.title, channel: v.channel, published: v.published || "" }).catch(() => {}); toast("Salvo em Assistir depois"); stopVideo(); closeSheet(); }).catch(err => toast(err.message || "Falhou")); return; }
    const vdn = t.closest("[data-lvdone]"); if (vdn) { const v = L.vids.find(x => x.vid === vdn.dataset.lvdone); if (v && L.db) { v.done = !v.done; L.db.doc(`${P.vid}/${v.vid}`).update({ done: v.done }).catch(() => {}); } stopVideo(); closeSheet(); render(); return; }
    const vdl = t.closest("[data-lvdel]"); if (vdl) { const id = vdl.dataset.lvdel; L.vids = L.vids.filter(x => x.vid !== id); L.db?.doc(`${P.vid}/${id}`).delete().catch(() => {}); stopVideo(); closeSheet(); render(); return; }
    const un = t.closest("[data-lunch]"); if (un) { const id = un.dataset.lunch; L.db?.doc(`${P.ch}/${id}`).delete().catch(() => {}); delete L.chFeed[id]; return; }
    const up = t.closest("[data-lunpod]"); if (up) { if (confirm("Remover esta assinatura?")) L.db?.doc(`${P.pod}/${up.dataset.lunpod}`).delete().catch(() => {}); return; }
    const sb = t.closest("[data-lsub]"); if (sb) { subscribe(sb.dataset.lsub, sb.dataset.ln, sb.dataset.li).then(() => { closeSheet(); toast(`Assinado: ${sb.dataset.ln}`); }).catch(err => toast(err.message || "Falhou")); return; }
    const ep = t.closest("[data-lep]"); if (ep) { playEp(ep.dataset.lpod, ep.dataset.lep); return; }
    if (t.closest("[data-lpp]")) { audio.paused ? audio.play().catch(() => {}) : audio.pause(); return; }
    const ap = t.closest("[data-lap]"); if (ap) { audio.currentTime = Math.max(0, audio.currentTime + +ap.dataset.lap); return; }
    if (t.closest("[data-lrate]")) { const R = [1, 1.25, 1.5, 1.75, 2]; pref.rate = R[(R.indexOf(pref.rate || 1) + 1) % R.length]; savePref(); audio.playbackRate = pref.rate; miniPlayer(); return; }
    if (t.closest("[data-lstop]")) { if (cur) setSt(cur.key, { pos: audio.currentTime, dur: audio.duration }); audio.pause(); cur = null; miniPlayer(); return; }
    const bk = t.closest("[data-lbook]"); if (bk) { openBook(bk.dataset.lbook); return; }
    const bs = t.closest("[data-lbstep]"); if (bs) { const i = $("lt-bcur"); i.value = Math.min(+($("lt-btot").value || 1e9), (+i.value || 0) + +bs.dataset.lbstep); return; }
    const bst = t.closest("[data-lbst]"); if (bst) { const id = $("lt-bookf").dataset.id, st = bst.dataset.lbst, props = { Status: st }, loc = { status: st, reading: st === "Reading", done: st === "Read" }; if (st === "Read") { props["date:Completed Date:start"] = todayISO(); props["date:Completed Date:is_datetime"] = 0; loc.completed = todayISO(); const b = L.books.find(x => x.id === id); if (b && b.tot) { props["Current Page"] = b.tot; loc.cur = b.tot; } } saveBook(id, props, loc); return; }
  });
  document.addEventListener("submit", e => {
    if (e.target.id === "lt-addf") { e.preventDefault(); addSubmit(e.target); }
    if (e.target.id === "lt-bookf") { e.preventDefault(); const id = e.target.dataset.id, cur = +$("lt-bcur").value || 0, tot = +$("lt-btot").value || 0; saveBook(id, { "Current Page": cur, "Total Page": tot || null }, { cur, tot }); }
  });
  document.addEventListener("change", e => { if (e.target.id === "lt-pdf" && e.target.files[0]) addPdf(e.target.files[0]); });
  // arrastar um PDF para a aba Leitura
  const hasFile = e => [...(e.dataTransfer?.types || [])].includes("Files");
  document.addEventListener("dragover", e => { const v = e.target.closest && e.target.closest("#view-leitura, #lt-sheet"); if (!v || !hasFile(e)) return; e.preventDefault(); e.dataTransfer.dropEffect = "copy"; $("view-leitura")?.classList.add("lt-drop"); });
  document.addEventListener("dragleave", e => { if (!e.relatedTarget || !e.relatedTarget.closest?.("#view-leitura, #lt-sheet")) $("view-leitura")?.classList.remove("lt-drop"); });
  document.addEventListener("drop", e => { const v = e.target.closest && e.target.closest("#view-leitura, #lt-sheet"); $("view-leitura")?.classList.remove("lt-drop"); if (!v || !hasFile(e)) return; e.preventDefault(); const f = [...e.dataTransfer.files].find(x => /pdf$/i.test(x.type) || /\.pdf$/i.test(x.name)); if (f) addPdf(f); else toast("Solte um arquivo PDF."); });
  document.addEventListener("scroll", e => { if (e.target && e.target.id === "lt-reader") progress(); }, true);
  document.addEventListener("keydown", e => { if (e.key === "Escape" && L.open) closeReader(); });
  addEventListener("online", () => { if (L.started) { loadChannels(); loadPods(); } });

  function start() {
    if (L.started) { render(); if (!L.loadedAt || Date.now() - L.loadedAt > 120000) load(false); return; }
    L.started = true; snapLoad(); render(); initDb(); load(false);
    $("lt-refresh")?.addEventListener("click", () => { load(true); for (const k in L.chFeed) L.chFeed[k].at = 0; for (const k in L.podFeed) L.podFeed[k].at = 0; loadChannels(); loadPods(); });
  }
  window.addEventListener("painel:leitura", start);
})();
