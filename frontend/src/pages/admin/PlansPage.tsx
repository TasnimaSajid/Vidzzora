import { useState } from 'react';
import { api } from '../../api/client';
import type { Plan, Preset } from '../../api/types';
import { friendlyText } from '../../api/problems';
import { useApi } from '../../hooks/useApi';
import { useToast } from '../../context/ToastContext';
import { ErrorState, Loading } from '../../components/States';
import { Button, ConfirmDialog, Dialog, Field, PageHead } from '../../components/Bits';
import { Icon } from '../../components/Icon';

const CURRENCIES = ['USD', 'EUR', 'GBP', 'CHF', 'PKR', 'INR', 'AED'];

function priceOf(p: Pick<Plan, 'priceCents' | 'currency' | 'interval'>): string {
  if (!p.priceCents) return 'Free';
  const money = new Intl.NumberFormat(undefined, { style: 'currency', currency: p.currency, minimumFractionDigits: p.priceCents % 100 ? 2 : 0 }).format(p.priceCents / 100);
  return `${money} a ${p.interval}`;
}

/** Subscription plans. They can be prepared now; charging for them and holding people to the limits come with payments. */
export function PlansPage() {
  const toast = useToast();
  const plans = useApi(() => api<Plan[]>('/admin/plans'));
  const presets = useApi(() => api<Preset[]>('/presets'));
  const [editing, setEditing] = useState<Plan | 'new' | null>(null);
  const [removing, setRemoving] = useState<Plan | null>(null);
  const [busy, setBusy] = useState(false);

  const remove = async () => {
    if (!removing) return;
    setBusy(true);
    try {
      await api(`/admin/plans/${removing.id}`, { method: 'DELETE' });
      toast('success', 'Plan deleted.');
      plans.reload(true);
    } catch (e) {
      toast('error', friendlyText(e), { error: e });
    } finally {
      setBusy(false);
      setRemoving(null);
    }
  };

  return (
    <>
      <PageHead
        title="Plans"
        sub="What people can subscribe to."
        actions={
          <button className="btn btn-primary" onClick={() => setEditing('new')}>
            <Icon name="plus" size={16} /> New plan
          </button>
        }
      />
      <div className="note note-warn">
        <div>
          <strong>Payments are not connected yet.</strong> Nobody can be charged, creators don't see these plans, and the limits below are not applied to
          anyone. Prepare the plans here and they will be ready when you add payments.
        </div>
      </div>
      {plans.error && <ErrorState error={plans.error} onRetry={() => plans.reload()} />}
      {plans.loading && !plans.data && <Loading />}
      <ul className="plans">
        {plans.data?.map((p) => (
          <li key={p.id} className="owner-card plan">
            <div className="plan-head">
              <h2>{p.name}</h2>
              {p.isDefault ? <span className="status status-PUBLISHED">New users start here</span> : !p.isActive && <span className="status status-DRAFT">Off</span>}
            </div>
            {priceOf(p) !== p.name && <p className="plan-price">{priceOf(p)}</p>}
            {p.description && <p className="cell-sub">{p.description}</p>}
            <ul className="plan-limits">
              <li>{p.videosPerMonth === null ? 'No limit on videos' : `${p.videosPerMonth} videos a month`}</li>
              <li>{p.imagesPerDay === null ? 'No limit on pictures' : `${p.imagesPerDay} pictures a day`}</li>
              <li>{p.presetIds === null ? 'Every style' : `${p.presetIds.length} ${p.presetIds.length === 1 ? 'style' : 'styles'}`}</li>
            </ul>
            <div className="plan-foot">
              <span className="cell-sub">
                {p.userCount} {p.userCount === 1 ? 'creator' : 'creators'}
              </span>
              <span className="row nowrap" style={{ gap: 2 }}>
                <button className="icon-btn" onClick={() => setEditing(p)} aria-label={`Edit ${p.name}`}>
                  <Icon name="edit" size={16} />
                </button>
                {!p.isDefault && (
                  <button className="icon-btn danger" onClick={() => setRemoving(p)} aria-label={`Delete ${p.name}`}>
                    <Icon name="trash" size={16} />
                  </button>
                )}
              </span>
            </div>
          </li>
        ))}
      </ul>
      {editing && (
        <PlanDialog
          plan={editing === 'new' ? null : editing}
          presets={presets.data ?? []}
          onClose={() => setEditing(null)}
          onSaved={() => {
            setEditing(null);
            plans.reload(true);
          }}
        />
      )}
      {removing && (
        <ConfirmDialog
          title={`Delete ${removing.name}?`}
          text="A plan with people on it cannot be deleted. Move them to another plan first."
          busy={busy}
          onConfirm={remove}
          onClose={() => setRemoving(null)}
        />
      )}
    </>
  );
}

function PlanDialog({ plan, presets, onClose, onSaved }: { plan: Plan | null; presets: Preset[]; onClose: () => void; onSaved: () => void }) {
  const toast = useToast();
  const [f, setF] = useState({
    name: plan?.name ?? '',
    description: plan?.description ?? '',
    price: plan ? String(plan.priceCents / 100) : '',
    currency: plan?.currency ?? 'USD',
    interval: plan?.interval ?? 'month',
    videos: plan?.videosPerMonth?.toString() ?? '',
    images: plan?.imagesPerDay?.toString() ?? '',
    presetIds: plan?.presetIds ?? null,
    isActive: plan?.isActive ?? true,
  });
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const set = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => setF({ ...f, [k]: e.target.value });

  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    const er: Record<string, string> = {};
    const price = Number(f.price || 0);
    const limit = (v: string) => (v.trim() === '' ? null : Number(v));
    const bad = (n: number | null) => n !== null && !(Number.isInteger(n) && n >= 1 && n <= 100_000);
    if (f.name.trim().length < 2) er.name = 'At least 2 characters.';
    if (!(price >= 0 && price <= 1_000_000)) er.price = 'Zero or more.';
    if (bad(limit(f.videos))) er.videos = 'A whole number, or empty for no limit.';
    if (bad(limit(f.images))) er.images = 'A whole number, or empty for no limit.';
    if (f.presetIds?.length === 0) er.styles = 'Pick at least one style, or all of them.';
    setErrors(er);
    if (Object.keys(er).length) return;
    setBusy(true);
    try {
      await api(plan ? `/admin/plans/${plan.id}` : '/admin/plans', {
        method: plan ? 'PATCH' : 'POST',
        body: {
          name: f.name.trim(),
          description: f.description.trim(),
          priceCents: Math.round(price * 100),
          currency: f.currency,
          interval: f.interval,
          videosPerMonth: limit(f.videos),
          imagesPerDay: limit(f.images),
          presetIds: f.presetIds,
          isActive: f.isActive,
        },
      });
      toast('success', 'Plan saved.');
      onSaved();
    } catch (err) {
      setErrors({ form: friendlyText(err) });
    } finally {
      setBusy(false);
    }
  };

  const pick = (id: string, on: boolean) => setF({ ...f, presetIds: on ? [...(f.presetIds ?? []), id] : (f.presetIds ?? []).filter((x) => x !== id) });

  return (
    <Dialog title={plan ? `Edit ${plan.name}` : 'New plan'} onClose={onClose} onSubmit={save} wide>
      {errors.form && (
        <div className="note note-error" role="alert">
          <div>{errors.form}</div>
        </div>
      )}
      <div className="form-grid">
        <Field label="Name" error={errors.name}>
          <input className="input" value={f.name} onChange={set('name')} maxLength={60} autoFocus />
        </Field>
        <Field label="Description">
          <input className="input" value={f.description} onChange={set('description')} maxLength={300} />
        </Field>
        {plan?.isDefault ? (
          <p className="cell-sub full">New users start on this plan, so it stays free and switched on.</p>
        ) : (
          <>
            <Field label="Price" error={errors.price}>
              <span className="price-pair">
                <input className="input" type="number" min={0} step="0.01" placeholder="0" value={f.price} onChange={set('price')} />
                <select className="select" aria-label="Currency" value={f.currency} onChange={set('currency')}>
                  {[...new Set([f.currency, ...CURRENCIES])].map((c) => (
                    <option key={c}>{c}</option>
                  ))}
                </select>
              </span>
            </Field>
            <Field label="Charged">
              <select className="select" value={f.interval} onChange={set('interval')}>
                <option value="month">Every month</option>
                <option value="year">Every year</option>
              </select>
            </Field>
          </>
        )}
        <Field label="Videos a month" hint="empty means no limit" error={errors.videos}>
          <input className="input" type="number" min={1} value={f.videos} onChange={set('videos')} />
        </Field>
        <Field label="Pictures a day" hint="empty means no limit" error={errors.images}>
          <input className="input" type="number" min={1} value={f.images} onChange={set('images')} />
        </Field>
        <fieldset className="full plan-styles">
          <legend>Styles</legend>
          <label className="toggle">
            <input type="checkbox" checked={f.presetIds === null} onChange={(e) => setF({ ...f, presetIds: e.target.checked ? null : [] })} /> Every style, new ones too
          </label>
          {f.presetIds !== null && (
            <div className="plan-style-list">
              {presets.map((p) => (
                <label key={p.id} className="toggle">
                  <input type="checkbox" checked={f.presetIds!.includes(p.id)} onChange={(e) => pick(p.id, e.target.checked)} /> {p.name}
                </label>
              ))}
            </div>
          )}
          {errors.styles && <span className="field-error">{errors.styles}</span>}
        </fieldset>
        {!plan?.isDefault && (
          <label className="toggle full">
            <input type="checkbox" checked={f.isActive} onChange={(e) => setF({ ...f, isActive: e.target.checked })} /> People can be put on this plan
          </label>
        )}
      </div>
      <div className="dialog-actions">
        <button type="button" className="btn" onClick={onClose}>
          Cancel
        </button>
        <Button type="submit" variant="primary" busy={busy}>
          Save plan
        </Button>
      </div>
    </Dialog>
  );
}
