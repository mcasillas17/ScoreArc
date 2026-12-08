import { describe, expect, it } from 'vitest';
import { getTranslator } from '@/i18n/translate';
import { localizeStandingTable, standingCompetitionLabel } from './standingCompetition';

const ligaMx = { id: 'liga-mx', name: 'Liga MX' };

describe('standingCompetitionLabel', () => {
  it.each([
    ['Mexican Liga BBVA MX', ligaMx, 'Liga MX'],
    ['mexican liga bbva mx ', ligaMx, 'Liga MX'],
    ['Mexican Liga BBVA MX Femenil', { id: 'liga-mx-femenil', name: 'Liga MX Femenil' }, 'Liga MX Femenil'],
    ['English Premier League', { id: 'premier-league', name: 'Premier League' }, 'Premier League'],
    ['Spanish LALIGA', { id: 'laliga', name: 'LaLiga' }, 'LaLiga'],
  ])('shows %j as the competition name', (label, competition, expected) => {
    expect(standingCompetitionLabel(label, competition)).toBe(expected);
  });

  it.each([
    ['Group A', { id: 'world-cup', name: "Men's World Cup" }],
    ['Eastern Conference', { id: 'mls', name: 'MLS' }],
    ['League C, Group B', { id: 'nations-league', name: 'CONCACAF Nations League' }],
    ['Liga MX', { id: 'leagues-cup', name: 'Leagues Cup' }],
    ['Mexican Liga BBVA MX', { id: 'leagues-cup', name: 'Leagues Cup' }],
    ['Mexican Liga BBVA MX', { id: 'unlisted', name: 'Anything' }],
  ])('leaves %j on its own page unchanged', (label, competition) => {
    expect(standingCompetitionLabel(label, competition)).toBe(label);
  });
});

describe('localizeStandingTable', () => {
  const en = getTranslator('en');
  const es = getTranslator('es');

  it.each([
    ['Group A', 'Grupo A', 'Group A'],
    ['Group D2', 'Grupo D2', 'Group D2'],
    ['Eastern Conference', 'Conferencia Este', 'Eastern Conference'],
    ['Western Conference', 'Conferencia Oeste', 'Western Conference'],
    ['League C, Group B', 'Liga C, Grupo B', 'League C, Group B'],
  ])('localizes %j to %j in es and %j in en', (raw, expectedEs, expectedEn) => {
    expect(localizeStandingTable(raw, es)).toBe(expectedEs);
    expect(localizeStandingTable(raw, en)).toBe(expectedEn);
  });

  it.each(['Liga MX', 'Premier League', 'Overall'])('leaves non-group/conference label %j unchanged', (raw) => {
    expect(localizeStandingTable(raw, es)).toBe(raw);
    expect(localizeStandingTable(raw, en)).toBe(raw);
  });
});
