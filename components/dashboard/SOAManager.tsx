"use client";

import { useCallback, useEffect, useMemo, useState, type FormEvent } from "react";
import Image from "next/image";
import stadiumBg from "@/app/logo/backgoundimage.png";
import {
  createSOA,
  deleteSOA,
  fetchAllPlayersRoster,
  fetchSOAPreview,
  fetchSOAs,
  fetchSOASettings,
  generateMonthlySOAs,
  getLocalTodayISO,
  submitSOAPayment,
  updateSOASettings,
  verifySOAPayment,
  type LinkedPlayer,
  type PlayerSOAPreview,
  type SOAListResponse,
  type SOAPreviewResponse,
  type SOARecord,
  type SOASettings,
  type TrainingBillingMode,
} from "@/lib/api";
import {
  CalendarIcon,
  CheckIcon,
  CloseIcon,
  EyeIcon,
  PlusIcon,
  ReceiptIcon,
  RefreshIcon,
  SearchIcon,
  SettingsIcon,
  TrashIcon,
} from "@/components/icons";
import CustomSelect from "@/components/ui/CustomSelect";
import CustomDatePicker from "@/components/ui/CustomDatePicker";
import ConfirmModal from "./ConfirmModal";

interface SOAManagerProps {
  roleId: number;
  isAdmin: boolean;
  canManage: boolean;
  canDelete: boolean;
  canPay: boolean;
  canVerify: boolean;
  onDataChanged?: () => void;
}

interface DraftSOAItem {
  key: string;
  fee_type_id: number;
  fee_type: string;
  tournament_id?: number | null;
  description: string;
  amount: string;
  is_waived?: boolean;
  waived_amount?: number;
}

const FEE_TYPES = [
  { id: 52, label: "Monthly Training Fee" },
  { id: 53, label: "Registration Fee" },
  { id: 54, label: "Tournament Fee" },
  { id: 55, label: "Jersey / Kit Fee" },
] as const;

const PAYMENT_METHODS = ["GCash", "Maya", "Bank Transfer", "Cash"] as const;

function formatPeso(amount: number): string {
  return new Intl.NumberFormat("en-PH", {
    style: "currency",
    currency: "PHP",
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(Number(amount) || 0);
}

function formatDateLabel(iso: string): string {
  if (!iso) return "-";
  const parts = iso.slice(0, 10).split("-").map(Number);
  if (parts.length !== 3 || parts.some(Number.isNaN)) return iso;
  return new Date(parts[0], parts[1] - 1, parts[2]).toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
  });
}

function formatDateTime(raw: string): string {
  if (!raw) return "-";
  const d = new Date(raw);
  if (Number.isNaN(d.getTime())) return raw;
  return d.toLocaleString("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

function statusPillClass(status: string): string {
  const s = status.toLowerCase();
  if (s === "paid") return "border-emerald-400/50 bg-emerald-500/20 text-emerald-300";
  if (s === "partial") return "border-sky-400/50 bg-sky-500/20 text-sky-200";
  if (s === "overdue") return "border-rose-400/50 bg-rose-500/20 text-rose-200";
  return "border-amber-400/50 bg-amber-500/20 text-amber-200";
}

export default function SOAManager({
  roleId,
  isAdmin,
  canManage,
  canDelete,
  canPay,
  canVerify,
  onDataChanged,
}: SOAManagerProps) {
  const isParent = roleId === 7;
  const currentMonth = getLocalTodayISO().slice(0, 7);

  const [soaData, setSoaData] = useState<SOAListResponse | null>(null);
  const [settings, setSettings] = useState<SOASettings | null>(null);
  const [players, setPlayers] = useState<LinkedPlayer[]>([]);
  const [loading, setLoading] = useState<boolean>(true);
  const [error, setError] = useState<string | null>(null);
  const [toast, setToast] = useState<{ type: "success" | "error"; message: string } | null>(null);

  // Filters
  const [search, setSearch] = useState<string>("");
  const [statusFilter, setStatusFilter] = useState<string>("all");
  const [typeFilter, setTypeFilter] = useState<"all" | "scholar" | "regular">("all");

  // Modals
  const [settingsOpen, setSettingsOpen] = useState<boolean>(false);
  const [savingSettings, setSavingSettings] = useState<boolean>(false);
  const [draftMode, setDraftMode] = useState<TrainingBillingMode>("fixed_monthly");
  const [draftMonthlyFee, setDraftMonthlyFee] = useState<string>("1500");
  const [draftPerSessionFee, setDraftPerSessionFee] = useState<string>("250");
  const [draftRegFee, setDraftRegFee] = useState<string>("500");
  const [draftJerseyFee, setDraftJerseyFee] = useState<string>("800");
  const [draftDueDay, setDraftDueDay] = useState<string>("15");
  const [draftScholarExempt, setDraftScholarExempt] = useState<boolean>(true);
  const [draftAutoPullTournaments, setDraftAutoPullTournaments] = useState<boolean>(true);
  const [draftRequireConsent, setDraftRequireConsent] = useState<boolean>(false);

  // Create single SOA modal
  const [createOpen, setCreateOpen] = useState<boolean>(false);
  const [createPlayerId, setCreatePlayerId] = useState<string>("");
  const [createMonth, setCreateMonth] = useState<string>(currentMonth);
  const [createPeriod, setCreatePeriod] = useState<string>("");
  const [createDueDate, setCreateDueDate] = useState<string>(getLocalTodayISO());
  const [createNotes, setCreateNotes] = useState<string>("");
  const [createItems, setCreateItems] = useState<DraftSOAItem[]>([]);
  const [singlePreview, setSinglePreview] = useState<PlayerSOAPreview | null>(null);
  const [previewLoading, setPreviewLoading] = useState<boolean>(false);
  const [creating, setCreating] = useState<boolean>(false);

  // Bulk generate modal
  const [bulkOpen, setBulkOpen] = useState<boolean>(false);
  const [bulkMonth, setBulkMonth] = useState<string>(currentMonth);
  const [bulkDueDate, setBulkDueDate] = useState<string>("");
  const [bulkSkipZero, setBulkSkipZero] = useState<boolean>(false);
  const [bulkPreview, setBulkPreview] = useState<SOAPreviewResponse | null>(null);
  const [bulkLoading, setBulkLoading] = useState<boolean>(false);
  const [generatingBulk, setGeneratingBulk] = useState<boolean>(false);

  // Detail & Payment modal
  const [selectedSOA, setSelectedSOA] = useState<SOARecord | null>(null);
  const [payAmount, setPayAmount] = useState<string>("");
  const [payMethod, setPayMethod] = useState<string>("GCash");
  const [payRef, setPayRef] = useState<string>("");
  const [paySubmitting, setPaySubmitting] = useState<boolean>(false);
  const [verifyingId, setVerifyingId] = useState<number | null>(null);

  // Delete confirm
  const [deletingSOA, setDeletingSOA] = useState<SOARecord | null>(null);
  const [deletingBusy, setDeletingBusy] = useState<boolean>(false);

  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(null), 4000);
    return () => clearTimeout(t);
  }, [toast]);

  const loadAll = useCallback(async (): Promise<SOAListResponse | null> => {
    setLoading(true);
    setError(null);
    const [soasRes, settingsRes, playersRes] = await Promise.all([
      fetchSOAs(),
      fetchSOASettings(),
      isAdmin || canManage ? fetchAllPlayersRoster() : Promise.resolve(null),
    ]);
    setLoading(false);

    let latestSoas: SOAListResponse | null = null;
    if (soasRes.ok && soasRes.data) {
      latestSoas = soasRes.data;
      setSoaData(soasRes.data);
      setSelectedSOA((prev) =>
        prev ? soasRes.data?.soas.find((s) => s.soa_id === prev.soa_id) ?? null : null
      );
    } else {
      setError(soasRes.message || "Failed to load Statements of Account.");
    }

    if (settingsRes.ok && settingsRes.data) {
      setSettings(settingsRes.data);
    }

    if (playersRes && playersRes.ok) {
      setPlayers(playersRes.data);
    }

    return latestSoas;
  }, [isAdmin, canManage]);

  useEffect(() => {
    const t = setTimeout(() => {
      void loadAll();
    }, 0);
    return () => clearTimeout(t);
  }, [loadAll]);

  function openSettingsModal() {
    const s = settings ?? {
      setting_id: 1,
      training_billing_mode: "fixed_monthly" as TrainingBillingMode,
      monthly_training_fee: 1500,
      per_session_fee: 250,
      default_registration_fee: 500,
      default_jersey_fee: 800,
      default_due_day: 15,
      scholar_exempt_training: true,
      auto_pull_tournaments: true,
      require_parent_consent_for_tournament_fee: false,
    };
    setDraftMode(s.training_billing_mode);
    setDraftMonthlyFee(String(s.monthly_training_fee));
    setDraftPerSessionFee(String(s.per_session_fee));
    setDraftRegFee(String(s.default_registration_fee));
    setDraftJerseyFee(String(s.default_jersey_fee));
    setDraftDueDay(String(s.default_due_day));
    setDraftScholarExempt(s.scholar_exempt_training);
    setDraftAutoPullTournaments(s.auto_pull_tournaments);
    setDraftRequireConsent(s.require_parent_consent_for_tournament_fee);
    setSettingsOpen(true);
  }

  async function handleSaveSettings(e: FormEvent) {
    e.preventDefault();
    setSavingSettings(true);
    const res = await updateSOASettings({
      training_billing_mode: draftMode,
      monthly_training_fee: Math.max(0, Number(draftMonthlyFee) || 0),
      per_session_fee: Math.max(0, Number(draftPerSessionFee) || 0),
      default_registration_fee: Math.max(0, Number(draftRegFee) || 0),
      default_jersey_fee: Math.max(0, Number(draftJerseyFee) || 0),
      default_due_day: Math.min(31, Math.max(1, Number(draftDueDay) || 15)),
      scholar_exempt_training: draftScholarExempt,
      auto_pull_tournaments: draftAutoPullTournaments,
      require_parent_consent_for_tournament_fee: draftRequireConsent,
    });
    setSavingSettings(false);
    if (res.ok && res.data) {
      setSettings(res.data);
      setSettingsOpen(false);
      setToast({ type: "success", message: "Club SOA fee settings saved." });
    } else {
      setToast({ type: "error", message: res.message || "Failed to save SOA settings." });
    }
  }

  const loadSinglePreview = useCallback(async (playerIdNum: number, month: string) => {
    if (!playerIdNum) {
      setSinglePreview(null);
      return;
    }
    setPreviewLoading(true);
    const res = await fetchSOAPreview({ player_id: playerIdNum, month });
    setPreviewLoading(false);

    if (res.ok && res.data?.preview) {
      const prev = res.data.preview;
      setSinglePreview(prev);
      setCreatePeriod(prev.billing_period);
      setCreateDueDate(prev.due_date);
      setCreateNotes(prev.training_waived ? "Full Scholar — Training fee waived." : "");
      setCreateItems(
        prev.items.map((it, idx) => ({
          key: `auto-${idx}-${Date.now()}`,
          fee_type_id: it.fee_type_id,
          fee_type: it.fee_type,
          tournament_id: it.tournament_id ?? null,
          description: it.description,
          amount: String(it.amount),
          is_waived: it.is_waived,
          waived_amount: it.waived_amount,
        }))
      );
    } else {
      setSinglePreview(null);
    }
  }, []);

  function openCreateModal() {
    const firstId = players[0]?.player_user_id ? String(players[0].player_user_id) : "";
    setCreatePlayerId(firstId);
    setCreateMonth(currentMonth);
    setCreateOpen(true);
    if (firstId) {
      void loadSinglePreview(Number(firstId), currentMonth);
    }
  }

  function addPresetItem(feeTypeId: number, label: string, defaultAmount: number) {
    setCreateItems((prev) => [
      ...prev,
      {
        key: `custom-${Date.now()}-${Math.random()}`,
        fee_type_id: feeTypeId,
        fee_type: label,
        tournament_id: null,
        description: label,
        amount: String(defaultAmount),
      },
    ]);
  }

  const createTotal = useMemo(
    () => createItems.reduce((sum, it) => sum + (Number(it.amount) || 0), 0),
    [createItems]
  );

  async function handleCreateSOA(e: FormEvent) {
    e.preventDefault();
    const pid = Number(createPlayerId);
    if (!pid) {
      setToast({ type: "error", message: "Please select a player." });
      return;
    }
    if (!createPeriod.trim() || !createDueDate.trim()) {
      setToast({ type: "error", message: "Billing period and due date are required." });
      return;
    }
    setCreating(true);
    const res = await createSOA({
      player_id: pid,
      billing_period: createPeriod.trim(),
      due_date: createDueDate.trim(),
      notes: createNotes.trim(),
      items: createItems.map((it) => ({
        fee_type_id: it.fee_type_id,
        fee_type: it.fee_type,
        tournament_id: it.tournament_id ?? null,
        description: it.description.trim() || it.fee_type,
        amount: Math.max(0, Number(it.amount) || 0),
      })),
    });
    setCreating(false);

    if (res.ok) {
      setCreateOpen(false);
      setToast({ type: "success", message: "Statement of Account created." });
      await loadAll();
      if (onDataChanged) onDataChanged();
    } else {
      setToast({ type: "error", message: res.message || "Failed to create SOA." });
    }
  }

  const loadBulkPreview = useCallback(async (month: string) => {
    setBulkLoading(true);
    const res = await fetchSOAPreview({ month });
    setBulkLoading(false);
    if (res.ok && res.data) {
      setBulkPreview(res.data);
      setBulkDueDate(res.data.due_date);
    } else {
      setBulkPreview(null);
    }
  }, []);

  function openBulkModal() {
    setBulkMonth(currentMonth);
    setBulkSkipZero(false);
    setBulkOpen(true);
    void loadBulkPreview(currentMonth);
  }

  async function handleBulkGenerate() {
    setGeneratingBulk(true);
    const res = await generateMonthlySOAs({
      month: bulkMonth,
      due_date: bulkDueDate || undefined,
      skip_zero_total: bulkSkipZero,
    });
    setGeneratingBulk(false);

    if (res.ok) {
      const count = res.data?.created_count ?? 0;
      const skipped = res.data?.skipped_existing ?? 0;
      setBulkOpen(false);
      setToast({
        type: "success",
        message:
          count > 0
            ? `Generated ${count} SOA(s)${skipped > 0 ? ` (${skipped} already billed skipped)` : ""}.`
            : `No new SOAs generated (${skipped} player(s) already billed for this month).`,
      });
      await loadAll();
      if (onDataChanged) onDataChanged();
    } else {
      setToast({ type: "error", message: res.message || "Bulk SOA generation failed." });
    }
  }

  function openDetailModal(soa: SOARecord) {
    setSelectedSOA(soa);
    setPayAmount(soa.balance > 0 ? String(soa.balance) : "");
    setPayMethod("GCash");
    setPayRef("");
  }

  async function handleSubmitPayment(e: FormEvent) {
    e.preventDefault();
    if (!selectedSOA) return;
    const amt = Number(payAmount);
    if (!amt || amt <= 0) {
      setToast({ type: "error", message: "Enter a payment amount greater than 0." });
      return;
    }
    setPaySubmitting(true);
    const res = await submitSOAPayment(selectedSOA.soa_id, {
      amount_paid: amt,
      payment_method: payMethod,
      reference_number: payRef.trim(),
    });
    setPaySubmitting(false);

    if (res.ok) {
      setPayRef("");
      setToast({
        type: "success",
        message: isAdmin
          ? `Recorded & verified payment of ${formatPeso(amt)}.`
          : `Submitted payment of ${formatPeso(amt)} for admin verification.`,
      });
      const latest = await loadAll();
      const refreshed = latest?.soas.find((s) => s.soa_id === selectedSOA.soa_id);
      if (refreshed) {
        setPayAmount(refreshed.balance > 0 ? String(refreshed.balance) : "");
      }
      if (onDataChanged) onDataChanged();
    } else {
      setToast({ type: "error", message: res.message || "Payment submission failed." });
    }
  }

  async function handleVerifyPayment(paymentId: number) {
    setVerifyingId(paymentId);
    const res = await verifySOAPayment(paymentId);
    setVerifyingId(null);
    if (res.ok) {
      setToast({ type: "success", message: "Payment verified." });
      const latest = await loadAll();
      const refreshed = selectedSOA
        ? latest?.soas.find((s) => s.soa_id === selectedSOA.soa_id)
        : undefined;
      if (refreshed) {
        setPayAmount(refreshed.balance > 0 ? String(refreshed.balance) : "");
      }
      if (onDataChanged) onDataChanged();
    } else {
      setToast({ type: "error", message: res.message || "Verification failed." });
    }
  }

  async function confirmDeleteSOA() {
    if (!deletingSOA) return;
    setDeletingBusy(true);
    const res = await deleteSOA(deletingSOA.soa_id);
    setDeletingBusy(false);
    if (res.ok) {
      setDeletingSOA(null);
      if (selectedSOA?.soa_id === deletingSOA.soa_id) setSelectedSOA(null);
      setToast({ type: "success", message: `Deleted ${deletingSOA.soa_number}.` });
      await loadAll();
      if (onDataChanged) onDataChanged();
    } else {
      setToast({ type: "error", message: res.message || "Failed to delete SOA." });
    }
  }

  const filteredSOAs = useMemo(() => {
    const q = search.trim().toLowerCase();
    return (soaData?.soas ?? []).filter((s) => {
      if (statusFilter !== "all" && s.status.toLowerCase() !== statusFilter.toLowerCase()) {
        return false;
      }
      if (typeFilter === "scholar" && !s.is_scholar) return false;
      if (typeFilter === "regular" && s.is_scholar) return false;
      if (!q) return true;
      return (
        s.player_name.toLowerCase().includes(q) ||
        s.soa_number.toLowerCase().includes(q) ||
        s.billing_period.toLowerCase().includes(q) ||
        s.parent_name.toLowerCase().includes(q) ||
        s.age_category.toLowerCase().includes(q) ||
        s.player_type.toLowerCase().includes(q)
      );
    });
  }, [soaData?.soas, statusFilter, typeFilter, search]);

  const kpi = useMemo(() => {
    const list = soaData?.soas ?? [];
    const totalBilled = soaData?.summary.total_billed ?? 0;
    const totalPaid = soaData?.summary.total_paid ?? 0;
    const totalBalance = soaData?.summary.total_balance ?? 0;
    const pendingCount = list.filter((s) => s.status.toLowerCase() !== "paid").length;
    const overdueCount = list.filter((s) => s.status.toLowerCase() === "overdue").length;
    return { totalBilled, totalPaid, totalBalance, pendingCount, overdueCount };
  }, [soaData]);

  return (
    <div className="space-y-5">
      {/* ==================== HERO BANNER ==================== */}
      <div className="relative overflow-hidden rounded-2xl border border-sky-400/35 bg-[#06184c] p-5 shadow-[0_16px_44px_-14px_rgba(37,99,235,0.55)]">
        <Image
          src={stadiumBg}
          alt=""
          fill
          priority
          sizes="(max-width: 1280px) 100vw, 1152px"
          className="pointer-events-none object-cover object-right opacity-85"
        />
        <div className="pointer-events-none absolute inset-0 bg-gradient-to-r from-[#041038]/92 via-[#072066]/65 to-[#040f33]/55" />
        <div className="pointer-events-none absolute inset-x-0 top-0 h-px bg-gradient-to-r from-transparent via-sky-300/60 to-transparent" />

        <div className="relative flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-center gap-4">
            <span className="flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl bg-gradient-to-br from-sky-400 via-blue-500 to-blue-700 text-white shadow-[0_0_24px_rgba(56,189,248,0.6)]">
              <ReceiptIcon className="h-6 w-6" />
            </span>
            <div>
              <h2 className="text-xl font-extrabold tracking-tight text-white sm:text-2xl">
                Statement of Account (SOA)
              </h2>
              <p className="text-xs text-blue-100/80 sm:text-sm">
                {isParent
                  ? "View your children's billing statements, Full Scholar waivers, and payment records."
                  : "Auto-compute training & tournament fees, waive Full Scholar training fees, and track payments."}
              </p>
            </div>
          </div>

          {canManage && (
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={openSettingsModal}
                className="inline-flex items-center gap-1.5 rounded-xl border border-sky-400/40 bg-[#051542]/85 px-3.5 py-2.5 text-xs font-bold text-sky-100 transition hover:border-sky-300 hover:bg-blue-700/60"
              >
                <SettingsIcon className="h-4 w-4 text-sky-300" />
                Fee Settings
              </button>
              <button
                type="button"
                onClick={openBulkModal}
                className="inline-flex items-center gap-1.5 rounded-xl border border-emerald-400/45 bg-emerald-500/20 px-3.5 py-2.5 text-xs font-bold text-emerald-100 transition hover:bg-emerald-500/35"
              >
                <CalendarIcon className="h-4 w-4 text-emerald-300" />
                Bulk Generate
              </button>
              <button
                type="button"
                onClick={openCreateModal}
                className="inline-flex items-center gap-1.5 rounded-xl bg-gradient-to-r from-blue-600 to-sky-400 px-4 py-2.5 text-xs font-bold text-white shadow-[0_0_20px_rgba(56,189,248,0.65)] transition hover:from-blue-500 hover:to-sky-300"
              >
                <PlusIcon className="h-4 w-4" />
                Create SOA
              </button>
            </div>
          )}
        </div>
      </div>

      {/* ==================== ACTIVE BILLING RULE STRIP ==================== */}
      {settings && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-blue-400/25 bg-[#041033]/85 px-4 py-3 text-xs">
          <div className="flex flex-wrap items-center gap-2.5">
            <span className="rounded-lg border border-sky-400/35 bg-sky-500/15 px-2.5 py-1 font-bold text-sky-200">
              {settings.training_billing_mode === "per_session"
                ? `Per-Session Mode: ${formatPeso(settings.per_session_fee)} / present session`
                : `Fixed Monthly Mode: ${formatPeso(settings.monthly_training_fee)} / month`}
            </span>
            <span className="rounded-lg border border-amber-400/35 bg-amber-500/15 px-2.5 py-1 font-bold text-amber-200">
              ★ Full Scholars:{" "}
              {settings.scholar_exempt_training ? "Training Fee Waived (₱0)" : "Standard Rate"}
            </span>
            <span className="rounded-lg border border-emerald-400/35 bg-emerald-500/15 px-2.5 py-1 font-semibold text-emerald-200">
              Auto-Pull Tournament Fees: {settings.auto_pull_tournaments ? "ON" : "OFF"}
            </span>
          </div>
          {canManage && (
            <button
              type="button"
              onClick={openSettingsModal}
              className="text-xs font-bold text-sky-300 hover:text-white"
            >
              Change Rates →
            </button>
          )}
        </div>
      )}

      {/* ==================== 4 KPI CARDS ==================== */}
      <div className="grid grid-cols-2 gap-3 sm:gap-3.5 lg:grid-cols-4">
        <div className="dash-card min-w-0 rounded-2xl p-3.5 sm:p-4">
          <p className="text-[10.5px] font-semibold uppercase tracking-wider text-blue-200/75 sm:text-[11px]">
            Total Billed
          </p>
          <p className="mt-1 truncate text-base font-extrabold text-white sm:text-2xl">
            {formatPeso(kpi.totalBilled)}
          </p>
          <p className="mt-0.5 text-[11px] text-sky-300">
            {soaData?.count ?? 0} statement(s)
          </p>
        </div>

        <div className="dash-card min-w-0 rounded-2xl p-3.5 sm:p-4">
          <p className="text-[10.5px] font-semibold uppercase tracking-wider text-blue-200/75 sm:text-[11px]">
            Total Collected
          </p>
          <p className="mt-1 truncate text-base font-extrabold text-emerald-300 sm:text-2xl">
            {formatPeso(kpi.totalPaid)}
          </p>
          <p className="mt-0.5 text-[11px] text-emerald-200/80">Recorded payments</p>
        </div>

        <div className="dash-card min-w-0 rounded-2xl p-3.5 sm:p-4">
          <p className="text-[10.5px] font-semibold uppercase tracking-wider text-blue-200/75 sm:text-[11px]">
            Outstanding Balance
          </p>
          <p className="mt-1 truncate text-base font-extrabold text-amber-300 sm:text-2xl">
            {formatPeso(kpi.totalBalance)}
          </p>
          <p className="mt-0.5 text-[11px] text-amber-200/80">Remaining payable</p>
        </div>

        <div className="dash-card min-w-0 rounded-2xl p-3.5 sm:p-4">
          <p className="text-[10.5px] font-semibold uppercase tracking-wider text-blue-200/75 sm:text-[11px]">
            Unpaid / Overdue
          </p>
          <p className="mt-1 truncate text-base font-extrabold text-rose-300 sm:text-2xl">
            {kpi.pendingCount}
          </p>
          <p className="mt-0.5 text-[11px] text-rose-200/80">
            {kpi.overdueCount > 0 ? `${kpi.overdueCount} overdue` : "Active receivables"}
          </p>
        </div>
      </div>

      {/* Toast */}
      {toast && (
        <div
          role="status"
          className={`flex items-center justify-between rounded-xl border px-4 py-2.5 text-xs font-semibold ${
            toast.type === "success"
              ? "border-emerald-400/40 bg-emerald-500/15 text-emerald-200"
              : "border-rose-400/40 bg-rose-500/15 text-rose-200"
          }`}
        >
          <span>{toast.message}</span>
          <button type="button" onClick={() => setToast(null)} aria-label="Dismiss">
            <CloseIcon className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

      {/* ==================== FILTER BAR ==================== */}
      <div className="flex flex-col gap-2.5 lg:flex-row lg:items-center">
        <div className="relative flex-1">
          <SearchIcon className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-blue-300/70" />
          <input
            type="search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search player, SOA #, billing period, or parent..."
            className="w-full rounded-xl border border-blue-400/30 bg-[#05133a]/90 py-2.5 pl-10 pr-4 text-xs text-white placeholder:text-blue-200/55 focus:border-sky-400 focus:outline-none sm:text-sm"
          />
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <CustomSelect
            ariaLabel="Filter by status"
            value={statusFilter}
            onChange={setStatusFilter}
            size="sm"
            className="min-w-[120px] flex-1 sm:flex-none sm:min-w-[130px]"
            options={[
              { value: "all", label: "All Status" },
              { value: "Unpaid", label: "Unpaid" },
              { value: "Partial", label: "Partial" },
              { value: "Paid", label: "Paid" },
              { value: "Overdue", label: "Overdue" },
            ]}
          />
          <CustomSelect
            ariaLabel="Filter by player type"
            value={typeFilter}
            onChange={(v) => setTypeFilter(v as "all" | "scholar" | "regular")}
            size="sm"
            className="min-w-[130px] flex-1 sm:flex-none sm:min-w-[140px]"
            options={[
              { value: "all", label: "All Players" },
              { value: "scholar", label: "★ Full Scholars" },
              { value: "regular", label: "Regular Players" },
            ]}
          />
          <button
            type="button"
            onClick={() => void loadAll()}
            disabled={loading}
            className="inline-flex items-center gap-1.5 rounded-xl bg-gradient-to-r from-blue-600 to-sky-500 px-3.5 py-2 text-xs font-bold text-white sm:px-4 sm:py-2.5"
          >
            <RefreshIcon className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`} />
            Refresh
          </button>
        </div>
      </div>

      {error && (
        <div className="rounded-xl border border-rose-400/40 bg-rose-500/15 px-4 py-3 text-sm text-rose-200">
          {error}
        </div>
      )}

      {/* ==================== SOA TABLE ==================== */}
      <div className="dash-card overflow-hidden rounded-2xl">
        {loading ? (
          <div className="py-16 text-center text-sm text-blue-200/75">
            Loading Statements of Account...
          </div>
        ) : filteredSOAs.length === 0 ? (
          <div className="flex flex-col items-center justify-center px-4 py-14 text-center">
            <span className="flex h-12 w-12 items-center justify-center rounded-2xl bg-sky-500/15 text-sky-400 ring-1 ring-sky-400/30">
              <ReceiptIcon className="h-6 w-6" />
            </span>
            <p className="mt-3 text-sm font-bold text-white">No Statements of Account found</p>
            <p className="mt-1 max-w-sm text-xs text-blue-200/70">
              {canManage
                ? "Configure your club's training rates in Fee Settings, then use Bulk Generate or Create SOA."
                : "No billing statements have been issued for your linked children yet."}
            </p>
            {canManage && (
              <div className="mt-4 flex flex-wrap justify-center gap-2">
                <button
                  type="button"
                  onClick={openBulkModal}
                  className="rounded-xl border border-emerald-400/45 bg-emerald-500/20 px-4 py-2 text-xs font-bold text-emerald-100"
                >
                  Bulk Generate Monthly SOA
                </button>
                <button
                  type="button"
                  onClick={openCreateModal}
                  className="rounded-xl bg-gradient-to-r from-blue-600 to-sky-400 px-4 py-2 text-xs font-bold text-white"
                >
                  + Create Single SOA
                </button>
              </div>
            )}
          </div>
        ) : (
          <>
            {/* Mobile SOA Cards (< md) */}
            <div className="divide-y divide-blue-400/15 md:hidden">
              {filteredSOAs.map((soa) => {
                const unverifiedCount = soa.payments.filter((p) => !p.is_verified).length;
                return (
                  <div key={soa.soa_id} className="space-y-2.5 p-3.5">
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <p className="font-mono text-[11px] font-bold text-sky-300">
                          {soa.soa_number}
                        </p>
                        <div className="mt-0.5 flex flex-wrap items-center gap-1.5">
                          <span className="truncate text-sm font-bold text-white">
                            {soa.player_name}
                          </span>
                          {soa.is_scholar && (
                            <span className="rounded-full border border-amber-400/50 bg-amber-500/20 px-1.5 py-0.5 text-[9.5px] font-bold text-amber-200">
                              ★ Scholar
                            </span>
                          )}
                        </div>
                        <p className="mt-0.5 text-[11px] text-blue-200/75">
                          {soa.billing_period} • Due {formatDateLabel(soa.due_date)}
                        </p>
                      </div>
                      <div className="flex shrink-0 flex-col items-end gap-1">
                        <span
                          className={`inline-flex rounded-full border px-2.5 py-0.5 text-[10.5px] font-bold ${statusPillClass(soa.status)}`}
                        >
                          {soa.status}
                        </span>
                        {unverifiedCount > 0 && (
                          <span className="text-[10px] font-semibold text-sky-300">
                            {unverifiedCount} pending verify
                          </span>
                        )}
                      </div>
                    </div>

                    <div className="grid grid-cols-3 gap-2 rounded-xl border border-blue-400/15 bg-[#040f30]/75 px-3 py-2 text-[11px]">
                      <div className="min-w-0">
                        <p className="text-[9.5px] uppercase text-blue-200/65">Total</p>
                        <p className="truncate font-bold text-white">
                          {formatPeso(soa.total_amount)}
                        </p>
                      </div>
                      <div className="min-w-0">
                        <p className="text-[9.5px] uppercase text-blue-200/65">Paid</p>
                        <p className="truncate font-bold text-emerald-300">
                          {formatPeso(soa.amount_paid)}
                        </p>
                      </div>
                      <div className="min-w-0 text-right">
                        <p className="text-[9.5px] uppercase text-blue-200/65">Balance</p>
                        <p className="truncate font-extrabold text-amber-300">
                          {formatPeso(soa.balance)}
                        </p>
                      </div>
                    </div>

                    <div className="flex items-center justify-end gap-2">
                      <button
                        type="button"
                        onClick={() => openDetailModal(soa)}
                        className="inline-flex flex-1 items-center justify-center gap-1.5 rounded-lg border border-sky-400/35 bg-sky-500/15 px-3 py-2 text-xs font-bold text-sky-200 transition hover:bg-sky-500/30 hover:text-white"
                      >
                        <EyeIcon className="h-3.5 w-3.5" />
                        {soa.balance > 0 && (canPay || isAdmin) ? "View / Pay" : "View Details"}
                      </button>
                      {canDelete && (
                        <button
                          type="button"
                          onClick={() => setDeletingSOA(soa)}
                          title="Delete SOA"
                          aria-label={`Delete ${soa.soa_number}`}
                          className="rounded-lg border border-rose-400/30 bg-rose-500/10 p-2 text-rose-300 hover:bg-rose-500/25 hover:text-white"
                        >
                          <TrashIcon className="h-4 w-4" />
                        </button>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>

            {/* Desktop & Tablet Table (>= md) */}
            <div className="hidden overflow-x-auto sidebar-scroll md:block">
              <table className="w-full text-left text-xs sm:text-sm">
                <thead>
                  <tr className="border-b border-blue-400/15 bg-blue-950/60 text-[11px] font-semibold uppercase tracking-wider text-blue-200/75">
                    <th className="py-3 pl-5 pr-3">SOA #</th>
                    <th className="px-3 py-3">Player</th>
                    <th className="px-3 py-3">Period</th>
                    <th className="px-3 py-3">Due Date</th>
                    <th className="px-3 py-3 text-right">Total</th>
                    <th className="px-3 py-3 text-right">Paid</th>
                    <th className="px-3 py-3 text-right">Balance</th>
                    <th className="px-3 py-3">Status</th>
                    <th className="py-3 pl-3 pr-5 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-blue-400/10">
                  {filteredSOAs.map((soa) => {
                    const unverifiedCount = soa.payments.filter((p) => !p.is_verified).length;
                    return (
                      <tr key={soa.soa_id} className="transition hover:bg-blue-500/[0.07]">
                        <td className="py-3 pl-5 pr-3 font-mono text-xs font-bold text-sky-200 whitespace-nowrap">
                          {soa.soa_number}
                        </td>
                        <td className="px-3 py-3">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span className="font-bold text-white">{soa.player_name}</span>
                            {soa.is_scholar && (
                              <span className="rounded-full border border-amber-400/50 bg-amber-500/20 px-1.5 py-0.5 text-[9.5px] font-bold text-amber-200">
                                ★ Scholar
                              </span>
                            )}
                          </div>
                          <p className="text-[11px] text-blue-200/70">
                            {[soa.age_category, soa.parent_name ? `Parent: ${soa.parent_name}` : ""]
                              .filter(Boolean)
                              .join(" • ")}
                          </p>
                        </td>
                        <td className="px-3 py-3 text-xs text-blue-100 whitespace-nowrap">
                          {soa.billing_period}
                        </td>
                        <td className="px-3 py-3 text-xs text-blue-200/80 whitespace-nowrap">
                          {formatDateLabel(soa.due_date)}
                        </td>
                        <td className="px-3 py-3 text-right font-semibold text-white whitespace-nowrap">
                          {formatPeso(soa.total_amount)}
                        </td>
                        <td className="px-3 py-3 text-right font-semibold text-emerald-300 whitespace-nowrap">
                          {formatPeso(soa.amount_paid)}
                        </td>
                        <td className="px-3 py-3 text-right font-bold text-amber-300 whitespace-nowrap">
                          {formatPeso(soa.balance)}
                        </td>
                        <td className="px-3 py-3 whitespace-nowrap">
                          <div className="flex flex-col items-start gap-1">
                            <span
                              className={`inline-flex rounded-full border px-2.5 py-0.5 text-[11px] font-bold ${statusPillClass(soa.status)}`}
                            >
                              {soa.status}
                            </span>
                            {unverifiedCount > 0 && (
                              <span className="text-[10px] font-semibold text-sky-300">
                                {unverifiedCount} pending verify
                              </span>
                            )}
                          </div>
                        </td>
                        <td className="py-3 pl-3 pr-5 text-right whitespace-nowrap">
                          <div className="inline-flex items-center gap-1.5">
                            <button
                              type="button"
                              onClick={() => openDetailModal(soa)}
                              className="inline-flex items-center gap-1 rounded-lg border border-sky-400/35 bg-sky-500/15 px-2.5 py-1.5 text-xs font-bold text-sky-200 transition hover:bg-sky-500/30 hover:text-white"
                            >
                              <EyeIcon className="h-3.5 w-3.5" />
                              {soa.balance > 0 && (canPay || isAdmin) ? "View / Pay" : "View"}
                            </button>
                            {canDelete && (
                              <button
                                type="button"
                                onClick={() => setDeletingSOA(soa)}
                                title="Delete SOA"
                                className="rounded-lg border border-rose-400/30 bg-rose-500/10 p-1.5 text-rose-300 hover:bg-rose-500/25 hover:text-white"
                              >
                                <TrashIcon className="h-3.5 w-3.5" />
                              </button>
                            )}
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </>
        )}
      </div>

      {/* ==================== FEE SETTINGS MODAL ==================== */}
      {settingsOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4">
          <div
            className="fixed inset-0 bg-slate-950/75 backdrop-blur-xs"
            onClick={() => setSettingsOpen(false)}
          />
          <div className="dash-card sidebar-scroll relative z-10 max-h-[92dvh] w-full max-w-xl overflow-y-auto rounded-2xl border border-sky-400/35 p-4 shadow-2xl sm:p-5">
            <div className="mb-4 flex items-center justify-between border-b border-blue-400/20 pb-3">
              <div>
                <h3 className="text-base font-bold text-white">Club SOA Fee Settings</h3>
                <p className="text-xs text-blue-200/75">
                  Configure how ALAB FC auto-computes monthly training and tournament fees.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setSettingsOpen(false)}
                className="rounded-lg p-1 text-blue-200 hover:bg-white/10"
              >
                <CloseIcon className="h-4 w-4" />
              </button>
            </div>

            <form onSubmit={handleSaveSettings} className="space-y-4">
              <div>
                <label className="mb-1.5 block text-xs font-bold text-blue-100">
                  Training Fee Computation Mode
                </label>
                <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                  <button
                    type="button"
                    onClick={() => setDraftMode("fixed_monthly")}
                    className={`rounded-xl border p-3 text-left transition ${
                      draftMode === "fixed_monthly"
                        ? "border-sky-400 bg-sky-500/20 text-white"
                        : "border-blue-400/20 bg-[#040f30] text-blue-200/75"
                    }`}
                  >
                    <p className="text-xs font-bold">Fixed Monthly Fee</p>
                    <p className="mt-0.5 text-[10.5px] opacity-80">
                      Same flat monthly rate for every regular player.
                    </p>
                  </button>
                  <button
                    type="button"
                    onClick={() => setDraftMode("per_session")}
                    className={`rounded-xl border p-3 text-left transition ${
                      draftMode === "per_session"
                        ? "border-sky-400 bg-sky-500/20 text-white"
                        : "border-blue-400/20 bg-[#040f30] text-blue-200/75"
                    }`}
                  >
                    <p className="text-xs font-bold">Per-Session (Attendance)</p>
                    <p className="mt-0.5 text-[10.5px] opacity-80">
                      Present sessions in month × rate per session.
                    </p>
                  </button>
                </div>
              </div>

              <div className="grid gap-3 sm:grid-cols-2">
                <div>
                  <label className="mb-1 block text-xs font-semibold text-blue-200">
                    Fixed Monthly Training Fee (₱)
                  </label>
                  <input
                    type="number"
                    min={0}
                    step="0.01"
                    value={draftMonthlyFee}
                    onChange={(e) => setDraftMonthlyFee(e.target.value)}
                    className="w-full rounded-xl border border-blue-400/25 bg-[#040f30] px-3 py-2 text-sm font-bold text-white focus:border-sky-400 focus:outline-none"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-semibold text-blue-200">
                    Per-Session Training Rate (₱)
                  </label>
                  <input
                    type="number"
                    min={0}
                    step="0.01"
                    value={draftPerSessionFee}
                    onChange={(e) => setDraftPerSessionFee(e.target.value)}
                    className="w-full rounded-xl border border-blue-400/25 bg-[#040f30] px-3 py-2 text-sm font-bold text-white focus:border-sky-400 focus:outline-none"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-semibold text-blue-200">
                    Default Registration Fee (₱)
                  </label>
                  <input
                    type="number"
                    min={0}
                    step="0.01"
                    value={draftRegFee}
                    onChange={(e) => setDraftRegFee(e.target.value)}
                    className="w-full rounded-xl border border-blue-400/25 bg-[#040f30] px-3 py-2 text-sm text-white focus:border-sky-400 focus:outline-none"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-semibold text-blue-200">
                    Default Jersey / Kit Fee (₱)
                  </label>
                  <input
                    type="number"
                    min={0}
                    step="0.01"
                    value={draftJerseyFee}
                    onChange={(e) => setDraftJerseyFee(e.target.value)}
                    className="w-full rounded-xl border border-blue-400/25 bg-[#040f30] px-3 py-2 text-sm text-white focus:border-sky-400 focus:outline-none"
                  />
                </div>
              </div>

              <div>
                <label className="mb-1 block text-xs font-semibold text-blue-200">
                  Default Monthly Due Day (1–31)
                </label>
                <input
                  type="number"
                  min={1}
                  max={31}
                  value={draftDueDay}
                  onChange={(e) => setDraftDueDay(e.target.value)}
                  className="w-32 rounded-xl border border-blue-400/25 bg-[#040f30] px-3 py-2 text-sm text-white focus:border-sky-400 focus:outline-none"
                />
              </div>

              <div className="space-y-2.5 rounded-xl border border-blue-400/20 bg-[#030c28]/80 p-3.5 text-xs">
                <label className="flex cursor-pointer items-start gap-2.5">
                  <input
                    type="checkbox"
                    checked={draftScholarExempt}
                    onChange={(e) => setDraftScholarExempt(e.target.checked)}
                    className="mt-0.5 h-4 w-4 accent-amber-400"
                  />
                  <span>
                    <strong className="text-amber-200">Full Scholar: Waive Training Fee (₱0)</strong>
                    <span className="block text-[11px] text-blue-200/70">
                      Full Scholars pay ₱0 for training but still get billed for Tournament / Jersey fees.
                    </span>
                  </span>
                </label>

                <label className="flex cursor-pointer items-start gap-2.5">
                  <input
                    type="checkbox"
                    checked={draftAutoPullTournaments}
                    onChange={(e) => setDraftAutoPullTournaments(e.target.checked)}
                    className="mt-0.5 h-4 w-4 accent-sky-400"
                  />
                  <span>
                    <strong className="text-white">Auto-Pull Tournament Registration Fees</strong>
                    <span className="block text-[11px] text-blue-200/70">
                      Automatically adds unbilled tournament fees for rostered players in that billing month.
                    </span>
                  </span>
                </label>

                <label className="flex cursor-pointer items-start gap-2.5">
                  <input
                    type="checkbox"
                    checked={draftRequireConsent}
                    onChange={(e) => setDraftRequireConsent(e.target.checked)}
                    disabled={!draftAutoPullTournaments}
                    className="mt-0.5 h-4 w-4 accent-sky-400 disabled:opacity-40"
                  />
                  <span className={!draftAutoPullTournaments ? "opacity-50" : ""}>
                    <strong className="text-white">Only Pull Approved Parent Consent</strong>
                    <span className="block text-[11px] text-blue-200/70">
                      If checked, only tournaments where parent consent is approved will be auto-billed.
                    </span>
                  </span>
                </label>
              </div>

              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setSettingsOpen(false)}
                  className="rounded-xl border border-blue-400/25 px-4 py-2 text-xs font-semibold text-blue-200"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={savingSettings}
                  className="rounded-xl bg-gradient-to-r from-blue-600 to-sky-500 px-5 py-2 text-xs font-bold text-white disabled:opacity-50"
                >
                  {savingSettings ? "Saving..." : "Save Settings"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* ==================== CREATE SINGLE SOA MODAL ==================== */}
      {createOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4">
          <div
            className="fixed inset-0 bg-slate-950/75 backdrop-blur-xs"
            onClick={() => setCreateOpen(false)}
          />
          <div className="dash-card sidebar-scroll relative z-10 max-h-[92dvh] w-full max-w-2xl overflow-y-auto rounded-2xl border border-sky-400/35 p-4 shadow-2xl sm:p-5">
            <div className="mb-4 flex items-center justify-between border-b border-blue-400/20 pb-3">
              <div>
                <h3 className="text-base font-bold text-white">Create Statement of Account</h3>
                <p className="text-xs text-blue-200/75">
                  Auto-computes Training Fee (waived for Full Scholars) + Rostered Tournament Fees.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setCreateOpen(false)}
                className="rounded-lg p-1 text-blue-200 hover:bg-white/10"
              >
                <CloseIcon className="h-4 w-4" />
              </button>
            </div>

            <form onSubmit={handleCreateSOA} className="space-y-4">
              <div className="grid gap-3 sm:grid-cols-2">
                <div>
                  <label className="mb-1 block text-xs font-semibold text-blue-200">Player</label>
                  <CustomSelect
                    ariaLabel="Select player"
                    searchable
                    searchPlaceholder="Search player, age group, or scholar..."
                    value={createPlayerId}
                    onChange={(val) => {
                      setCreatePlayerId(val);
                      void loadSinglePreview(Number(val), createMonth);
                    }}
                    options={players.map((p) => ({
                      value: String(p.player_user_id),
                      label: `${p.full_name}${p.is_scholar ? " ★ Scholar" : ""}`,
                      sublabel: p.age_category || undefined,
                      keywords: [p.full_name, p.age_category, p.is_scholar ? "scholar full scholar" : "regular"]
                        .filter(Boolean)
                        .join(" "),
                    }))}
                    className="w-full"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-semibold text-blue-200">
                    Billing Month
                  </label>
                  <input
                    type="month"
                    value={createMonth}
                    onChange={(e) => {
                      const m = e.target.value;
                      setCreateMonth(m);
                      if (createPlayerId) void loadSinglePreview(Number(createPlayerId), m);
                    }}
                    className="w-full rounded-xl border border-blue-400/25 bg-[#040f30] px-3 py-2 text-sm text-white [color-scheme:dark] focus:border-sky-400 focus:outline-none"
                  />
                </div>
              </div>

              {previewLoading && (
                <p className="text-xs text-sky-300">Auto-computing training & tournament fees...</p>
              )}

              {singlePreview && !previewLoading && (
                <div className="rounded-xl border border-sky-400/30 bg-[#030c28]/85 p-3.5 text-xs space-y-1.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-bold text-white">{singlePreview.player_name}</span>
                      {singlePreview.is_scholar ? (
                        <span className="rounded-full border border-amber-400/50 bg-amber-500/20 px-2 py-0.5 text-[10px] font-bold text-amber-200">
                          ★ Full Scholar (Training Waived)
                        </span>
                      ) : (
                        <span className="rounded-full border border-blue-400/30 bg-blue-500/15 px-2 py-0.5 text-[10px] font-semibold text-blue-200">
                          Regular Player
                        </span>
                      )}
                    </div>
                    <span className="text-blue-200/80">
                      Attendance in {singlePreview.billing_period}:{" "}
                      <strong className="text-white">{singlePreview.present_sessions}</strong> session(s)
                    </span>
                  </div>
                  {singlePreview.training_waived && singlePreview.training_waived_value > 0 && (
                    <p className="text-[11px] text-amber-200">
                      Training Fee of {formatPeso(singlePreview.training_waived_value)} is automatically waived to ₱0.00.
                    </p>
                  )}
                  {singlePreview.existing_soa_id && (
                    <p className="text-[11px] font-bold text-rose-300">
                      Note: This player already has {singlePreview.existing_soa_number} for{" "}
                      {singlePreview.billing_period}.
                    </p>
                  )}
                </div>
              )}

              <div className="grid gap-3 sm:grid-cols-2">
                <div>
                  <label className="mb-1 block text-xs font-semibold text-blue-200">
                    Billing Period Label
                  </label>
                  <input
                    type="text"
                    required
                    value={createPeriod}
                    onChange={(e) => setCreatePeriod(e.target.value)}
                    placeholder="November 2026"
                    className="w-full rounded-xl border border-blue-400/25 bg-[#040f30] px-3 py-2 text-sm text-white focus:border-sky-400 focus:outline-none"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-semibold text-blue-200">Due Date</label>
                  <CustomDatePicker
                    ariaLabel="SOA due date"
                    size="sm"
                    value={createDueDate}
                    onChange={(v) => setCreateDueDate(v || getLocalTodayISO())}
                  />
                </div>
              </div>

              {/* Line Items */}
              <div className="space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <label className="text-xs font-bold text-blue-100">Fee Line Items</label>
                  <div className="flex flex-wrap gap-1.5">
                    <button
                      type="button"
                      onClick={() =>
                        addPresetItem(53, "Registration Fee", settings?.default_registration_fee ?? 500)
                      }
                      className="rounded-lg border border-sky-400/35 bg-sky-500/15 px-2 py-1 text-[10.5px] font-bold text-sky-200 hover:bg-sky-500/30"
                    >
                      + Registration
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        addPresetItem(55, "Jersey / Kit Fee", settings?.default_jersey_fee ?? 800)
                      }
                      className="rounded-lg border border-sky-400/35 bg-sky-500/15 px-2 py-1 text-[10.5px] font-bold text-sky-200 hover:bg-sky-500/30"
                    >
                      + Jersey / Kit
                    </button>
                    <button
                      type="button"
                      onClick={() => addPresetItem(54, "Tournament Fee", 0)}
                      className="rounded-lg border border-sky-400/35 bg-sky-500/15 px-2 py-1 text-[10.5px] font-bold text-sky-200 hover:bg-sky-500/30"
                    >
                      + Custom Fee
                    </button>
                  </div>
                </div>

                <div className="space-y-2">
                  {createItems.map((it) => (
                    <div
                      key={it.key}
                      className="grid grid-cols-12 items-center gap-2 rounded-xl border border-blue-400/20 bg-[#040f30]/80 p-2.5"
                    >
                      <CustomSelect
                        ariaLabel="Select fee type"
                        size="xs"
                        value={String(it.fee_type_id)}
                        onChange={(val) => {
                          const id = Number(val);
                          const ft = FEE_TYPES.find((f) => f.id === id);
                          setCreateItems((prev) =>
                            prev.map((row) =>
                              row.key === it.key
                                ? { ...row, fee_type_id: id, fee_type: ft?.label ?? row.fee_type }
                                : row
                            )
                          );
                        }}
                        options={FEE_TYPES.map((ft) => ({
                          value: String(ft.id),
                          label: ft.label,
                        }))}
                        className="col-span-12 w-full sm:col-span-4"
                      />
                      <input
                        type="text"
                        value={it.description}
                        onChange={(e) =>
                          setCreateItems((prev) =>
                            prev.map((row) =>
                              row.key === it.key ? { ...row, description: e.target.value } : row
                            )
                          )
                        }
                        placeholder="Description"
                        className="col-span-12 rounded-lg border border-blue-400/25 bg-[#06184a] px-2.5 py-1.5 text-xs text-white focus:border-sky-400 focus:outline-none sm:col-span-5"
                      />
                      <input
                        type="number"
                        min={0}
                        step="0.01"
                        value={it.amount}
                        onChange={(e) =>
                          setCreateItems((prev) =>
                            prev.map((row) =>
                              row.key === it.key ? { ...row, amount: e.target.value } : row
                            )
                          )
                        }
                        className="col-span-10 rounded-lg border border-blue-400/25 bg-[#06184a] px-2.5 py-1.5 text-right text-xs font-bold text-white focus:border-sky-400 focus:outline-none sm:col-span-2"
                      />
                      <button
                        type="button"
                        onClick={() =>
                          setCreateItems((prev) => prev.filter((row) => row.key !== it.key))
                        }
                        className="col-span-2 flex justify-center rounded-lg p-1.5 text-rose-300 hover:bg-rose-500/20 sm:col-span-1"
                        aria-label="Remove item"
                      >
                        <TrashIcon className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  ))}
                </div>

                <div className="flex items-center justify-between rounded-xl border border-sky-400/30 bg-sky-500/10 px-3.5 py-2.5">
                  <span className="text-xs font-bold text-sky-200">Computed Total Due</span>
                  <span className="text-base font-extrabold text-white">
                    {formatPeso(createTotal)}
                  </span>
                </div>
              </div>

              <div>
                <label className="mb-1 block text-xs font-semibold text-blue-200">Notes</label>
                <input
                  type="text"
                  value={createNotes}
                  onChange={(e) => setCreateNotes(e.target.value)}
                  placeholder="Optional billing notes..."
                  className="w-full rounded-xl border border-blue-400/25 bg-[#040f30] px-3 py-2 text-xs text-white focus:border-sky-400 focus:outline-none"
                />
              </div>

              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setCreateOpen(false)}
                  className="rounded-xl border border-blue-400/25 px-4 py-2 text-xs font-semibold text-blue-200"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={creating}
                  className="rounded-xl bg-gradient-to-r from-blue-600 to-sky-500 px-5 py-2 text-xs font-bold text-white disabled:opacity-50"
                >
                  {creating ? "Creating..." : "Create SOA"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* ==================== BULK GENERATE MONTHLY SOA MODAL ==================== */}
      {bulkOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4">
          <div
            className="fixed inset-0 bg-slate-950/75 backdrop-blur-xs"
            onClick={() => setBulkOpen(false)}
          />
          <div className="dash-card sidebar-scroll relative z-10 max-h-[92dvh] w-full max-w-3xl overflow-y-auto rounded-2xl border border-emerald-400/35 p-4 shadow-2xl sm:p-5">
            <div className="mb-4 flex items-center justify-between border-b border-blue-400/20 pb-3">
              <div>
                <h3 className="text-base font-bold text-white">Bulk Generate Monthly SOAs</h3>
                <p className="text-xs text-blue-200/75">
                  Preview auto-computed training & tournament fees for all players before generating.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setBulkOpen(false)}
                className="rounded-lg p-1 text-blue-200 hover:bg-white/10"
              >
                <CloseIcon className="h-4 w-4" />
              </button>
            </div>

            <div className="space-y-4">
              <div className="flex flex-wrap items-end gap-3">
                <div className="w-full sm:w-auto">
                  <label className="mb-1 block text-xs font-semibold text-blue-200">
                    Billing Month
                  </label>
                  <input
                    type="month"
                    value={bulkMonth}
                    onChange={(e) => {
                      setBulkMonth(e.target.value);
                      void loadBulkPreview(e.target.value);
                    }}
                    className="w-full rounded-xl border border-blue-400/25 bg-[#040f30] px-3 py-2 text-sm text-white [color-scheme:dark] focus:border-sky-400 focus:outline-none sm:w-auto"
                  />
                </div>
                <div className="w-full sm:w-auto">
                  <label className="mb-1 block text-xs font-semibold text-blue-200">Due Date</label>
                  <CustomDatePicker
                    ariaLabel="Bulk due date"
                    size="sm"
                    value={bulkDueDate}
                    onChange={(v) => setBulkDueDate(v || "")}
                  />
                </div>
                <label className="flex cursor-pointer items-center gap-2 pb-2 text-xs text-blue-100">
                  <input
                    type="checkbox"
                    checked={bulkSkipZero}
                    onChange={(e) => setBulkSkipZero(e.target.checked)}
                    className="h-4 w-4 accent-amber-400"
                  />
                  Skip ₱0.00 Full Scholar statements
                </label>
              </div>

              {bulkLoading ? (
                <div className="py-10 text-center text-xs text-blue-200/75">
                  Calculating player fees for {bulkMonth}...
                </div>
              ) : bulkPreview ? (
                <>
                  <div className="grid grid-cols-2 gap-2.5 text-xs sm:grid-cols-4">
                    <div className="min-w-0 rounded-xl border border-blue-400/20 bg-[#040f30]/80 p-3">
                      <p className="text-[10.5px] text-blue-200/70">Players</p>
                      <p className="truncate text-sm font-extrabold text-white sm:text-base">
                        {bulkPreview.total_players}
                      </p>
                    </div>
                    <div className="min-w-0 rounded-xl border border-amber-400/30 bg-amber-500/10 p-3">
                      <p className="text-[10.5px] text-amber-200/80">Full Scholars</p>
                      <p className="truncate text-sm font-extrabold text-amber-200 sm:text-base">
                        {bulkPreview.scholar_count}
                      </p>
                    </div>
                    <div className="min-w-0 rounded-xl border border-blue-400/20 bg-[#040f30]/80 p-3">
                      <p className="text-[10.5px] text-blue-200/70">Already Billed</p>
                      <p className="truncate text-sm font-extrabold text-sky-300 sm:text-base">
                        {bulkPreview.already_billed_count}
                      </p>
                    </div>
                    <div className="min-w-0 rounded-xl border border-emerald-400/30 bg-emerald-500/10 p-3">
                      <p className="text-[10.5px] text-emerald-200/80">Est. New Billing</p>
                      <p className="truncate text-sm font-extrabold text-emerald-300 sm:text-base">
                        {formatPeso(bulkPreview.estimated_total)}
                      </p>
                    </div>
                  </div>

                  <div className="max-h-72 overflow-auto sidebar-scroll rounded-xl border border-blue-400/20">
                    <table className="w-full min-w-[520px] text-left text-xs">
                      <thead className="sticky top-0 bg-[#06184c] text-[10.5px] uppercase text-blue-200/75">
                        <tr>
                          <th className="px-3 py-2">Player</th>
                          <th className="px-3 py-2 whitespace-nowrap">Training</th>
                          <th className="px-3 py-2 whitespace-nowrap">Tournaments</th>
                          <th className="px-3 py-2 text-right whitespace-nowrap">Total</th>
                          <th className="px-3 py-2 text-right whitespace-nowrap">Status</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-blue-400/10">
                        {bulkPreview.previews.map((p) => (
                          <tr key={p.player_id} className="bg-[#040f30]/60">
                            <td className="px-3 py-2">
                              <span className="font-bold text-white">{p.player_name}</span>
                              {p.is_scholar && (
                                <span className="ml-1.5 rounded-full border border-amber-400/50 bg-amber-500/20 px-1.5 py-0.5 text-[9.5px] font-bold text-amber-200">
                                  ★ Scholar
                                </span>
                              )}
                              <span className="block text-[10px] text-blue-200/65">
                                {p.age_category} • {p.present_sessions} present session(s)
                              </span>
                            </td>
                            <td className="px-3 py-2 whitespace-nowrap">
                              {p.training_waived ? (
                                <span className="font-bold text-amber-200">Waived (₱0)</span>
                              ) : (
                                formatPeso(p.training_fee)
                              )}
                            </td>
                            <td className="px-3 py-2 whitespace-nowrap">
                              {p.tournament_fees_total > 0 ? (
                                <span className="font-semibold text-sky-200">
                                  {formatPeso(p.tournament_fees_total)}
                                </span>
                              ) : (
                                <span className="text-blue-300/50">—</span>
                              )}
                            </td>
                            <td className="px-3 py-2 text-right font-bold text-white whitespace-nowrap">
                              {formatPeso(p.total_amount)}
                            </td>
                            <td className="px-3 py-2 text-right whitespace-nowrap">
                              {p.existing_soa_id ? (
                                <span className="rounded-full border border-sky-400/35 bg-sky-500/15 px-2 py-0.5 text-[10px] font-bold text-sky-200">
                                  Already Billed
                                </span>
                              ) : bulkSkipZero && p.total_amount <= 0 ? (
                                <span className="rounded-full border border-slate-500/40 bg-slate-800/60 px-2 py-0.5 text-[10px] text-slate-300">
                                  Will Skip (₱0)
                                </span>
                              ) : (
                                <span className="rounded-full border border-emerald-400/40 bg-emerald-500/15 px-2 py-0.5 text-[10px] font-bold text-emerald-300">
                                  Will Create
                                </span>
                              )}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </>
              ) : null}

              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setBulkOpen(false)}
                  className="rounded-xl border border-blue-400/25 px-4 py-2 text-xs font-semibold text-blue-200"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  disabled={generatingBulk || bulkLoading}
                  onClick={() => void handleBulkGenerate()}
                  className="rounded-xl bg-gradient-to-r from-emerald-600 to-teal-500 px-5 py-2 text-xs font-bold text-white disabled:opacity-50"
                >
                  {generatingBulk ? "Generating..." : "Generate Monthly SOAs"}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* ==================== STATEMENT DETAIL & PAYMENT MODAL ==================== */}
      {selectedSOA && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4">
          <div
            className="fixed inset-0 bg-slate-950/75 backdrop-blur-xs"
            onClick={() => setSelectedSOA(null)}
          />
          <div className="dash-card sidebar-scroll relative z-10 max-h-[92dvh] w-full max-w-2xl overflow-y-auto rounded-2xl border border-sky-400/35 p-4 shadow-2xl sm:p-5">
            <div className="mb-4 flex items-start justify-between gap-3 border-b border-blue-400/20 pb-3">
              <div>
                <div className="flex flex-wrap items-center gap-2">
                  <h3 className="text-base font-extrabold text-white">{selectedSOA.soa_number}</h3>
                  <span
                    className={`rounded-full border px-2.5 py-0.5 text-[10.5px] font-bold ${statusPillClass(selectedSOA.status)}`}
                  >
                    {selectedSOA.status}
                  </span>
                  {selectedSOA.is_scholar && (
                    <span className="rounded-full border border-amber-400/50 bg-amber-500/20 px-2 py-0.5 text-[10px] font-bold text-amber-200">
                      ★ Full Scholar
                    </span>
                  )}
                </div>
                <p className="mt-1 text-xs text-blue-200/80">
                  {selectedSOA.player_name} ({selectedSOA.age_category || "ALAB FC"}) •{" "}
                  {selectedSOA.billing_period} • Due {formatDateLabel(selectedSOA.due_date)}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setSelectedSOA(null)}
                className="rounded-lg p-1 text-blue-200 hover:bg-white/10"
              >
                <CloseIcon className="h-4 w-4" />
              </button>
            </div>

            <div className="space-y-4">
              {/* Itemized Breakdown */}
              <div className="rounded-xl border border-blue-400/20 bg-[#040f30]/80 p-3.5">
                <p className="mb-2 text-[11px] font-bold uppercase tracking-wider text-sky-300">
                  Itemized Charges
                </p>
                <div className="divide-y divide-blue-400/10 text-xs">
                  {selectedSOA.items.length === 0 ? (
                    <p className="py-2 text-blue-200/65">No line items recorded.</p>
                  ) : (
                    selectedSOA.items.map((it) => (
                      <div key={it.item_id} className="flex items-center justify-between gap-3 py-2">
                        <div>
                          <p className="font-semibold text-white">{it.description}</p>
                          <p className="text-[10.5px] text-blue-200/70">{it.fee_type}</p>
                        </div>
                        <span
                          className={`font-bold ${
                            it.amount === 0 ? "text-amber-200" : "text-white"
                          }`}
                        >
                          {it.amount === 0 ? "₱0.00 (Waived)" : formatPeso(it.amount)}
                        </span>
                      </div>
                    ))
                  )}
                </div>
                <div className="mt-3 grid grid-cols-3 gap-2 border-t border-blue-400/20 pt-3 text-xs">
                  <div>
                    <p className="text-[10px] text-blue-200/70">Total Billed</p>
                    <p className="font-bold text-white">{formatPeso(selectedSOA.total_amount)}</p>
                  </div>
                  <div>
                    <p className="text-[10px] text-blue-200/70">Amount Paid</p>
                    <p className="font-bold text-emerald-300">
                      {formatPeso(selectedSOA.amount_paid)}
                    </p>
                  </div>
                  <div className="text-right">
                    <p className="text-[10px] text-blue-200/70">Balance Due</p>
                    <p className="text-sm font-extrabold text-amber-300">
                      {formatPeso(selectedSOA.balance)}
                    </p>
                  </div>
                </div>
              </div>

              {/* Payment History */}
              <div className="rounded-xl border border-blue-400/20 bg-[#040f30]/80 p-3.5">
                <p className="mb-2 text-[11px] font-bold uppercase tracking-wider text-sky-300">
                  Payment History ({selectedSOA.payments.length})
                </p>
                {selectedSOA.payments.length === 0 ? (
                  <p className="text-xs text-blue-200/65">No payments submitted yet.</p>
                ) : (
                  <div className="space-y-2">
                    {selectedSOA.payments.map((pay) => (
                      <div
                        key={pay.payment_id}
                        className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-blue-400/15 bg-[#06184a]/70 px-3 py-2 text-xs"
                      >
                        <div>
                          <p className="font-bold text-emerald-300">
                            {formatPeso(pay.amount_paid)}{" "}
                            <span className="font-normal text-blue-200">
                              via {pay.payment_method}
                            </span>
                          </p>
                          <p className="text-[10.5px] text-blue-200/70">
                            {formatDateTime(pay.paid_at)}
                            {pay.reference_number ? ` • Ref: ${pay.reference_number}` : ""}
                          </p>
                        </div>
                        <div className="flex items-center gap-2">
                          {pay.is_verified ? (
                            <span className="inline-flex items-center gap-1 rounded-full border border-emerald-400/45 bg-emerald-500/20 px-2 py-0.5 text-[10px] font-bold text-emerald-200">
                              <CheckIcon className="h-3 w-3" />
                              Verified
                            </span>
                          ) : (
                            <>
                              <span className="rounded-full border border-amber-400/45 bg-amber-500/15 px-2 py-0.5 text-[10px] font-bold text-amber-200">
                                Pending Verification
                              </span>
                              {canVerify && (
                                <button
                                  type="button"
                                  disabled={verifyingId === pay.payment_id}
                                  onClick={() => void handleVerifyPayment(pay.payment_id)}
                                  className="rounded-lg bg-emerald-600 px-2.5 py-1 text-[10.5px] font-bold text-white hover:bg-emerald-500 disabled:opacity-50"
                                >
                                  {verifyingId === pay.payment_id ? "..." : "✓ Verify"}
                                </button>
                              )}
                            </>
                          )}
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {/* Submit / Record Payment Form */}
              {selectedSOA.balance > 0 && (canPay || isAdmin) && (
                <form
                  onSubmit={handleSubmitPayment}
                  className="space-y-3 rounded-xl border border-emerald-400/30 bg-emerald-500/10 p-3.5"
                >
                  <p className="text-xs font-bold text-emerald-200">
                    {isAdmin ? "Record Payment (Auto-Verified)" : "Submit Payment"}
                  </p>
                  <div className="grid gap-2.5 sm:grid-cols-3">
                    <div>
                      <label className="mb-1 block text-[11px] font-semibold text-blue-100">
                        Amount (₱)
                      </label>
                      <input
                        type="number"
                        min={1}
                        step="0.01"
                        required
                        value={payAmount}
                        onChange={(e) => setPayAmount(e.target.value)}
                        className="w-full rounded-lg border border-blue-400/30 bg-[#040f30] px-3 py-2 text-xs font-bold text-white"
                      />
                    </div>
                    <div>
                      <label className="mb-1 block text-[11px] font-semibold text-blue-100">
                        Method
                      </label>
                      <CustomSelect
                        ariaLabel="Select payment method"
                        size="sm"
                        value={payMethod}
                        onChange={setPayMethod}
                        options={PAYMENT_METHODS.map((m) => ({
                          value: m,
                          label: m,
                        }))}
                        className="w-full"
                      />
                    </div>
                    <div>
                      <label className="mb-1 block text-[11px] font-semibold text-blue-100">
                        Reference # (Opt.)
                      </label>
                      <input
                        type="text"
                        value={payRef}
                        onChange={(e) => setPayRef(e.target.value)}
                        placeholder="GCash / Bank Ref"
                        className="w-full rounded-lg border border-blue-400/30 bg-[#040f30] px-3 py-2 text-xs text-white"
                      />
                    </div>
                  </div>
                  <div className="flex justify-end">
                    <button
                      type="submit"
                      disabled={paySubmitting}
                      className="rounded-xl bg-gradient-to-r from-emerald-600 to-teal-500 px-4 py-2 text-xs font-bold text-white disabled:opacity-50"
                    >
                      {paySubmitting
                        ? "Saving..."
                        : isAdmin
                        ? "Record Payment"
                        : "Submit Payment"}
                    </button>
                  </div>
                </form>
              )}

              {selectedSOA.notes && (
                <p className="text-xs italic text-blue-200/75">Notes: {selectedSOA.notes}</p>
              )}
            </div>
          </div>
        </div>
      )}

      {/* ==================== DELETE CONFIRMATION ==================== */}
      <ConfirmModal
        open={Boolean(deletingSOA)}
        title="Delete Statement of Account?"
        message={
          deletingSOA
            ? `Are you sure you want to permanently delete ${deletingSOA.soa_number} for ${deletingSOA.player_name}?`
            : ""
        }
        confirmLabel="Delete SOA"
        busy={deletingBusy}
        onCancel={() => setDeletingSOA(null)}
        onConfirm={() => void confirmDeleteSOA()}
      />
    </div>
  );
}
