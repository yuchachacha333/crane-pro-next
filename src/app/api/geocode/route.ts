import https from 'node:https';
import { connection } from 'next/server';

type GsiFeature = {
  geometry?: { coordinates?: [number, number] };
  properties?: { title?: string };
};

type Hit = { lat: number; lng: number; label: string; score: number };

function normalize(value: string) {
  const digits: Record<string, string> = {
    〇: '0',
    一: '1',
    二: '2',
    三: '3',
    四: '4',
    五: '5',
    六: '6',
    七: '7',
    八: '8',
    九: '9',
  };
  return value
    .replace(/[０-９]/g, (ch) => String.fromCharCode(ch.charCodeAt(0) - 0xfee0))
    .replace(/[－ー―−‐]/g, '-')
    .replace(/（[^）]*）|\([^)]*\)|「[^」]*」/g, '')
    .replace(/付近|待ち合わせ|の一部|の隣/g, '')
    .replace(/([一二三四五六七八九])十([一二三四五六七八九])?/g, (_, ten, one) =>
      String(Number(digits[ten]) * 10 + (one ? Number(digits[one]) : 0))
    )
    .replace(/十([一二三四五六七八九])/g, (_, one) => String(10 + Number(digits[one])))
    .replace(/十/g, '10')
    .replace(/[〇一二三四五六七八九]/g, (ch) => digits[ch] || ch)
    .replace(/丁目/g, '-')
    .replace(/番地?/g, '-')
    .replace(/号/g, '')
    .replace(/-+/g, '-')
    .replace(/[\s\u3000]/g, '')
    .replace(/-$/g, '');
}

/** 括弧や「付近」を外し、複数地番は最初の一つだけ残す。 */
function cleanQuery(value: string) {
  const text = normalize(value).split(/[・、,，]/)[0] || '';
  return text.replace(/-$/g, '');
}

function lotOf(value: string) {
  const matches = [...normalize(value).matchAll(/\d+(?:-\d+){0,3}/g)];
  return matches.length ? matches[matches.length - 1][0] : '';
}

function scoreOf(query: string, label: string) {
  const wanted = cleanQuery(query);
  const found = normalize(label);
  if (!wanted || !found) return 0;
  const lot = lotOf(wanted);
  const foundLot = lotOf(found);
  let score = 0;
  if (found.includes(wanted) || wanted.includes(found)) score += Math.min(wanted.length, found.length);
  if (lot && foundLot === lot) score += 120;
  else if (lot && foundLot.startsWith(lot)) score += 40;
  else if (lot && !foundLot) score -= 80;
  return score;
}

/** 標準の fetch だと国土地理院が接続を切るため、番地まで取れる検索だけは https で取る。 */
function httpsText(url: string) {
  return new Promise<string>((resolve, reject) => {
    const req = https.get(
      url,
      { headers: { Accept: 'application/json', 'User-Agent': 'crane-pro-next' } },
      (res) => {
        const chunks: Buffer[] = [];
        res.on('data', (chunk: Buffer) => chunks.push(chunk));
        res.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
      }
    );
    req.on('error', reject);
    req.setTimeout(8000, () => req.destroy(new Error('timeout')));
  });
}

async function fromGsi(query: string): Promise<Hit | null> {
  let last: unknown;
  for (let attempt = 0; attempt < 3; attempt += 1) {
    try {
      return await fromGsiOnce(query);
    } catch (error) {
      last = error;
      await new Promise((resolve) => setTimeout(resolve, 200));
    }
  }
  throw last;
}

async function fromGsiOnce(query: string): Promise<Hit | null> {
  const body = await httpsText(
    `https://msearch.gsi.go.jp/address-search/AddressSearch?q=${encodeURIComponent(query)}`
  );
  const items = JSON.parse(body) as GsiFeature[];
  if (!Array.isArray(items)) return null;
  let best: Hit | null = null;
  for (const item of items) {
    const coords = item.geometry?.coordinates;
    if (!coords || coords.length < 2) continue;
    const label = item.properties?.title || query;
    const score = scoreOf(query, label);
    const hit = { lng: Number(coords[0]), lat: Number(coords[1]), label, score };
    if (!best || hit.score > best.score) best = hit;
  }
  return best;
}

async function fromGeocodingJp(query: string): Promise<Hit | null> {
  const response = await fetch(`https://www.geocoding.jp/api/?q=${encodeURIComponent(query)}`, {
    cache: 'no-store',
    headers: { 'User-Agent': 'crane-pro-next' },
  });
  const xml = await response.text();
  const lat = Number(xml.match(/<lat>([^<]+)<\/lat>/)?.[1]);
  const lng = Number(xml.match(/<lng>([^<]+)<\/lng>/)?.[1]);
  if (!Number.isFinite(lat) || !Number.isFinite(lng) || (lat === 0 && lng === 0)) return null;
  const label = xml.match(/<address>([^<]*)<\/address>/)?.[1] || query;
  return { lat, lng, label, score: scoreOf(query, label) };
}

export async function GET(request: Request) {
  await connection();
  const raw = new URL(request.url).searchParams.get('q')?.trim() || '';
  const query = cleanQuery(raw);
  if (query.length < 2) return Response.json({ lat: null, lng: null, label: '' });

  try {
    const found = (await fromGsi(query).catch(() => null)) || (await fromGeocodingJp(query).catch(() => null));
    if (!found || found.score < 0) {
      const fallback = await fromGeocodingJp(query).catch(() => null);
      const pick = fallback && fallback.score > (found?.score ?? -1) ? fallback : found;
      if (!pick) return Response.json({ lat: null, lng: null, label: '' });
      return Response.json({ lat: pick.lat, lng: pick.lng, label: pick.label });
    }
    return Response.json({ lat: found.lat, lng: found.lng, label: found.label });
  } catch {
    return Response.json({ lat: null, lng: null, label: '' });
  }
}
