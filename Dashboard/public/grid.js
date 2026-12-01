// Data Grid do painel (inspirado no Data Grid do reui.io, sem dependências).
// Melhora uma <table class="ledger"> já desenhada: ordenar por coluna, escolher colunas visíveis, densidade,
// cabeçalho fixo e paginação. A aba continua dona dos dados e dos filtros; o grid só organiza o que está na tabela.
// Uso: painelGrid(table, { id, pageSize, hideNarrow: [nº da coluna, …] }) depois de cada render da tabela.
// Convenções opcionais nas células: data-sort="valor" (ordena por ele); <tr class="day"> é linha de grupo
// (some ao ordenar por outra coluna); td.empty é a linha de "nada aqui".
(() => {
  const KEY = id => "painel.grid." + id;
  const mem = {};
  const narrow = () => matchMedia("(max-width: 760px)").matches;
  function prefOf(id, o) {
    if (mem[id]) return mem[id];
    let p = null; try { p = JSON.parse(localStorage.getItem(KEY(id)) || "null"); } catch {}
    p = Object.assign({ sort: null, dir: 1, hidden: null, dense: false, size: o.pageSize || 50 }, p || {});
    p.page = 0;
    if (!Array.isArray(p.hidden)) p.hidden = narrow() && o.hideNarrow ? o.hideNarrow.slice() : [];
    return (mem[id] = p);
  }
  const save = (id, p) => { try { localStorage.setItem(KEY(id), JSON.stringify({ sort: p.sort, dir: p.dir, hidden: p.hidden, dense: p.dense, size: p.size })); } catch {} };
  // valor para ordenar: data-sort, senão número (R$ 1.234,56 · − 12 · 45%), data dd/mm(/aaaa) ou texto
  function val(td) {
    if (!td) return "";
    if (td.dataset.sort !== undefined) { const n = Number(td.dataset.sort); return td.dataset.sort !== "" && !isNaN(n) ? n : td.dataset.sort.toLowerCase(); }
    const t = td.textContent.trim();
    const d = t.match(/^(\d{2})\/(\d{2})(?:\/(\d{2,4}))?/);
    if (d) return (+(d[3] || 0)) * 10000 + +d[2] * 100 + +d[1];
    const m = t.replace(/\s/g, "").match(/^([+−-]?)(?:R\$)?([+−-]?)([\d.]+(?:,\d+)?)(%|kg|km|min|h)?$/i);
    if (m) { const n = Number(m[3].replace(/\./g, "").replace(",", ".")); return (m[1] === "−" || m[1] === "-" || m[2] === "−" || m[2] === "-") ? -n : n; }
    return t.toLowerCase();
  }
  const esc = s => String(s).replace(/[&<>"]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
  const ARROW = d => `<svg viewBox="0 0 12 12" aria-hidden="true">${d === 1 ? `<path d="M6 3v6M3.5 6.5 6 9l2.5-2.5" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/>` : d === -1 ? `<path d="M6 9V3M3.5 5.5 6 3l2.5 2.5" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/>` : `<path d="M4 4.5 6 2.5l2 2M4 7.5l2 2 2-2" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linecap="round" stroke-linejoin="round"/>`}</svg>`;

  function grid(table, o = {}) {
    if (!table) return;
    if (!table.tHead || !table.tBodies[0]) { // tabela sem linhas (filtro vazio): some a barra e o rodapé
      const w = table.closest(".table-wrap") || table.parentElement;
      [w.previousElementSibling, w.nextElementSibling].forEach(x => { if (x && /dg-(bar|foot)/.test(x.className)) x.hidden = true; });
      return;
    }
    const id = o.id || table.id; if (!id) return;
    const p = prefOf(id, o), body = table.tBodies[0];
    const heads = [...table.tHead.rows[0].cells];
    const all = [...body.rows];
    const empty = all.length === 1 && all[0].querySelector("td.empty");
    const data = empty ? [] : all.filter(r => !r.classList.contains("day"));
    // ordem original (para voltar a ela e para manter os grupos)
    all.forEach((r, i) => { r.dataset.dgi = i; });
    table.classList.add("dg"); table.classList.toggle("dense", !!p.dense);
    // casca: barra em cima, rolagem com cabeçalho fixo, rodapé com paginação
    let wrap = table.closest(".table-wrap") || table.parentElement;
    wrap.classList.add("dg-wrap");
    let bar = wrap.previousElementSibling && wrap.previousElementSibling.classList.contains("dg-bar") ? wrap.previousElementSibling : null;
    if (!bar) { bar = document.createElement("div"); bar.className = "dg-bar"; wrap.before(bar); }
    let foot = wrap.nextElementSibling && wrap.nextElementSibling.classList.contains("dg-foot") ? wrap.nextElementSibling : null;
    if (!foot) { foot = document.createElement("div"); foot.className = "dg-foot"; wrap.after(foot); }
    // cabeçalhos clicáveis
    heads.forEach((th, i) => {
      const label = th.dataset.dgLabel || th.textContent.trim();
      th.dataset.dgLabel = label;
      if (!label || th.dataset.nosort !== undefined) return;
      const on = p.sort === i;
      th.classList.add("dg-th"); th.setAttribute("aria-sort", on ? (p.dir === 1 ? "ascending" : "descending") : "none");
      th.innerHTML = `<button type="button" class="dg-sort${on ? " on" : ""}" data-dg-col="${i}">${esc(label)}${ARROW(on ? p.dir : 0)}</button>`;
    });
    // colunas ocultas
    const st = document.getElementById("dg-st-" + id) || Object.assign(document.createElement("style"), { id: "dg-st-" + id });
    if (!st.isConnected) document.head.appendChild(st);
    st.textContent = p.hidden.map(i => `#${CSS.escape(table.id)} tr:not(.day) > :nth-child(${i + 1}) { display: none; }`).join("\n");
    // ordenar
    let rows = data.slice();
    if (p.sort !== null && p.sort < heads.length) {
      const k = p.sort;
      rows.sort((a, b) => { const x = val(a.cells[k]), y = val(b.cells[k]); const c = typeof x === "number" && typeof y === "number" ? x - y : String(x).localeCompare(String(y), "pt-BR", { numeric: true }); return c * p.dir || (+a.dataset.dgi - +b.dataset.dgi); });
      all.filter(r => r.classList.contains("day")).forEach(r => { r.hidden = true; });
      rows.forEach(r => body.appendChild(r));
    } else {
      all.slice().sort((a, b) => +a.dataset.dgi - +b.dataset.dgi).forEach(r => { r.hidden = false; body.appendChild(r); });
    }
    // paginar (dados novos, como outro filtro, voltam para a primeira página)
    if (p.n !== rows.length) { p.page = 0; p.n = rows.length; }
    const size = p.size > 0 ? p.size : rows.length || 1, pages = Math.max(1, Math.ceil(rows.length / size));
    if (p.page >= pages) p.page = pages - 1;
    const a = p.page * size, z = Math.min(rows.length, a + size), vis = new Set(rows.slice(a, z));
    data.forEach(r => { r.hidden = !vis.has(r); });
    if (p.sort === null) {
      // linha de grupo aparece só se o primeiro lançamento depois dela estiver na página
      all.forEach((r, i) => { if (!r.classList.contains("day")) return; let n = all[i + 1]; while (n && n.classList.contains("day")) n = all[all.indexOf(n) + 1]; r.hidden = !(n && vis.has(n)); });
    }
    // barra: colunas e densidade
    const many = data.length > 8 || heads.length > 4;
    bar.hidden = !many;
    bar.innerHTML = `<details class="dg-cols"><summary class="btn ghost sm"><svg viewBox="0 0 16 16" aria-hidden="true"><path d="M2.5 3.5h11M2.5 8h11M2.5 12.5h11" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/></svg>Colunas${p.hidden.length ? ` · ${heads.length - p.hidden.length}/${heads.length}` : ""}</summary><div class="dg-menu" role="group" aria-label="Colunas visíveis">${heads.map((th, i) => th.dataset.dgLabel ? `<label><input type="checkbox" data-dg-vis="${i}"${p.hidden.includes(i) ? "" : " checked"}> ${esc(th.dataset.dgLabel)}</label>` : "").join("")}${p.hidden.length ? `<button type="button" class="linkbtn" data-dg-all>Mostrar todas</button>` : ""}</div></details>`
      + `<button type="button" class="btn ghost sm" data-dg-dense aria-pressed="${!!p.dense}" title="Densidade das linhas">${p.dense ? "Compacta" : "Confortável"}</button>`
      + (p.sort !== null ? `<button type="button" class="btn ghost sm" data-dg-unsort title="Voltar à ordem padrão">Ordem padrão ✕</button>` : "");
    // rodapé
    foot.hidden = rows.length <= 10 && pages === 1;
    foot.innerHTML = `<span class="dg-range">${rows.length ? `${a + 1}–${z} de ${rows.length}` : "0"}</span><label class="dg-size">Por página <select data-dg-size>${[25, 50, 100, 0].map(n => `<option value="${n}"${n === p.size ? " selected" : ""}>${n || "Todos"}</option>`).join("")}</select></label><span class="dg-pg"><button type="button" class="btn ghost sm" data-dg-pg="-1"${p.page ? "" : " disabled"} aria-label="Página anterior">‹</button><span>${p.page + 1}/${pages}</span><button type="button" class="btn ghost sm" data-dg-pg="1"${p.page < pages - 1 ? "" : " disabled"} aria-label="Próxima página">›</button></span>`;
    // eventos (uma vez por tabela; leem o estado atual)
    if (!table.dataset.dgBound) {
      table.dataset.dgBound = "1";
      const again = () => { save(id, p); grid(table, o); };
      table.addEventListener("click", e => { const b = e.target.closest("thead [data-dg-col]"); if (!b) return; e.stopPropagation(); const i = +b.dataset.dgCol; if (p.sort !== i) { p.sort = i; p.dir = 1; } else if (p.dir === 1) p.dir = -1; else p.sort = null; p.page = 0; again(); });
      bar.addEventListener("change", e => { const c = e.target.closest("[data-dg-vis]"); if (!c) return; const i = +c.dataset.dgVis; p.hidden = c.checked ? p.hidden.filter(x => x !== i) : p.hidden.concat(i); again(); bar.querySelector("details").open = true; });
      bar.addEventListener("click", e => {
        if (e.target.closest("[data-dg-dense]")) { p.dense = !p.dense; again(); }
        else if (e.target.closest("[data-dg-unsort]")) { p.sort = null; p.page = 0; again(); }
        else if (e.target.closest("[data-dg-all]")) { p.hidden = []; again(); bar.querySelector("details").open = true; }
      });
      foot.addEventListener("change", e => { if (e.target.matches("[data-dg-size]")) { p.size = +e.target.value; p.page = 0; again(); } });
      foot.addEventListener("click", e => { const b = e.target.closest("[data-dg-pg]"); if (!b) return; p.page += +b.dataset.dgPg; again(); wrap.scrollTop = 0; });
      document.addEventListener("click", e => { const d = bar.querySelector("details[open]"); if (d && !d.contains(e.target)) d.open = false; });
    }
  }
  window.painelGrid = grid;
})();
