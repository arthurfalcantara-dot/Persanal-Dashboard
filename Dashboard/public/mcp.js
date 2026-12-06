// Ponte do conector do Notion do claude.ai → API oficial do Notion (via /api/notion).
// As abas vieram do artifact e chamam mcp.callTool("Notion", ferramenta, entrada). Aqui cada
// ferramenta vira chamadas à API, e a resposta volta no mesmo formato "achatado" do conector:
//   propriedades por nome; datas como "date:<Prop>:start"; caixas como "__YES__"/"__NO__".
import { api, ApiError, db } from "/data.js";

const norm = id => String(id || "").replace(/^collection:\/\//, "").trim();
const dashed = id => { const h = norm(id).replace(/-/g, ""); return /^[0-9a-f]{32}$/i.test(h) ? `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}` : norm(id); };
// id de página a partir de id, UUID ou link do Notion (último bloco isolado do caminho; ver calendario.js)
const pid = v => { const s = String(v || "").split(/[?#]/)[0]; const uu = [...s.matchAll(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi)].pop(); if (uu) return uu[0]; const h = [...s.matchAll(/(?:^|[^0-9a-f])([0-9a-f]{32})(?![0-9a-f])/gi)].pop(); return h ? h[1] : String(v || ""); };

// views do Notion usadas pelas abas → fonte de dados + o mesmo filtro e ordenação da view
// (a API pública não consulta uma view; os filtros abaixo foram copiados de cada view no Notion).
// Chave: id da view (parâmetro ?v= do link).
const VIEWS = {
  // Finanças
  "3e6b0f63216781168060000c8a352b20": { ds: "e11b0f63-2167-82a3-836e-873a42b99943", sorts: [{ property: "Date", direction: "descending" }] }, // 2026 · Painel (não editar)
  "3ecb0f63216780178f46000c0c704a42": { ds: "3ecb0f63-2167-8076-9d99-000b7669f58a" },  // 2025
  "3ecb0f632167806c81ca000cca15f0a7": { ds: "3ecb0f63-2167-8087-afab-000b953e235c" },  // 2024
  "3ecb0f6321678024a6c4000cf12c2664": { ds: "3ecb0f63-2167-805b-be25-000be942c5d2" },  // 2023
  // Self Improvement
  "3ecb0f632167811a8975000cb9d08571": { ds: "3ecb0f63-2167-80a6-a3a1-000bb5a4b3cf", sorts: [{ property: "Date", direction: "descending" }] }, // Hábitos · Painel (não editar)
  "130b0f63216781a0bc48000ca19ab18c": { ds: "130b0f63-2167-8188-8e26-000b32075145" },  // Goals · Timeline
  "130b0f6321678177be8f000c08385fdc": { ds: "130b0f63-2167-8109-a7a8-000b63cf7957", sorts: [{ property: "ETA", direction: "ascending" }] }, // Tasks · Calendar
  "1bcb0f63216781258823000cbfbe682e": { ds: "1bcb0f63-2167-813d-a574-000bdfd166f9", filter: { property: "Archive", checkbox: { equals: false } } }, // Books · Active
  "1b9b0f6321678010a561000c70275d73": { ds: "1b9b0f63-2167-801f-b5ec-000b992d92ed" },  // Personal Tasks
  // Leitura
  "b70731265f284ffa893e6a5b7d015888": { ds: "1d5404dc-4ab7-4ddb-923a-87417262981c" },  // Reading List · All
  // Carreira
  "6342a2d6a24b45329c8fcac4d4e3905c": { ds: "f6caa859-7834-4a73-9649-68b0c59552ce" },  // Job Application Tracker
  "378b0f6321678097816f000cd0e2767e": { ds: "1bab0f63-2167-801f-834c-000b29a34dcd" },  // Job Tasks · All
  "1bcb0f632167800d981e000cbe159b21": { ds: "1bcb0f63-2167-80e3-ad8d-000b90a1901a" },  // Employers
  "1bcb0f632167810d8380000c46f591a1": { ds: "1bcb0f63-2167-815f-b320-000b24fb1b97" },  // Core Competencies
  "1e4b0f632167815197e4000c0f081ab5": { ds: "1e4b0f63-2167-81a4-bc4a-000bc15988c4" },  // Managerial Competencies
  "1e4b0f6321678167a4d2000c1ba1c1eb": { ds: "1e4b0f63-2167-8163-91ad-000b7c98b809" },  // Cross-Functional Competencies
  "371b0f632167805988e9000c3a5650a7": { ds: "74f0fa47-1869-4aaa-ba04-259ff23ebe30", sorts: [{ property: "Status", direction: "ascending" }] }, // Courses
  "7bd460664e634c1d90f319e38123df24": { ds: "10b844ac-1854-4e9d-bdd2-394643be5a8f" },  // Skill Development Monitor
  // Calendário (bases que o Notion Calendar mostra)
  "b97a482d5a9b4f579d509160c1cf9972": { ds: "2b518aab-6de5-427b-bc11-8e2275e8a803" },  // Oportunidades acadêmicas
  "1d5b0f63216781aea182000c3ffe1358": { ds: "1d5b0f63-2167-81cf-a0f7-000ba782d68a", filter: { property: "Complete", checkbox: { equals: false } } }, // Project Tasks · Unchecked
  "1d5b0f63216781b880e6000c25f726f6": { ds: "1d5b0f63-2167-81cf-a0f7-000ba782d68a", filter: { property: "Complete", checkbox: { equals: true } } },  // Project Tasks · Checked
  "2afb0f63216783e3bb4208e9c50b274d": { ds: "046b0f63-2167-824c-9643-87474bd07efe" },  // Eventos Repositório INEU
  "f5bb0f63216783b49f6b88b14154e6d9": { ds: "600b0f63-2167-82f7-911e-877a005b5147" },  // Tarefas Repositório INEU
  "1bcb0f63216781bb9411000c938c5ae6": { ds: "1bcb0f63-2167-81f7-b2fe-000b91c0aa2e" },  // Assignments/Exams
  "303b0f63216781659084000c02b72e3a": { ds: "303b0f63-2167-81ff-86ed-000bc4d61c7d", sorts: [{ property: "Due Date", direction: "ascending" }] }, // Student Tasks
  "1bdb0f632167813885f8000cd1661c44": { ds: "1bdb0f63-2167-814c-84fd-000b7b2e5e4f", sorts: [{ property: "Due Date", direction: "ascending" }] }, // Student Readings
  "1bcb0f632167810b80c6000ce6cf83b5": { ds: "1bcb0f63-2167-8150-a8a5-000bd0b37ee6" },  // Workouts
  "3feb0f632167816c856e000c3217e3f3": { ds: "1bcb0f63-2167-818a-a3e0-000b84b54d0b", sorts: [{ property: "Date", direction: "descending" }] }, // Runs
};
const viewOf = url => { const m = String(url || "").match(/[?&]v=([0-9a-f]{32})/i); return m && VIEWS[m[1].toLowerCase()]; };

const text = a => (a || []).map(t => t.plain_text).join("");
function flatten(page) {
  const out = { url: page.url, id: page.id };
  for (const [prop, p] of Object.entries(page.properties || {})) {
    // como no conector: propriedades chamadas "url"/"id" ganham o prefixo userDefined: (não colidem com url/id da página)
    const name = /^(url|id)$/i.test(prop) ? `userDefined:${prop}` : prop;
    switch (p.type) {
      case "title": case "rich_text": out[name] = text(p[p.type]); break;
      case "number": out[name] = p.number; break;
      case "select": case "status": out[name] = p[p.type] ? p[p.type].name : null; break;
      case "multi_select": out[name] = JSON.stringify(p.multi_select.map(o => o.name)); break;
      case "checkbox": out[name] = p.checkbox ? "__YES__" : "__NO__"; break;
      case "date": if (p.date) { out[`date:${prop}:start`] = p.date.start; out[`date:${prop}:end`] = p.date.end; out[`date:${prop}:is_datetime`] = p.date.start && p.date.start.length > 10 ? 1 : 0; } break;
      case "url": case "email": case "phone_number": out[name] = p[p.type]; break;
      case "relation": out[name] = JSON.stringify((p.relation || []).map(r => `https://www.notion.so/${r.id.replace(/-/g, "")}`)); break;
      case "formula": { const f = p.formula || {}; out[name] = f.type === "date" ? (f.date && f.date.start) : f.type === "boolean" ? (f.boolean ? "__YES__" : "__NO__") : f[f.type]; break; }
      case "rollup": { const r = p.rollup || {}; out[name] = r.type === "number" ? r.number : r.type === "array" ? JSON.stringify(r.array) : r[r.type]; break; }
      case "created_time": case "last_edited_time": out[name] = p[p.type]; break;
      case "unique_id": out[name] = p.unique_id ? `${p.unique_id.prefix ? p.unique_id.prefix + "-" : ""}${p.unique_id.number}` : null; break;
      default: break;
    }
  }
  return out;
}

// a API devolve no máximo 25 itens de uma relação dentro da página; o resto vem pelo endpoint da propriedade
async function fullRelations(pages) {
  for (const pg of pages) for (const p of Object.values(pg.properties || {})) {
    if (p.type !== "relation" || !p.has_more) continue;
    const all = []; let cursor = null;
    do {
      const r = await api(`notion/pages/${pg.id}/properties/${/%[0-9A-F]{2}/i.test(p.id) ? p.id : encodeURIComponent(p.id)}${cursor ? `?start_cursor=${encodeURIComponent(cursor)}` : ""}`);
      for (const it of r.results || []) if (it.relation) all.push({ id: it.relation.id });
      cursor = r.has_more ? r.next_cursor : null;
    } while (cursor);
    p.relation = all; p.has_more = false;
  }
}

const schemas = new Map();
async function schema(ds) {
  const id = dashed(ds);
  if (!schemas.has(id)) schemas.set(id, api(`notion/data_sources/${id}`).catch(e => { schemas.delete(id); throw e; }));
  return schemas.get(id);
}

// propriedades "achatadas" (formato do conector) → formato da API, conforme o tipo de cada propriedade
function unflatten(flat, props) {
  const out = {};
  for (const [k0, v] of Object.entries(flat || {})) {
    const k = k0.replace(/^userDefined:/, "");
    const dm = k.match(/^date:(.+):(start|end|is_datetime)$/);
    if (dm) {
      if (dm[2] === "is_datetime") continue;
      if (dm[2] === "start" && !v) { out[dm[1]] = { date: null }; continue; } // apagar a data
      const d = out[dm[1]] = out[dm[1]] || { date: {} };
      if (!d.date) continue;
      d.date[dm[2]] = v || null;
      continue;
    }
    const p = props[k]; if (!p) continue;
    switch (p.type) {
      case "title": case "rich_text": out[k] = { [p.type]: [{ text: { content: String(v ?? "") } }] }; break;
      case "number": out[k] = { number: v === "" || v == null ? null : Number(v) }; break;
      case "select": out[k] = { select: v ? { name: String(v) } : null }; break;
      case "status": out[k] = { status: v ? { name: String(v) } : null }; break;
      case "multi_select": { let a = v; if (typeof v === "string") { try { a = JSON.parse(v); } catch { a = v.split(",").map(s => s.trim()).filter(Boolean); } } out[k] = { multi_select: [].concat(a || []).map(name => ({ name })) }; break; }
      case "checkbox": out[k] = { checkbox: v === true || v === "__YES__" }; break;
      case "url": case "email": case "phone_number": out[k] = { [p.type]: v || null }; break;
      case "relation": { let a = v; if (typeof v === "string") { try { a = JSON.parse(v); } catch { a = [v]; } } out[k] = { relation: [].concat(a || []).map(u => ({ id: dashed(pid(u)) })) }; break; }
      default: break;
    }
  }
  return out;
}

// erros no formato do conector (as abas tratam por e.code)
function toMcpError(e) {
  if (e instanceof ApiError) {
    // recusas do próprio Notion, com o que fazer para liberar
    if (e.code === "restricted_resource") return { code: "tool_error", message: "a integração do Notion só tem permissão de leitura. Em notion.so/profile/integrations, abra a integração do painel → Capabilities e marque Read, Update e Insert content" };
    if (e.code === "object_not_found") return { code: "tool_error", message: "a página ou base não está conectada à integração do painel. No Notion, abra a base → ••• → Connections e adicione a integração" };
    if (e.code === "validation_error") return { code: "tool_error", message: e.message };
    const code = e.status === 401 || e.status === 403 && e.code !== "not_allowed" ? "needs_reauth"
      : e.status === 404 ? "consent_required"
      : e.status === 429 ? "rate_limited"
      : e.status >= 500 && e.code === "not_configured" ? "server_not_connected"
      : e.status >= 500 ? "server_unavailable" : "tool_error";
    return { code, message: e.message, retryable: e.status === 429 || e.status >= 502, retryAfterMs: 1500 };
  }
  return { code: "server_unavailable", message: String(e && e.message || e), retryable: true, retryAfterMs: 1500 };
}

const TOOLS = {
  // consulta: { data: { mode: "view", view_url, page_size, start_cursor } } ou { data_source_url / data_source_id, ... }
  async "notion-query-data-sources"(input) {
    const d = input.data || input;
    const v = d.view_url ? viewOf(d.view_url) : null;
    const ds = v ? v.ds : dashed(d.data_source_id || d.data_source_url || (d.data_source_urls || [])[0]);
    if (!ds) throw { code: "tool_error", message: "view do Notion sem fonte de dados conhecida no app" };
    const body = { page_size: Math.min(100, d.page_size || 100) };
    if (d.start_cursor) body.start_cursor = d.start_cursor;
    if (v && v.sorts) body.sorts = v.sorts;
    if (v && v.filter) body.filter = v.filter;
    const r = await api(`notion/data_sources/${ds}/query`, { method: "POST", body });
    await fullRelations(r.results);
    return { payload: { results: r.results.map(flatten), has_more: r.has_more, next_cursor: r.next_cursor } };
  },
  // esquema de uma base, no mesmo envelope de texto do conector (<data-source-state>{…}</data-source-state>)
  async "notion-fetch"(input) {
    const ds = await schema(input.id);
    const sch = {};
    for (const [name, p] of Object.entries(ds.properties || {})) {
      const c = p[p.type] || {}, o = c.options;
      const s = Object.assign({ type: p.type, name }, o ? { options: o.map(x => ({ name: x.name, color: x.color })) } : {});
      // relação: a base ligada no formato do conector (collection://<data source>), que a ficha usa para listar as opções
      if (p.type === "relation") { const rid = c.data_source_id || c.database_id; if (rid) s.dataSourceUrl = "collection://" + rid; }
      // status: as opções agrupadas (A fazer / Em andamento / Concluído), como o conector devolve
      if (p.type === "status" && o) {
        const byId = Object.fromEntries(o.map(x => [x.id, { name: x.name, color: x.color }]));
        s.groups = Object.fromEntries((c.groups || []).map(g => [g.name, (g.option_ids || []).map(i => byId[i]).filter(Boolean)]));
        if (!Object.keys(s.groups).length) s.groups = { Opções: s.options };
      }
      sch[name] = s;
    }
    const txt = `<data-source-state>${JSON.stringify({ name: text(ds.title), schema: sch })}</data-source-state>`;
    return { payload: txt, content: [{ type: "text", text: txt }] };
  },
  // criar páginas: { parent: { data_source_id }, pages: [{ properties: {…achatadas…} }] }
  async "notion-create-pages"(input) {
    const ds = dashed(input.parent && (input.parent.data_source_id || input.parent.database_id));
    const sc = await schema(ds);
    const pages = [];
    for (const pg of input.pages || []) {
      const r = await api("notion/pages", { method: "POST", body: { parent: { type: "data_source_id", data_source_id: ds }, properties: unflatten(pg.properties, sc.properties || {}) } });
      pages.push({ id: r.id, url: r.url });
    }
    return { payload: { pages } };
  },
  // lixeira e restauração em lote: { page_ids: [...] }
  async "notion-delete-pages"(input) { for (const id of input.page_ids || []) await api(`notion/pages/${dashed(pid(id))}`, { method: "PATCH", body: { in_trash: true } }); return { payload: { ok: true } }; },
  async "notion-restore-pages"(input) { for (const id of input.page_ids || []) await api(`notion/pages/${dashed(pid(id))}`, { method: "PATCH", body: { in_trash: false } }); return { payload: { ok: true } }; },
  // mandar uma página para a lixeira: { page_id }
  async "notion-trash-page"(input) {
    const id = dashed(pid(input.page_id));
    await api(`notion/pages/${id}`, { method: "PATCH", body: { in_trash: true } });
    return { payload: { ok: true } };
  },
  // atualizar propriedades: { page_id, command: "update_properties", properties: {…achatadas…} }
  async "notion-update-page"(input) {
    const d = input.data || input;
    const id = dashed(pid(d.page_id));
    const page = await api(`notion/pages/${id}`);
    const parent = page.parent && (page.parent.data_source_id || page.parent.database_id);
    const sc = parent ? await schema(parent) : { properties: page.properties };
    const r = await api(`notion/pages/${id}`, { method: "PATCH", body: { properties: unflatten(d.properties, sc.properties || page.properties) } });
    return { payload: { id: r.id, url: r.url } };
  },
};

// leitura de página (substitui o conector "Parallel Search · web_fetch" do claude.ai): servidor do app em /api/fetch
const WEB = {
  schema: { type: "object", properties: { url: { type: "string" } }, required: ["url"] },
  async fetch(input) {
    const r = await api("fetch", { method: "POST", body: { url: input.url || input.urls?.[0] } });
    return { content: [{ type: "text", text: `${r.title ? r.title + "\n\n" : ""}${r.text}` }] };
  },
};

// ---------- Google Calendar (mesmas ferramentas do conector do claude.ai, pelo servidor do app) ----------
const TZ = Intl.DateTimeFormat().resolvedOptions().timeZone || "America/Sao_Paulo";
async function gtoken() { const d = await db.doc("app/google").get(); if (!d.exists || !d.data().token) throw { code: "server_not_connected", message: "Conecte o Google Calendar em Configurações." }; return d.data().token; }
const rfc = s => (/[zZ]|[+-]\d\d:\d\d$/.test(s) ? s : new Date(s).toISOString());
function gBody(i) {
  const b = {};
  if (i.recurrence !== undefined) b.recurrence = i.recurrence; // ["RRULE:…"]; [] tira a repetição
  if (i.summary !== undefined) b.summary = i.summary; if (i.description !== undefined) b.description = i.description; if (i.location !== undefined) b.location = i.location;
  if (i.startTime) {
    if (i.allDay) { b.start = { date: i.startTime.slice(0, 10), dateTime: null }; b.end = { date: (i.endTime || i.startTime).slice(0, 10), dateTime: null }; }
    else { b.start = { dateTime: i.startTime.slice(0, 19), timeZone: TZ, date: null }; b.end = { dateTime: (i.endTime || i.startTime).slice(0, 19), timeZone: TZ, date: null }; }
  }
  return b;
}
async function gcall(op, body) {
  try { return await api(`google/${op}`, { method: "POST", body: Object.assign({ token: await gtoken() }, body) }); }
  catch (e) {
    if (e && e.code && !(e instanceof ApiError)) throw e;
    if (e instanceof ApiError && e.code === "google_reauth") throw { code: "needs_reauth", message: e.message };
    if (e instanceof ApiError && e.code === "not_configured") throw { code: "server_not_connected", message: e.message };
    throw toMcpError(e);
  }
}
const GTOOLS = {
  async list_calendars() { const r = await gcall("calendars", {}); return { payload: { calendars: r.calendars.map(c => ({ id: c.id, summary: c.nome, accessRole: c.escrita ? "writer" : "reader", backgroundColor: c.cor, primary: c.principal })) } }; },
  async list_events(i) { const r = await gcall("events-raw", { cal: i.calendarId, de: rfc(i.startTime), ate: rfc(i.endTime), pageToken: i.pageToken || null }); return { payload: r }; },
  async create_event(i) { const r = await gcall("create-raw", { cal: i.calendarId, body: gBody(i) }); return { payload: { event: r.event } }; },
  async update_event(i) { const r = await gcall("update-raw", { cal: i.calendarId, id: i.eventId, body: gBody(i) }); return { payload: { event: r.event } }; },
  async get_event(i) { const r = await gcall("get-raw", { cal: i.calendarId, id: i.eventId }); return { payload: { event: r.event } }; },
  async delete_event(i) { await gcall("delete", { cal: i.calendarId, id: i.eventId }); return { payload: { ok: true } }; },
};

export const mcp = {
  async describeTool(server, tool) {
    if (tool === "web_fetch") return { name: tool, inputSchema: WEB.schema };
    throw { code: "tool_error", message: `${tool} não existe no app` };
  },
  async callTool(server, tool, input /*, opts */) {
    if (tool === "web_fetch") { try { return await WEB.fetch(input || {}); } catch (e) { throw toMcpError(e); } }
    if (server === "Google Calendar") { const g = GTOOLS[tool]; if (!g) throw { code: "tool_error", message: `${tool} não existe no app` }; return g(input || {}); }
    const fn = TOOLS[tool];
    if (!fn) throw { code: "tool_error", message: `${tool} ainda não existe no app` };
    try { return await fn(input || {}); }
    catch (e) { throw e && e.code && !(e instanceof ApiError) ? e : toMcpError(e); }
  },
  async invalidate() { /* sem cache no app: cada leitura vai ao Notion */ },
};
