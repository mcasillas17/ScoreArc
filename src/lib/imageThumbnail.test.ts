import { expect, it } from 'vitest';
import { imageThumbnail } from './imageThumbnail';

it('requests a smaller copy of a known logo or photo from the same CDN', () => {
  for (const [path, width] of [
    ['/i/teamlogos/soccer/500/361.png', 96],
    ['/i/leaguelogos/soccer/500-dark/2395.png', 96],
    ['/photo/2026/1128/r1752719_1296x729_16-9.jpg', 320],
    ['/photo/2026/1206/r1756114_1295x729_16-9.png', 320],
  ] as const) {
    const resized = new URL(imageThumbnail('https://a.espncdn.com' + path, width));
    expect(resized.origin + resized.pathname).toBe('https://a.espncdn.com/combiner/i');
    expect(resized.searchParams.get('img')).toBe(path);
    expect(resized.searchParams.get('w')).toBe(String(width));
  }
});

it('preserves other assets, CDN variants and signed URLs', () => {
  for (const source of [
    'https://cdn.scorearc.futbol/teams/eng-brentford?version=signed',
    'https://flagcdn.com/w80/mx.png',
    'https://a.espncdn.com/photo/2026/1128/photo.jpg?token=x',
    'https://a.espncdn.com/i/teamlogos/soccer/500/361.svg',
    'https://a.espncdn.com.example.org/photo/2026/1128/photo.jpg',
  ]) expect(imageThumbnail(source, 96)).toBe(source);
});

it('reuses bounded renditions of the original badge, flag or portrait', () => {
  const sportsDB = 'https://r2.thesportsdb.com/images/media/team/badge/1xysi51726167152.png';
  expect(imageThumbnail(sportsDB, 96)).toBe(sportsDB + '/tiny');
  expect(imageThumbnail(sportsDB + '/tiny', 96)).toBe(sportsDB + '/tiny');
  for (const [path, width] of [
    ['/i/headshots/soccer/players/full/282716.png', 192],
    ['/i/teamlogos/countries/500/mex.png', 96],
  ] as const) {
    expect(imageThumbnail('https://a.espncdn.com' + path, width))
      .toBe('https://a.espncdn.com/combiner/i?img=' + path + '&w=' + width);
  }
});

it('uses the site image cache for known public R2 crests and Akamai news stills', () => {
  const crest = 'https://cdn.scorearc.futbol/teams/eng-brentford';
  const still = 'https://espnmedia-cdn.akamaized.net/espn/media/common/2026/news/frame.jpg';
  for (const [src, size, expectedWidth] of [[crest, 96, 96], [still, 320, 384]] as const) {
    const url = new URL(imageThumbnail(src, size), 'https://www.scorearc.futbol');
    expect(url.pathname).toBe('/_next/image');
    expect(url.searchParams.get('url')).toBe(src);
    expect(url.searchParams.get('w')).toBe(String(expectedWidth));
  }
});
