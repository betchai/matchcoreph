import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { seedUniverse, closeUniverse, authed, type TestUniverse } from './helpers.js';
import { registerCompetitor, bulkAssignClassification } from '../src/services/registrations.js';
import { createShooter } from '../src/services/shooters.js';
import { createRuleset, listClassifications } from '../src/services/rulesets.js';
import { computeMatchStandings } from '../src/services/results.js';
import { certificatesHtml, matchResultsCsv } from '../src/services/reports.js';
import { getMatch, matchView } from '../src/services/matches.js';

let u: TestUniverse;
const actor = { userId: 'seed', username: 'seed' };

function rulesetOf(matchId: string): string {
  return (u.db.prepare('SELECT ruleset_id FROM matches WHERE id = ?').get(matchId) as { ruleset_id: string }).ruleset_id;
}

/** A division that is actually enabled on the match. */
function matchDivisionId(): string {
  return (
    u.db
      .prepare('SELECT d.id AS id FROM match_divisions md JOIN divisions d ON d.id = md.division_id WHERE md.match_id = ? LIMIT 1')
      .get(u.matchId) as { id: string }
  ).id;
}

beforeAll(async () => {
  u = await seedUniverse();
});

afterAll(async () => {
  await closeUniverse(u);
});

describe('shooting experience classification', () => {
  it('seeds Class A/B/C per ruleset and enables them on the match', () => {
    const seeded = listClassifications(u.db, rulesetOf(u.matchId));
    expect(seeded.map((c) => c.code).sort()).toEqual(['CLASS_A', 'CLASS_B', 'CLASS_C']);

    const view = matchView(u.db, getMatch(u.db, u.orgId, u.matchId));
    expect(view.classifications.map((c) => c.code).sort()).toEqual(['CLASS_A', 'CLASS_B', 'CLASS_C']);
  });

  it('assigns a class to a registration and groups standings by class', () => {
    const clsB = listClassifications(u.db, rulesetOf(u.matchId)).find((c) => c.code === 'CLASS_B')!;
    const shooter = createShooter(u.db, { firstName: 'Cliff', lastName: 'Classy', email: 'cliff@t.example' }, actor);
    const match = getMatch(u.db, u.orgId, u.matchId);
    const reg = registerCompetitor(u.db, match, { shooterId: shooter.id, divisionId: matchDivisionId(), classificationId: clsB.id }, actor);

    expect(reg.classificationId).toBe(clsB.id);

    const standings = computeMatchStandings(u.db, match);
    const group = standings.classifications.find((g) => g.classificationId === clsB.id);
    expect(group?.classificationName).toBe('Intermediate (Class B)');
    expect(group?.rows.some((r) => r.registrationId === reg.id)).toBe(true);
  });

  it('rejects a class that is not enabled for the match', () => {
    const otherRuleset = createRuleset(
      u.db,
      { organizationId: null, name: 'Other Handgun', organizationCode: 'PPSA', discipline: 'HANDGUN', version: '9.9', effectiveDate: '2026-01-01', seedDivisionsAndCategories: true },
      actor,
    );
    const foreignClass = listClassifications(u.db, otherRuleset.id)[0];
    const shooter = createShooter(u.db, { firstName: 'Una', lastName: 'Wanted', email: 'una@t.example' }, actor);
    const match = getMatch(u.db, u.orgId, u.matchId);

    expect(() => registerCompetitor(u.db, match, { shooterId: shooter.id, classificationId: foreignClass.id }, actor)).toThrow();
  });

  it('bulk-assigns a class to unclassified registrations and can clear it', () => {
    const clsC = listClassifications(u.db, rulesetOf(u.matchId)).find((c) => c.code === 'CLASS_C')!;
    const match = getMatch(u.db, u.orgId, u.matchId);

    const before = u.db.prepare('SELECT count(*) AS c FROM match_registrations WHERE match_id = ? AND classification_id IS NULL').get(u.matchId) as { c: number };
    expect(before.c).toBeGreaterThan(0);

    const { updated } = bulkAssignClassification(u.db, match, { classificationId: clsC.id }, actor);
    expect(updated).toBe(before.c);

    // Re-running only touches still-unclassified rows, so it is a no-op now.
    expect(bulkAssignClassification(u.db, match, { classificationId: clsC.id }, actor).updated).toBe(0);

    const cleared = bulkAssignClassification(u.db, match, { classificationId: null, onlyUnclassified: false }, actor);
    expect(cleared.updated).toBeGreaterThanOrEqual(updated);
  });

  it('renders class-scoped award certificates', () => {
    const clsB = listClassifications(u.db, rulesetOf(u.matchId)).find((c) => c.code === 'CLASS_B')!;
    const shooter = createShooter(u.db, { firstName: 'Cert', lastName: 'Winner', email: 'cert@t.example' }, actor);
    registerCompetitor(u.db, getMatch(u.db, u.orgId, u.matchId), { shooterId: shooter.id, divisionId: matchDivisionId(), classificationId: clsB.id }, actor);

    const allHtml = certificatesHtml(u.db, getMatch(u.db, u.orgId, u.matchId));
    expect(allHtml).toContain('Intermediate (Class B)');

    const scoped = certificatesHtml(u.db, getMatch(u.db, u.orgId, u.matchId), { classificationId: clsB.id });
    expect(scoped).toContain('Intermediate (Class B)');
    expect(scoped).not.toContain('>Overall<');
  });

  it('scopes the results CSV export by class', () => {
    const clsB = listClassifications(u.db, rulesetOf(u.matchId)).find((c) => c.code === 'CLASS_B')!;
    const shooter = createShooter(u.db, { firstName: 'Csv', lastName: 'Rower', email: 'csv@t.example' }, actor);
    const match = getMatch(u.db, u.orgId, u.matchId);
    registerCompetitor(u.db, match, { shooterId: shooter.id, divisionId: matchDivisionId(), classificationId: clsB.id }, actor);

    const csv = matchResultsCsv(u.db, match, { classificationId: clsB.id });
    expect(csv).toContain('"Scope","Class: Intermediate (Class B)"');

    const lines = csv.trim().split('\n');
    const headerIdx = lines.findIndex((l) => l.startsWith('"Rank"'));
    const dataRows = lines.slice(headerIdx + 1);
    expect(dataRows.length).toBeGreaterThan(0);
    for (const line of dataRows) expect(line).toContain('Intermediate (Class B)');
  });

  it('exposes the class dimension over the results API', async () => {
    const clsA = listClassifications(u.db, rulesetOf(u.matchId)).find((c) => c.code === 'CLASS_A')!;
    const shooter = createShooter(u.db, { firstName: 'Api', lastName: 'Shooter', email: 'api@t.example' }, actor);
    const match = getMatch(u.db, u.orgId, u.matchId);
    registerCompetitor(u.db, match, { shooterId: shooter.id, divisionId: matchDivisionId(), classificationId: clsA.id }, actor);

    const res = await u.app.inject(authed({ method: 'GET', url: `/api/orgs/${u.orgId}/matches/${u.matchId}/results` }, u.superToken));
    expect(res.statusCode).toBe(200);
    const body = res.json() as { classifications: { classificationName: string | null }[] };
    expect(Array.isArray(body.classifications)).toBe(true);
    expect(body.classifications.some((g) => g.classificationName === 'Experienced (Class A)')).toBe(true);
  });
});
