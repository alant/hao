// Reverse-geocodes lat/lon to Chinese + native city name via Nominatim.
// Called server-side to avoid CORS and to keep user IP off third-party logs.
const edgeCache = typeof caches !== 'undefined' ? caches.default : null;

export async function onRequest(context) {
  const { searchParams } = new URL(context.request.url);
  const lat = searchParams.get('lat');
  const lon = searchParams.get('lon');
  if (!lat || !lon) return json({ nameZh: '', nameNative: '' });

  // Cache key version: bump when the lookup logic changes, so responses cached
  // under the old logic (e.g. POI names like "Starbucks") are not served.
  const cacheUrl = new URL(context.request.url);
  cacheUrl.searchParams.set('v', '3');
  const cacheKey = new Request(cacheUrl.toString());
  const cached = await edgeCache?.match(cacheKey);
  if (cached) return cached;

  try {
    const headers = { 'User-Agent': 'haohome-portal/1.0 (family portal)' };

    // namedetails=1 returns all language variants of the matched object in one
    // request. The zoom level picks that object; without one Nominatim matches
    // the nearest POI (e.g. a nearby Starbucks) and namedetails name the POI.
    // zoom=10 matches cities (Sunnyvale, Shibuya) but returns subdistricts
    // (街道) in Chinese cities; zoom=8 matches Chinese districts (东城区) but
    // returns counties in the US (Santa Clara County). So try 10, and only
    // fall back to 8 when 10 matched something smaller than a city.
    const lookup = async zoom => {
      const res = await fetch(
        `https://nominatim.openstreetmap.org/reverse?lat=${lat}&lon=${lon}&format=json&namedetails=1&zoom=${zoom}&accept-language=zh-CN`,
        { headers }
      );
      return res.json();
    };
    const CITY_TYPES = new Set(['city', 'town', 'village', 'municipality', 'county']);
    let data = await lookup(10);
    if (!CITY_TYPES.has(data.addresstype)) data = await lookup(8);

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
