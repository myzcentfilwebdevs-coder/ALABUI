"use client";

import { useCallback, useEffect, useMemo, useState, type FormEvent } from "react";
import {
  autoGenerateSOAs,
  fetchAutoGenerateSOAPreview,
  type AutoSOAPreviewResponse,
  type AutoSOAPreviewRow,
  type SOAFeeItem,
} from "@/lib/api";
import {
  CheckIcon,
  CloseIcon,
  MailIcon,
  ReceiptIcon,
  RefreshIcon,
  SearchIcon,
} from "@/components/icons";
import CustomDatePicker from "@/components/ui/CustomDatePicker";
import CustomMonthPicker from "@/components/ui/CustomMonthPicker";
import CustomSelect from "@/components/ui/CustomSelect";

interface AutoGenerateSOAModalProps {
  open: boolean;
  onClose: () => void;
  onGenerated: (message: string) => void;
}

interface PlayerPlanOverride {
  mode: "scholar" | "bundle" | "per_session";
  feeId: number | null;
  changed: boolean;
}

function formatPeso(amount: number): string {
  return new Intl.NumberFormat("en-PH", {
    style: "currency",
    currency: "PHP",
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(Number(amount) || 0);
}

function getCurrentMonthISO(): string {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, "0");
  return `${y}-${m}`;
}

export default function AutoGenerateSOAModal({
  open,
  onClose,
  onGenerated,
}: AutoGenerateSOAModalProps) {
  const [month, setMonth] = useState<string>("");
  const [billingPeriod, setBillingPeriod] = useState<string>("");
  const [dueDate, setDueDate] = useState<string>("");
  const [notes, setNotes] = useState<string>("");
  const [perSessionFeeId, setPerSessionFeeId] = useState<string>("");
  const [customPerSessionRate, setCustomPerSessionRate] = useState<string>("");
  const [ageFilter, setAgeFilter] = useState<string>("all");
  const [playerTypeFilter, setPlayerTypeFilter] = useState<"all" | "regular" | "guest" | "scholar">("all");
  const [search, setSearch] = useState<string>("");
  const [skipZeroNonScholar, setSkipZeroNonScholar] = useState<boolean>(false);
  const [savePlanChanges, setSavePlanChanges] = useState<boolean>(true);
  const [chargeExcessOverBundle, setChargeExcessOverBundle] = useState<boolean>(true);

  const [preview, setPreview] = useState<AutoSOAPreviewResponse | null>(null);
  const [loading, setLoading] = useState<boolean>(false);
  const [generating, setGenerating] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);

  const [selectedIds, setSelectedIds] = useState<Set<number>>(new Set());
  const [overrides, setOverrides] = useState<Record<number, PlayerPlanOverride>>({});

  const loadPreview = useCallback(
    async (targetMonth: string, targetPsFeeId?: string, targetRate?: string) => {
      setLoading(true);
      setError(null);
      const feeIdNum = Number(targetPsFeeId || "");
      const rateNum = Number(targetRate || "");
      const res = await fetchAutoGenerateSOAPreview({
        month: targetMonth,
        ...(feeIdNum > 0 ? { per_session_fee_id: feeIdNum } : {}),
        ...(rateNum > 0 ? { per_session_rate: rateNum } : {}),
      });
      setLoading(false);

      if (!res.ok || !res.data) {
        setError(res.message || "Failed to load auto-generate SOA preview.");
        return;
      }

      const data = res.data;
      setPreview(data);
      setBillingPeriod(data.billing_period);
      setDueDate(data.default_due_date);
      if (!targetPsFeeId && data.default_per_session_fee?.fee_id) {
        setPerSessionFeeId(String(data.default_per_session_fee.fee_id));
      }
      if (!targetRate && data.default_per_session_rate > 0) {
        setCustomPerSessionRate(String(data.default_per_session_rate));
      }

      const initialSelected = new Set<number>();
      const initialOverrides: Record<number, PlayerPlanOverride> = {};
      for (const r of data.rows) {
        initialOverrides[r.player_id] = {
          mode: r.mode,
          feeId: r.fee_id,
          changed: false,
        };
        if (!r.already_has_soa) {
          initialSelected.add(r.player_id);
        }
      }
      setSelectedIds(initialSelected);
      setOverrides(initialOverrides);
    },
    []
  );

  useEffect(() => {
    if (!open) return;
    const t = setTimeout(() => {
      const m = getCurrentMonthISO();
      setMonth(m);
      setNotes("");
      setAgeFilter("all");
      setPlayerTypeFilter("all");
      setSearch("");
      setPerSessionFeeId("");
      setCustomPerSessionRate("");
      void loadPreview(m);
    }, 0);
    return () => clearTimeout(t);
  }, [open, loadPreview]);

  const bundles: SOAFeeItem[] = useMemo(() => preview?.available_bundles ?? [], [preview]);
  const perSessionFees: SOAFeeItem[] = useMemo(
    () => preview?.available_per_session_fees ?? [],
    [preview]
  );

  const effectivePerSessionRate = useMemo(() => {
    const customNum = Number(customPerSessionRate);
    if (!Number.isNaN(customNum) && customNum > 0) return customNum;
    const picked = perSessionFees.find((f) => String(f.fee_id) === perSessionFeeId);
    if (picked) return picked.fee;
    return preview?.default_per_session_rate ?? 0;
  }, [customPerSessionRate, perSessionFees, perSessionFeeId, preview?.default_per_session_rate]);

  const computeRowDisplay = useCallback(
    (row: AutoSOAPreviewRow) => {
      const ov = overrides[row.player_id];
      const mode = ov?.mode ?? row.mode;
      const feeId = ov ? ov.feeId : row.fee_id;

      if (mode === "scholar") {
        return {
          mode,
          feeId: null,
          amount: 0,
          baseAmount: 0,
          bundleSessions: null as number | null,
          excessSessions: 0,
          excessFee: 0,
          excessItem: null as { add: string; fee: number } | null,
          label: "Full Scholar (Waived)",
        };
      }
      if (mode === "bundle") {
        const b = bundles.find((x) => x.fee_id === feeId);
        if (b) {
          const bundleSessions = b.sessions && b.sessions > 0 ? b.sessions : null;
          const excessSessions =
            bundleSessions && row.attended_sessions > bundleSessions
              ? row.attended_sessions - bundleSessions
              : 0;
          const excessFee =
            chargeExcessOverBundle && excessSessions > 0 && effectivePerSessionRate > 0
              ? Math.round(excessSessions * effectivePerSessionRate * 100) / 100
              : 0;
          const totalAmount = Math.round((b.fee + excessFee) * 100) / 100;
          const excessItem =
            excessFee > 0
              ? {
                  add: `Excess Training Sessions (${excessSessions} extra × ${formatPeso(effectivePerSessionRate)})`,
                  fee: excessFee,
                }
              : null;

          return {
            mode,
            feeId: b.fee_id,
            amount: totalAmount,
            baseAmount: b.fee,
            bundleSessions,
            excessSessions,
            excessFee,
            excessItem,
            label: bundleSessions
              ? excessFee > 0
                ? `${b.name} (${bundleSessions} sess) + ${excessSessions} excess × ${formatPeso(effectivePerSessionRate)}`
                : `${b.name} (Fixed • ${bundleSessions} sess)`
              : `${b.name} (Fixed Bundle)`,
          };
        }
      }
      const explicitPS = feeId ? perSessionFees.find((x) => x.fee_id === feeId) : undefined;
      const usedRate = explicitPS ? explicitPS.fee : effectivePerSessionRate;
      const amt = Math.round(row.attended_sessions * usedRate * 100) / 100;
      return {
        mode: "per_session" as const,
        feeId: explicitPS ? explicitPS.fee_id : Number(perSessionFeeId) || null,
        amount: amt,
        baseAmount: amt,
        bundleSessions: null as number | null,
        excessSessions: 0,
        excessFee: 0,
        excessItem: null as { add: string; fee: number } | null,
        label: explicitPS
          ? `${explicitPS.name}: ${row.attended_sessions} × ${formatPeso(usedRate)}`
          : `${row.attended_sessions} × ${formatPeso(usedRate)}`,
      };
    },
    [overrides, bundles, perSessionFees, effectivePerSessionRate, perSessionFeeId, chargeExcessOverBundle]
  );

  const ageOptions = useMemo(() => {
    const set = new Set<string>();
    for (const r of preview?.rows ?? []) {
      if (r.age_category) set.add(r.age_category);
    }
    return ["all", ...Array.from(set).sort()];
  }, [preview?.rows]);

  const visibleRows = useMemo(() => {
    const q = search.trim().toLowerCase();
    return (preview?.rows ?? []).filter((r) => {
      if (ageFilter !== "all" && r.age_category !== ageFilter) return false;
      if (playerTypeFilter === "scholar" && !r.is_scholar) return false;
      if (playerTypeFilter === "guest" && (!r.is_guest || r.is_scholar)) return false;
      if (playerTypeFilter === "regular" && (r.is_scholar || r.is_guest)) return false;
      if (skipZeroNonScholar) {
        const calc = computeRowDisplay(r);
        if (calc.mode !== "scholar" && calc.amount <= 0) return false;
      }
      if (!q) return true;
      return (
        r.player_name.toLowerCase().includes(q) ||
        r.parent_name.toLowerCase().includes(q) ||
        r.age_category.toLowerCase().includes(q) ||
        r.player_type.toLowerCase().includes(q)
      );
    });
  }, [preview?.rows, ageFilter, playerTypeFilter, search, skipZeroNonScholar, computeRowDisplay]);

  const selectedSummary = useMemo(() => {
    let count = 0;
    let total = 0;
    let bundlesCnt = 0;
    let perSessCnt = 0;
    let scholarCnt = 0;
    for (const r of preview?.rows ?? []) {
      if (r.already_has_soa || !selectedIds.has(r.player_id)) continue;
      const calc = computeRowDisplay(r);
      if (skipZeroNonScholar && calc.mode !== "scholar" && calc.amount <= 0) continue;
      count += 1;
      total += calc.amount;
      if (calc.mode === "scholar") scholarCnt += 1;
      else if (calc.mode === "bundle") bundlesCnt += 1;
      else perSessCnt += 1;
    }
    return { count, total, bundlesCnt, perSessCnt, scholarCnt };
  }, [preview?.rows, selectedIds, computeRowDisplay, skipZeroNonScholar]);

  function toggleRow(playerId: number) {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(playerId)) next.delete(playerId);
      else next.add(playerId);
      return next;
    });
  }

  function selectAllVisible(select: boolean) {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      for (const r of visibleRows) {
        if (r.already_has_soa) continue;
        if (select) next.add(r.player_id);
        else next.delete(r.player_id);
      }
      return next;
    });
  }

  function handlePlanSelect(playerId: number, value: string) {
    if (value === "scholar") {
      setOverrides((prev) => ({
        ...prev,
        [playerId]: { mode: "scholar", feeId: null, changed: true },
      }));
      return;
    }
    if (value === "per_session") {
      setOverrides((prev) => ({
        ...prev,
        [playerId]: {
          mode: "per_session",
          feeId: null,
          changed: true,
        },
      }));
      return;
    }
    if (value.startsWith("persess:")) {
      const fid = Number(value.slice("persess:".length));
      if (fid > 0) {
        setOverrides((prev) => ({
          ...prev,
          [playerId]: { mode: "per_session", feeId: fid, changed: true },
        }));
      }
      return;
    }
    if (value.startsWith("bundle:")) {
      const fid = Number(value.slice("bundle:".length));
      if (fid > 0) {
        setOverrides((prev) => ({
          ...prev,
          [playerId]: { mode: "bundle", feeId: fid, changed: true },
        }));
      }
    }
  }

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    if (!preview) return;

    const chosenPlayers = preview.rows
      .filter((r) => !r.already_has_soa && selectedIds.has(r.player_id))
      .filter((r) => {
        if (!skipZeroNonScholar) return true;
        const calc = computeRowDisplay(r);
        return calc.mode === "scholar" || calc.amount > 0;
      })
      .map((r) => {
        const ov = overrides[r.player_id];
        const calc = computeRowDisplay(r);
        return {
          player_id: r.player_id,
          mode: calc.mode,
          fee_id: calc.feeId,
          save_plan_to_player: Boolean(savePlanChanges && ov?.changed && !r.is_scholar),
          ...(calc.excessItem ? { extra_items: [calc.excessItem] } : {}),
        };
      });

    if (chosenPlayers.length === 0) {
      setError("Select at least one eligible player to generate SOA drafts.");
      return;
    }

    setGenerating(true);
    setError(null);
    const res = await autoGenerateSOAs({
      month,
      billing_period: billingPeriod.trim() || preview.billing_period,
      due_date: dueDate.trim() || preview.default_due_date,
      notes: notes.trim(),
      per_session_fee_id: Number(perSessionFeeId) || 0,
      per_session_rate: effectivePerSessionRate,
      skip_existing: true,
      skip_zero_non_scholar: skipZeroNonScholar,
      send_email: false,
      players: chosenPlayers,
    });
    setGenerating(false);

    if (res.ok) {
      const msg =
        res.data?.message ||
        res.message ||
        `Auto-generated ${chosenPlayers.length} draft SOA(s) (no emails sent yet).`;
      onGenerated(msg);
      onClose();
    } else {
      setError(res.message || "Failed to auto-generate SOAs.");
    }
  }

  if (!open) return null;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4">
      <div
        className="fixed inset-0 bg-slate-950/80 backdrop-blur-xs"
        onClick={() => !generating && onClose()}
      />
      <div className="dash-card relative z-10 flex max-h-[93dvh] w-full max-w-5xl flex-col overflow-hidden rounded-2xl border border-sky-400/35 shadow-2xl">
        {/* Header */}
        <div className="flex items-start justify-between gap-3 border-b border-blue-400/20 px-5 py-4">
          <div className="flex items-center gap-3">
            <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br from-sky-500 to-indigo-600 text-white shadow-[0_0_18px_rgba(56,189,248,0.45)]">
              <ReceiptIcon className="h-5 w-5" />
            </span>
            <div>
              <h3 className="text-base font-extrabold text-white">
                Auto-Generate Monthly SOA (Bundle &amp; Per-Session)
              </h3>
              <p className="text-xs text-blue-200/75">
                Bundle players get their fixed price{" "}
                <span className="font-semibold text-amber-200">
                  (+ excess sessions × Per-Session Rate)
                </span>
                ; non-bundle players compute{" "}
                <span className="font-semibold text-sky-300">
                  Attended (Present + Late) × Per-Session Rate
                </span>
                . Full Scholars are ₱0.00.
              </p>
            </div>
          </div>
          <button
            type="button"
            disabled={generating}
            onClick={onClose}
            className="rounded-lg p-1.5 text-blue-200 hover:bg-white/10"
            aria-label="Close"
          >
            <CloseIcon className="h-4 w-4" />
          </button>
        </div>

        {/* Body */}
        <form onSubmit={handleSubmit} className="flex min-h-0 flex-1 flex-col overflow-hidden">
          <div className="sidebar-scroll flex-1 space-y-4 overflow-y-auto px-5 py-4">
            {/* Period & Rate Settings */}
            <div className="grid gap-3 rounded-xl border border-blue-400/20 bg-[#040f30]/85 p-3.5 sm:grid-cols-2 lg:grid-cols-5">
              <div>
                <label className="mb-1 block text-[11px] font-semibold text-blue-200">
                  Attendance Month
                </label>
                <CustomMonthPicker
                  ariaLabel="Attendance month"
                  size="sm"
                  value={month}
                  onChange={(nextM) => {
                    setMonth(nextM);
                    if (nextM) void loadPreview(nextM, perSessionFeeId, customPerSessionRate);
                  }}
                />
              </div>

              <div>
                <label className="mb-1 block text-[11px] font-semibold text-blue-200">
                  Billing Period Label
                </label>
                <input
                  type="text"
                  required
                  value={billingPeriod}
                  onChange={(e) => setBillingPeriod(e.target.value)}
                  placeholder="December 2026"
                  className="w-full rounded-xl border border-blue-400/25 bg-[#06184a] px-3 py-2 text-xs text-white focus:border-sky-400 focus:outline-none"
                />
              </div>

              <div>
                <label className="mb-1 block text-[11px] font-semibold text-blue-200">
                  Due Date
                </label>
                <CustomDatePicker
                  ariaLabel="Auto-generate SOA due date"
                  size="sm"
                  value={dueDate}
                  onChange={(v) => setDueDate(v || dueDate)}
                />
              </div>

              <div>
                <label className="mb-1 block text-[11px] font-semibold text-blue-200">
                  Per-Session Rate (₱)
                </label>
                <input
                  type="number"
                  min={0}
                  step="0.01"
                  value={customPerSessionRate}
                  onChange={(e) => setCustomPerSessionRate(e.target.value)}
                  placeholder="e.g. 500"
                  className="w-full rounded-xl border border-blue-400/25 bg-[#06184a] px-3 py-2 text-right text-xs font-bold text-white focus:border-sky-400 focus:outline-none"
                />
                {perSessionFees.length > 0 && (
                  <p className="mt-0.5 truncate text-[10px] text-sky-300/85">
                    From Club Fee: {perSessionFees[0].name}
                  </p>
                )}
              </div>

              <div>
                <label className="mb-1 block text-[11px] font-semibold text-blue-200">
                  Notes (Optional)
                </label>
                <input
                  type="text"
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                  placeholder="Optional remarks..."
                  className="w-full rounded-xl border border-blue-400/25 bg-[#06184a] px-3 py-2 text-xs text-white focus:border-sky-400 focus:outline-none"
                />
              </div>
            </div>

            {effectivePerSessionRate <= 0 && (
              <div className="rounded-xl border border-amber-400/40 bg-amber-500/15 px-3.5 py-2.5 text-xs text-amber-100">
                <strong>Tip:</strong> Set a <strong>Per-Session Rate (₱)</strong> above (or add a{" "}
                <strong>Per-Session</strong> fee in <strong>Club Fees</strong>) so non-bundle
                players and <strong>excess sessions above a bundle</strong> auto-compute{" "}
                <code className="font-mono">sessions × rate</code>.
              </div>
            )}

            {/* Filters + Summary Strip */}
            <div className="flex flex-wrap items-center justify-between gap-2.5">
              <div className="flex flex-wrap items-center gap-2">
                <div className="relative">
                  <SearchIcon className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-blue-300/70" />
                  <input
                    type="search"
                    value={search}
                    onChange={(e) => setSearch(e.target.value)}
                    placeholder="Search player or parent..."
                    className="w-52 rounded-xl border border-blue-400/25 bg-[#05133a] py-1.5 pl-8 pr-3 text-xs text-white placeholder:text-blue-200/50 focus:border-sky-400 focus:outline-none"
                  />
                </div>
                <CustomSelect
                  ariaLabel="Filter by age category"
                  size="sm"
                  value={ageFilter}
                  onChange={setAgeFilter}
                  className="min-w-[120px]"
                  options={ageOptions.map((a) => ({
                    value: a,
                    label: a === "all" ? "All Ages" : a,
                  }))}
                />
                <CustomSelect
                  ariaLabel="Filter by player type"
                  size="sm"
                  value={playerTypeFilter}
                  onChange={(v) =>
                    setPlayerTypeFilter(v as "all" | "regular" | "guest" | "scholar")
                  }
                  className="min-w-[130px]"
                  options={[
                    { value: "all", label: "All Types" },
                    { value: "regular", label: "Regular" },
                    { value: "guest", label: "Guest" },
                    { value: "scholar", label: "★ Scholar" },
                  ]}
                />
                <button
                  type="button"
                  onClick={() => void loadPreview(month, perSessionFeeId, customPerSessionRate)}
                  disabled={loading}
                  className="inline-flex items-center gap-1 rounded-xl border border-blue-400/30 bg-blue-500/15 px-3 py-1.5 text-xs font-bold text-blue-100 hover:bg-blue-500/25"
                >
                  <RefreshIcon className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`} />
                  Recalculate
                </button>
              </div>

              <div className="flex flex-wrap items-center gap-2.5 text-[11px]">
                <label className="inline-flex cursor-pointer items-center gap-1.5 text-amber-100">
                  <input
                    type="checkbox"
                    checked={chargeExcessOverBundle}
                    onChange={(e) => setChargeExcessOverBundle(e.target.checked)}
                    className="h-3.5 w-3.5 accent-amber-400"
                  />
                  Charge excess over bundle
                </label>
                <label className="inline-flex cursor-pointer items-center gap-1.5 text-blue-100">
                  <input
                    type="checkbox"
                    checked={skipZeroNonScholar}
                    onChange={(e) => setSkipZeroNonScholar(e.target.checked)}
                    className="h-3.5 w-3.5 accent-sky-400"
                  />
                  Hide ₱0 non-scholars
                </label>
                <label className="inline-flex cursor-pointer items-center gap-1.5 text-blue-100">
                  <input
                    type="checkbox"
                    checked={savePlanChanges}
                    onChange={(e) => setSavePlanChanges(e.target.checked)}
                    className="h-3.5 w-3.5 accent-emerald-400"
                  />
                  Save bundle changes to player
                </label>
                <button
                  type="button"
                  onClick={() => selectAllVisible(true)}
                  className="rounded-lg border border-sky-400/35 bg-sky-500/15 px-2.5 py-1 font-bold text-sky-200 hover:bg-sky-500/30"
                >
                  Select All
                </button>
                <button
                  type="button"
                  onClick={() => selectAllVisible(false)}
                  className="rounded-lg border border-blue-400/25 px-2.5 py-1 font-semibold text-blue-200 hover:bg-white/5"
                >
                  Clear
                </button>
              </div>
            </div>

            {error && (
              <div className="rounded-xl border border-rose-400/40 bg-rose-500/15 px-3.5 py-2.5 text-xs font-semibold text-rose-200">
                {error}
              </div>
            )}

            {/* Preview Table */}
            <div className="overflow-hidden rounded-xl border border-blue-400/20 bg-[#040f30]/75">
              {loading ? (
                <div className="py-12 text-center text-xs text-blue-200/75">
                  Computing monthly attendance &amp; player plans...
                </div>
              ) : visibleRows.length === 0 ? (
                <div className="py-10 text-center text-xs text-blue-200/70">
                  No players match your filter.
                </div>
              ) : (
                <div className="sidebar-scroll max-h-[340px] overflow-auto">
                  <table className="w-full text-left text-xs">
                    <thead className="sticky top-0 z-10 border-b border-blue-400/20 bg-[#061642] text-[10.5px] font-bold uppercase tracking-wider text-blue-200/80">
                      <tr>
                        <th className="py-2.5 pl-3 pr-2 w-9">Pick</th>
                        <th className="px-2 py-2.5">Player</th>
                        <th className="px-2 py-2.5 text-center">Attended</th>
                        <th className="px-2 py-2.5">Billing Plan (Override)</th>
                        <th className="px-2 py-2.5 text-right">Computed Total</th>
                        <th className="py-2.5 pl-2 pr-3 text-right">Status</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-blue-400/10">
                      {visibleRows.map((row) => {
                        const calc = computeRowDisplay(row);
                        const isChecked = !row.already_has_soa && selectedIds.has(row.player_id);
                        const matchedPS =
                          calc.mode === "per_session" && calc.feeId
                            ? perSessionFees.find((f) => f.fee_id === calc.feeId)
                            : undefined;
                        const selectVal =
                          calc.mode === "scholar"
                            ? "scholar"
                            : calc.mode === "bundle" && calc.feeId
                            ? `bundle:${calc.feeId}`
                            : matchedPS
                            ? `persess:${matchedPS.fee_id}`
                            : "per_session";

                        return (
                          <tr
                            key={row.player_id}
                            className={`transition ${
                              row.already_has_soa
                                ? "opacity-55"
                                : isChecked
                                ? "bg-sky-500/[0.08]"
                                : "hover:bg-white/[0.03]"
                            }`}
                          >
                            <td className="py-2.5 pl-3 pr-2">
                              <input
                                type="checkbox"
                                disabled={row.already_has_soa}
                                checked={isChecked}
                                onChange={() => toggleRow(row.player_id)}
                                className="h-4 w-4 accent-sky-400"
                              />
                            </td>
                            <td className="px-2 py-2.5">
                              <div className="flex flex-wrap items-center gap-1.5">
                                <span className="font-bold text-white">{row.player_name}</span>
                                {row.age_category && (
                                  <span className="rounded-md bg-blue-500/20 px-1.5 py-0.5 text-[10px] font-semibold text-sky-200">
                                    {row.age_category}
                                  </span>
                                )}
                                {row.is_scholar && (
                                  <span className="rounded-full border border-amber-400/50 bg-amber-500/20 px-1.5 py-0.5 text-[9.5px] font-bold text-amber-200">
                                    ★ Scholar
                                  </span>
                                )}
                                {!row.is_scholar && row.is_guest && (
                                  <span className="rounded-full border border-fuchsia-400/50 bg-fuchsia-500/20 px-1.5 py-0.5 text-[9.5px] font-bold text-fuchsia-200">
                                    Guest
                                  </span>
                                )}
                              </div>
                              <p className="text-[10.5px] text-blue-200/65">
                                {row.parent_name
                                  ? `Parent: ${row.parent_name}${row.parent_email ? "" : " (no email)"}`
                                  : "No linked parent"}
                              </p>
                            </td>
                            <td className="px-2 py-2.5 text-center whitespace-nowrap">
                              <span className="inline-flex rounded-lg border border-blue-400/25 bg-[#06184a] px-2 py-0.5 font-bold text-white">
                                {row.attended_sessions}
                              </span>
                              {row.attended_sessions > 0 && (
                                <p className="mt-0.5 text-[10px] text-blue-200/65">
                                  {row.present_count}P / {row.late_count}L
                                </p>
                              )}
                              {calc.mode === "bundle" && calc.excessSessions > 0 && (
                                <span
                                  className={`mt-1 inline-flex rounded-full border px-1.5 py-0.5 text-[9.5px] font-bold ${
                                    calc.excessFee > 0
                                      ? "border-amber-400/50 bg-amber-500/20 text-amber-200"
                                      : "border-amber-400/35 bg-amber-500/10 text-amber-200/90"
                                  }`}
                                >
                                  +{calc.excessSessions} excess
                                </span>
                              )}
                            </td>
                            <td className="px-2 py-2.5">
                              <CustomSelect
                                ariaLabel={`Billing plan for ${row.player_name}`}
                                size="xs"
                                disabled={row.already_has_soa}
                                value={selectVal}
                                onChange={(val) => handlePlanSelect(row.player_id, val)}
                                menuMinWidth={240}
                                className="w-full max-w-[235px]"
                                options={[
                                  ...(row.is_scholar
                                    ? [
                                        {
                                          value: "scholar",
                                          label: "★ Full Scholar (₱0.00 Waived)",
                                        },
                                      ]
                                    : []),
                                  {
                                    value: "per_session",
                                    label: `Default Per Session (${row.attended_sessions} × ${formatPeso(effectivePerSessionRate)})`,
                                  },
                                  ...perSessionFees.map((ps) => ({
                                    value: `persess:${ps.fee_id}`,
                                    label: `Per Session: ${ps.name}`,
                                    sublabel: `${row.attended_sessions} × ${formatPeso(ps.fee)}`,
                                  })),
                                  ...bundles.map((b) => ({
                                    value: `bundle:${b.fee_id}`,
                                    label: `Bundle: ${b.name}`,
                                    sublabel: `${b.sessions ? `${b.sessions} sess • ` : ""}Fixed ${formatPeso(b.fee)}`,
                                  })),
                                ]}
                              />
                            </td>
                            <td className="px-2 py-2.5 text-right whitespace-nowrap">
                              <p
                                className={`font-extrabold ${
                                  calc.mode === "scholar"
                                    ? "text-amber-300"
                                    : calc.mode === "bundle"
                                    ? "text-emerald-300"
                                    : "text-white"
                                }`}
                              >
                                {formatPeso(calc.amount)}
                              </p>
                              <p className="text-[10px] text-blue-200/65">{calc.label}</p>
                              {calc.mode === "bundle" && calc.excessSessions > 0 && (
                                <p
                                  className={`mt-0.5 text-[10px] font-semibold ${
                                    calc.excessFee > 0
                                      ? "text-amber-300"
                                      : chargeExcessOverBundle
                                      ? "text-rose-300"
                                      : "text-blue-200/60"
                                  }`}
                                >
                                  {calc.excessFee > 0
                                    ? `Includes +${formatPeso(calc.excessFee)} excess`
                                    : chargeExcessOverBundle
                                    ? `Set Per-Session Rate to bill +${calc.excessSessions} excess`
                                    : `+${calc.excessSessions} over bundle (waived)`}
                                </p>
                              )}
                            </td>
                            <td className="py-2.5 pl-2 pr-3 text-right whitespace-nowrap">
                              {row.already_has_soa ? (
                                <span className="inline-flex items-center gap-1 rounded-full border border-emerald-400/40 bg-emerald-500/15 px-2 py-0.5 text-[10px] font-bold text-emerald-200">
                                  <CheckIcon className="h-3 w-3" />
                                  Billed
                                </span>
                              ) : (
                                <span className="inline-flex rounded-full border border-sky-400/35 bg-sky-500/15 px-2 py-0.5 text-[10px] font-bold text-sky-200">
                                  Draft Ready
                                </span>
                              )}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}
            </div>

            {/* Draft-only notice */}
            <div className="flex items-start gap-2.5 rounded-xl border border-sky-400/35 bg-sky-500/10 px-3.5 py-2.5 text-xs text-sky-100">
              <MailIcon className="mt-0.5 h-4 w-4 shrink-0 text-sky-300" />
              <p>
                <strong>No emails will be sent yet.</strong> Generated SOAs are saved as{" "}
                <strong>Not Emailed</strong> drafts so you can review or edit them first, then click{" "}
                <strong>Send SOA Emails</strong> when you&apos;re ready.
              </p>
            </div>
          </div>

          {/* Footer */}
          <div className="flex flex-wrap items-center justify-between gap-3 border-t border-blue-400/20 bg-[#040f30]/90 px-5 py-3.5">
            <div className="text-xs text-blue-100">
              Selected:{" "}
              <strong className="text-white">{selectedSummary.count} player(s)</strong>{" "}
              <span className="text-blue-200/75">
                ({selectedSummary.bundlesCnt} bundle • {selectedSummary.perSessCnt} per-session •{" "}
                {selectedSummary.scholarCnt} scholar)
              </span>
              {" • "}
              Total:{" "}
              <strong className="text-emerald-300">{formatPeso(selectedSummary.total)}</strong>
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                disabled={generating}
                onClick={onClose}
                className="rounded-xl border border-blue-400/25 px-4 py-2 text-xs font-semibold text-blue-200 hover:bg-white/5"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={generating || loading || selectedSummary.count === 0}
                className="rounded-xl bg-gradient-to-r from-sky-500 to-blue-600 px-5 py-2 text-xs font-bold text-white shadow-[0_0_18px_rgba(56,189,248,0.45)] transition hover:from-sky-400 hover:to-blue-500 disabled:opacity-50"
              >
                {generating
                  ? "Generating Drafts..."
                  : `Generate ${selectedSummary.count} Draft SOA(s)`}
              </button>
            </div>
          </div>
        </form>
      </div>
    </div>
  );
}
