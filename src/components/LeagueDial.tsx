'use client';

import { imageThumbnail } from '@/lib/imageThumbnail';
import { useId } from 'react';
import type { Standing } from '@/server/data/types';
import { splitByCut } from './splitByCut';
import type { TeamStyle } from '@/server/data/competitions';
import { flagUrl } from '@/lib/flags';
import { useTranslations } from '@/i18n/I18nProvider';

// Full-ring standings dial: rank 1 at 12 o'clock, clockwise; a glowing gold arc
// sweeps over the teams inside the qualification cut; the leader is crowned in
// the centre hub. Geometry is self-contained (fixed 500x500 viewBox).
const C = 250;
const R = 192;      // team-chip ring radius
const CHIP_MAX = 22; // rank 1 (top of table) — chips taper down the standings
const CHIP_MIN = 15; // rank n (bottom)
const ARC_R = R + 26;
const HUB_R = 26;

function angleRad(rank: number, n: number): number {
  return ((-90 + (rank - 1) * (360 / n)) * Math.PI) / 180;
}
function pt(rank: number, n: number, radius: number): { x: number; y: number } {
  const a = angleRad(rank, n);
  return { x: C + radius * Math.cos(a), y: C + radius * Math.sin(a) };
}
// Chip radius tapers from CHIP_MAX (rank 1) to CHIP_MIN (rank n) so the
// higher a team sits in the table, the larger its crest reads.
function chipRadius(rank: number, n: number): number {
  if (n <= 1) return CHIP_MAX;
  const t = (rank - 1) / (n - 1);
  return CHIP_MAX - t * (CHIP_MAX - CHIP_MIN);
}

// A crest clipped into a circle, with a fallback coloured disc + abbreviation.
function CrestDisc({
  s, teamStyle, x, y, r, ring, ringWidth, dim, idSuffix,
}: {
  s: Standing; teamStyle: TeamStyle; x: number; y: number; r: number;
  ring: string; ringWidth: number; dim: boolean; idSuffix?: string;
}) {
  const src = teamStyle === 'crest'
    ? (s.team.crestUrl ?? flagUrl(s.team.abbr))
    : (flagUrl(s.team.abbr) ?? s.team.crestUrl);
  const clip = `lld-clip-${s.team.id}${idSuffix ? '-' + idSuffix : ''}`;
  return (
    <g opacity={dim ? 0.65 : 1}>
      <defs>
        <clipPath id={clip}>
          <circle cx={x} cy={y} r={r} />
        </clipPath>
      </defs>
      <circle cx={x} cy={y} r={r} fill="#f4f4f6" />
      {src ? (
        <image
          href={imageThumbnail(src, 96)}
          x={x - r}
          y={y - r}
          width={r * 2}
          height={r * 2}
          clipPath={`url(#${clip})`}
          preserveAspectRatio="xMidYMid meet"
        />
      ) : (
        <text x={x} y={y} textAnchor="middle" dominantBaseline="central"
          fontSize={r * 0.6} fontWeight={800} fill="#20223a">{s.team.abbr}</text>
      )}
      <circle cx={x} cy={y} r={r} fill="none" stroke={ring} strokeWidth={ringWidth} />
    </g>
  );
}

export default function LeagueDial({
  standings, cut, teamStyle,
}: {
  standings: Standing[];
  cut: number;
  teamStyle: TeamStyle;
}) {
  const t = useTranslations();
  // SVG ids are document-global. A cross-league cup draws two dials on one
  // page, and a shared gradient id meant the second dial silently reused the
  // first one's gradient — so both hubs glowed in whichever palette rendered
  // first. Namespace it per instance.
  const hubId = `lld-hub-${useId().replace(/[^a-zA-Z0-9]/g, '')}`;
  const n = standings.length;
  if (n === 0) return null;
  // Share the cut rule with LeagueLadder rather than re-deriving it. This dial
  // previously had its own `rank <= cut` predicate, which is how it kept
  // crowning an alphabetically-first club "LEADER" on a table nobody had
  // played — the ladder beside it would have been fixed and this would not.
  const { started } = splitByCut(standings, cut);
  const leader = started ? standings[0] : null;
  const inCut = (rank: number) => started && rank <= cut;

  // gold Liguilla arc over ranks 1..cut
  const a0 = pt(1, n, ARC_R);
  const a1 = pt(Math.min(cut, n), n, ARC_R);

  return (
    <svg className="lld" viewBox="0 0 500 500" role="img" aria-label={t('standings.dialLabel')}>
      <defs>
        <radialGradient id={hubId} cx="50%" cy="50%" r="50%">
          <stop offset="0%" stopColor="var(--qual-glow, #40340f)" />
          <stop offset="70%" stopColor="var(--qual-glow-outer, #1a1408)" stopOpacity="0.5" />
          <stop offset="100%" stopColor="#0b0b0d" stopOpacity="0" />
        </radialGradient>
      </defs>

      <circle cx={C} cy={C} r={150} fill={`url(#${hubId})`} />

      {/* Liguilla arc: a soft wide underlay (no blur filter) + a crisp line.
          Suppressed before kick-off — an arc over ranks 1..cut on an unplayed
          table draws a qualification that has not been earned. */}
      {started ? (<>
      <path className="lld-arc-glow"
        d={`M ${a0.x} ${a0.y} A ${ARC_R} ${ARC_R} 0 0 1 ${a1.x} ${a1.y}`}
        fill="none" stroke="var(--qual, var(--gold))" strokeWidth={9} strokeLinecap="round" opacity={0.28} />
      <path className="lld-arc"
        d={`M ${a0.x} ${a0.y} A ${ARC_R} ${ARC_R} 0 0 1 ${a1.x} ${a1.y}`}
        fill="none" stroke="var(--qual-bright, var(--gold-bright))" strokeWidth={2.5} strokeLinecap="round" pathLength={1} />
      <circle cx={a0.x} cy={a0.y} r={3.2} fill="var(--qual-bright, var(--gold-bright))" />
      <circle cx={a1.x} cy={a1.y} r={3.2} fill="var(--qual-bright, var(--gold-bright))" />
      </>) : null}

      {/* spokes + team chips */}
      {standings.map((s) => {
        const p = pt(s.rank, n, R);
        const inner = pt(s.rank, n, 150);
        const r = chipRadius(s.rank, n);
        const outerStub = pt(s.rank, n, R - r - 3);
        const lig = inCut(s.rank);
        return (
          <g key={s.team.id}>
            <line x1={inner.x} y1={inner.y} x2={outerStub.x} y2={outerStub.y}
              stroke={lig ? 'var(--qual-dim, #5a4a22)' : '#20202a'} strokeWidth={1} />
            <CrestDisc s={s} teamStyle={teamStyle} x={p.x} y={p.y} r={r}
              ring={lig ? 'var(--qual-bright, var(--gold-bright))' : '#33333d'} ringWidth={lig ? 2 : 1} dim={!lig} />
          </g>
        );
      })}

      {/* centre hub: the leader, or an honest count before kick-off. */}
      {leader ? (<>
        <text x={C} y={C - 34} fill="var(--text-muted)" fontSize={10.5} fontWeight={600} letterSpacing={2.5} textAnchor="middle">{t('standings.leader')}</text>
        <CrestDisc s={leader} teamStyle={teamStyle} x={C} y={C - 2} r={HUB_R}
          ring="var(--qual-bright, var(--gold-bright))" ringWidth={2.5} dim={false} idSuffix="hub" />
        <text x={C} y={C + 40} fill="var(--text)" fontSize={14} fontWeight={700} textAnchor="middle">
          {leader.team.name}
        </text>
        <text x={C} y={C + 58} fill="var(--qual-bright, var(--gold-bright))" fontSize={13} fontWeight={800} textAnchor="middle">
          {leader.points} {t('standings.pointsAbbreviation')}
        </text>
      </>) : (<>
        <text x={C} y={C - 6} fill="var(--text-muted)" fontSize={13} textAnchor="middle">{t('standings.clubs', n)}</text>
        <text x={C} y={C + 16} fill="var(--text-muted)" fontSize={13} textAnchor="middle">{t('standings.played', 0)}</text>
      </>)}
    </svg>
  );
}
