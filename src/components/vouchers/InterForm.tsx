"use client";

import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslations } from "next-intl";
import { CheckCircle2, Plus, Trash2 } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { AccountPicker } from "@/components/AccountPicker";
import { DateInput, Drawer, Field, Spinner, useToast } from "@/components/ui";
import { api, ApiError } from "@/lib/api";
import { cx, formatNumber } from "@/lib/format";
import { useAllAccounts, useOffices } from "@/lib/queries";
import { useSession } from "@/lib/session";
import { fieldErrors, today, useTypes, type Voucher } from "@/lib/vouchers";

type SourceLine = {
  key: number;
  account_id: number | null;
  narration: string;
  destination_narration: string;
  credit: string;
};

const num = (s: string) => {
  const n = parseFloat(String(s).replace(/,/g, ""));
  return Number.isFinite(n) ? n : 0;
};

/**
 * Inter-Office Journal Transaction:
 * Source Journal Entry posts Credit entries for From office, and
 * Destination Journal Entry is auto-generated as matching Debit entries for To office.
 */
export function InterForm({
  voucherId,
  scope,
  onClose,
  onSaved,
}: {
  voucherId: number | null;
  scope?: "all";
  onClose: () => void;
  onSaved: (v: Voucher) => void;
}) {
  const tInter = useTranslations("InterOffice");
  const { me, can } = useSession();
  const toast = useToast();
  const queryClient = useQueryClient();
  const types = useTypes();
  const officesQuery = useOffices();
  const allAccountsQuery = useAllAccounts(true);
  const existing = useQuery({
    queryKey: ["voucher", voucherId, scope ?? "module"],
    queryFn: () =>
      api<{ data: Voucher }>(`/vouchers/${voucherId}`, { query: scope ? { scope } : undefined }).then((r) => r.data),
    enabled: !!voucherId,
  });

  const seq = useRef(1);
  const newSourceRow = (): SourceLine => ({
    key: seq.current++,
    account_id: null,
    narration: "",
    destination_narration: "",
    credit: "",
  });

  const [h, setH] = useState({
    transaction_type_id: "",
    voucher_date: today(),
    from_office_id: "",
    to_office_id: "",
    reference: "",
    reference_date: "",
  });
  const [sourceLines, setSourceLines] = useState<SourceLine[]>(() => [
    { key: 0, account_id: null, narration: "", destination_narration: "", credit: "" },
  ]);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [loaded, setLoaded] = useState(!voucherId);

  const interTypes = useMemo(() => (types.data ?? []).filter((t) => t.module === "inter"), [types.data]);
  const activeOffices = useMemo(() => (officesQuery.data ?? []).filter((o) => o.status === "active"), [officesQuery.data]);
  const myOfficeIds = useMemo(() => new Set(me.offices.map((o) => o.id)), [me.offices]);
  const myActiveOffices = useMemo(
    () => activeOffices.filter((o) => myOfficeIds.has(o.id)),
    [activeOffices, myOfficeIds],
  );
  const currentSessionOffice = useMemo(
    () =>
      activeOffices.find((o) => o.id === me.office_id) ??
      me.offices.find((o) => o.id === me.office_id) ??
      myActiveOffices[0] ??
      me.offices[0],
    [activeOffices, me.offices, me.office_id, myActiveOffices],
  );
  const canChangeFromOffice = can("transactions.inter.from_office");
  const isFromOfficeLocked = !canChangeFromOffice || myActiveOffices.length <= 1;

  const allAccounts = useMemo(() => allAccountsQuery.data ?? [], [allAccountsQuery.data]);
  const allPostingAccounts = useMemo(
    () => allAccounts.filter((a) => a.is_posting && a.status === "active"),
    [allAccounts],
  );
  const accountById = useMemo(() => new Map(allAccounts.map((a) => [a.id, a])), [allAccounts]);

  const fromAccounts = allPostingAccounts;

  const resolveDestAccountId = useCallback(
    (srcAccountId: number | null): number | null => {
      if (!srcAccountId) return null;
      const srcAcc = accountById.get(srcAccountId);
      if (!srcAcc || !h.to_office_id) return srcAccountId;
      const toIdNum = Number(h.to_office_id);
      const branchMatch = allPostingAccounts.find((a) => a.office_id === toIdNum && a.code === srcAcc.code);
      return branchMatch?.id ?? srcAccountId;
    },
    [accountById, allPostingAccounts, h.to_office_id],
  );

  useEffect(() => {
    if (!voucherId && interTypes.length && !h.transaction_type_id) {
      setH((x) => ({
        ...x,
        transaction_type_id: String(interTypes.find((t) => t.code === 19)?.id ?? interTypes[0].id),
      }));
    }
  }, [interTypes, voucherId, h.transaction_type_id]);

  useEffect(() => {
    if (voucherId || !activeOffices.length || !isFromOfficeLocked) return;
    setH((x) => {
      const defaultFromId = String(
        (me.office_id && activeOffices.some((o) => o.id === me.office_id) ? me.office_id : undefined) ??
        myActiveOffices[0]?.id ??
        activeOffices[0].id,
      );
      if (x.from_office_id === defaultFromId) return x;
      const nextTo = x.to_office_id === defaultFromId ? "" : x.to_office_id;
      return { ...x, from_office_id: defaultFromId, to_office_id: nextTo };
    });
  }, [voucherId, activeOffices, me.office_id, myActiveOffices, isFromOfficeLocked]);

  useEffect(() => {
    const v = existing.data;
    if (!v || loaded) return;
    const vLines = v.lines ?? [];
    const fromId = String(v.office_id ?? "");
    const toLine = vLines.find((l) => String(l.office_id ?? l.office?.id ?? "") !== fromId);
    const toId = String(toLine?.office_id ?? toLine?.office?.id ?? "");
    const srcLines = vLines.filter((l) => String(l.office_id ?? l.office?.id ?? fromId) === fromId);
    const dstLines = vLines.filter((l) => String(l.office_id ?? l.office?.id ?? "") === toId);

    setH({
      transaction_type_id: String(v.transaction_type?.id ?? ""),
      voucher_date: v.voucher_date,
      from_office_id: fromId,
      to_office_id: toId,
      reference: v.reference ?? "",
      reference_date: v.reference_date ?? "",
    });
    setSourceLines(
      srcLines.length >= 1
        ? srcLines.map((l, i) => ({
          key: seq.current++,
          account_id: l.account?.id ?? null,
          narration: l.narration ?? "",
          destination_narration: dstLines[i]?.narration ?? "",
          credit: l.credit ? String(l.credit) : "",
        }))
        : [newSourceRow()],
    );
    setLoaded(true);
  }, [existing.data, loaded]);

  useEffect(() => setErrors((e) => (Object.keys(e).length ? {} : e)), [h, sourceLines]);

  const srcCredit = sourceLines.reduce((s, l) => s + num(l.credit), 0);
  const dstDebit = srcCredit;
  const srcFilledCount = sourceLines.filter((l) => l.account_id || num(l.credit)).length;
  const balanced = srcCredit > 0 && srcFilledCount >= 1;

  const narrationsComplete = sourceLines.every(
    (l) =>
      (!l.account_id && !num(l.credit) && !l.narration.trim() && !l.destination_narration.trim()) ||
      (!!l.account_id && num(l.credit) > 0 && !!l.narration.trim() && !!l.destination_narration.trim()),
  );
  const canSubmit =
    loaded &&
    balanced &&
    narrationsComplete &&
    !!h.from_office_id &&
    !!h.to_office_id &&
    h.from_office_id !== h.to_office_id;

  const setSourceLine = (key: number, patch: Partial<SourceLine>) =>
    setSourceLines((ls) => ls.map((l) => (l.key === key ? { ...l, ...patch } : l)));

  const fromOffice =
    activeOffices.find((o) => String(o.id) === h.from_office_id) ??
    me.offices.find((o) => String(o.id) === h.from_office_id);
  const toOffice = activeOffices.find((o) => String(o.id) === h.to_office_id);
  const fromOfficeOptions = myActiveOffices.length ? myActiveOffices : activeOffices;
  const currency = me.preferences.currency_symbol || "৳";

  async function save() {
    setBusy(true);
    setErrors({});
    const nonBlankSource = sourceLines.filter((l) => l.account_id || num(l.credit) || l.narration.trim());
    const body = {
      ...(scope ? { scope } : {}),
      transaction_type_id: h.transaction_type_id,
      voucher_date: h.voucher_date,
      from_office_id: h.from_office_id ? Number(h.from_office_id) : null,
      to_office_id: h.to_office_id ? Number(h.to_office_id) : null,
      reference: h.reference,
      reference_date: h.reference_date || null,
      source_lines: nonBlankSource.map((l) => ({
        account_id: l.account_id,
        narration: l.narration,
        debit: 0,
        credit: l.credit.replace(/,/g, "") || 0,
      })),
      destination_lines: nonBlankSource.map((l) => ({
        account_id: resolveDestAccountId(l.account_id),
        narration: l.destination_narration,
        debit: l.credit.replace(/,/g, "") || 0,
        credit: 0,
      })),
    };
    try {
      const r = voucherId
        ? await api<{ data: Voucher }>(`/vouchers/${voucherId}`, { method: "PUT", body })
        : await api<{ data: Voucher }>("/vouchers/inter", { method: "POST", body });
      await queryClient.invalidateQueries({ queryKey: ["vouchers"] });
      queryClient.invalidateQueries({ queryKey: ["voucher", r.data.id] });
      if (r.data.status === "verified") queryClient.invalidateQueries({ queryKey: ["kpis"] });
      toast.success(`Voucher ${r.data.voucher_no} ${r.data.status === "verified" ? "saved and verified." : "saved as draft."}`);
      onSaved(r.data);
    } catch (e) {
      if (e instanceof ApiError && Object.keys(e.errors).length) setErrors(fieldErrors(e.errors));
      else toast.error(e);
    } finally {
      setBusy(false);
    }
  }

  return (
    <Drawer
      open
      title={`Inter Transaction${existing.data ? ` ${existing.data.voucher_no}` : ""}`}
      onClose={onClose}
      size="full"
      footer={
        <>
          <div className="mr-auto flex items-center gap-2 text-sm">
            {balanced ? (
              <span className="inline-flex items-center gap-1.5 font-medium text-emerald-700">
                <CheckCircle2 size={16} /> {tInter("balancedPerOffice", { amount: formatNumber(srcCredit, me.preferences) })}
              </span>
            ) : (
              <span className="font-medium text-amber-700 tabular">
                Enter source credit entry
              </span>
            )}
            {balanced && !narrationsComplete && (
              <span className="font-medium text-amber-700">
                Enter narration for both sides
              </span>
            )}
          </div>
          <button type="button" className="btn btn-secondary" onClick={onClose}>
            Cancel
          </button>
          <button
            type="button"
            className="btn btn-primary"
            disabled={busy || !canSubmit}
            onClick={save}
            title={!canSubmit ? tInter("submitTooltip") : undefined}
          >
            {busy ? "Saving..." : voucherId ? "Update Transaction" : "Make Transaction"}
          </button>
        </>
      }
    >
      {!loaded || types.isLoading || officesQuery.isLoading || allAccountsQuery.isLoading ? (
        <Spinner />
      ) : (
        <form
          className="space-y-4"
          onSubmit={(e) => {
            e.preventDefault();
            if (canSubmit && !busy) save();
          }}
        >
          {/* Header Fields (1 line) */}
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-7">
              <Field label="Voucher No">
                <input
                  className="input bg-gray-50 text-gray-500"
                  disabled
                  value={existing.data?.voucher_no ?? "Assigned when saved"}
                />
              </Field>
              <Field label="Transaction type" required error={errors.transaction_type_id} htmlFor="i-type">
                <select
                  id="i-type"
                  className="input"
                  value={h.transaction_type_id}
                  onChange={(e) => setH({ ...h, transaction_type_id: e.target.value })}
                >
                  {interTypes.map((t) => (
                    <option key={t.id} value={t.id}>
                      {t.name}
                    </option>
                  ))}
                </select>
              </Field>
              <Field label="Txn. date" required error={errors.voucher_date} htmlFor="i-date">
                <DateInput
                  id="i-date"
                  className={cx(errors.voucher_date && "input-error")}
                  value={h.voucher_date}
                  onChange={(v) => setH({ ...h, voucher_date: v })}
                />
              </Field>
              <Field label={tInter("fromOffice")} required error={errors.from_office_id} htmlFor="i-from-off">
                {isFromOfficeLocked ? (
                  <input
                    id="i-from-off"
                    className={cx("input cursor-not-allowed bg-gray-50 text-gray-700", errors.from_office_id && "input-error")}
                    readOnly
                    disabled
                    value={
                      fromOffice
                        ? `${fromOffice.name}${fromOffice.code ? ` (${fromOffice.code})` : ""}`
                        : currentSessionOffice?.name ?? ""
                    }
                  />
                ) : (
                  <select
                    id="i-from-off"
                    required
                    className={cx("input", errors.from_office_id && "input-error")}
                    value={h.from_office_id}
                    onChange={(e) => {
                      const nextFrom = e.target.value;
                      const nextTo = nextFrom === h.to_office_id ? "" : h.to_office_id;
                      setH({ ...h, from_office_id: nextFrom, to_office_id: nextTo });
                      setSourceLines((ls) => ls.map((l) => ({ ...l, account_id: null })));
                    }}
                  >
                    <option value="">{tInter("selectFromOffice")}</option>
                    {fromOfficeOptions.map((o) => (
                      <option key={o.id} value={o.id}>
                        {o.name}
                        {o.code ? ` (${o.code})` : ""}
                      </option>
                    ))}
                  </select>
                )}
              </Field>

              <Field label={tInter("toOffice")} required error={errors.to_office_id} htmlFor="i-to-off">
                <select
                  id="i-to-off"
                  required
                  className={cx("input", errors.to_office_id && "input-error")}
                  value={h.to_office_id}
                  onChange={(e) => {
                    setH({ ...h, to_office_id: e.target.value });
                  }}
                >
                  <option value="">
                    {activeOffices.length <= 1 ? tInter("noOtherActiveOffice") : tInter("selectToOffice")}
                  </option>
                  {activeOffices
                    .filter((o) => String(o.id) !== h.from_office_id)
                    .map((o) => (
                      <option key={o.id} value={o.id}>
                        {o.name}
                        {o.code ? ` (${o.code})` : ""}
                      </option>
                    ))}
                </select>
              </Field>

              <Field label="Reference No." error={errors.reference} htmlFor="i-ref">
                <input
                  id="i-ref"
                  className="input"
                  maxLength={200}
                  value={h.reference}
                  onChange={(e) => setH({ ...h, reference: e.target.value })}
                />
              </Field>

              <Field label="Reference date" error={errors.reference_date} htmlFor="i-rdate">
                <DateInput id="i-rdate" value={h.reference_date} onChange={(v) => setH({ ...h, reference_date: v })} />
              </Field>
          </div>

          {activeOffices.length <= 1 && (
            <div className="rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-800">
              {tInter("singleOfficeNoticePrefix")} <strong>{tInter("singleOfficeNoticeLink")}</strong> {tInter("singleOfficeNoticeSuffix")}
            </div>
          )}

          {errors.source_lines && (
            <p className="rounded-md bg-red-50 px-3 py-2 text-sm text-red-700" role="alert">
              {errors.source_lines}
            </p>
          )}
          {errors.destination_lines && (
            <p className="rounded-md bg-red-50 px-3 py-2 text-sm text-red-700" role="alert">
              {errors.destination_lines}
            </p>
          )}

          <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
            {/* Source Journal Entry (Credit only) */}
            <section className="flex flex-col rounded-lg border border-gray-200 bg-white p-3.5">
              <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h3 className="text-sm font-semibold text-gray-900">Source Journal Entry</h3>
                  <p className="text-xs text-gray-500">{fromOffice?.name ?? tInter("selectFromOffice")}</p>
                </div>
                <span className="rounded-full bg-amber-50 px-2.5 py-0.5 text-[11px] font-semibold text-amber-800">
                  Credit only
                </span>
              </div>

              <div className="overflow-x-auto rounded-md border border-gray-200">
                <table className="table-base">
                  <thead>
                    <tr>
                      <th className="min-w-40">Account Head *</th>
                      <th className="min-w-28">Narration *</th>
                      <th className="w-28 text-right">Credit ({currency}) *</th>
                      <th className="w-9" />
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-gray-100">
                    {sourceLines.map((l, i) => {
                      const otherIds = new Set(
                        sourceLines.filter((x) => x.key !== l.key && x.account_id != null).map((x) => x.account_id as number),
                      );
                      const rowAccounts = otherIds.size
                        ? fromAccounts.filter((a) => a.id === l.account_id || !otherIds.has(a.id))
                        : fromAccounts;
                      return (
                        <tr key={l.key} className="align-top">
                          <td>
                            <AccountPicker
                              compact
                              accounts={rowAccounts}
                              value={l.account_id}
                              onChange={(id) => setSourceLine(l.key, { account_id: id })}
                              invalid={!!errors[`source_lines.${i}.account_id`]}
                              disabled={!h.from_office_id}
                              placeholder={h.from_office_id ? "Select account" : tInter("selectFromOfficeFirst")}
                            />
                            {errors[`source_lines.${i}.account_id`] && (
                              <p className="mt-0.5 text-xs text-red-600">{errors[`source_lines.${i}.account_id`]}</p>
                            )}
                          </td>
                          <td>
                            <input
                              className={cx("input py-1.5", errors[`source_lines.${i}.narration`] && "input-error")}
                              maxLength={500}
                              placeholder="Narration"
                              value={l.narration}
                              aria-label={`Source narration row ${i + 1}`}
                              onChange={(e) => setSourceLine(l.key, { narration: e.target.value })}
                            />
                            {errors[`source_lines.${i}.narration`] && (
                              <p className="mt-0.5 text-xs text-red-600">{errors[`source_lines.${i}.narration`]}</p>
                            )}
                          </td>
                          <td>
                            <input
                              className={cx("input py-1.5 text-right tabular", errors[`source_lines.${i}.credit`] && "input-error")}
                              inputMode="decimal"
                              placeholder="0.00"
                              value={l.credit}
                              aria-label={`Source credit row ${i + 1}`}
                              onChange={(e) => setSourceLine(l.key, { credit: e.target.value })}
                            />
                            {errors[`source_lines.${i}.credit`] && (
                              <p className="mt-0.5 text-xs text-red-600">{errors[`source_lines.${i}.credit`]}</p>
                            )}
                          </td>
                          <td>
                            <button
                              type="button"
                              className="btn btn-ghost p-1.5 text-gray-500 hover:text-red-600"
                              disabled={sourceLines.length <= 1}
                              onClick={() => setSourceLines((ls) => (ls.length > 1 ? ls.filter((x) => x.key !== l.key) : ls))}
                              aria-label="Remove source row"
                            >
                              <Trash2 size={15} />
                            </button>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                  <tfoot>
                    <tr className="bg-gray-50 font-semibold">
                      <td colSpan={2} className="text-right">
                        Total Credit
                      </td>
                      <td className="text-right tabular">{formatNumber(srcCredit, me.preferences)}</td>
                      <td />
                    </tr>
                  </tfoot>
                </table>
              </div>
              <div className="mt-2.5 flex justify-start">
                <button
                  type="button"
                  className="btn btn-secondary py-1 text-xs"
                  onClick={() =>
                    setSourceLines((ls) => [
                      ...ls,
                      newSourceRow(),
                    ])
                  }
                >
                  <Plus size={14} /> Add Row
                </button>
              </div>
            </section>

            {/* Destination Journal Entry (Debit only, Auto generated) */}
            <section className="flex flex-col rounded-lg border border-gray-200 bg-gray-50/70 p-3.5">
              <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h3 className="text-sm font-semibold text-gray-900">Destination Journal Entry</h3>
                  <p className="text-xs text-gray-500">{toOffice?.name ?? tInter("selectToOffice")}</p>
                </div>
                <span className="rounded-full bg-emerald-100 px-2.5 py-0.5 text-[11px] font-semibold text-emerald-800">
                  Debit only · Auto generated
                </span>
              </div>

              <div className="overflow-x-auto rounded-md border border-gray-200 bg-white">
                <table className="table-base">
                  <thead>
                    <tr>
                      <th className="min-w-40">Account Head</th>
                      <th className="min-w-28">Narration *</th>
                      <th className="w-28 text-right">Debit ({currency})</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-gray-100">
                    {sourceLines.map((l, i) => {
                      const effectiveDestId = resolveDestAccountId(l.account_id);
                      const destAcc = effectiveDestId ? accountById.get(effectiveDestId) : undefined;
                      const mirroredDebit = num(l.credit);
                      return (
                        <tr key={`dest-${l.key}`} className="align-top">
                          <td className="text-sm text-gray-800">
                            <div className="flex min-h-[34px] items-center">
                              {destAcc ? (
                                <span className="font-medium text-gray-900">
                                  {destAcc.title} <span className="text-gray-500">({destAcc.code})</span>
                                </span>
                              ) : (
                                <span className="text-gray-400">Select source account</span>
                              )}
                            </div>
                            {errors[`destination_lines.${i}.account_id`] && (
                              <p className="mt-0.5 text-xs text-red-600">{errors[`destination_lines.${i}.account_id`]}</p>
                            )}
                          </td>
                          <td className="text-sm text-gray-700">
                            <input
                              className={cx("input py-1.5", errors[`destination_lines.${i}.narration`] && "input-error")}
                              maxLength={500}
                              placeholder="Narration"
                              value={l.destination_narration}
                              aria-label={`Destination narration row ${i + 1}`}
                              onChange={(e) => setSourceLine(l.key, { destination_narration: e.target.value })}
                            />
                            {errors[`destination_lines.${i}.narration`] && (
                              <p className="mt-0.5 text-xs text-red-600">{errors[`destination_lines.${i}.narration`]}</p>
                            )}
                          </td>
                          <td className="text-right tabular font-medium text-gray-900">
                            <div className="flex min-h-[34px] items-center justify-end">
                              {formatNumber(mirroredDebit, me.preferences)}
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                  <tfoot>
                    <tr className="bg-gray-50 font-semibold">
                      <td colSpan={2} className="text-right">
                        Total Debit
                      </td>
                      <td className="text-right tabular">{formatNumber(dstDebit, me.preferences)}</td>
                    </tr>
                  </tfoot>
                </table>
              </div>
            </section>
          </div>

          <button type="submit" className="hidden" />
                </form>
      )}
              </Drawer>
              );
}
