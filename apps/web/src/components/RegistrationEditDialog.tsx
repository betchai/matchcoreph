import { useEffect, useState } from 'react';
import { Save, X } from 'lucide-react';
import { api } from '../lib/api.js';
import { Badge, Button, ErrorBanner, Field, Input, Select, Spinner } from './ui.js';

const DISCIPLINE_LABELS: Record<string, string> = {
  HANDGUN: 'Handgun',
  PCC: 'PCC',
  RIFLE: 'Rifle',
  MINI_RIFLE: 'Mini rifle',
  SHOTGUN: 'Shotgun',
  ACTION_AIR: 'Action air',
};

const COMPETITOR_STATUSES = ['REGISTERED', 'CHECKED_IN', 'ACTIVE', 'COMPLETED', 'DNS', 'DNF', 'DQ', 'WITHDRAWN'];

const POWER_FACTORS = [
  { value: 'MINOR', label: 'Minor' },
  { value: 'MAJOR', label: 'Major' },
  { value: 'NOT_APPLICABLE', label: 'Not applicable' },
];

const PAYMENT_OPTIONS = [
  { value: '', label: '—' },
  { value: 'CASH', label: 'Cash' },
  { value: 'GCASH', label: 'GCash' },
  { value: 'SPLIT', label: 'Split (cash + GCash)' },
  { value: 'OTHER', label: 'Other' },
];

type MatchMeta = {
  registrationFee: number;
  disciplineCodes: string[];
  divisions: { id: string; code: string; name: string; discipline: string }[];
  categories: { id: string; code: string; name: string; discipline: string }[];
  classifications: { id: string; code: string; name: string; discipline: string }[];
};

type SquadRow = { id: string; name: string; stageNumber: number | null };

export type RegistrationDetail = {
  id: string;
  shooterNumber?: string;
  divisionId: string | null;
  categoryId: string | null;
  classificationId: string | null;
  discipline: string | null;
  declaredPowerFactor: string;
  squadId: string | null;
  matchNumber: string | null;
  notes: string | null;
  status: string;
  hasScorePin?: boolean;
  hasScores?: boolean;
  paid: boolean;
  paymentMode: string | null;
  registeredAt?: string;
};

type FormState = {
  discipline: string;
  divisionId: string;
  categoryId: string;
  classificationId: string;
  powerFactor: string;
  squadId: string;
  matchNumber: string;
  notes: string;
  pin: string;
  clearPin: boolean;
  paid: boolean;
  paymentMode: string;
  status: string;
  reason: string;
};

function toForm(reg: RegistrationDetail): FormState {
  return {
    discipline: reg.discipline ?? '',
    divisionId: reg.divisionId ?? '',
    categoryId: reg.categoryId ?? '',
    classificationId: reg.classificationId ?? '',
    powerFactor: reg.declaredPowerFactor,
    squadId: reg.squadId ?? '',
    matchNumber: reg.matchNumber ?? '',
    notes: reg.notes ?? '',
    pin: '',
    clearPin: false,
    paid: reg.paid,
    paymentMode: reg.paymentMode ?? '',
    status: reg.status,
    reason: '',
  };
}

/** Lenient per-discipline scoping: falls back to the full list when nothing matches. */
function scoped<T extends { discipline: string }>(items: T[], discipline: string, disciplines: string[]): T[] {
  if (disciplines.length <= 1 || !discipline) return items;
  const matching = items.filter((i) => i.discipline === discipline);
  return matching.length > 0 ? matching : items;
}

/**
 * Full-featured edit of a single match registration: discipline, division,
 * category, class, power factor, squad, match number, notes, payment, verify
 * PIN and competitor status. Everything stays editable for the whole match;
 * only the PIN locks once the competitor has a saved score (server-enforced),
 * and DQ/withdrawn are final.
 */
export function RegistrationEditDialog({
  orgId,
  matchId,
  registrationId,
  shooterName,
  onClose,
  onSaved,
}: {
  orgId: string;
  matchId: string;
  registrationId: string;
  shooterName: string;
  onClose: () => void;
  onSaved: () => void;
}) {
  const [meta, setMeta] = useState<MatchMeta | null>(null);
  const [squads, setSquads] = useState<SquadRow[]>([]);
  const [detail, setDetail] = useState<RegistrationDetail | null>(null);
  const [form, setForm] = useState<FormState | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    const h = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', h);
    return () => window.removeEventListener('keydown', h);
  }, [onClose]);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError('');
    Promise.all([
      api<MatchMeta>(`/api/orgs/${orgId}/matches/${matchId}`),
      api<SquadRow[]>(`/api/orgs/${orgId}/matches/${matchId}/squads/overview`),
      api<RegistrationDetail>(`/api/orgs/${orgId}/matches/${matchId}/registrations/${registrationId}`),
    ])
      .then(([match, squadRows, reg]) => {
        if (cancelled) return;
        setMeta(match);
        setSquads(squadRows);
        setDetail(reg);
        setForm(toForm(reg));
      })
      .catch((e) => {
        if (cancelled) return;
        setError(e instanceof Error ? e.message : 'Could not load this registration');
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [orgId, matchId, registrationId]);

  if (!form) {
    return (
      <div className="fixed inset-0 z-50 flex items-start justify-center overflow-auto p-4 sm:items-center sm:p-8" role="dialog" aria-modal="true">
        <div className="fixed inset-0 bg-black/70" onClick={onClose} />
        <div className="relative z-10 w-full max-w-2xl rounded-2xl border border-line bg-panel p-6 shadow-2xl">
          <div className="mb-4 flex items-center justify-between gap-3">
            <h3 className="text-lg font-bold text-ink">Edit registration · {shooterName}</h3>
            <button type="button" onClick={onClose} className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-muted transition hover:bg-panel hover:text-ink" aria-label="Close">
              <X className="h-4 w-4" />
            </button>
          </div>
          {loading ? <Spinner /> : <ErrorBanner message={error || 'Could not load this registration.'} />}
        </div>
      </div>
    );
  }

  const disciplines = meta?.disciplineCodes ?? [];
  const divisions = scoped(meta?.divisions ?? [], form.discipline, disciplines);
  const categories = scoped(meta?.categories ?? [], form.discipline, disciplines);
  const classifications = scoped(meta?.classifications ?? [], form.discipline, disciplines);
  const lockedByScores = Boolean(detail?.hasScores);
  const statusFinal = detail?.status === 'DQ' || detail?.status === 'WITHDRAWN';
  const statusChanged = form.status !== (detail?.status ?? form.status);

  const set = <K extends keyof FormState>(key: K, value: FormState[K]) => setForm((f) => (f ? { ...f, [key]: value } : f));

  function pickDiscipline(next: string) {
    setForm((f) => {
      if (!f) return f;
      const nextDivisions = scoped(meta?.divisions ?? [], next, disciplines);
      const nextCategories = scoped(meta?.categories ?? [], next, disciplines);
      const nextClasses = scoped(meta?.classifications ?? [], next, disciplines);
      return {
        ...f,
        discipline: next,
        divisionId: nextDivisions.some((d) => d.id === f.divisionId) ? f.divisionId : '',
        categoryId: nextCategories.some((c) => c.id === f.categoryId) ? f.categoryId : '',
        classificationId: nextClasses.some((c) => c.id === f.classificationId) ? f.classificationId : '',
      };
    });
  }

  async function save() {
    if (!form) return;
    if (form.pin && form.pin.length !== 4) {
      setError('The verification PIN must be exactly 4 digits (or left blank).');
      return;
    }
    setSaving(true);
    setError('');
    try {
      const patch: Record<string, unknown> = {
        discipline: form.discipline || null,
        divisionId: form.divisionId || null,
        categoryId: form.categoryId || null,
        classificationId: form.classificationId || null,
        declaredPowerFactor: form.powerFactor,
        squadId: form.squadId || null,
        matchNumber: form.matchNumber.trim() || null,
        notes: form.notes.trim() ? form.notes : null,
        paid: form.paid,
      };
      // Omitting paymentMode when paid but unspecified lets the server apply
      // its default (CASH) / keep the existing mode.
      if (!form.paid) patch.paymentMode = null;
      else if (form.paymentMode) patch.paymentMode = form.paymentMode;
      if (form.clearPin) patch.scorePin = null;
      else if (form.pin.length === 4) patch.scorePin = form.pin;

      await api(`/api/orgs/${orgId}/matches/${matchId}/registrations/${registrationId}`, { method: 'PATCH', json: patch });

      if (statusChanged) {
        if (form.status === 'CHECKED_IN') {
          await api(`/api/orgs/${orgId}/matches/${matchId}/checkin`, {
            method: 'POST',
            json: { registrationId, squadId: form.squadId || null },
          });
        } else {
          await api(`/api/orgs/${orgId}/matches/${matchId}/registrations/${registrationId}/status`, {
            method: 'PATCH',
            json: { status: form.status, reason: form.status === 'DQ' ? form.reason.trim() || 'DQ (entered from edit registration)' : undefined },
          });
        }
      }

      onSaved();
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not save this registration');
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex items-start justify-center overflow-auto p-4 sm:items-center sm:p-8" role="dialog" aria-modal="true">
      <div className="fixed inset-0 bg-black/70" onClick={onClose} />
      <div className="relative z-10 w-full max-w-2xl rounded-2xl border border-line bg-panel shadow-2xl">
        <div className="sticky top-0 z-20 flex items-center justify-between gap-3 rounded-t-2xl border-b border-line bg-panel px-5 py-4">
          <div>
            <h3 className="text-lg font-bold text-ink">Edit registration</h3>
            <p className="text-xs text-muted">{shooterName}</p>
          </div>
          <div className="flex items-center gap-2">
            <Badge tone={detail?.status === 'DQ' ? 'rose' : detail?.status === 'CHECKED_IN' ? 'emerald' : 'slate'}>{detail?.status}</Badge>
            <button type="button" onClick={onClose} className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-muted transition hover:bg-app hover:text-ink" aria-label="Close">
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        <div className="max-h-[70vh] space-y-4 overflow-auto p-5">
          {error ? <ErrorBanner message={error} /> : null}

          {detail ? (
            <div className="grid gap-2 rounded-lg border border-line bg-app px-3 py-2 text-xs sm:grid-cols-3">
              <div>
                <p className="uppercase tracking-wider text-muted">Shooter no.</p>
                <p className="font-medium text-ink">{detail.shooterNumber ?? '—'}</p>
              </div>
              <div>
                <p className="uppercase tracking-wider text-muted">Registered</p>
                <p className="font-medium text-ink">{detail.registeredAt ? new Date(detail.registeredAt).toLocaleDateString() : '—'}</p>
              </div>
              <div>
                <p className="uppercase tracking-wider text-muted">Verify PIN</p>
                <p className="font-medium text-ink">{detail.hasScorePin ? 'Set' : 'Not set'}</p>
              </div>
            </div>
          ) : null}

          <div className="grid gap-3 sm:grid-cols-2">
            <Field
              label="Discipline"
              hint={disciplines.length <= 1 ? (disciplines.length === 1 ? 'The only discipline this match offers' : 'No disciplines set on this match') : 'Which discipline this shooter competes in'}
            >
              <Select value={form.discipline} onChange={(e) => pickDiscipline(e.target.value)} disabled={disciplines.length <= 1}>
                {disciplines.length === 0 ? <option value="">—</option> : null}
                {disciplines.map((d) => (
                  <option key={d} value={d}>{DISCIPLINE_LABELS[d] ?? d}</option>
                ))}
              </Select>
            </Field>

            <Field label="Power factor">
              <Select value={form.powerFactor} onChange={(e) => set('powerFactor', e.target.value)}>
                {POWER_FACTORS.map((p) => (
                  <option key={p.value} value={p.value}>{p.label}</option>
                ))}
              </Select>
            </Field>

            <Field
              label="Division"
              hint="Editable at any time — changing it re-ranks this competitor and the standings."
            >
              <Select value={form.divisionId} onChange={(e) => set('divisionId', e.target.value)}>
                <option value="">—</option>
                {divisions.map((d) => (
                  <option key={d.id} value={d.id}>{d.name} ({d.code})</option>
                ))}
              </Select>
            </Field>

            <Field label="Class (experience)">
              <Select value={form.classificationId} onChange={(e) => set('classificationId', e.target.value)}>
                <option value="">—</option>
                {classifications.map((c) => (
                  <option key={c.id} value={c.id}>{c.name}</option>
                ))}
              </Select>
            </Field>

            <Field label="Category">
              <Select value={form.categoryId} onChange={(e) => set('categoryId', e.target.value)}>
                <option value="">—</option>
                {categories.map((c) => (
                  <option key={c.id} value={c.id}>{c.name}</option>
                ))}
              </Select>
            </Field>

            <Field label="Squad">
              <Select value={form.squadId} onChange={(e) => set('squadId', e.target.value)}>
                <option value="">—</option>
                {squads.map((q) => (
                  <option key={q.id} value={q.id}>{q.name}{q.stageNumber ? ` · starts stage ${q.stageNumber}` : ''}</option>
                ))}
              </Select>
            </Field>

            <Field label="Match number" hint="Optional competitor/match number printed on the score sheet.">
              <Input value={form.matchNumber} onChange={(e) => set('matchNumber', e.target.value)} maxLength={40} placeholder="e.g. 12" />
            </Field>

            <Field
              label="Verify PIN"
              hint={
                lockedByScores
                  ? 'Locked — this competitor already has scores.'
                  : detail?.hasScorePin
                    ? 'A PIN is set. Type a new 4-digit PIN, or clear it.'
                    : 'Leave blank to keep the current PIN (none set).'
              }
            >
              <div className="flex items-center gap-2">
                <Input
                  value={form.pin}
                  onChange={(e) => {
                    set('pin', e.target.value.replace(/\D/g, '').slice(0, 4));
                    if (e.target.value) set('clearPin', false);
                  }}
                  inputMode="numeric"
                  maxLength={4}
                  placeholder="••••"
                  disabled={lockedByScores}
                />
                {detail?.hasScorePin && !lockedByScores ? (
                  <label className="flex shrink-0 items-center gap-1.5 text-xs text-muted">
                    <input
                      type="checkbox"
                      checked={form.clearPin}
                      onChange={(e) => {
                        set('clearPin', e.target.checked);
                        if (e.target.checked) set('pin', '');
                      }}
                    />
                    Clear
                  </label>
                ) : null}
              </div>
            </Field>
          </div>

          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="Payment" hint={meta && meta.registrationFee > 0 ? `Fee: ₱${meta.registrationFee.toLocaleString()}` : 'No registration fee set'}>
              <div className="flex items-center gap-2">
                <label className="flex shrink-0 items-center gap-1.5 text-sm text-ink">
                  <input type="checkbox" checked={form.paid} onChange={(e) => set('paid', e.target.checked)} />
                  Paid
                </label>
                <Select
                  value={form.paymentMode}
                  onChange={(e) => set('paymentMode', e.target.value)}
                  disabled={!form.paid}
                >
                  {PAYMENT_OPTIONS.map((o) => (
                    <option key={o.value} value={o.value}>{o.label}</option>
                  ))}
                </Select>
              </div>
            </Field>

            <Field
              label="Status"
              hint={
                statusFinal
                  ? `${detail?.status} is final within this match.`
                  : form.status === 'CHECKED_IN'
                    ? 'Saving with CHECKED_IN records a check-in.'
                    : undefined
              }
            >
              <Select value={form.status} onChange={(e) => set('status', e.target.value)} disabled={statusFinal}>
                {COMPETITOR_STATUSES.map((s) => (
                  <option key={s} value={s}>{s}</option>
                ))}
              </Select>
            </Field>
          </div>

          {form.status === 'DQ' && statusChanged ? (
            <Field label="DQ reason">
              <Input value={form.reason} onChange={(e) => set('reason', e.target.value)} placeholder="Why is this competitor disqualified?" maxLength={1000} />
            </Field>
          ) : null}

          <Field label="Notes" hint="Visible to match staff only.">
            <textarea
              value={form.notes}
              onChange={(e) => set('notes', e.target.value)}
              rows={3}
              maxLength={2000}
              placeholder="Anything the stats office should know…"
              className="w-full rounded-lg border border-line bg-panel px-3 py-2 text-sm text-ink placeholder:text-muted focus:border-brand focus:outline-none focus:ring-2 focus:ring-brand/20"
            />
          </Field>
        </div>

        <div className="flex items-center justify-end gap-2 rounded-b-2xl border-t border-line px-5 py-4">
          <Button kind="ghost" onClick={onClose} disabled={saving}>Cancel</Button>
          <Button kind="gold" onClick={() => void save()} disabled={saving}>
            {saving ? <Spinner className="h-4 w-4" /> : <Save className="h-4 w-4" />}
            Save changes
          </Button>
        </div>
      </div>
    </div>
  );
}
