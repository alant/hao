// Reverse-geocodes lat/lon to Chinese + native city name via Nominatim.
// Called server-side to avoid CORS and to keep user IP off third-party logs.
const edgeCache = typeof caches !== 'undefined' ? caches.default : null;

export async function onRequest(context) {
  const { searchParams } = new URL(context.request.url);
  const lat = searchParams.get('lat');
  const lon = searchParams.get('lon');
  if (!lat || !lon) return json({ nameZh: '', nameNative: '' });

  // v2: cache key bumped when switching to zoom=8 (city-level) lookups, so
  // responses cached with POI names (e.g. "Starbucks") are not served.
  const cacheUrl = new URL(context.request.url);
  cacheUrl.searchParams.set('v', '2');
  const cacheKey = new Request(cacheUrl.toString());
  const cached = await edgeCache?.match(cacheKey);
  if (cached) return cached;

  try {
    const headers = { 'User-Agent': 'haohome-portal/1.0 (family portal)' };

    // Single request with namedetails=1 returns all language variants — avoids
    // doubling Nominatim hits and reduces risk of rate-limiting.
    // zoom=8 makes the returned object the city/county itself; without it
    // Nominatim returns the nearest POI and namedetails describe that POI
    // (e.g. a nearby Starbucks) instead of the city.
    const res  = await fetch(
      `https://nominatim.openstreetmap.org/reverse?lat=${lat}&lon=${lon}&format=json&namedetails=1&zoom=8&accept-language=zh-CN`,
      { headers }
    );
    const data = await res.json();

    // OSM name values may list variants: "旧金山;舊金山;三藩市", "东京都/東京都"
    const first = v => (v || '').split(/[;/]/)[0].trim();
    const addr  = data.address || {};
    const nd    = data.namedetails || {};
    const field = addr.city || addr.town || addr.county || addr.state || '';
    const nameZh     = first(nd['name:zh-Hans'] || nd['name:zh'] || field);
    const nameNative = first(nd['name:en'] || nd.name || field);

    const response = json({ nameZh, nameNative });
    // Cache for 24 hours — city names don't change
    if (edgeCache) context.waitUntil(edgeCache.put(cacheKey, response.clone()));
    return response;
  } catch (err) {
    return new Response(JSON.stringify({ nameZh: '', nameNative: '' }), {
      status: 502,
      headers: {
        'Content-Type': 'application/json; charset=utf-8',
        'Cache-Control': 'no-store',
      },
    });
  }
}

function json(data) {
  return new Response(JSON.stringify(data), {
    headers: {
      'Content-Type':  'application/json; charset=utf-8',
      'Cache-Control': 'public, max-age=86400',
    },
  });
}
