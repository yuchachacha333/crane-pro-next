import { connection } from 'next/server';
import { arrowDegrees, rotateScreen } from '@/lib/map-arrow';
import { MAP_STYLE, mapToken } from '@/lib/map-token';

// 先端が地点を指す、赤塗り・黒縁の矢印。0度は下向き（画面ピクセルで形を決め、緯度経度に直す）
function arrowOverlay(lat: number, lng: number, zoom: number, degrees: number) {
  const world = 512 * 2 ** Math.min(22, Math.max(0, zoom));
  const sin = Math.sin((lat * Math.PI) / 180);
  const cx = ((lng + 180) / 360) * world;
  const cy = (0.5 - Math.log((1 + sin) / (1 - sin)) / (4 * Math.PI)) * world;
  const shape = [
    [0, 0],
    [-11, -17],
    [-4, -17],
    [-4, -36],
    [4, -36],
    [4, -17],
    [11, -17],
    [0, 0],
  ];
  const coordinates = shape.map(([dx, dy]) => {
    const [rx, ry] = rotateScreen(dx, dy, degrees);
    const x = cx + rx;
    const y = cy + ry;
    const pointLng = (x / world) * 360 - 180;
    const pointLat = (Math.atan(Math.sinh(Math.PI * (1 - (2 * y) / world))) * 180) / Math.PI;
    return [Number(pointLng.toFixed(7)), Number(pointLat.toFixed(7))];
  });
  const feature = {
    type: 'Feature',
    properties: { fill: '#e11d48', 'fill-opacity': 1, stroke: '#000000', 'stroke-width': 2, 'stroke-opacity': 1 },
    geometry: { type: 'Polygon', coordinates: [coordinates] },
  };
  return `geojson(${encodeURIComponent(JSON.stringify(feature))})/`;
}

export async function GET(request: Request) {
  await connection();
  const url = new URL(request.url);
  const lat = Number(url.searchParams.get('lat'));
  const lng = Number(url.searchParams.get('lng'));
  const zoom = Number(url.searchParams.get('zoom'));
  const width = Math.min(1280, Math.max(200, Math.round(Number(url.searchParams.get('w')) || 1000)));
  const height = Math.min(1280, Math.max(200, Math.round(Number(url.searchParams.get('h')) || 700)));
  const pinLat = Number(url.searchParams.get('plat'));
  const pinLng = Number(url.searchParams.get('plng'));
  const degrees = arrowDegrees(url.searchParams.get('ang'));
  if (![lat, lng, zoom].every(Number.isFinite)) return new Response(null, { status: 400 });

  const token = await mapToken();
  if (!token) return new Response(null, { status: 502 });

  const overlay = Number.isFinite(pinLat) && Number.isFinite(pinLng) ? arrowOverlay(pinLat, pinLng, zoom, degrees) : '';
  const imageUrl =
    `https://api.mapbox.com/styles/v1/${MAP_STYLE}/static/${overlay}` +
    `${lng.toFixed(6)},${lat.toFixed(6)},${Math.min(22, Math.max(0, zoom)).toFixed(3)},0/` +
    `${width}x${height}@2x?access_token=${token}`;
  const image = await fetch(imageUrl, { cache: 'no-store', headers: { Referer: 'https://map.yahoo.co.jp/' } });
  if (!image.ok) return new Response(null, { status: 502 });
  return new Response(await image.arrayBuffer(), {
    headers: {
      'Content-Type': image.headers.get('content-type') || 'image/png',
      'Cache-Control': 'no-store',
    },
  });
}
