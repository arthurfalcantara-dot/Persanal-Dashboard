// Lê uma página da web (anúncio de vaga) e devolve só o texto, para a aba Carreira analisar.
// Substitui o conector de leitura web que o painel usava no claude.ai. Exige login (middleware).
const json = (status, body) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" } });

// só endereços públicos por http(s): nada de rede interna
function allowed(u) {
  if (!/^https?:$/.test(u.protocol) || u.username || u.password) return false;
  const h = u.hostname.toLowerCase();
  if (h === "localhost" || h.endsWith(".localhost") || h.endsWith(".local") || h.endsWith(".internal") || !h.includes(".")) return false;
  if (/^\d+\.\d+\.\d+\.\d+$/.test(h)) {
    const [a, b] = h.split(".").map(Number);
    if (a === 10 || a === 127 || a === 0 || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 100 && b >= 64 && b <= 127)) return false;
  }
  if (h.startsWith("[")) return false; // IPv6 literal
  return true;
}

const ENT = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " " };
function htmlToText(html) {
  return html
    .replace(/<(script|style|noscript|svg|template|iframe)[\s\S]*?<\/\1>/gi, " ")
    .replace(/<!--[\s\S]*?-->/g, " ")
    .replace(/<(br|\/p|\/div|\/li|\/h[1-6]|\/tr|\/section|\/article|\/header|\/footer)\b[^>]*>/gi, "\n")
    .replace(/<li\b[^>]*>/gi, "\n• ")
    .replace(/<[^>]+>/g, " ")
    .replace(/&(#x?[0-9a-f]+|\w+);/gi, (m, e) => e[0] === "#" ? String.fromCodePoint(parseInt(e.slice(1).replace(/^x/i, ""), /^#x/i.test(e) ? 16 : 10) || 32) : (ENT[e.toLowerCase()] ?? m))
    .replace(/[ \t\f\v ]+/g, " ")
    .replace(/\s*\n\s*/g, "\n").replace(/\n{3,}/g, "\n\n")
    .trim();
}

// ---------- modo leitura: texto limpo em blocos (título, parágrafos, intertítulos, listas, imagens) ----------
const meta = (raw, re) => { const m = raw.match(re); return m ? htmlToText(m[1]).slice(0, 300) : ""; };
const metaOf = (raw, key) => meta(raw, new RegExp(`<meta[^>]+(?:property|name)=["']${key}["'][^>]*content=["']([^"']*)["']`, "i")) || meta(raw, new RegExp(`<meta[^>]+content=["']([^"']*)["'][^>]*(?:property|name)=["']${key}["']`, "i"));
function article(raw, base) {
  let html = raw.replace(/<(script|style|noscript|svg|template|iframe|form|button|nav|aside|footer|header|figcaption)[\s\S]*?<\/\1>/gi, " ").replace(/<!--[\s\S]*?-->/g, " ");
  // raiz: o maior <article>, senão <main>, senão o <body>
  const arts = [...html.matchAll(/<article\b[^>]*>([\s\S]*?)<\/article>/gi)].map(m => m[1]).sort((a, b) => b.length - a.length);
  const main = (html.match(/<main\b[^>]*>([\s\S]*?)<\/main>/i) || [])[1];
  const root = arts[0] && arts[0].length > 1500 ? arts[0] : main || (html.match(/<body\b[^>]*>([\s\S]*)<\/body>/i) || [])[1] || html;
  const blocks = []; let imgs = 0;
  for (const m of root.matchAll(/<(h[1-4]|p|li|pre|blockquote)\b[^>]*>([\s\S]*?)<\/\1>|<img\b[^>]*\bsrc=["']([^"']+)["'][^>]*>/gi)) {
    if (m[3]) {
      if (imgs >= 24 || /data:|\.svg|pixel|spacer|logo|icon|avatar/i.test(m[3])) continue;
      try { blocks.push({ t: "img", src: new URL(m[3], base).toString(), alt: (m[0].match(/\balt=["']([^"']*)["']/i) || [])[1] || "" }); imgs++; } catch {}
      continue;
    }
    const tag = m[1].toLowerCase(), x = htmlToText(m[2]).replace(/\s*\n\s*/g, " ").trim();
    if (!x) continue;
    if (tag[0] === "h") { if (x.length < 160) blocks.push({ t: "h", x }); continue; }
    if (tag === "li") { if (x.length > 2 && x.length < 1200) blocks.push({ t: "li", x }); continue; }
    if (tag === "blockquote") { blocks.push({ t: "q", x }); continue; }
    if (tag === "pre") { blocks.push({ t: "pre", x: htmlToText(m[2]) }); continue; }
    if (x.length >= 40 || /[.!?:"”]$/.test(x)) blocks.push({ t: "p", x });
  }
  // tira repetições (citações que também aparecem como parágrafo)
  const seen = new Set(), out = [];
  for (const b of blocks) { const k = b.t + (b.x || b.src); if (seen.has(k)) continue; seen.add(k); out.push(b); }
  return out;
}

export async function onRequestPost({ request }) {
  let body = {}; try { body = await request.json(); } catch {}
  const mode = body.mode === "article" ? "article" : body.mode === "raw" ? "raw" : "text";
  let url; try { url = new URL(String(body.url || "")); } catch { return json(400, { error: "bad_request", message: "Link inválido." }); }
  if (!allowed(url)) return json(400, { error: "bad_request", message: "Só links públicos (http/https)." });
  let r;
  try {
    r = await fetch(url.toString(), {
      redirect: "follow",
      headers: { "user-agent": "Mozilla/5.0 (compatible; PainelDaVida/1.0; leitor pessoal)", accept: mode === "raw" ? "application/rss+xml,application/atom+xml,application/xml,text/xml,application/json,*/*;q=0.5" : "text/html,application/xhtml+xml,text/plain;q=0.9,*/*;q=0.5", "accept-language": "pt-BR,pt;q=0.9,en;q=0.8" },
      signal: AbortSignal.timeout(15000),
    });
  } catch { return json(502, { error: "fetch_failed", message: "A página não respondeu." }); }
  if (!r.ok) return json(502, { error: "fetch_failed", message: `A página respondeu ${r.status}.` });
  const type = r.headers.get("content-type") || "";
  if (!/text\/|html|xml|json/i.test(type)) return json(415, { error: "unsupported", message: "O link não é uma página de texto (PDF ou arquivo)." });
  const raw = (await r.text()).slice(0, 3_000_000);
  if (mode === "raw") return json(200, { url: r.url, type, raw: raw.slice(0, 2_000_000) });
  if (mode === "article" && /html|xml/i.test(type)) {
    const blocks = article(raw, r.url);
    const words = blocks.reduce((n, b) => n + (b.x ? b.x.split(/\s+/).length : 0), 0);
    return json(200, {
      url: r.url, blocks, words,
      title: metaOf(raw, "og:title") || htmlToText((raw.match(/<title[^>]*>([\s\S]*?)<\/title>/i) || [])[1] || "").slice(0, 300),
      site: metaOf(raw, "og:site_name") || url.hostname.replace(/^www\./, ""),
      byline: metaOf(raw, "author") || metaOf(raw, "article:author") || metaOf(raw, "parsely-author"),
      image: metaOf(raw, "og:image"), published: metaOf(raw, "article:published_time"), excerpt: metaOf(raw, "og:description") || metaOf(raw, "description"),
    });
  }
  const title = (raw.match(/<title[^>]*>([\s\S]*?)<\/title>/i) || [])[1] || "";
  const text = /html|xml/i.test(type) ? htmlToText(raw) : raw;
  return json(200, { url: r.url, title: htmlToText(title).slice(0, 300), text: text.slice(0, 60000) });
}
