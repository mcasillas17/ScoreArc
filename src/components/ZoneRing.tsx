'use client';

import { imageThumbnail } from '@/lib/imageThumbnail';
import { useId } from 'react';
import type { Standing } from '@/server/data/types';
import type { TeamStyle, Zone } from '@/server/data/competitions';
import { toBands, ZONE_VAR, DASHED_KINDS } from './zoneBands';
import { flagUrl } from '@/lib/flags';
import { useTranslations } from '@/i18n/I18nProvider';

// The league analog of the arc bracket: the whole table laid around a ring,
// with each outcome drawn as an arc over the clubs it claims. Rank 1 sits at
// twelve o'clock and the table runs clockwise, so the top of the season is the
// top of the circle and relegation closes the loop beneath it.
//
// This is the multi-zone sibling of LeagueDial, which draws exactly one gold
// arc for a single qualification cut.

const SIZE = 500;
const CX = SIZE / 2;
const CY = SIZE / 2;
const R_CREST = 196; // crest centres
const R_ARC = 232; // outcome arcs, outside the crests

function pointAt(angleDeg: number, radius: number) {
  const a = ((angleDeg - 90) * Math.PI) / 180; // 0deg = 12 o'clock, clockwise
  return { x: CX + radius * Math.cos(a), y: CY + radius * Math.sin(a) };
}

function arcPath(startDeg: number, endDeg: number, radius: number): string {
  const s = pointAt(startDeg, radius);
  const e = pointAt(endDeg, radius);
  const large = endDeg - startDeg > 180 ? 1 : 0;
  return `M ${s.x.toFixed(2)} ${s.y.toFixed(2)} A ${radius} ${radius} 0 ${large} 1 ${e.x.toFixed(2)} ${e.y.toFixed(2)}`;
}

export default function ZoneRing({
  standings, zones, teamStyle, rounds,
}: {
  standings: Standing[];
  zones: Zone[];
  teamStyle: TeamStyle;
  // Season length in rounds — threaded to `toBands` so a `champion`-kind zone
  // only draws its arc once the title is mathematically clinched.
  rounds?: number;
}) {
  const t = useTranslations();
  // SVG ids are document-global. A club can appear in more than one ring on the
  // same page — MLS draws every club twice, once in its conference and once in
  // the league-wide Supporters' Shield ring — so a clip path keyed on team id
  // alone collides, and the second ring's crests get clipped to the first
  // ring's geometry and vanish. Namespace them per ring instance.
  // useId's value contains colons; strip them so the id is a plain token in
  // `url(#...)`.
  const uid = useId().replace(/[^a-zA-Z0-9]/g, '');
  const n = standings.length;
  if (n === 0) return null;
  // Clubs in the same table can have played different numbers of matches —
  // MLS runs 17-19 mid-season — so show a localized range when it is not
  // uniform instead of quoting only the leader's count.
  const playedCounts = standings.map((standing) => standing.played);
  const minimumPlayed = Math.min(...playedCounts);
  const maximumPlayed = Math.max(...playedCounts);
  const playedLabel = minimumPlayed === maximumPlayed
    ? t('standings.played', maximumPlayed)
    : t('standings.playedRange', `${minimumPlayed}\u2013${maximumPlayed}`);
  const step = 360 / n;
  const bands = toBands(standings, zones, { rounds }).filter((b) => b.kind !== 'mid');
  const leader = maximumPlayed > 0 ? (standings.find((s) => s.rank === 1) ?? standings[0]) : null;
  const leaderSrc = leader
    ? (teamStyle === 'flag' ? (flagUrl(leader.team.abbr) ?? leader.team.crestUrl) : leader.team.crestUrl)
    : null;

  return (
    <svg className="lld lzr" viewBox={`0 0 ${SIZE} ${SIZE}`} role="img" aria-label={t('standings.ringLabel')}>
      <circle cx={CX} cy={CY} r={R_CREST} fill="none" stroke="var(--hairline)" strokeWidth={1} />

      {bands.map((b) => {
        // A rank occupies the slice centred on its own angle, so the arc spans
        // from the leading edge of the first club to the trailing edge of the
        // last — not centre-to-centre, which would visibly under-cover.
        const start = (b.from - 1) * step - step / 2;
        const end = (b.to - 1) * step + step / 2;
        return (
          <g key={`${b.kind}-${b.from}`}>
            <path
              d={arcPath(start, end, R_ARC)}
              fill="none"
              stroke={`var(${ZONE_VAR[b.kind]})`}
              strokeWidth={9}
              strokeLinecap="round"
              opacity={0.26}
            />
            <path
              d={arcPath(start, end, R_ARC)}
              fill="none"
              stroke={`var(${ZONE_VAR[b.kind]})`}
              strokeWidth={2.5}
              strokeLinecap="round"
              className={DASHED_KINDS.has(b.kind) ? 'lzr-dashed' : undefined}
            />
          </g>
        );
      })}

      {standings.map((s, i) => {
        const p = pointAt(i * step, R_CREST);
        const zone = bands.find((b) => s.rank >= b.from && s.rank <= b.to);
        const stroke = zone ? `var(${ZONE_VAR[zone.kind]})` : 'var(--hairline)';
        // Both branches used to read crestUrl, so a flag competition silently
        // fell back to a crest it does not have. Flags win for national sides.
        const src = teamStyle === 'flag' ? (flagUrl(s.team.abbr) ?? s.team.crestUrl) : s.team.crestUrl;
        const clip = `lzr-clip-${uid}-${s.team.id}`;
        return (
          <g key={s.team.id}>
            <circle cx={p.x} cy={p.y} r={15} fill="#f4f4f6" stroke={stroke} strokeWidth={zone ? 2 : 1} />
            {src ? (
              <>
                <defs>
                  <clipPath id={clip}>
                    <circle cx={p.x} cy={p.y} r={15} />
                  </clipPath>
                </defs>
                <image
                  href={imageThumbnail(src, 96)}
                  x={p.x - 15}
                  y={p.y - 15}
                  width={30}
                  height={30}
                  clipPath={`url(#${clip})`}
                  preserveAspectRatio="xMidYMid slice"
                />
              </>
            ) : (
              <text x={p.x} y={p.y + 4} textAnchor="middle" fontSize={9} fontWeight={700} fill="#111">
                {s.team.abbr}
              </text>
            )}
          </g>
        );
      })}

      {/* Centre: the club on top, then what it has earned. Before kick-off the
          order is alphabetical, so there is no leader to name. */}
      <circle cx={CX} cy={CY} r={84} fill="var(--surface-2)" stroke="var(--hairline)" />
      {leader ? (
        <>
          <defs>
            <clipPath id={`lzr-hub-${uid}`}>
              <circle cx={CX} cy={CY - 38} r={24} />
            </clipPath>
          </defs>
          <circle cx={CX} cy={CY - 38} r={24} fill="#f4f4f6" stroke="var(--text)" strokeWidth={2} />
          {leaderSrc ? (
            <image href={imageThumbnail(leaderSrc, 96)} x={CX - 24} y={CY - 62} width={48} height={48}
              clipPath={`url(#lzr-hub-${uid})`} preserveAspectRatio="xMidYMid slice" />
          ) : null}
          <text x={CX} y={CY + 9} textAnchor="middle" fontSize={14} fontWeight={700} fill="var(--text)">{leader.team.name}</text>
          <text x={CX} y={CY + 28} textAnchor="middle" fontSize={13} fontWeight={800} fill="var(--text)">
            {leader.points} {t('standings.pointsAbbreviation')}
          </text>
          <text x={CX} y={CY + 46} textAnchor="middle" fontSize={11} fill="var(--text-muted)">{playedLabel}</text>
        </>
      ) : (
        <>
          <text x={CX} y={CY - 6} textAnchor="middle" fontSize={13} fill="var(--text-muted)">{t('standings.clubs', n)}</text>
          <text x={CX} y={CY + 16} textAnchor="middle" fontSize={13} fill="var(--text-muted)">{playedLabel}</text>
        </>
      )}
    </svg>
  );
}
