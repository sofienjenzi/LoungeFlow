import { useMemo, useState, type ReactNode } from 'react';
import { useNavigate } from 'react-router-dom';
import { Banknote, CircleCheck, CreditCard, Printer, Smartphone, Trash } from 'lucide-react';
import { useApp, useCurrentUser } from '../store/store';
import { toast } from '../store/ui';
import { AmountPad, Badge, Button, Modal, Qty, Segmented, Toggle } from './ui';
import { printReceipt } from './printing';
import { money } from '../lib/format';
import { PAYMENT_LABEL } from '../lib/permissions';
import { isActiveLine, lineAmountFor, orderPaid, orderTotals } from '../lib/totals';
import { orderLabel, userName } from '../lib/labels';
import type { Invoice, Order, PaymentMethod, Tender } from '../types';
import { lineName } from '../i18n/catalog';
import { tr } from '../i18n';

const METHOD_ICON: Record<PaymentMethod, ReactNode> = {
  especes: <Banknote size={22} />,
  carte: <CreditCard size={22} />,
  mobile: <Smartphone size={22} />,
};

type Mode = 'all' | 'items' | 'amount';

export function PaymentModal({
  order,
  onClose,
  onPaidAll,
  initialMode = 'all',
  cashierId,
}: {
  order: Order;
  onClose: () => void;
  onPaidAll: () => void;
  initialMode?: Mode;
  /** Personne dont la caisse reçoit le paiement */
  cashierId: string;
}) {
  const state = useApp();
  const user = useCurrentUser()!;
  const navigate = useNavigate();
  const { settings, invoices } = state;
  // Chaque personne encaisse dans sa propre caisse
  const cashOpen = state.cashSessions.some((c) => !c.closedAt && (c.ownerId ?? c.openedBy) === cashierId);
  const cashierName = userName(state.users, cashierId);

  const totals = orderTotals(order, settings);
  const paid = orderPaid(order, invoices);
  const remaining = Math.max(0, totals.total - paid);
  const payable = order.lines.filter(isActiveLine).filter((l) => l.qty - l.paidQty > 0);

  const [mode, setMode] = useState<Mode>(order.amountSplit && initialMode === 'items' ? 'all' : initialMode);
  const [items, setItems] = useState<Record<string, number>>({});
  const [persons, setPersons] = useState(2);
  const [tenders, setTenders] = useState<Tender[]>([]);
  const [method, setMethod] = useState<PaymentMethod>('especes');
  const [entry, setEntry] = useState(0);
  const [cashGiven, setCashGiven] = useState(0);
  const [tipChange, setTipChange] = useState(false);
  const [done, setDone] = useState<Invoice | null>(null);

  const due = useMemo(() => {
    if (mode === 'all') return remaining;
    if (mode === 'amount') return persons <= 1 ? remaining : Math.ceil(remaining / persons);
    let selNet = 0;
    for (const l of payable) selNet += l.offered ? 0 : lineAmountFor(l, Math.min(items[l.id] ?? 0, l.qty - l.paidQty));
    const disc = totals.net > 0 ? Math.round((totals.orderDiscount * selNet) / totals.net) : 0;
    const after = selNet - disc;
    const d = after + Math.round((after * settings.servicePercent) / 100);
    const allSelected = payable.every((l) => (items[l.id] ?? 0) >= l.qty - l.paidQty);
    return allSelected ? remaining : Math.min(d, remaining);
  }, [mode, remaining, persons, items, payable, totals, settings.servicePercent]);

  const allocated = tenders.reduce((s, t) => s + t.amount, 0);
  const toAllocate = Math.max(0, due - allocated);
  const cashTender = tenders.filter((t) => t.method === 'especes').reduce((s, t) => s + t.amount, 0);
  const change = Math.max(0, cashGiven - cashTender);

  const resetTenders = () => {
    setTenders([]);
    setEntry(0);
    setCashGiven(0);
    setTipChange(false);
  };

  /** Ajoute la saisie courante comme règlement ; renvoie les règlements mis à jour */
  const addTender = (): { list: Tender[]; given: number } => {
    const amountIn = entry > 0 ? entry : toAllocate;
    if (amountIn <= 0 || toAllocate <= 0) return { list: tenders, given: cashGiven };
    if (method !== 'especes' && amountIn > toAllocate) {
      toast(tr("Le paiement {0} ne peut pas dépasser {1}", [PAYMENT_LABEL[method].toLowerCase(), money(toAllocate)]), 'error');
      return { list: tenders, given: cashGiven };
    }
    const amount = Math.min(amountIn, toAllocate);
    const list = [...tenders, { method, amount }];
    const given = method === 'especes' ? cashGiven + amountIn : cashGiven;
    setTenders(list);
    setCashGiven(given);
    setEntry(0);
    return { list, given };
  };

  const finalize = () => {
    let list = tenders;
    let given = cashGiven;
    if (toAllocate > 0) {
      const r = addTender();
      list = r.list;
      given = r.given;
    }
    const sum = list.reduce((s, t) => s + t.amount, 0);
    if (sum !== due) return;
    const cash = list.filter((t) => t.method === 'especes').reduce((s, t) => s + t.amount, 0);
    const chg = Math.max(0, given - cash);
    const r = state.pay(order.id, {
      mode,
      items: mode === 'items' ? items : undefined,
      amount: mode === 'amount' ? due : undefined,
      partLabel: mode === 'amount' && persons > 1 ? `Part 1/${persons} du reste` : undefined,
      tenders: list,
      cashGiven: given,
      tip: tipChange ? chg : 0,
      cashierId,
    });
    if (!r.ok) return toast(tr(r.error), 'error');
    setDone(r.value);
    if (settings.autoPrintReceipt) printReceipt(r.value.id);
  };

  // ------------------------------------------------------------------ Écran de confirmation
  if (done) {
    const fully = state.orders.find((o) => o.id === order.id)?.status === 'payee';
    const printed = (state.invoices.find((i) => i.id === done.id)?.printCount ?? 0) > 0;
    return (
      <Modal title={tr("Paiement enregistré")} onClose={fully ? onPaidAll : onClose} width="max-w-md">
        <div className="flex flex-col items-center gap-3 text-center">
          <CircleCheck size={56} className="text-emerald-600" />
          <div className="text-3xl font-bold tabular-nums">{money(done.total)}</div>
          <div className="text-sm text-ink-soft">
            {tr("Ticket N°")} {done.number} · {done.tenders.map((t) => PAYMENT_LABEL[t.method]).join(' + ') || tr("Offert")}
          </div>
          {done.change > 0 && (
            <div className="w-full rounded-2xl bg-amber-100 p-4 text-amber-900">
              <div className="text-sm">{tr("Monnaie à rendre")}</div>
              <div className="text-3xl font-bold tabular-nums">{money(done.change)}</div>
            </div>
          )}
          {done.tip > 0 && <Badge className="bg-emerald-100 text-emerald-800">{tr("Pourboire")} {money(done.tip)}</Badge>}
          {!fully && <p className="text-sm font-medium text-rust-700">{tr("Reste à payer sur la commande :")} {money(Math.max(0, totals.total - paid - done.total))}</p>}
          <div className="mt-2 grid w-full grid-cols-2 gap-2">
            <Button size="lg" icon={<Printer size={20} />} onClick={() => printReceipt(done.id)}>
              {printed ? tr("Réimprimer (duplicata)") : tr("Imprimer ticket")}
            </Button>
            {fully ? (
              <Button size="lg" variant="primary" onClick={onPaidAll}>
                {tr("Terminer")}
              </Button>
            ) : (
              <Button
                size="lg"
                variant="primary"
                onClick={() => {
                  setDone(null);
                  resetTenders();
                  setItems({});
                  setPersons((p) => Math.max(1, p - 1));
                }}
              >
                {tr("Paiement suivant")}
              </Button>
            )}
          </div>
        </div>
      </Modal>
    );
  }

  return (
    <Modal title={tr("Encaissement · {0}", [orderLabel(order, state.tables)])} onClose={onClose} width="max-w-5xl" bodyClass="p-0">
      {!cashOpen ? (
        <div className="flex flex-col items-center gap-4 p-10 text-center">
          <p className="text-lg font-medium">{cashierId === user.id ? tr("Votre caisse n’est pas ouverte.") : tr("La caisse de {0} n’est pas ouverte.", [cashierName])}</p>
          <p className="text-sm text-ink-soft">{tr("Chaque personne encaisse dans sa propre caisse : ouvrez-la avec le fond de caisse remis par le gérant.")}</p>
          {cashierId === user.id && (
            <Button variant="primary" onClick={() => navigate('/caisse')}>
              {tr("Ouvrir ma caisse")}
            </Button>
          )}
        </div>
      ) : (
        <div className="grid grid-cols-[1fr_380px]">
          {/* Que paie-t-on ? */}
          <div className="border-e border-cream-200 p-5">
            <Segmented
              value={mode}
              onChange={(m) => {
                setMode(m);
                resetTenders();
              }}
              options={[
                { value: 'all', label: paid > 0 ? tr("Payer le reste") : tr("Tout payer") },
                ...(order.amountSplit ? [] : [{ value: 'items' as Mode, label: tr("Paiement individuel") }]),
                { value: 'amount', label: tr("Parts égales") },
              ]}
            />
            {mode === 'items' && (
              <p className="mt-3 rounded-xl bg-sky-50 px-3 py-2 text-sm text-sky-900">
                {tr("Sélectionnez ce que la personne a consommé : ces articles sont payés à part et retirés de l’addition de la table.")}
              </p>
            )}
            <div className="mt-4 space-y-1 text-sm">
              <div className="flex justify-between">
                <span>{tr("Total commande")}</span>
                <span className="tabular-nums">{money(totals.total)}</span>
              </div>
              {paid > 0 && (
                <div className="flex justify-between text-ink-soft">
                  <span>{tr("Déjà réglé")}</span>
                  <span className="tabular-nums">−{money(paid)}</span>
                </div>
              )}
              <div className="flex justify-between font-semibold">
                <span>{tr("Reste")}</span>
                <span className="tabular-nums">{money(remaining)}</span>
              </div>
            </div>

            {mode === 'items' && (
              <div className="mt-4 max-h-[46vh] space-y-2 overflow-y-auto pe-1">
                <div className="flex justify-end gap-2">
                  <Button size="sm" onClick={() => setItems(Object.fromEntries(payable.map((l) => [l.id, l.qty - l.paidQty])))}>
                    {tr("Tout sélectionner")}
                  </Button>
                  <Button size="sm" onClick={() => setItems({})}>
                    {tr("Aucun")}
                  </Button>
                </div>
                {payable.map((l) => {
                  const max = l.qty - l.paidQty;
                  const q = items[l.id] ?? 0;
                  return (
                    <div key={l.id} className={`flex items-center gap-3 rounded-xl border px-3 py-2 ${q > 0 ? 'border-rust-300 bg-rust-50' : 'border-cream-200 bg-surface'}`}>
                      <button
                        className="min-w-0 flex-1 text-start"
                        onClick={() => {
                          setItems((s) => ({ ...s, [l.id]: q >= max ? 0 : max }));
                          resetTenders();
                        }}
                      >
                        <div className="truncate font-medium">{lineName(l)}</div>
                        <div className="text-xs text-ink-soft">
                          {l.offered ? tr("Offert") : tr("{0} / u", [money(l.unitPrice)])} {tr("· reste")} {max}
                        </div>
                      </button>
                      <Qty
                        value={q}
                        max={max}
                        onChange={(v) => {
                          setItems((s) => ({ ...s, [l.id]: v }));
                          resetTenders();
                        }}
                      />
                    </div>
                  );
                })}
              </div>
            )}

            {mode === 'amount' && (
              <div className="mt-6 flex flex-col items-center gap-3">
                <span className="text-sm text-ink-soft">{tr("Diviser le reste entre")}</span>
                <Qty
                  value={persons}
                  min={1}
                  onChange={(v) => {
                    setPersons(v);
                    resetTenders();
                  }}
                />
                <span className="text-sm text-ink-soft">{tr("personne(s) – une part par paiement")}</span>
              </div>
            )}

            <div className="mt-6 rounded-2xl bg-night p-5 text-white">
              <div className="text-sm text-white/70">{tr("Montant à encaisser")}</div>
              <div className="text-4xl font-bold tabular-nums">{money(due)}</div>
              {mode === 'amount' && persons > 1 && <div className="mt-1 text-sm text-white/70">{tr("1 part sur")} {persons}</div>}
            </div>

            {tenders.length > 0 && (
              <div className="mt-4 space-y-2">
                <div className="text-sm font-medium text-ink-soft">{tr("Paiement mixte")}</div>
                {tenders.map((t, i) => (
                  <div key={i} className="flex items-center justify-between rounded-xl border border-cream-200 bg-surface px-3 py-2">
                    <span className="flex items-center gap-2">
                      {METHOD_ICON[t.method]} {PAYMENT_LABEL[t.method]}
                    </span>
                    <span className="flex items-center gap-2 font-semibold tabular-nums">
                      {money(t.amount)}
                      <button className="text-ink-soft" onClick={resetTenders} aria-label={tr("Effacer")}>
                        <Trash size={16} />
                      </button>
                    </span>
                  </div>
                ))}
                {toAllocate > 0 && <div className="text-end text-sm font-medium text-rust-700">{tr("Reste à régler :")} {money(toAllocate)}</div>}
              </div>
            )}
          </div>

          {/* Comment paie-t-on ? */}
          <div className="flex flex-col gap-3 bg-cream-50 p-5">
            <div className="grid grid-cols-3 gap-2">
              {(['especes', 'carte', 'mobile'] as PaymentMethod[]).map((m) => (
                <button
                  key={m}
                  onClick={() => {
                    setMethod(m);
                    setEntry(0);
                  }}
                  className={`flex h-20 flex-col items-center justify-center gap-1 rounded-xl border text-sm font-medium ${
                    method === m ? 'border-rust-600 bg-rust-600 text-white' : 'border-cream-300 bg-surface'
                  }`}
                >
                  {METHOD_ICON[m]}
                  {PAYMENT_LABEL[m]}
                </button>
              ))}
            </div>
            <div className="text-sm text-ink-soft">
              {method === 'especes' ? tr("Montant reçu du client (laisser vide = montant exact)") : tr("Montant {0} (vide = reste dû)", [PAYMENT_LABEL[method].toLowerCase()])}
            </div>
            <AmountPad
              value={entry}
              onChange={setEntry}
              quick={method === 'especes' ? [toAllocate, 10000, 20000, 50000].filter((v, i, a) => v > 0 && a.indexOf(v) === i).slice(0, 4) : undefined}
            />
            {method === 'especes' && entry > toAllocate && toAllocate > 0 && (
              <div className="flex justify-between rounded-xl bg-amber-100 px-4 py-2 font-semibold text-amber-900">
                <span>{tr("Monnaie à rendre")}</span>
                <span className="tabular-nums">{money(entry - toAllocate)}</span>
              </div>
            )}
            {(change > 0 || (method === 'especes' && entry > toAllocate)) && <Toggle checked={tipChange} onChange={setTipChange} label={tr("Le client laisse la monnaie en pourboire")} />}
            <div className="flex-1" />
            <div className="grid grid-cols-2 gap-2">
              <Button size="lg" onClick={addTender} disabled={toAllocate <= 0 || entry <= 0 || entry >= toAllocate}>
                {tr("+ Paiement mixte")}
              </Button>
              <Button size="lg" variant="success" onClick={finalize} disabled={due < 0}>
                {tr("Valider")} {money(due)}
              </Button>
            </div>
          </div>
        </div>
      )}
    </Modal>
  );
}
