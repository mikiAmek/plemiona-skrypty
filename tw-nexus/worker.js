// TW Nexus – proxy publicznych danych świata Plemion (tylko odczyt, bez ciasteczek).
// Strona (public/) serwowana jest jako pliki statyczne; ten kod obsługuje wyłącznie /api/*.
const ROUTES = [
  // /api/map/plN/village.txt  (stary adres używany przez aplikację)
  [/^\/api\/map\/(pl\d{1,3})\/(village|player|ally)\.txt$/, (w, f) => `/map/${f}.txt`],
  // /api/public/plN/map/{village,player,ally}.txt
  [/^\/api\/public\/(pl\d{1,3})\/map\/(village|player|ally)\.txt$/, (w, f) => `/map/${f}.txt`],
  // /api/public/plN/page/settings
  [/^\/api\/public\/(pl\d{1,3})\/page\/settings$/, () => '/page/settings'],
  // /api/public/plN/interface/{unit_info,config,building_info} – publiczne XML gry dla narzędzi
  // (prędkości jednostek już przeliczone przez prędkość świata, konfiguracja świata, budynki)
  [/^\/api\/public\/(pl\d{1,3})\/interface\/(unit_info|config|building_info)$/, (w, f) => `/interface.php?func=get_${f}`]
];
const TTL = 3600; // 1 h – zgodnie z rytmem aktualizacji danych świata

export default {
  async fetch(request) {
    const url = new URL(request.url);
    if (request.method !== 'GET') return new Response('Method not allowed', { status: 405 });
    for (const [re, path] of ROUTES) {
      const m = url.pathname.match(re);
      if (!m) continue;
      const world = m[1], n = Number(world.slice(2));
      if (!(n >= 1 && n <= 999)) break;
      const upstream = `https://${world}.plemiona.pl${path(world, m[2])}`;
      // Bez nagłówków klienta (żadnych ciasteczek ani tokenów), bez podążania za przekierowaniem.
      const r = await fetch(upstream, {
        headers: { 'User-Agent': 'TW-Nexus-public-data-proxy' },
        redirect: 'manual',
        cf: { cacheEverything: true, cacheTtl: TTL }
      });
      if (r.status !== 200) return new Response('Upstream HTTP ' + r.status, { status: 502 });
      const h = new Headers();
      h.set('Content-Type', r.headers.get('Content-Type') || 'text/plain; charset=utf-8');
      h.set('Cache-Control', 'public, max-age=300');
      h.set('X-Content-Type-Options', 'nosniff');
      return new Response(r.body, { status: 200, headers: h });
    }
    return new Response('Not found', { status: 404 });
  }
};
