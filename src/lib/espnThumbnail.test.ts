import { expect, it } from 'vitest';
import { espnThumbnail } from './espnThumbnail';

it('requests a smaller copy of a known logo or photo from the same CDN', () => {
  for (const [path, width] of [
    ['/i/teamlogos/soccer/500/361.png', 96],
    ['/i/leaguelogos/soccer/500-dark/2395.png', 96],
    ['/photo/2026/1128/r1752719_1296x729_16-9.jpg', 320],
  ] as const) {
    const resized = new URL(espnThumbnail('https://a.espncdn.com' + path, width));
    expect(resized.origin + resized.pathname).toBe('https://a.espncdn.com/combiner/i');
    expect(resized.searchParams.get('img')).toBe(path);
    expect(resized.searchParams.get('w')).toBe(String(width));
  }
});

it('preserves other assets, CDN variants and signed URLs', () => {
  for (const source of [
    'https://cdn.scorearc.futbol/teams/eng-brentford',
    'https://flagcdn.com/w80/mx.png',
    'https://a.espncdn.com/photo/2026/1128/photo.jpg?token=x',
    'https://a.espncdn.com/i/teamlogos/soccer/500/361.svg',
    'https://a.espncdn.com.example.org/photo/2026/1128/photo.jpg',
  ]) expect(espnThumbnail(source, 96)).toBe(source);
});
