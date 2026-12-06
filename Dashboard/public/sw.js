// Service worker: guarda a "casca" do app para abrir rápido e instalar como app.
// Dados (/api) nunca vão para o cache: sempre buscam do servidor.
const VERSION = "painel-v62";
const SHELL = ["/", "/index.html", "/painel.css", "/ios.css", "/app.js", "/grid.js?v=1", "/leitura.js?v=1", "/saude.js", "/financas.js", "/self.js", "/carreira.js", "/carreira.css", "/ai.js", "/calendario.js", "/calendario.css", "/treino.js", "/dieta.js", "/taco.json", "/mcp.js", "/data.js", "/manifest.webmanifest", "/vendor/supabase-2.117.3.js", "/icons/light-192.png", "/icons/dark-192.png", "/icons/light-180.png", "/icons/dark-180.png", "/icons/light-64.png", "/icons/dark-64.png"];

self.addEventListener("install", e => { e.waitUntil(caches.open(VERSION).then(c => c.addAll(SHELL)).then(() => self.skipWaiting())); });
self.addEventListener("activate", e => {
  e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k !== VERSION).map(k => caches.delete(k)))).then(() => self.clients.claim()));
});
self.addEventListener("fetch", e => {
  const url = new URL(e.request.url);
  if (e.request.method !== "GET" || url.origin !== location.origin || url.pathname.startsWith("/api/")) return; // rede direta
  // abertura instantânea: responde do cache e atualiza o cache pela rede em segundo plano (stale-while-revalidate);
  // o que ainda não está no cache vem da rede. Uma versão nova publicada entra na abertura seguinte (o app avisa).
  const net = fetch(e.request).then(r => { if (r.ok) { const copy = r.clone(); caches.open(VERSION).then(c => c.put(e.request, copy)); } return r; });
  e.respondWith(caches.match(e.request, { ignoreSearch: false }).then(m => {
    if (m) { e.waitUntil(net.catch(() => {})); return m; }
    return net.catch(() => caches.match("/index.html"));
  }));
});
