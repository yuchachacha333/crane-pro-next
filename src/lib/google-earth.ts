/** 住所を検索欄に入れた状態で Google Earth を開く。 */
export function googleEarthUrl(address: string) {
  const place = address.replace(/\s+/g, ' ').trim();
  if (!place) return '';
  return `https://earth.google.com/web/search/${encodeURIComponent(place)}`;
}
