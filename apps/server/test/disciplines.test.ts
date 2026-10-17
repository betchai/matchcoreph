import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { randomUUID } from 'node:crypto';
import { seedUniverse, closeUniverse, authed, type TestUniverse } from './helpers.js';
import {
  registerCompetitor,
  updateRegistration,
  listRegistrations,
  getRegistration,
  registrationsCsv,
} from '../src/services/registrations.js';
import { createShooter } from '../src/services/shooters.js';
import { getMatch, setMatchDisciplines } from '../src/services/matches.js';
import { createRuleset } from '../src/services/rulesets.js';
import { computeMatchStandings } from '../src/services/results.js';
import { certificatesHtml, matchResultsCsv } from '../src/services/reports.js';

let u: TestUniverse;
const actor = { userId: 'seed', username: 'seed' };

beforeAll(async () => {
  u = await seedUniverse();
});

afterAll(async () => {
  await closeUniverse(u);
});

/** A division that is actually enabled on the match. */
function matchDivisionId(): string {
  return (
    u.db
      .prepare('SELECT d.id AS id FROM match_divisions md JOIN divisions d ON d.id = md.division_id WHERE md.match_id = ? LIMIT 1')
      .get(u.matchId) as { id: string }
  ).id;
}

describe('registration discipline', () => {
  it('defaults to the match ruleset discipline when none is chosen', () => {
    const shooter = createShooter(u.db, { firstName: 'Def', lastName: 'Ault', email: 'def@t.example' }, actor);
    const reg = registerCompetitor(u.db, getMatch(u.db, u.orgId, u.matchId), { shooterId: shooter.id, divisionId: matchDivisionId() }, actor);
    expect(reg.discipline).toBe('HANDGUN');
  });

  it('accepts an offered discipline and rejects one the match does not offer', () => {
    const match = getMatch(u.db, u.orgId, u.matchId);
    setMatchDisciplines(u.db, match, ['HANDGUN', 'PCC'], actor);

    const ok = createShooter(u.db, { firstName: 'Pcc', lastName: 'Shooter', email: 'pcc@t.example' }, actor);
    const reg = registerCompetitor(u.db, match, { shooterId: ok.id, discipline: 'PCC', divisionId: matchDivisionId() }, actor);
    expect(reg.discipline).toBe('PCC');

    const bad = createShooter(u.db, { firstName: 'Bad', lastName: 'Disc', email: 'bad@t.example' }, actor);
    expect(() => registerCompetitor(u.db, match, { shooterId: bad.id, discipline: 'RIFLE' }, actor)).toThrow();
  });

  it('updates the discipline and rejects an invalid one', () => {
    const match = getMatch(u.db, u.orgId, u.matchId);
    setMatchDisciplines(u.db, match, ['HANDGUN', 'PCC'], actor);

    const [first] = listRegistrations(u.db, match);
    const reg = getRegistration(u.db, match, String(first!.id));
    const updated = updateRegistration(u.db, match, reg, { discipline: 'PCC' }, actor);
    expect(updated.discipline).toBe('PCC');

    expect(() => updateRegistration(u.db, match, updated, { discipline: 'SHOTGUN' }, actor)).toThrow();
  });

  it('includes a readable Discipline column in the registrations CSV', () => {
    const match = getMatch(u.db, u.orgId, u.matchId);
    setMatchDisciplines(u.db, match, ['HANDGUN', 'PCC'], actor);
    const { csv } = registrationsCsv(u.db, match);
    expect(csv.split('\n')[0]).toContain('"Discipline"');
    expect(csv).toContain('"Handgun"');
  });
});

describe('discipline as a standings dimension (phase 1)', () => {
  it('partitions standings so each discipline is ranked on its own', () => {
    const match = getMatch(u.db, u.orgId, u.matchId);
    setMatchDisciplines(u.db, match, ['HANDGUN', 'PCC'], actor);
    const handgun = createShooter(u.db, { firstName: 'Han', lastName: 'Dgun', email: 'han@t.example' }, actor);
    const pcc = createShooter(u.db, { firstName: 'Pcc', lastName: 'Racer', email: 'pcc.racer@t.example' }, actor);
    // PCC has no division of its own on this match yet — the Handgun division is
    // allowed leniently. Standings partitioning keys off the registration's discipline.
    registerCompetitor(u.db, match, { shooterId: handgun.id, discipline: 'HANDGUN', divisionId: matchDivisionId() }, actor);
    registerCompetitor(u.db, match, { shooterId: pcc.id, discipline: 'PCC', divisionId: matchDivisionId() }, actor);

    const standings = computeMatchStandings(u.db, match);
    const hg = standings.disciplines.find((g) => g.discipline === 'HANDGUN');
    const pc = standings.disciplines.find((g) => g.discipline === 'PCC');
    expect(hg?.disciplineName).toBe('Handgun');
    expect(pc?.disciplineName).toBe('Pistol Calibre Carbine');
    expect(pc?.rows.every((r) => r.discipline === 'PCC')).toBe(true);
    expect(hg?.rows.every((r) => r.discipline === 'HANDGUN')).toBe(true);
    // Every competitor lands in exactly one discipline partition.
    const total = standings.disciplines.reduce((n, g) => n + g.rows.length, 0);
    expect(total).toBe(standings.overall.length);
  });

  it('exposes the discipline groups and a discipline filter over the results API', async () => {
    const match = getMatch(u.db, u.orgId, u.matchId);
    setMatchDisciplines(u.db, match, ['HANDGUN', 'PCC'], actor);
    const shooter = createShooter(u.db, { firstName: 'Api', lastName: 'Pcc', email: 'api.pcc@t.example' }, actor);
    registerCompetitor(u.db, match, { shooterId: shooter.id, discipline: 'PCC', divisionId: matchDivisionId() }, actor);

    const res = await u.app.inject(authed({ method: 'GET', url: `/api/orgs/${u.orgId}/matches/${u.matchId}/results` }, u.superToken));
    expect(res.statusCode).toBe(200);
    const body = res.json() as { disciplines: { discipline: string | null; rows: { discipline: string | null }[] }[] };
    expect(body.disciplines.some((g) => g.discipline === 'PCC')).toBe(true);

    const filtered = await u.app.inject(
      authed({ method: 'GET', url: `/api/orgs/${u.orgId}/matches/${u.matchId}/results/discipline/PCC` }, u.superToken),
    );
    expect(filtered.statusCode).toBe(200);
    const rows = filtered.json() as { discipline: string | null }[];
    expect(rows.length).toBeGreaterThan(0);
    expect(rows.every((r) => r.discipline === 'PCC')).toBe(true);
  });

  it('leniently allows a division from another discipline when the match offers none of that discipline', () => {
    const match = getMatch(u.db, u.orgId, u.matchId);
    // Mini Rifle is offered as a label but the match has no Mini Rifle divisions yet
    // (per-discipline rulesets arrive in a later phase), so a Handgun division is allowed.
    setMatchDisciplines(u.db, match, ['HANDGUN', 'MINI_RIFLE'], actor);
    const shooter = createShooter(u.db, { firstName: 'Len', lastName: 'Ient', email: 'lenient@t.example' }, actor);
    const reg = registerCompetitor(u.db, match, { shooterId: shooter.id, discipline: 'MINI_RIFLE', divisionId: matchDivisionId() }, actor);
    expect(reg.discipline).toBe('MINI_RIFLE');
  });
});

describe('discipline in reports (phase 3)', () => {
  it('scopes the results CSV by discipline and adds a Discipline column', () => {
    const match = getMatch(u.db, u.orgId, u.matchId);
    setMatchDisciplines(u.db, match, ['HANDGUN', 'PCC'], actor);
    const shooter = createShooter(u.db, { firstName: 'Csv', lastName: 'Pcc', email: 'csv.pcc@t.example' }, actor);
    registerCompetitor(u.db, match, { shooterId: shooter.id, discipline: 'PCC', divisionId: matchDivisionId() }, actor);

    const csv = matchResultsCsv(u.db, match, { discipline: 'PCC' });
    expect(csv).toContain('"Scope","Discipline: Pistol Calibre Carbine"');
    const lines = csv.trim().split('\n');
    expect(lines.find((l) => l.startsWith('"Rank"'))).toContain('"Discipline"');
    const dataRows = lines.slice(lines.findIndex((l) => l.startsWith('"Rank"')) + 1);
    expect(dataRows.length).toBeGreaterThan(0);
    for (const line of dataRows) expect(line).toContain('Pistol Calibre Carbine');
  });

  it('awards a per-discipline certificate section at a multi-discipline match', () => {
    const match = getMatch(u.db, u.orgId, u.matchId);
    setMatchDisciplines(u.db, match, ['HANDGUN', 'PCC'], actor);
    const shooter = createShooter(u.db, { firstName: 'Cert', lastName: 'Pcc', email: 'cert.pcc@t.example' }, actor);
    registerCompetitor(u.db, match, { shooterId: shooter.id, discipline: 'PCC', divisionId: matchDivisionId() }, actor);

    const all = certificatesHtml(u.db, match);
    expect(all).toContain('Overall');
    expect(all).toContain('Pistol Calibre Carbine — Discipline');
    expect(all).toContain('Handgun — Discipline');

    const scoped = certificatesHtml(u.db, match, { discipline: 'PCC' });
    expect(scoped).toContain('Pistol Calibre Carbine');
    expect(scoped).not.toContain('>Overall<');
  });
});

describe('discipline consistency guard (phase 1)', () => {
  // Runs last: it enables a PCC division on the shared match, which turns off the
  // lenient fallback for PCC and would break the earlier lenient registrations.
  it('rejects a division that does not belong to the discipline when the match offers that discipline', () => {
    const match = getMatch(u.db, u.orgId, u.matchId);
    setMatchDisciplines(u.db, match, ['HANDGUN', 'PCC'], actor);
    // Simulate the per-discipline setup a later phase will introduce: the match
    // offers both Handgun and PCC divisions. A Handgun entrant must not land in PCC.
    const pccRuleset = createRuleset(
      u.db,
      { organizationId: null, name: 'PCC Test', organizationCode: 'PPSA', discipline: 'PCC', version: '9.9', effectiveDate: '2026-01-01', seedDivisionsAndCategories: true },
      actor,
    );
    const pccDiv = u.db
      .prepare("SELECT id FROM divisions WHERE ruleset_id = ? AND discipline = 'PCC' LIMIT 1")
      .get(pccRuleset.id) as { id: string };
    u.db.prepare('INSERT INTO match_divisions (id, match_id, division_id) VALUES (?, ?, ?)').run(randomUUID(), match.id, pccDiv.id);
    const shooter = createShooter(u.db, { firstName: 'Mis', lastName: 'Match', email: 'mismatch@t.example' }, actor);
    expect(() =>
      registerCompetitor(u.db, match, { shooterId: shooter.id, discipline: 'HANDGUN', divisionId: pccDiv.id }, actor),
    ).toThrow(/does not belong to the Handgun discipline/);
  });
});
