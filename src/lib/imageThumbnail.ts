// Fixed renditions let the browser reuse the same team artwork in tables,
// SVGs and lists. Preserve pre-sized, signed and unrecognized URLs verbatim.
const espn = /^https:\/\/a\.espncdn\.com(\/i\/(?:team|league)logos\/soccer\/500(?:-dark)?\/\d+\.png|\/i\/teamlogos\/countries\/500\/[a-z]+\.png|\/i\/headshots\/soccer\/players\/full\/\d+\.png|\/photo\/\d{4}\/\d{4}\/[\w.-]+\.(?:jpg|jpeg|png))$/i;
const sportsDbBadge = /^https:\/\/r2\.thesportsdb\.com\/images\/media\/(?:team|league)\/badge\/[\w-]+\.png$/;
const mirroredCrest = /^https:\/\/cdn\.scorearc\.futbol\/teams\/[\w-]+$/;
const newsStill = /^https:\/\/espnmedia-cdn\.akamaized\.net\/espn\/media\/common\/(?:[\w-]+\/)*[\w-]+\.jpg$/i;

export function imageThumbnail(source: string, width: 96 | 192 | 320): string {
  const path = espn.exec(source)?.[1];
  if (path) return `https://a.espncdn.com/combiner/i?img=${path}&w=${width}`;
  if (sportsDbBadge.test(source)) return source + (width === 96 ? '/tiny' : '/small');
  // These two origins are allowlisted in next.config.mjs. 384 is the first
  // standard Next thumbnail width that covers a 320px news image.
  if (mirroredCrest.test(source) || newsStill.test(source)) {
    const optimizerWidth = width === 320 ? 384 : width === 192 ? 256 : 96;
    return `/_next/image?url=${encodeURIComponent(source)}&w=${optimizerWidth}&q=75`;
  }
  return source;
}
