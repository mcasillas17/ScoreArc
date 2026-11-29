// Fixed size variants let the browser reuse the same crest across many rows.
const cdnImage = /^https:\/\/a\.espncdn\.com(\/i\/(?:team|league)logos\/soccer\/500(?:-dark)?\/\d+\.png|\/photo\/\d{4}\/\d{4}\/[\w.-]+\.jpg)$/;

export function espnThumbnail(source: string, width: 96 | 320): string {
  const path = cdnImage.exec(source)?.[1];
  return path ? `https://a.espncdn.com/combiner/i?img=${path}&w=${width}` : source;
}
