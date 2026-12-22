"use client";

import { useCallback, useEffect, useMemo, useState, type FormEvent } from "react";
import Image from "next/image";
import crest from "@/app/logo/logoALAB.png";
import stadiumBg from "@/app/logo/backgoundimage.png";
import {
  addFeeToSOA,
  createSOA,
  createSOAFee,
  deleteSOA,
  deleteSOAFee,
  fetchAllPlayersRoster,
  fetchParentPlayers,
  fetchParents,
  fetchSOAFees,
  fetchSOAs,
  getLocalTodayISO,
  rejectSOAPayment,
  sendBulkSOAEmails,
  sendOverdueSOAReminders,
  sendSOAEmail,
  submitSOAPayment,
  updateSOA,
  updateSOAFee,
  verifySOAPayment,
  type LinkedPlayer,
  type ParentOption,
  type SOAFeeBillingType,
  type SOAFeeItem,
  type SOAItemRecord,
  type SOAListResponse,
  type SOARecord,
} from "@/lib/api";
import {
  BellIcon,
  CalendarIcon,
  CheckIcon,
  ClipboardCheckIcon,
  ClockIcon,
  CloseIcon,
  EditIcon,
  EyeIcon,
  MailIcon,
  PlusIcon,
  ReceiptIcon,
  RefreshIcon,
  SearchIcon,
  TrashIcon,
  UserIcon,
  UsersIcon,
} from "@/components/icons";
import CustomSelect from "@/components/ui/CustomSelect";
import CustomDatePicker from "@/components/ui/CustomDatePicker";
import ConfirmModal from "./ConfirmModal";
import AutoGenerateSOAModal from "./AutoGenerateSOAModal";
import { useLiveSync } from "@/lib/useLiveSync";

interface SOAManagerProps {
  roleId: number;
  isAdmin: boolean;
  canManage: boolean;
  canDelete: boolean;
  canPay: boolean;
  canVerify: boolean;
  onDataChanged?: () => void;
}

type SOATab = "statements" | "fees";

interface DraftSOAItem {
  key: string;
  feeId?: number | null;
  add: string;
  fee: string;
}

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

function getBillingPeriodSuggestions(): string[] {
  const now = new Date();
  const thisMonth = now.toLocaleDateString("en-US", { month: "long", year: "numeric" });
  const nextMonth = new Date(now.getFullYear(), now.getMonth() + 1, 1).toLocaleDateString("en-US", {
    month: "long",
    year: "numeric",
  });
  return [thisMonth, nextMonth];
}

function cloneDraftItems(items: DraftSOAItem[], prefix: string): DraftSOAItem[] {
  const stamp = Date.now();
  return items.map((it, idx) => ({
    ...it,
    key: `${prefix}-${idx}-${stamp}-${Math.random().toString(36).slice(2, 6)}`,
  }));
}

function sumDraftItems(items: DraftSOAItem[]): number {
  return items.reduce((sum, it) => sum + (Number(it.fee) || 0), 0);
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

  const [activeTab, setActiveTab] = useState<SOATab>("statements");
  const [soaData, setSoaData] = useState<SOAListResponse | null>(null);
  const [clubFees, setClubFees] = useState<SOAFeeItem[]>([]);
  const [parents, setParents] = useState<ParentOption[]>([]);
  const [players, setPlayers] = useState<LinkedPlayer[]>([]);
  const [loading, setLoading] = useState<boolean>(true);
  const [error, setError] = useState<string | null>(null);
  const [toast, setToast] = useState<{ type: "success" | "error"; message: string } | null>(null);

  // Filters
  const [search, setSearch] = useState<string>("");
  const [statusFilter, setStatusFilter] = useState<string>("all");
  const [typeFilter, setTypeFilter] = useState<"all" | "scholar" | "guest" | "regular">("all");

  // Club Fees workspace state
  const [newFeeName, setNewFeeName] = useState<string>("");
  const [newFeeAmount, setNewFeeAmount] = useState<string>("");
  const [newFeeBillingType, setNewFeeBillingType] = useState<SOAFeeBillingType>("fixed");
  const [newFeeSessions, setNewFeeSessions] = useState<string>("");
  const [editingFeeId, setEditingFeeId] = useState<number | null>(null);
  const [savingFee, setSavingFee] = useState<boolean>(false);
  const [deletingFee, setDeletingFee] = useState<SOAFeeItem | null>(null);
  const [deletingFeeBusy, setDeletingFeeBusy] = useState<boolean>(false);
  const [autoGenOpen, setAutoGenOpen] = useState<boolean>(false);
  const [sendingBulkEmails, setSendingBulkEmails] = useState<boolean>(false);

  // Create SOA modal state (Parent-first -> Linked Players -> Per-Player Fees)
  const [createOpen, setCreateOpen] = useState<boolean>(false);
  const [createParentId, setCreateParentId] = useState<string>("");
  const [parentLinkedPlayers, setParentLinkedPlayers] = useState<LinkedPlayer[]>([]);
  const [loadingParentPlayers, setLoadingParentPlayers] = useState<boolean>(false);
  const [selectedPlayerIds, setSelectedPlayerIds] = useState<number[]>([]);
  const [activeFeePlayerId, setActiveFeePlayerId] = useState<number | null>(null);
  const [defaultDraftItems, setDefaultDraftItems] = useState<DraftSOAItem[]>([]);
  const [itemsByPlayer, setItemsByPlayer] = useState<Record<number, DraftSOAItem[]>>({});
  const [createPeriod, setCreatePeriod] = useState<string>("");
  const [periodSuggestions, setPeriodSuggestions] = useState<string[]>([]);
  const [createDueDate, setCreateDueDate] = useState<string>("");
  const [createNotes, setCreateNotes] = useState<string>("");
  const [createSendEmail, setCreateSendEmail] = useState<boolean>(false);
  const [creating, setCreating] = useState<boolean>(false);

  // Statement Detail & Payment modal state
  const [selectedSOA, setSelectedSOA] = useState<SOARecord | null>(null);
  const [payAmount, setPayAmount] = useState<string>("");
  const [payMethod, setPayMethod] = useState<string>("GCash");
  const [payRef, setPayRef] = useState<string>("");
  const [paySubmitting, setPaySubmitting] = useState<boolean>(false);
  const [verifyingId, setVerifyingId] = useState<number | null>(null);
  const [addChargeOpen, setAddChargeOpen] = useState<boolean>(false);
  const [extraItemName, setExtraItemName] = useState<string>("");
  const [extraItemFee, setExtraItemFee] = useState<string>("");
  const [addingExtraItem, setAddingExtraItem] = useState<boolean>(false);
  const [editingItemId, setEditingItemId] = useState<number | null>(null);
  const [editingItemName, setEditingItemName] = useState<string>("");
  const [editingItemAmount, setEditingItemAmount] = useState<string>("");
  const [savingItemEdit, setSavingItemEdit] = useState<boolean>(false);
  const [deletingItem, setDeletingItem] = useState<SOAItemRecord | null>(null);
  const [deletingItemBusy, setDeletingItemBusy] = useState<boolean>(false);

  // Delete SOA confirm, Bulk Delete & Overdue reminders
  const [deletingSOA, setDeletingSOA] = useState<SOARecord | null>(null);
  const [deletingBusy, setDeletingBusy] = useState<boolean>(false);
  const [selectedSOAIds, setSelectedSOAIds] = useState<Set<number>>(new Set());
  const [bulkDeleteTargets, setBulkDeleteTargets] = useState<SOARecord[] | null>(null);
  const [bulkDeleteNotifyEmailed, setBulkDeleteNotifyEmailed] = useState<boolean>(true);
  const [bulkDeleting, setBulkDeleting] = useState<boolean>(false);
  const [bulkDeleteProgress, setBulkDeleteProgress] = useState<{
    done: number;
    total: number;
    failed: number;
  }>({ done: 0, total: 0, failed: 0 });
  const [sendingReminders, setSendingReminders] = useState<boolean>(false);
  const [sendingSOAEmail, setSendingSOAEmail] = useState<boolean>(false);

  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(null), 4000);
    return () => clearTimeout(t);
  }, [toast]);

  const loadAll = useCallback(
    async (silent = false): Promise<SOAListResponse | null> => {
      if (!silent) {
        setLoading(true);
        setError(null);
      }
      const [soasRes, feesRes, parentsRes, playersRes] = await Promise.all([
        fetchSOAs(),
        canManage ? fetchSOAFees() : Promise.resolve({ ok: true, data: [] as SOAFeeItem[] }),
        isAdmin || canManage ? fetchParents() : Promise.resolve(null),
        isAdmin || canManage ? fetchAllPlayersRoster() : Promise.resolve(null),
      ]);
      if (!silent) setLoading(false);

      let latestSoas: SOAListResponse | null = null;
      if (soasRes.ok && soasRes.data) {
        latestSoas = soasRes.data;
        setSoaData(soasRes.data);
        setSelectedSOA((prev) =>
          prev ? soasRes.data?.soas.find((s) => s.soa_id === prev.soa_id) ?? null : null
        );
      } else if (!silent) {
        setError(soasRes.message || "Failed to load Statements of Account.");
      }

      if (feesRes.ok) {
        setClubFees(feesRes.data);
      }

      if (parentsRes && parentsRes.ok) {
        setParents(parentsRes.data);
      }

      if (playersRes && playersRes.ok) {
        setPlayers(playersRes.data);
      }

      return latestSoas;
    },
    [isAdmin, canManage]
  );

  useEffect(() => {
    const t = setTimeout(() => {
      void loadAll(false);
    }, 0);
    return () => clearTimeout(t);
  }, [loadAll]);

  // Silent real-time auto-sync for SOA & Billing (every 25s + on tab return)
  useLiveSync({
    onRefresh: () => loadAll(true),
    intervalMs: 25_000,
    paused:
      createOpen ||
      autoGenOpen ||
      Boolean(selectedSOA) ||
      Boolean(deletingSOA) ||
      Boolean(deletingFee) ||
      Boolean(bulkDeleteTargets) ||
      bulkDeleting,
  });

  const rosterById = useMemo(() => {
    const map = new Map<number, LinkedPlayer>();
    for (const p of players) {
      if (p.player_user_id > 0) map.set(p.player_user_id, p);
    }
    return map;
  }, [players]);

  const loadPlayersForParent = useCallback(
    async (parentIdStr: string) => {
      setCreateParentId(parentIdStr);
      const pid = Number(parentIdStr);
      if (!pid) {
        setParentLinkedPlayers([]);
        setSelectedPlayerIds([]);
        return;
      }

      setLoadingParentPlayers(true);
      const res = await fetchParentPlayers(pid);
      setLoadingParentPlayers(false);

      const merged = new Map<number, LinkedPlayer>();
      const apiChildren = res.ok ? res.data : [];
      for (const child of apiChildren) {
        if (child.player_user_id <= 0) continue;
        const rosterMatch = rosterById.get(child.player_user_id);
        merged.set(child.player_user_id, {
          ...child,
          full_name:
            child.full_name ||
            rosterMatch?.full_name ||
            [child.first_name, child.last_name].filter(Boolean).join(" ") ||
            `Player #${child.player_user_id}`,
          age_category: child.age_category || rosterMatch?.age_category || "",
          position: child.position || rosterMatch?.position || "",
          jersey_number: child.jersey_number ?? rosterMatch?.jersey_number ?? null,
          is_scholar: Boolean(child.is_scholar || rosterMatch?.is_scholar),
        });
      }

      // Also include any roster player already tagged with this parent_user_id
      for (const p of players) {
        if (p.parent_user_id === pid && p.player_user_id > 0 && !merged.has(p.player_user_id)) {
          merged.set(p.player_user_id, p);
        }
      }

      const list = Array.from(merged.values());
      setParentLinkedPlayers(list);
      // Auto-select first linked player so 1-child parents are ready in 1 click
      if (list.length > 0) {
        const firstId = list[0].player_user_id;
        setSelectedPlayerIds([firstId]);
        setActiveFeePlayerId(firstId);
        setItemsByPlayer({
          [firstId]: cloneDraftItems(defaultDraftItems, `p${firstId}`),
        });
      } else {
        setSelectedPlayerIds([]);
        setActiveFeePlayerId(null);
        setItemsByPlayer({});
      }
    },
    [players, rosterById, defaultDraftItems]
  );

  function openCreateModal(preselectedFee?: SOAFeeItem) {
    const suggestions = getBillingPeriodSuggestions();
    setPeriodSuggestions(suggestions);
    setCreateParentId("");
    setParentLinkedPlayers([]);
    setSelectedPlayerIds([]);
    setActiveFeePlayerId(null);
    setItemsByPlayer({});
    setLoadingParentPlayers(false);
    setCreatePeriod(suggestions[0] || "");
    setCreateDueDate(getLocalTodayISO());
    setCreateNotes("");
    setCreateSendEmail(false);

    const initialItems: DraftSOAItem[] = preselectedFee
      ? [
          {
            key: `fee-${preselectedFee.fee_id}-${Date.now()}`,
            feeId: preselectedFee.fee_id,
            add: preselectedFee.name,
            fee: String(preselectedFee.fee),
          },
        ]
      : clubFees.length > 0
      ? [
          {
            key: `fee-${clubFees[0].fee_id}-${Date.now()}`,
            feeId: clubFees[0].fee_id,
            add: clubFees[0].name,
            fee: String(clubFees[0].fee),
          },
        ]
      : [{ key: `custom-${Date.now()}`, feeId: null, add: "", fee: "" }];

    setDefaultDraftItems(initialItems);
    setCreateOpen(true);
  }

  const effectiveFeePlayerId = useMemo(() => {
    if (activeFeePlayerId !== null && selectedPlayerIds.includes(activeFeePlayerId)) {
      return activeFeePlayerId;
    }
    return selectedPlayerIds[0] ?? null;
  }, [activeFeePlayerId, selectedPlayerIds]);

  const currentDraftItems = useMemo(() => {
    if (effectiveFeePlayerId === null) return defaultDraftItems;
    return itemsByPlayer[effectiveFeePlayerId] ?? defaultDraftItems;
  }, [effectiveFeePlayerId, itemsByPlayer, defaultDraftItems]);

  function updateCurrentDraftItems(updater: (prev: DraftSOAItem[]) => DraftSOAItem[]) {
    if (effectiveFeePlayerId === null) {
      setDefaultDraftItems((prev) => updater(prev));
      return;
    }
    const targetId = effectiveFeePlayerId;
    setItemsByPlayer((prev) => {
      const base = prev[targetId] ?? cloneDraftItems(defaultDraftItems, `p${targetId}`);
      return {
        ...prev,
        [targetId]: updater(base),
      };
    });
  }

  function toggleLinkedPlayerSelection(playerUserId: number) {
    const alreadySelected = selectedPlayerIds.includes(playerUserId);
    if (alreadySelected) {
      const nextIds = selectedPlayerIds.filter((id) => id !== playerUserId);
      setSelectedPlayerIds(nextIds);
      if (activeFeePlayerId === playerUserId) {
        setActiveFeePlayerId(nextIds[0] ?? null);
      }
      return;
    }

    const nextIds = [...selectedPlayerIds, playerUserId];
    setSelectedPlayerIds(nextIds);
    setItemsByPlayer((prev) => {
      if (prev[playerUserId]) return prev;
      return {
        ...prev,
        [playerUserId]: cloneDraftItems(defaultDraftItems, `p${playerUserId}`),
      };
    });
    setActiveFeePlayerId(playerUserId);
  }

  function selectAllLinkedPlayers() {
    const allIds = parentLinkedPlayers.map((c) => c.player_user_id);
    if (selectedPlayerIds.length === allIds.length && allIds.length > 0) {
      setSelectedPlayerIds([allIds[0]]);
      setActiveFeePlayerId(allIds[0]);
      return;
    }
    setSelectedPlayerIds(allIds);
    setItemsByPlayer((prev) => {
      const next = { ...prev };
      for (const id of allIds) {
        if (!next[id]) {
          next[id] = cloneDraftItems(defaultDraftItems, `p${id}`);
        }
      }
      return next;
    });
    if (allIds.length > 0 && (activeFeePlayerId === null || !allIds.includes(activeFeePlayerId))) {
      setActiveFeePlayerId(allIds[0]);
    }
  }

  function applyActivePlayerFeesToAll() {
    if (effectiveFeePlayerId === null || selectedPlayerIds.length < 2) return;
    const source = currentDraftItems;
    setItemsByPlayer((prev) => {
      const next = { ...prev };
      for (const id of selectedPlayerIds) {
        if (id === effectiveFeePlayerId) continue;
        next[id] = cloneDraftItems(source, `copy-${id}`);
      }
      return next;
    });
    setToast({
      type: "success",
      message: "Copied current fees to all selected players. You can still customize each one.",
    });
  }

  function togglePresetFeeInDraft(cf: SOAFeeItem) {
    updateCurrentDraftItems((prev) => {
      const exists = prev.some((it) => it.feeId === cf.fee_id);
      if (exists) {
        return prev.filter((it) => it.feeId !== cf.fee_id);
      }
      const cleaned = prev.filter((it) => it.add.trim() !== "" || Number(it.fee) > 0);
      return [
        ...cleaned,
        {
          key: `fee-${cf.fee_id}-${Date.now()}`,
          feeId: cf.fee_id,
          add: cf.name,
          fee: String(cf.fee),
        },
      ];
    });
  }

  function addCustomDraftRow() {
    updateCurrentDraftItems((prev) => [
      ...prev,
      {
        key: `custom-${Date.now()}-${Math.random()}`,
        feeId: null,
        add: "",
        fee: "",
      },
    ]);
  }

  const selectedCreateParent = useMemo(
    () => parents.find((p) => String(p.user_id) === createParentId) ?? null,
    [parents, createParentId]
  );

  const selectedCreatePlayers = useMemo(
    () => parentLinkedPlayers.filter((p) => selectedPlayerIds.includes(p.player_user_id)),
    [parentLinkedPlayers, selectedPlayerIds]
  );

  const activeFeePlayer = useMemo(
    () => selectedCreatePlayers.find((p) => p.player_user_id === effectiveFeePlayerId) ?? null,
    [selectedCreatePlayers, effectiveFeePlayerId]
  );

  const activePlayerTotal = useMemo(() => sumDraftItems(currentDraftItems), [currentDraftItems]);

  const combinedCreateTotal = useMemo(() => {
    if (selectedPlayerIds.length === 0) return activePlayerTotal;
    return selectedPlayerIds.reduce((sum, pid) => {
      const list = itemsByPlayer[pid] ?? defaultDraftItems;
      return sum + sumDraftItems(list);
    }, 0);
  }, [selectedPlayerIds, itemsByPlayer, defaultDraftItems, activePlayerTotal]);

  async function handleCreateSOA(e: FormEvent) {
    e.preventDefault();
    if (!createParentId) {
      setToast({ type: "error", message: "Please select a parent first." });
      return;
    }
    if (selectedPlayerIds.length === 0) {
      setToast({ type: "error", message: "Please select at least one linked player." });
      return;
    }
    if (!createPeriod.trim() || !createDueDate.trim()) {
      setToast({ type: "error", message: "Billing period and due date are required." });
      return;
    }

    const payloadsByPlayer: Array<{
      playerId: number;
      playerName: string;
      items: Array<{ description: string; amount: number }>;
    }> = [];

    for (const pid of selectedPlayerIds) {
      const rawList = itemsByPlayer[pid] ?? defaultDraftItems;
      const validItems = rawList
        .map((it) => ({
          description: it.add.trim(),
          amount: Math.max(0, Number(it.fee) || 0),
        }))
        .filter((it) => it.description !== "");

      const playerName =
        parentLinkedPlayers.find((p) => p.player_user_id === pid)?.full_name || `Player #${pid}`;

      if (validItems.length === 0) {
        setActiveFeePlayerId(pid);
        setToast({
          type: "error",
          message: `Select or enter at least one fee for ${playerName}, or uncheck them in Step 1.`,
        });
        return;
      }

      payloadsByPlayer.push({ playerId: pid, playerName, items: validItems });
    }

    setCreating(true);
    let createdCount = 0;
    let totalEmailsSent = 0;
    let reportedEmailField = false;
    let lastError = "";
    for (const entry of payloadsByPlayer) {
      const res = await createSOA({
        player_id: entry.playerId,
        billing_period: createPeriod.trim(),
        due_date: createDueDate.trim(),
        notes: createNotes.trim(),
        send_email: createSendEmail,
        items: entry.items,
      });
      if (res.ok) {
        createdCount += 1;
        if (res.data && typeof res.data.email_recipients_sent === "number") {
          reportedEmailField = true;
          totalEmailsSent += res.data.email_recipients_sent;
        }
      } else {
        lastError = res.message || `Failed to create SOA for ${entry.playerName}.`;
      }
    }
    setCreating(false);

    if (createdCount > 0) {
      setCreateOpen(false);
      setActiveTab("statements");
      const firstPlayerName = payloadsByPlayer[0]?.playerName || "player";
      const baseMsg =
        createdCount === 1
          ? `Statement of Account issued for ${firstPlayerName}`
          : `Issued ${createdCount} customized Statements of Account${
              selectedCreateParent ? ` under ${selectedCreateParent.full_name}` : ""
            }`;
      const emailSuffix = !createSendEmail
        ? "."
        : totalEmailsSent > 0
        ? ` — email sent to ${totalEmailsSent} parent recipient(s).`
        : reportedEmailField
        ? " (no parent email on file)."
        : ".";
      setToast({
        type: "success",
        message: `${baseMsg}${emailSuffix}`,
      });
      await loadAll();
      if (onDataChanged) onDataChanged();
    } else {
      setToast({ type: "error", message: lastError || "Failed to create SOA." });
    }
  }

  async function handleSaveClubFee(e: FormEvent) {
    e.preventDefault();
    const cleanName = newFeeName.trim();
    const numFee = Number(newFeeAmount);
    if (!cleanName) {
      setToast({ type: "error", message: "Please enter the fee name." });
      return;
    }
    if (newFeeAmount.trim() === "" || Number.isNaN(numFee) || numFee < 0) {
      setToast({ type: "error", message: "Please enter a valid fee amount." });
      return;
    }

    const parsedSessions =
      newFeeBillingType === "bundle" && newFeeSessions.trim() !== ""
        ? Math.max(0, Math.round(Number(newFeeSessions)))
        : null;
    if (
      newFeeBillingType === "bundle" &&
      newFeeSessions.trim() !== "" &&
      (Number.isNaN(Number(newFeeSessions)) || Number(newFeeSessions) <= 0)
    ) {
      setToast({ type: "error", message: "Sessions must be a positive number (or leave blank)." });
      return;
    }

    setSavingFee(true);
    const feePayload = {
      add: cleanName,
      fee: numFee,
      billing_type: newFeeBillingType,
      sessions: parsedSessions && parsedSessions > 0 ? parsedSessions : null,
    };
    const res = editingFeeId
      ? await updateSOAFee(editingFeeId, feePayload)
      : await createSOAFee(feePayload);
    setSavingFee(false);

    if (res.ok) {
      const wasEditing = Boolean(editingFeeId);
      setNewFeeName("");
      setNewFeeAmount("");
      setNewFeeBillingType("fixed");
      setNewFeeSessions("");
      setEditingFeeId(null);
      setToast({
        type: "success",
        message: wasEditing
          ? `Updated "${cleanName}".`
          : `Saved "${cleanName}" (${formatPeso(numFee)}).`,
      });
      const latest = await fetchSOAFees();
      if (latest.ok) setClubFees(latest.data);
    } else {
      setToast({ type: "error", message: res.message || "Failed to save fee." });
    }
  }

  async function confirmDeleteClubFee() {
    if (!deletingFee) return;
    setDeletingFeeBusy(true);
    const res = await deleteSOAFee(deletingFee.fee_id);
    setDeletingFeeBusy(false);
    if (res.ok) {
      const removed = deletingFee;
      setDeletingFee(null);
      setClubFees((prev) => prev.filter((f) => f.fee_id !== removed.fee_id));
      if (editingFeeId === removed.fee_id) {
        setEditingFeeId(null);
        setNewFeeName("");
        setNewFeeAmount("");
      }
      setToast({ type: "success", message: `Deleted "${removed.name}".` });
    } else {
      setToast({ type: "error", message: res.message || "Failed to delete fee." });
    }
  }

  async function handleAddExtraItemToSOA(e: FormEvent) {
    e.preventDefault();
    if (!selectedSOA) return;
    const cleanName = extraItemName.trim();
    const numFee = Number(extraItemFee);
    if (!cleanName || extraItemFee.trim() === "" || Number.isNaN(numFee) || numFee < 0) {
      setToast({ type: "error", message: "Enter a valid fee name and amount." });
      return;
    }
    setAddingExtraItem(true);
    const res = await addFeeToSOA(selectedSOA.soa_id, { add: cleanName, fee: numFee });
    setAddingExtraItem(false);
    if (res.ok) {
      setExtraItemName("");
      setExtraItemFee("");
      setAddChargeOpen(false);
      setToast({
        type: "success",
        message:
          res.message ||
          `Added "${cleanName}" (${formatPeso(numFee)}) to ${selectedSOA.soa_number}.`,
      });
      const latest = await loadAll();
      const refreshed = latest?.soas.find((s) => s.soa_id === selectedSOA.soa_id);
      if (refreshed) {
        setPayAmount(refreshed.balance > 0 ? String(refreshed.balance) : "");
      }
      if (onDataChanged) onDataChanged();
    } else {
      setToast({ type: "error", message: res.message || "Failed to add fee to SOA." });
    }
  }

  function startEditSOAItem(item: SOAItemRecord) {
    setAddChargeOpen(false);
    setEditingItemId(item.item_id);
    setEditingItemName(item.description);
    setEditingItemAmount(String(item.amount));
  }

  async function handleSaveEditedSOAItem(e: FormEvent) {
    e.preventDefault();
    if (!selectedSOA || editingItemId === null) return;
    const cleanName = editingItemName.trim();
    const numAmount = Number(editingItemAmount);
    if (!cleanName || editingItemAmount.trim() === "" || Number.isNaN(numAmount) || numAmount < 0) {
      setToast({ type: "error", message: "Enter a valid charge name and amount." });
      return;
    }

    const updatedItems = selectedSOA.items.map((it) =>
      it.item_id === editingItemId
        ? {
            fee_type_id: it.fee_type_id,
            fee_type: it.fee_type,
            tournament_id: it.tournament_id,
            description: cleanName,
            amount: numAmount,
          }
        : {
            fee_type_id: it.fee_type_id,
            fee_type: it.fee_type,
            tournament_id: it.tournament_id,
            description: it.description,
            amount: it.amount,
          }
    );

    setSavingItemEdit(true);
    const res = await updateSOA(selectedSOA.soa_id, {
      billing_period: selectedSOA.billing_period,
      due_date: selectedSOA.due_date,
      notes: selectedSOA.notes,
      send_email: true,
      items: updatedItems,
    });
    setSavingItemEdit(false);

    if (res.ok) {
      setEditingItemId(null);
      setEditingItemName("");
      setEditingItemAmount("");
      const sentCount = Number(res.data?.email_recipients_sent ?? 0);
      setToast({
        type: "success",
        message:
          res.message ||
          `Updated charge "${cleanName}" (${formatPeso(numAmount)})${
            sentCount > 0 ? ` — revised SOA emailed to ${sentCount} parent(s).` : "."
          }`,
      });
      const latest = await loadAll();
      const refreshed = latest?.soas.find((s) => s.soa_id === selectedSOA.soa_id);
      if (refreshed) {
        setPayAmount(refreshed.balance > 0 ? String(refreshed.balance) : "");
      }
      if (onDataChanged) onDataChanged();
    } else {
      setToast({ type: "error", message: res.message || "Failed to update charge." });
    }
  }

  async function confirmDeleteSOAItem() {
    if (!selectedSOA || !deletingItem) return;
    if (selectedSOA.items.length <= 1) {
      setDeletingItem(null);
      setToast({
        type: "error",
        message: "An SOA must have at least 1 charge. Edit this item or delete the whole SOA.",
      });
      return;
    }

    const remainingItems = selectedSOA.items
      .filter((it) => it.item_id !== deletingItem.item_id)
      .map((it) => ({
        fee_type_id: it.fee_type_id,
        fee_type: it.fee_type,
        tournament_id: it.tournament_id,
        description: it.description,
        amount: it.amount,
      }));

    setDeletingItemBusy(true);
    const res = await updateSOA(selectedSOA.soa_id, {
      billing_period: selectedSOA.billing_period,
      due_date: selectedSOA.due_date,
      notes: selectedSOA.notes,
      send_email: true,
      items: remainingItems,
    });
    setDeletingItemBusy(false);

    if (res.ok) {
      const removed = deletingItem;
      setDeletingItem(null);
      if (editingItemId === removed.item_id) {
        setEditingItemId(null);
      }
      const sentCount = Number(res.data?.email_recipients_sent ?? 0);
      setToast({
        type: "success",
        message:
          res.message ||
          `Removed "${removed.description}" (${formatPeso(removed.amount)})${
            sentCount > 0 ? ` — revised SOA emailed to ${sentCount} parent(s).` : "."
          }`,
      });
      const latest = await loadAll();
      const refreshed = latest?.soas.find((s) => s.soa_id === selectedSOA.soa_id);
      if (refreshed) {
        setPayAmount(refreshed.balance > 0 ? String(refreshed.balance) : "");
      }
      if (onDataChanged) onDataChanged();
    } else {
      setToast({ type: "error", message: res.message || "Failed to remove charge." });
    }
  }

  function openDetailModal(soa: SOARecord) {
    setSelectedSOA(soa);
    setPayAmount(soa.balance > 0 ? String(soa.balance) : "");
    setPayMethod("GCash");
    setPayRef("");
    setAddChargeOpen(false);
    setExtraItemName("");
    setExtraItemFee("");
    setEditingItemId(null);
    setEditingItemName("");
    setEditingItemAmount("");
    setDeletingItem(null);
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
      setToast({ type: "success", message: "Payment verified and deducted from balance." });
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

  async function handleRejectPayment(paymentId: number) {
    setVerifyingId(paymentId);
    const res = await rejectSOAPayment(paymentId);
    setVerifyingId(null);
    if (res.ok) {
      setToast({ type: "success", message: "Unverified payment rejected and removed." });
      const latest = await loadAll();
      const refreshed = selectedSOA
        ? latest?.soas.find((s) => s.soa_id === selectedSOA.soa_id)
        : undefined;
      if (refreshed) {
        setPayAmount(refreshed.balance > 0 ? String(refreshed.balance) : "");
      }
      if (onDataChanged) onDataChanged();
    } else {
      setToast({ type: "error", message: res.message || "Failed to reject payment." });
    }
  }

  async function handleSendOverdueReminders(specificSoaId?: number, force = false) {
    setSendingReminders(true);
    const res = await sendOverdueSOAReminders({
      ...(specificSoaId ? { soa_id: specificSoaId } : {}),
      force,
    });
    setSendingReminders(false);
    if (res.ok) {
      setToast({
        type: "success",
        message: res.data?.message || "Overdue payment reminders processed.",
      });
      await loadAll();
    } else {
      setToast({
        type: "error",
        message: res.message || "Failed to send overdue reminders.",
      });
    }
  }

  async function handleSendSingleSOAEmail(soa: SOARecord, revised = false) {
    setSendingSOAEmail(true);
    const res = await sendSOAEmail(soa.soa_id, { revised });
    setSendingSOAEmail(false);
    if (res.ok) {
      setToast({
        type: "success",
        message:
          res.data?.message ||
          res.message ||
          `Emailed ${soa.soa_number} to linked parent(s).`,
      });
    } else {
      setToast({
        type: "error",
        message: res.message || "Failed to send SOA email.",
      });
    }
  }

  async function confirmDeleteSOA() {
    if (!deletingSOA) return;
    setDeletingBusy(true);
    const res = await deleteSOA(deletingSOA.soa_id, deletingSOA.is_emailed);
    setDeletingBusy(false);
    if (res.ok) {
      const deletedId = deletingSOA.soa_id;
      setDeletingSOA(null);
      setSelectedSOAIds((prev) => {
        if (!prev.has(deletedId)) return prev;
        const next = new Set(prev);
        next.delete(deletedId);
        return next;
      });
      if (selectedSOA?.soa_id === deletedId) setSelectedSOA(null);
      setToast({
        type: "success",
        message: res.message || `Deleted ${deletingSOA.soa_number}.`,
      });
      await loadAll();
      if (onDataChanged) onDataChanged();
    } else {
      setToast({ type: "error", message: res.message || "Failed to delete SOA." });
    }
  }

  function toggleSelectSOA(soaId: number) {
    setSelectedSOAIds((prev) => {
      const next = new Set(prev);
      if (next.has(soaId)) next.delete(soaId);
      else next.add(soaId);
      return next;
    });
  }

  function openBulkDeleteModal(targets: SOARecord[]) {
    if (targets.length === 0) return;
    setBulkDeleteTargets(targets);
    setBulkDeleteNotifyEmailed(targets.some((s) => s.is_emailed));
    setBulkDeleteProgress({ done: 0, total: targets.length, failed: 0 });
  }

  async function confirmBulkDelete() {
    if (!bulkDeleteTargets || bulkDeleteTargets.length === 0 || bulkDeleting) return;
    const targets = [...bulkDeleteTargets];
    const total = targets.length;
    setBulkDeleting(true);
    setBulkDeleteProgress({ done: 0, total, failed: 0 });

    const BATCH_SIZE = 6;
    let done = 0;
    let failed = 0;
    const deletedIds = new Set<number>();

    for (let i = 0; i < targets.length; i += BATCH_SIZE) {
      const batch = targets.slice(i, i + BATCH_SIZE);
      const results = await Promise.all(
        batch.map(async (soa) => {
          const shouldEmail = soa.is_emailed && bulkDeleteNotifyEmailed;
          const res = await deleteSOA(soa.soa_id, shouldEmail);
          return { soaId: soa.soa_id, ok: res.ok };
        })
      );
      for (const r of results) {
        done += 1;
        if (r.ok) deletedIds.add(r.soaId);
        else failed += 1;
      }
      setBulkDeleteProgress({ done, total, failed });
    }

    setBulkDeleting(false);
    setBulkDeleteTargets(null);
    setSelectedSOAIds((prev) => {
      const next = new Set(prev);
      for (const id of deletedIds) next.delete(id);
      return next;
    });
    if (selectedSOA && deletedIds.has(selectedSOA.soa_id)) {
      setSelectedSOA(null);
    }

    const deletedCount = deletedIds.size;
    if (failed === 0) {
      setToast({
        type: "success",
        message: `Deleted ${deletedCount} Statement${deletedCount === 1 ? "" : "s"} of Account.`,
      });
    } else if (deletedCount > 0) {
      setToast({
        type: "error",
        message: `Deleted ${deletedCount} of ${total} statement(s); ${failed} failed. Please refresh and try again.`,
      });
    } else {
      setToast({
        type: "error",
        message: `Failed to delete ${total} statement(s). Please try again.`,
      });
    }

    await loadAll();
    if (onDataChanged) onDataChanged();
  }

  const allSOAs = useMemo(() => soaData?.soas ?? [], [soaData?.soas]);

  const statusCounts = useMemo(() => {
    const counts = { all: allSOAs.length, unpaid: 0, partial: 0, overdue: 0, paid: 0 };
    for (const s of allSOAs) {
      const st = s.status.toLowerCase();
      if (st === "paid") counts.paid += 1;
      else if (st === "partial") counts.partial += 1;
      else if (st === "overdue") counts.overdue += 1;
      else counts.unpaid += 1;
    }
    return counts;
  }, [allSOAs]);

  const filteredSOAs = useMemo(() => {
    const q = search.trim().toLowerCase();
    return allSOAs.filter((s) => {
      if (statusFilter !== "all" && s.status.toLowerCase() !== statusFilter.toLowerCase()) {
        return false;
      }
      if (typeFilter === "scholar" && !s.is_scholar) return false;
      if (typeFilter === "guest" && (s.is_scholar || !s.is_guest)) return false;
      if (typeFilter === "regular" && (s.is_scholar || Boolean(s.is_guest))) return false;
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
  }, [allSOAs, statusFilter, typeFilter, search]);

  const filteredSelectedSOAs = useMemo(
    () => filteredSOAs.filter((s) => selectedSOAIds.has(s.soa_id)),
    [filteredSOAs, selectedSOAIds]
  );

  const allVisibleSelected =
    filteredSOAs.length > 0 && filteredSelectedSOAs.length === filteredSOAs.length;

  const isFilteredView =
    search.trim() !== "" || statusFilter !== "all" || typeFilter !== "all";

  function toggleSelectAllVisible() {
    setSelectedSOAIds((prev) => {
      const next = new Set(prev);
      if (allVisibleSelected) {
        for (const s of filteredSOAs) next.delete(s.soa_id);
      } else {
        for (const s of filteredSOAs) next.add(s.soa_id);
      }
      return next;
    });
  }

  const bulkDeleteSummary = useMemo(() => {
    const list = bulkDeleteTargets ?? [];
    let unsentCount = 0;
    let emailedCount = 0;
    let paidOrPartialCount = 0;
    for (const s of list) {
      if (s.is_emailed) emailedCount += 1;
      else unsentCount += 1;
      if (s.amount_paid > 0 || s.payments.length > 0) paidOrPartialCount += 1;
    }
    return { total: list.length, unsentCount, emailedCount, paidOrPartialCount };
  }, [bulkDeleteTargets]);

  const kpi = useMemo(() => {
    const totalBilled = soaData?.summary.total_billed ?? 0;
    const totalPaid = soaData?.summary.total_paid ?? 0;
    const totalBalance = soaData?.summary.total_balance ?? 0;
    const pendingCount = allSOAs.filter((s) => s.status.toLowerCase() !== "paid").length;
    const overdueCount = allSOAs.filter((s) => s.status.toLowerCase() === "overdue").length;
    const unverifiedPayments = allSOAs.reduce(
      (sum, s) => sum + s.payments.filter((p) => !p.is_verified).length,
      0
    );
    const unsentCount = allSOAs.filter((s) => !s.is_emailed).length;
    const collectionRate = totalBilled > 0 ? Math.min(100, Math.round((totalPaid / totalBilled) * 100)) : 0;
    return {
      totalBilled,
      totalPaid,
      totalBalance,
      pendingCount,
      overdueCount,
      unsentCount,
      unverifiedPayments,
      collectionRate,
    };
  }, [soaData, allSOAs]);

  async function handleSendUnsentSOAEmails() {
    setSendingBulkEmails(true);
    const res = await sendBulkSOAEmails({ only_unsent: true });
    setSendingBulkEmails(false);
    if (res.ok) {
      setToast({
        type: "success",
        message: res.data?.message || res.message || "Sent unsent SOA emails.",
      });
      await loadAll();
    } else {
      setToast({
        type: "error",
        message: res.message || "Failed to send unsent SOA emails.",
      });
    }
  }

  return (
    <div className="space-y-4 sm:space-y-5">
      {/* ==================== HERO BANNER ==================== */}
      <div className="relative overflow-hidden rounded-2xl border border-sky-400/35 bg-[#06184c] p-4 shadow-[0_16px_44px_-14px_rgba(37,99,235,0.55)] sm:p-5">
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
          <div className="flex items-center gap-3.5 sm:gap-4">
            <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl bg-gradient-to-br from-sky-400 via-blue-500 to-blue-700 text-white shadow-[0_0_24px_rgba(56,189,248,0.6)] sm:h-12 sm:w-12">
              <ReceiptIcon className="h-6 w-6" />
            </span>
            <div>
              <h2 className="text-lg font-extrabold tracking-tight text-white sm:text-2xl">
                SOA &amp; Billing
              </h2>
              <p className="text-xs text-blue-100/80 sm:text-sm">
                {isParent
                  ? "Review your children's billing statements and submit payment references."
                  : "Set your club fees, bill players in seconds, and verify incoming payments."}
              </p>
            </div>
          </div>

          {canManage && (
            <div className="flex flex-wrap items-center gap-2">
              {kpi.unsentCount > 0 && (
                <button
                  type="button"
                  disabled={sendingBulkEmails}
                  onClick={() => void handleSendUnsentSOAEmails()}
                  className="inline-flex items-center gap-1.5 rounded-xl border border-emerald-400/50 bg-emerald-500/20 px-3.5 py-2.5 text-xs font-bold text-emerald-100 transition hover:bg-emerald-500/35 disabled:opacity-50"
                >
                  <MailIcon className="h-4 w-4 text-emerald-300" />
                  {sendingBulkEmails
                    ? "Sending..."
                    : `Send SOA Emails (${kpi.unsentCount})`}
                </button>
              )}
              {kpi.overdueCount > 0 && (
                <button
                  type="button"
                  disabled={sendingReminders}
                  onClick={() => void handleSendOverdueReminders()}
                  className="inline-flex items-center gap-1.5 rounded-xl border border-amber-400/50 bg-amber-500/20 px-3.5 py-2.5 text-xs font-bold text-amber-100 transition hover:bg-amber-500/35 disabled:opacity-50"
                >
                  <MailIcon className="h-4 w-4 text-amber-300" />
                  {sendingReminders ? "Sending..." : `Email Overdue (${kpi.overdueCount})`}
                </button>
              )}
              <button
                type="button"
                onClick={() => setAutoGenOpen(true)}
                className="inline-flex items-center gap-1.5 rounded-xl border border-sky-300/50 bg-sky-500/20 px-3.5 py-2.5 text-xs font-bold text-sky-100 transition hover:bg-sky-500/35"
              >
                <ReceiptIcon className="h-4 w-4 text-sky-300" />
                Auto-Generate SOA
              </button>
              <button
                type="button"
                onClick={() => openCreateModal()}
                className="inline-flex items-center gap-1.5 rounded-xl bg-gradient-to-r from-blue-600 to-sky-400 px-4 py-2.5 text-xs font-bold text-white shadow-[0_0_22px_rgba(56,189,248,0.65)] transition hover:from-blue-500 hover:to-sky-300"
              >
                <PlusIcon className="h-4 w-4" />
                Create SOA
              </button>
            </div>
          )}
        </div>
      </div>

      {/* ==================== 4 KPI CARDS (WITH ICON TILES) ==================== */}
      <div className="grid grid-cols-2 gap-3 sm:gap-3.5 lg:grid-cols-4">
        <div className="dash-card flex min-w-0 items-center gap-3 rounded-2xl p-3.5 sm:p-4">
          <span className="hidden h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br from-sky-400 to-blue-600 text-white shadow-[0_0_16px_rgba(56,189,248,0.45)] sm:flex">
            <ReceiptIcon className="h-5 w-5" />
          </span>
          <div className="min-w-0">
            <p className="text-[10.5px] font-semibold uppercase tracking-wider text-blue-200/75">
              Total Billed
            </p>
            <p className="mt-0.5 truncate text-base font-extrabold text-white sm:text-xl">
              {formatPeso(kpi.totalBilled)}
            </p>
            <p className="text-[11px] text-sky-300">{soaData?.count ?? 0} statement(s)</p>
          </div>
        </div>

        <div className="dash-card flex min-w-0 items-center gap-3 rounded-2xl p-3.5 sm:p-4">
          <span className="hidden h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br from-emerald-400 to-green-600 text-white shadow-[0_0_16px_rgba(16,185,129,0.45)] sm:flex">
            <CheckIcon className="h-5 w-5" />
          </span>
          <div className="min-w-0">
            <p className="text-[10.5px] font-semibold uppercase tracking-wider text-blue-200/75">
              Collected
            </p>
            <p className="mt-0.5 truncate text-base font-extrabold text-emerald-300 sm:text-xl">
              {formatPeso(kpi.totalPaid)}
            </p>
            <p className="text-[11px] text-emerald-200/80">{kpi.collectionRate}% collected</p>
          </div>
        </div>

        <div className="dash-card flex min-w-0 items-center gap-3 rounded-2xl p-3.5 sm:p-4">
          <span className="hidden h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br from-amber-400 to-orange-500 text-white shadow-[0_0_16px_rgba(245,158,11,0.45)] sm:flex">
            <ClockIcon className="h-5 w-5" />
          </span>
          <div className="min-w-0">
            <p className="text-[10.5px] font-semibold uppercase tracking-wider text-blue-200/75">
              Balance Due
            </p>
            <p className="mt-0.5 truncate text-base font-extrabold text-amber-300 sm:text-xl">
              {formatPeso(kpi.totalBalance)}
            </p>
            <p className="text-[11px] text-amber-200/80">Remaining payable</p>
          </div>
        </div>

        <div className="dash-card flex min-w-0 items-center gap-3 rounded-2xl p-3.5 sm:p-4">
          <span className="hidden h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br from-rose-400 to-red-600 text-white shadow-[0_0_16px_rgba(244,63,94,0.45)] sm:flex">
            <BellIcon className="h-5 w-5" />
          </span>
          <div className="min-w-0">
            <p className="text-[10.5px] font-semibold uppercase tracking-wider text-blue-200/75">
              Unpaid / Overdue
            </p>
            <p className="mt-0.5 truncate text-base font-extrabold text-rose-300 sm:text-xl">
              {kpi.pendingCount}
            </p>
            <p className="truncate text-[11px] text-rose-200/80">
              {kpi.unverifiedPayments > 0
                ? `${kpi.unverifiedPayments} to verify`
                : kpi.overdueCount > 0
                ? `${kpi.overdueCount} overdue`
                : "No overdue"}
            </p>
          </div>
        </div>
      </div>

      {/* Feedback Toast */}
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

      {error && (
        <div className="rounded-xl border border-rose-400/40 bg-rose-500/15 px-4 py-3 text-sm text-rose-200">
          {error}
        </div>
      )}

      {/* ==================== ADMIN WORKSPACE TABS (STATEMENTS vs CLUB FEES) ==================== */}
      {canManage && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-blue-400/25 bg-[#041033]/85 p-2 shadow-[0_10px_28px_-14px_rgba(37,99,235,0.45)]">
          <div className="inline-flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              onClick={() => setActiveTab("statements")}
              className={`inline-flex items-center gap-2 rounded-xl px-4 py-2 text-xs font-bold transition ${
                activeTab === "statements"
                  ? "bg-gradient-to-r from-blue-600 to-sky-500 text-white shadow-[0_0_16px_rgba(56,189,248,0.45)]"
                  : "text-blue-200/80 hover:bg-blue-500/15 hover:text-white"
              }`}
            >
              <ReceiptIcon className="h-4 w-4" />
              Player Statements
              <span
                className={`rounded-full px-2 py-0.5 text-[10px] font-bold ${
                  activeTab === "statements" ? "bg-white/20 text-white" : "bg-sky-500/20 text-sky-300"
                }`}
              >
                {allSOAs.length}
              </span>
            </button>
            <button
              type="button"
              onClick={() => setActiveTab("fees")}
              className={`inline-flex items-center gap-2 rounded-xl px-4 py-2 text-xs font-bold transition ${
                activeTab === "fees"
                  ? "bg-gradient-to-r from-emerald-600 to-teal-500 text-white shadow-[0_0_16px_rgba(16,185,129,0.45)]"
                  : "text-blue-200/80 hover:bg-blue-500/15 hover:text-white"
              }`}
            >
              <ClipboardCheckIcon className="h-4 w-4" />
              Club Fees
              <span
                className={`rounded-full px-2 py-0.5 text-[10px] font-bold ${
                  activeTab === "fees" ? "bg-white/20 text-white" : "bg-emerald-500/20 text-emerald-300"
                }`}
              >
                {clubFees.length}
              </span>
            </button>
          </div>

          <p className="hidden px-2 text-[11px] text-blue-200/70 md:block">
            {activeTab === "fees"
              ? "Fees saved here become 1-click checkboxes when creating a player's SOA."
              : allSOAs.length === 0
              ? "Step 1: Set prices in Club Fees • Step 2: Click Create SOA to bill a player."
              : "Click any statement to inspect charges, add extra fees, or record payment."}
          </p>
        </div>
      )}

      {/* ==================== TAB 1: PLAYER STATEMENTS ==================== */}
      {(!canManage || activeTab === "statements") && (
        <div className="space-y-4 sm:space-y-5">
          {/* MAIN LEDGER (Full-Width so table never squeezes or splits U-14 / Actions) */}
          <div className="min-w-0 space-y-4">
            {/* Status Filter Pills + Search */}
            <div className="dash-card space-y-3 rounded-2xl p-3.5 sm:p-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-1.5">
                  {(
                    [
                      { key: "all", label: "All", count: statusCounts.all },
                      { key: "Unpaid", label: "Unpaid", count: statusCounts.unpaid },
                      { key: "Partial", label: "Partial", count: statusCounts.partial },
                      { key: "Overdue", label: "Overdue", count: statusCounts.overdue },
                      { key: "Paid", label: "Paid", count: statusCounts.paid },
                    ] as const
                  ).map((pill) => {
                    const active = statusFilter.toLowerCase() === pill.key.toLowerCase();
                    return (
                      <button
                        key={pill.key}
                        type="button"
                        onClick={() => setStatusFilter(pill.key)}
                        className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-[11px] font-bold transition ${
                          active
                            ? "border-sky-300/80 bg-gradient-to-r from-blue-600 to-sky-500 text-white shadow-[0_0_12px_rgba(56,189,248,0.45)]"
                            : "border-blue-400/20 bg-[#040f30]/80 text-blue-200/80 hover:border-sky-400/45 hover:text-white"
                        }`}
                      >
                        <span>{pill.label}</span>
                        <span
                          className={`rounded-full px-1.5 py-0.2 text-[10px] ${
                            active ? "bg-white/20 text-white" : "bg-blue-900/70 text-blue-200/80"
                          }`}
                        >
                          {pill.count}
                        </span>
                      </button>
                    );
                  })}
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  {canDelete && filteredSOAs.length > 0 && (
                    <>
                      {filteredSelectedSOAs.length > 0 ? (
                        <>
                          <button
                            type="button"
                            onClick={() => setSelectedSOAIds(new Set())}
                            className="inline-flex items-center rounded-xl border border-blue-400/25 bg-[#040f30]/90 px-2.5 py-1.5 text-xs font-semibold text-blue-200 transition hover:border-sky-400/50 hover:text-white"
                          >
                            Clear ({filteredSelectedSOAs.length})
                          </button>
                          <button
                            type="button"
                            disabled={loading || bulkDeleting}
                            onClick={() => openBulkDeleteModal(filteredSelectedSOAs)}
                            className="inline-flex items-center gap-1.5 rounded-xl border border-rose-400/50 bg-rose-500/20 px-3 py-1.5 text-xs font-bold text-rose-100 transition hover:bg-rose-500/35 hover:text-white disabled:opacity-50"
                          >
                            <TrashIcon className="h-3.5 w-3.5 text-rose-300" />
                            Delete Selected ({filteredSelectedSOAs.length})
                          </button>
                        </>
                      ) : (
                        <button
                          type="button"
                          disabled={loading || bulkDeleting}
                          onClick={() => openBulkDeleteModal(filteredSOAs)}
                          className="inline-flex items-center gap-1.5 rounded-xl border border-rose-400/45 bg-rose-500/15 px-3 py-1.5 text-xs font-bold text-rose-200 transition hover:bg-rose-500/30 hover:text-white disabled:opacity-50"
                        >
                          <TrashIcon className="h-3.5 w-3.5 text-rose-300" />
                          {isFilteredView
                            ? `Delete Shown (${filteredSOAs.length})`
                            : `Delete All (${filteredSOAs.length})`}
                        </button>
                      )}
                    </>
                  )}
                  <button
                    type="button"
                    onClick={() => void loadAll()}
                    disabled={loading || bulkDeleting}
                    className="inline-flex items-center gap-1.5 rounded-xl border border-blue-400/30 bg-[#040f30]/90 px-3 py-1.5 text-xs font-bold text-sky-200 transition hover:border-sky-400/60 hover:text-white disabled:opacity-50"
                  >
                    <RefreshIcon className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`} />
                    Refresh
                  </button>
                </div>
              </div>

              <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
                <div className="relative flex-1">
                  <SearchIcon className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-blue-300/70" />
                  <input
                    type="search"
                    value={search}
                    onChange={(e) => setSearch(e.target.value)}
                    placeholder="Search player name, SOA #, billing period, or parent..."
                    className="w-full rounded-xl border border-blue-400/25 bg-[#040f30]/90 py-2 pl-9 pr-3.5 text-xs text-white placeholder:text-blue-200/55 focus:border-sky-400 focus:outline-none sm:text-sm"
                  />
                </div>
                {!isParent && (
                  <CustomSelect
                    ariaLabel="Filter by player type"
                    value={typeFilter}
                    onChange={(v) => setTypeFilter(v as "all" | "scholar" | "guest" | "regular")}
                    size="sm"
                    className="w-full sm:w-[165px]"
                    options={[
                      { value: "all", label: "All Players" },
                      { value: "regular", label: "Regular Players" },
                      { value: "guest", label: "Guest Players" },
                      { value: "scholar", label: "★ Full Scholars" },
                    ]}
                  />
                )}
              </div>
            </div>

            {/* Statements Card */}
            <div className="dash-card overflow-hidden rounded-2xl">
              {loading ? (
                <div className="py-16 text-center text-sm text-blue-200/75">
                  Loading Statements of Account...
                </div>
              ) : filteredSOAs.length === 0 ? (
                allSOAs.length === 0 && canManage ? (
                  /* Guided 2-Step Onboarding when Club has 0 SOAs */
                  <div className="p-6 sm:p-8">
                    <div className="mx-auto max-w-xl text-center">
                      <span className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl bg-sky-500/15 text-sky-400 ring-1 ring-sky-400/35">
                        <ReceiptIcon className="h-6 w-6" />
                      </span>
                      <h3 className="mt-3 text-base font-extrabold text-white sm:text-lg">
                        Ready to Issue Your First Statement of Account
                      </h3>
                      <p className="mt-1 text-xs text-blue-200/75">
                        Follow these 2 simple steps to start billing players cleanly:
                      </p>
                    </div>

                    <div className="mx-auto mt-5 grid max-w-2xl gap-3 sm:grid-cols-2">
                      <div className="flex flex-col justify-between rounded-2xl border border-emerald-400/30 bg-[#040f30]/85 p-4">
                        <div>
                          <div className="flex items-center justify-between gap-2">
                            <span className="rounded-full bg-emerald-500/20 px-2.5 py-0.5 text-[10.5px] font-bold text-emerald-300">
                              Step 1
                            </span>
                            {clubFees.length > 0 && (
                              <span className="inline-flex items-center gap-1 text-[11px] font-bold text-emerald-300">
                                <CheckIcon className="h-3.5 w-3.5" />
                                {clubFees.length} saved
                              </span>
                            )}
                          </div>
                          <p className="mt-2.5 text-sm font-bold text-white">Set Your Club Fees</p>
                          <p className="mt-1 text-xs text-blue-200/75">
                            {clubFees.length > 0
                              ? `You already have ${clubFees.length} payable(s) saved (${clubFees
                                  .slice(0, 2)
                                  .map((f) => f.name)
                                  .join(", ")}${clubFees.length > 2 ? "..." : ""}).`
                              : "Add reusable fees like Monthly Training, Jersey, or Tournament Fee."}
                          </p>
                        </div>
                        <button
                          type="button"
                          onClick={() => setActiveTab("fees")}
                          className="mt-4 inline-flex w-full items-center justify-center gap-1.5 rounded-xl border border-emerald-400/45 bg-emerald-500/15 px-3.5 py-2 text-xs font-bold text-emerald-200 transition hover:bg-emerald-500/30 hover:text-white"
                        >
                          <ClipboardCheckIcon className="h-4 w-4" />
                          {clubFees.length > 0 ? "View / Edit Club Fees" : "Add Club Fees"}
                        </button>
                      </div>

                      <div className="flex flex-col justify-between rounded-2xl border border-sky-400/40 bg-gradient-to-b from-blue-900/35 to-[#040f30]/90 p-4">
                        <div>
                          <span className="rounded-full bg-sky-500/25 px-2.5 py-0.5 text-[10.5px] font-bold text-sky-200">
                            Step 2
                          </span>
                          <p className="mt-2.5 text-sm font-bold text-white">Create a Player SOA</p>
                          <p className="mt-1 text-xs text-blue-200/75">
                            Pick a player, check which fees apply, set the due date, and issue their
                            statement immediately.
                          </p>
                        </div>
                        <button
                          type="button"
                          onClick={() => openCreateModal()}
                          className="mt-4 inline-flex w-full items-center justify-center gap-1.5 rounded-xl bg-gradient-to-r from-blue-600 to-sky-400 px-3.5 py-2 text-xs font-bold text-white shadow-[0_0_18px_rgba(56,189,248,0.5)] transition hover:from-blue-500 hover:to-sky-300"
                        >
                          <PlusIcon className="h-4 w-4" />
                          Create First SOA
                        </button>
                      </div>
                    </div>
                  </div>
                ) : (
                  <div className="flex flex-col items-center justify-center px-4 py-14 text-center">
                    <span className="flex h-12 w-12 items-center justify-center rounded-2xl bg-sky-500/15 text-sky-400 ring-1 ring-sky-400/30">
                      <ReceiptIcon className="h-6 w-6" />
                    </span>
                    <p className="mt-3 text-sm font-bold text-white">
                      {allSOAs.length > 0
                        ? "No matching statements"
                        : "No Statements of Account yet"}
                    </p>
                    <p className="mt-1 max-w-sm text-xs text-blue-200/70">
                      {allSOAs.length > 0
                        ? "Try clearing your search or choosing a different status filter."
                        : "No billing statements have been issued for your linked children yet."}
                    </p>
                    {allSOAs.length > 0 && (
                      <button
                        type="button"
                        onClick={() => {
                          setSearch("");
                          setStatusFilter("all");
                          setTypeFilter("all");
                        }}
                        className="mt-3 rounded-xl border border-sky-400/40 bg-sky-500/15 px-3.5 py-1.5 text-xs font-bold text-sky-200 hover:bg-sky-500/30"
                      >
                        Reset Filters
                      </button>
                    )}
                  </div>
                )
              ) : (
                <>
                  {/* Mobile SOA Cards (< md) */}
                  <div className="divide-y divide-blue-400/15 md:hidden">
                    {canDelete && filteredSOAs.length > 0 && (
                      <div className="flex items-center justify-between gap-2 bg-blue-950/50 px-3.5 py-2.5">
                        <button
                          type="button"
                          onClick={toggleSelectAllVisible}
                          className="inline-flex cursor-pointer items-center gap-2 text-xs font-semibold text-blue-100"
                        >
                          <span
                            className={`flex h-4 w-4 shrink-0 items-center justify-center rounded border transition ${
                              allVisibleSelected
                                ? "border-sky-300 bg-sky-500 text-white shadow-[0_0_10px_rgba(56,189,248,0.55)]"
                                : "border-blue-400/45 bg-[#040f30]"
                            }`}
                          >
                            {allVisibleSelected && <CheckIcon className="h-3 w-3" />}
                          </span>
                          <span>
                            {allVisibleSelected
                              ? `All ${filteredSOAs.length} selected`
                              : `Select all (${filteredSOAs.length})`}
                          </span>
                        </button>
                        {filteredSelectedSOAs.length > 0 && (
                          <button
                            type="button"
                            onClick={() => openBulkDeleteModal(filteredSelectedSOAs)}
                            className="inline-flex items-center gap-1 rounded-lg border border-rose-400/45 bg-rose-500/20 px-2.5 py-1 text-[11px] font-bold text-rose-100"
                          >
                            <TrashIcon className="h-3 w-3 text-rose-300" />
                            Delete ({filteredSelectedSOAs.length})
                          </button>
                        )}
                      </div>
                    )}
                    {filteredSOAs.map((soa) => {
                      const unverifiedCount = soa.payments.filter((p) => !p.is_verified).length;
                      const isRowChecked = selectedSOAIds.has(soa.soa_id);
                      return (
                        <div
                          key={soa.soa_id}
                          className={`space-y-2.5 p-3.5 transition ${
                            isRowChecked ? "bg-rose-500/[0.07]" : ""
                          }`}
                        >
                          <div className="flex items-start justify-between gap-2">
                            <div className="flex min-w-0 items-start gap-2.5">
                              {canDelete && (
                                <button
                                  type="button"
                                  role="checkbox"
                                  aria-checked={isRowChecked}
                                  aria-label={`Select ${soa.soa_number}`}
                                  onClick={() => toggleSelectSOA(soa.soa_id)}
                                  className={`mt-1 flex h-4 w-4 shrink-0 items-center justify-center rounded border transition ${
                                    isRowChecked
                                      ? "border-sky-300 bg-sky-500 text-white shadow-[0_0_10px_rgba(56,189,248,0.55)]"
                                      : "border-blue-400/45 bg-[#040f30] hover:border-sky-400/80"
                                  }`}
                                >
                                  {isRowChecked && <CheckIcon className="h-3 w-3" />}
                                </button>
                              )}
                              <div className="min-w-0">
                                <div className="flex flex-wrap items-center gap-1.5">
                                  <span className="truncate text-sm font-bold text-white">
                                    {soa.player_name}
                                  </span>
                                  {soa.is_scholar && (
                                    <span className="rounded-full border border-amber-400/50 bg-amber-500/20 px-1.5 py-0.5 text-[9.5px] font-bold text-amber-200">
                                      ★ Scholar
                                    </span>
                                  )}
                                  {!soa.is_scholar && soa.is_guest && (
                                    <span className="rounded-full border border-fuchsia-400/50 bg-fuchsia-500/20 px-1.5 py-0.5 text-[9.5px] font-bold text-fuchsia-200">
                                      Guest
                                    </span>
                                  )}
                                </div>
                                <p className="mt-0.5 font-mono text-[11px] text-sky-300/90">
                                  {soa.soa_number} • {soa.billing_period}
                                </p>
                                <p className="text-[11px] text-blue-200/70">
                                  Due {formatDateLabel(soa.due_date)}
                                </p>
                              </div>
                            </div>
                            <div className="flex shrink-0 flex-col items-end gap-1">
                              <span
                                className={`inline-flex rounded-full border px-2.5 py-0.5 text-[10.5px] font-bold ${statusPillClass(soa.status)}`}
                              >
                                {soa.status}
                              </span>
                              {unverifiedCount > 0 && (
                                <span className="text-[10px] font-semibold text-sky-300">
                                  {unverifiedCount} to verify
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
                              {soa.balance > 0 && (canPay || isAdmin)
                                ? isParent
                                  ? "Pay / View Details"
                                  : "View / Pay"
                                : "View Receipt"}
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

                  {/* Desktop Table (>= md) — Full-width layout that NEVER clips or breaks badges */}
                  <div className="sidebar-scroll hidden overflow-x-auto md:block">
                    <table className="w-full text-left text-xs">
                      <thead>
                        <tr className="border-b border-blue-400/15 bg-blue-950/60 text-[11px] font-semibold uppercase tracking-wider text-blue-200/75">
                          {canDelete && (
                            <th className="w-10 py-3 pl-4 pr-1">
                              <button
                                type="button"
                                role="checkbox"
                                aria-checked={allVisibleSelected}
                                aria-label="Select all visible statements"
                                onClick={toggleSelectAllVisible}
                                className={`flex h-4 w-4 cursor-pointer items-center justify-center rounded border transition ${
                                  allVisibleSelected
                                    ? "border-sky-300 bg-sky-500 text-white shadow-[0_0_10px_rgba(56,189,248,0.55)]"
                                    : "border-blue-400/45 bg-[#040f30] hover:border-sky-400/80"
                                }`}
                              >
                                {allVisibleSelected && <CheckIcon className="h-3 w-3" />}
                              </button>
                            </th>
                          )}
                          <th className={`py-3 pr-3 ${canDelete ? "pl-2" : "pl-4"}`}>
                            Player &amp; SOA #
                          </th>
                          <th className="px-3 py-3 whitespace-nowrap">Period &amp; Due</th>
                          <th className="px-3 py-3 text-right whitespace-nowrap">Total</th>
                          <th className="px-3 py-3 text-right whitespace-nowrap">Paid</th>
                          <th className="px-3 py-3 text-right whitespace-nowrap">Balance</th>
                          <th className="py-3 pl-3 pr-4 text-right whitespace-nowrap">
                            Status &amp; Actions
                          </th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-blue-400/10">
                        {filteredSOAs.map((soa) => {
                          const unverifiedCount = soa.payments.filter((p) => !p.is_verified).length;
                          const isRowChecked = selectedSOAIds.has(soa.soa_id);
                          return (
                            <tr
                              key={soa.soa_id}
                              onClick={() => openDetailModal(soa)}
                              className={`cursor-pointer transition ${
                                isRowChecked
                                  ? "bg-rose-500/[0.08] hover:bg-rose-500/[0.12]"
                                  : "hover:bg-blue-500/[0.08]"
                              }`}
                            >
                              {canDelete && (
                                <td
                                  className="py-3 pl-4 pr-1"
                                  onClick={(e) => e.stopPropagation()}
                                >
                                  <button
                                    type="button"
                                    role="checkbox"
                                    aria-checked={isRowChecked}
                                    aria-label={`Select ${soa.soa_number}`}
                                    onClick={() => toggleSelectSOA(soa.soa_id)}
                                    className={`flex h-4 w-4 cursor-pointer items-center justify-center rounded border transition ${
                                      isRowChecked
                                        ? "border-sky-300 bg-sky-500 text-white shadow-[0_0_10px_rgba(56,189,248,0.55)]"
                                        : "border-blue-400/45 bg-[#040f30] hover:border-sky-400/80"
                                    }`}
                                  >
                                    {isRowChecked && <CheckIcon className="h-3 w-3" />}
                                  </button>
                                </td>
                              )}
                              <td className={`py-3 pr-3 ${canDelete ? "pl-2" : "pl-4"}`}>
                                <div className="flex flex-wrap items-center gap-1.5">
                                  <span className="text-[13px] font-bold text-white">
                                    {soa.player_name}
                                  </span>
                                  {soa.age_category && (
                                    <span className="whitespace-nowrap rounded-md border border-blue-400/25 bg-blue-500/15 px-1.5 py-0.5 text-[10px] font-bold text-sky-200">
                                      {soa.age_category}
                                    </span>
                                  )}
                                  {soa.is_scholar && (
                                    <span className="whitespace-nowrap rounded-full border border-amber-400/50 bg-amber-500/20 px-1.5 py-0.5 text-[9.5px] font-bold text-amber-200">
                                      ★ Scholar
                                    </span>
                                  )}
                                  {!soa.is_scholar && soa.is_guest && (
                                    <span className="whitespace-nowrap rounded-full border border-fuchsia-400/50 bg-fuchsia-500/20 px-1.5 py-0.5 text-[9.5px] font-bold text-fuchsia-200">
                                      Guest
                                    </span>
                                  )}
                                </div>
                                <div className="mt-0.5 flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-[11px] text-blue-200/70">
                                  <span className="whitespace-nowrap font-mono font-semibold text-sky-300">
                                    {soa.soa_number}
                                  </span>
                                  {soa.parent_name && (
                                    <span className="whitespace-nowrap">
                                      • {soa.parent_name}
                                    </span>
                                  )}
                                </div>
                              </td>
                              <td className="px-3 py-3 whitespace-nowrap">
                                <p className="font-semibold text-blue-100">{soa.billing_period}</p>
                                <p className="mt-0.5 text-[11px] text-blue-200/70">
                                  Due {formatDateLabel(soa.due_date)}
                                </p>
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
                              <td
                                className="py-3 pl-3 pr-4 text-right whitespace-nowrap"
                                onClick={(e) => e.stopPropagation()}
                              >
                                <div className="inline-flex items-center gap-2">
                                  <div className="flex flex-col items-end gap-0.5">
                                    <span
                                      className={`inline-flex rounded-full border px-2.5 py-0.5 text-[10.5px] font-bold ${statusPillClass(soa.status)}`}
                                    >
                                      {soa.status}
                                    </span>
                                    {canManage && (
                                      <span
                                        className={`text-[10px] font-semibold ${
                                          soa.is_emailed ? "text-emerald-300/90" : "text-amber-300/90"
                                        }`}
                                      >
                                        {soa.is_emailed ? "✓ Emailed" : "• Not emailed"}
                                      </span>
                                    )}
                                    {unverifiedCount > 0 && (
                                      <span className="text-[10px] font-semibold text-sky-300">
                                        {unverifiedCount} to verify
                                      </span>
                                    )}
                                  </div>
                                  <button
                                    type="button"
                                    onClick={() => openDetailModal(soa)}
                                    className="inline-flex items-center gap-1 rounded-lg border border-sky-400/35 bg-sky-500/15 px-2.5 py-1.5 text-xs font-bold text-sky-200 transition hover:bg-sky-500/30 hover:text-white"
                                  >
                                    <EyeIcon className="h-3.5 w-3.5" />
                                    {soa.balance > 0 && (canPay || isAdmin)
                                      ? isParent
                                        ? "Pay"
                                        : "View / Pay"
                                      : "View"}
                                  </button>
                                  {canDelete && (
                                    <button
                                      type="button"
                                      onClick={() => setDeletingSOA(soa)}
                                      title="Delete SOA"
                                      aria-label={`Delete ${soa.soa_number}`}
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
          </div>

          {/* BOTTOM SUMMARY ROW (Admin/Manager only): Saved Club Fees + Collection Progress side-by-side */}
          {canManage && (
            <div className="grid gap-4 lg:grid-cols-12">
              {/* Saved Club Fees Quick Panel */}
              <div className="dash-card flex min-w-0 flex-col rounded-2xl p-4 lg:col-span-7">
                <div className="mb-3 flex items-center justify-between gap-2 border-b border-blue-400/15 pb-2.5">
                  <div className="flex items-center gap-2">
                    <ClipboardCheckIcon className="h-4 w-4 text-emerald-400" />
                    <h3 className="text-xs font-bold uppercase tracking-wider text-white">
                      Club Fees ({clubFees.length})
                    </h3>
                  </div>
                  <button
                    type="button"
                    onClick={() => setActiveTab("fees")}
                    className="text-[11px] font-bold text-sky-300 transition hover:text-white"
                  >
                    Manage →
                  </button>
                </div>

                {clubFees.length === 0 ? (
                  <div className="flex flex-1 flex-col items-center justify-center rounded-xl border border-dashed border-blue-400/25 bg-[#040f30]/60 p-4 text-center">
                    <p className="text-xs text-blue-200/75">No saved club fees yet.</p>
                    <button
                      type="button"
                      onClick={() => setActiveTab("fees")}
                      className="mt-2 inline-flex items-center gap-1 rounded-lg bg-emerald-500/20 px-3 py-1.5 text-[11px] font-bold text-emerald-200 hover:bg-emerald-500/35"
                    >
                      <PlusIcon className="h-3.5 w-3.5" />
                      Add First Fee
                    </button>
                  </div>
                ) : (
                  <div className="grid gap-2 sm:grid-cols-2">
                    {clubFees.slice(0, 6).map((cf) => (
                      <button
                        key={`side-cf-${cf.fee_id}`}
                        type="button"
                        onClick={() => openCreateModal(cf)}
                        title={`Create SOA with ${cf.name}`}
                        className="group flex min-w-0 items-center justify-between gap-2 rounded-xl border border-blue-400/20 bg-[#040f30]/80 px-3 py-2.5 text-left transition hover:border-emerald-400/50 hover:bg-emerald-500/10"
                      >
                        <div className="min-w-0">
                          <p className="truncate text-xs font-bold text-white group-hover:text-emerald-200">
                            {cf.name}
                          </p>
                          <p className="truncate text-[10px] text-blue-200/65">
                            {cf.billing_type === "bundle"
                              ? cf.sessions
                                ? `Bundle • ${cf.sessions} sessions`
                                : "Session Bundle"
                              : cf.billing_type === "per_session"
                              ? "Per-Session Rate"
                              : "Click to bill player"}
                          </p>
                        </div>
                        <span className="shrink-0 font-mono text-xs font-extrabold text-emerald-300">
                          {formatPeso(cf.fee)}
                        </span>
                      </button>
                    ))}
                    {clubFees.length > 6 && (
                      <button
                        type="button"
                        onClick={() => setActiveTab("fees")}
                        className="pt-1 text-center text-[11px] font-semibold text-sky-300 hover:text-white sm:col-span-2"
                      >
                        +{clubFees.length - 6} more fee(s)
                      </button>
                    )}
                  </div>
                )}
              </div>

              {/* Collection Progress Card */}
              <div className="dash-card flex min-w-0 flex-col justify-between space-y-3 rounded-2xl p-4 lg:col-span-5">
                <div className="space-y-3">
                  <div className="flex items-center justify-between">
                    <h3 className="text-xs font-bold uppercase tracking-wider text-white">
                      Collection Progress
                    </h3>
                    <span className="text-xs font-extrabold text-emerald-300">
                      {kpi.collectionRate}%
                    </span>
                  </div>
                  <div className="h-2.5 overflow-hidden rounded-full bg-blue-950/90 ring-1 ring-blue-400/25">
                    <div
                      className="h-full rounded-full bg-gradient-to-r from-emerald-500 via-teal-400 to-sky-400 shadow-[0_0_12px_rgba(16,185,129,0.7)] transition-all"
                      style={{ width: `${kpi.collectionRate}%` }}
                    />
                  </div>
                </div>
                <div className="grid grid-cols-2 gap-2 pt-1 text-[11px] sm:grid-cols-4 lg:grid-cols-2">
                  <div className="rounded-lg border border-blue-400/15 bg-[#040f30]/75 px-3 py-2">
                    <p className="text-blue-200/70">Paid</p>
                    <p className="text-sm font-extrabold text-emerald-300">{statusCounts.paid}</p>
                  </div>
                  <div className="rounded-lg border border-blue-400/15 bg-[#040f30]/75 px-3 py-2">
                    <p className="text-blue-200/70">Partial</p>
                    <p className="text-sm font-extrabold text-sky-300">{statusCounts.partial}</p>
                  </div>
                  <div className="rounded-lg border border-blue-400/15 bg-[#040f30]/75 px-3 py-2">
                    <p className="text-blue-200/70">Unpaid</p>
                    <p className="text-sm font-extrabold text-amber-300">{statusCounts.unpaid}</p>
                  </div>
                  <div className="rounded-lg border border-blue-400/15 bg-[#040f30]/75 px-3 py-2">
                    <p className="text-blue-200/70">Overdue</p>
                    <p className="text-sm font-extrabold text-rose-300">{statusCounts.overdue}</p>
                  </div>
                </div>
              </div>
            </div>
          )}
        </div>
      )}

      {/* ==================== TAB 2: CLUB FEES (INLINE CATALOG) ==================== */}
      {canManage && activeTab === "fees" && (
        <div className="grid gap-5 lg:grid-cols-12">
          {/* Left: Add / Edit Fee Form */}
          <div className="dash-card rounded-2xl p-5 lg:col-span-5">
            <div className="mb-4 flex items-center justify-between border-b border-blue-400/20 pb-3">
              <div>
                <h3 className="text-base font-bold text-white">
                  {editingFeeId ? "Edit Club Fee" : "Add New Club Fee"}
                </h3>
                <p className="text-xs text-blue-200/75">
                  Create reusable payables so you never retype prices when billing players.
                </p>
              </div>
            </div>

            <form onSubmit={handleSaveClubFee} className="space-y-4">
              <div>
                <label className="mb-1.5 block text-xs font-semibold text-blue-200">
                  Fee Name
                </label>
                <input
                  type="text"
                  required
                  value={newFeeName}
                  onChange={(e) => setNewFeeName(e.target.value)}
                  placeholder="e.g. Monthly Training Fee, Jersey / Kit, Tournament Fee"
                  className="w-full rounded-xl border border-blue-400/25 bg-[#040f30] px-3.5 py-2.5 text-sm text-white placeholder:text-blue-300/45 focus:border-sky-400 focus:outline-none"
                />
              </div>

              <div>
                <label className="mb-1.5 block text-xs font-semibold text-blue-200">
                  Amount (₱ PHP)
                </label>
                <input
                  type="number"
                  min={0}
                  step="0.01"
                  required
                  value={newFeeAmount}
                  onChange={(e) => setNewFeeAmount(e.target.value)}
                  placeholder="1500.00"
                  className="w-full rounded-xl border border-blue-400/25 bg-[#040f30] px-3.5 py-2.5 text-sm font-bold text-white placeholder:text-blue-300/45 focus:border-sky-400 focus:outline-none"
                />
              </div>

              <div className="grid gap-3 sm:grid-cols-2">
                <div>
                  <label className="mb-1.5 block text-xs font-semibold text-blue-200">
                    Billing Mode
                  </label>
                  <CustomSelect
                    ariaLabel="Club fee billing mode"
                    size="sm"
                    value={newFeeBillingType}
                    onChange={(val) => {
                      const nextType = val as SOAFeeBillingType;
                      setNewFeeBillingType(nextType);
                      if (nextType !== "bundle") setNewFeeSessions("");
                    }}
                    className="w-full"
                    options={[
                      {
                        value: "fixed",
                        label: "Fixed Club Fee",
                        sublabel: "One-off / reusable item (e.g. Jersey / ID)",
                      },
                      {
                        value: "bundle",
                        label: "Session Bundle (Fixed Price)",
                        sublabel: "Fixed monthly bundle price per player",
                      },
                      {
                        value: "per_session",
                        label: "Per-Session Rate",
                        sublabel: "Rate × Attended sessions (Present + Late)",
                      },
                    ]}
                  />
                </div>

                {newFeeBillingType === "bundle" && (
                  <div>
                    <label className="mb-1.5 block text-xs font-semibold text-blue-200">
                      Sessions <span className="font-normal text-blue-300/70">(Optional)</span>
                    </label>
                    <input
                      type="number"
                      min={1}
                      step={1}
                      value={newFeeSessions}
                      onChange={(e) => setNewFeeSessions(e.target.value)}
                      placeholder="e.g. 8 (fixed price)"
                      className="w-full rounded-xl border border-blue-400/25 bg-[#040f30] px-3 py-2.5 text-xs font-bold text-white placeholder:text-blue-300/45 focus:border-sky-400 focus:outline-none"
                    />
                  </div>
                )}
              </div>

              {newFeeBillingType === "bundle" && (
                <p className="rounded-xl border border-emerald-400/25 bg-emerald-500/10 px-3 py-2 text-[11px] text-emerald-100">
                  Players who avail this bundle are billed the <strong>fixed price</strong> for the
                  bundle&apos;s sessions; extra sessions attended beyond the bundle are automatically
                  billed at the <strong>Per-Session Rate</strong> (toggleable in Auto-Generate SOA).
                </p>
              )}
              {newFeeBillingType === "per_session" && (
                <p className="rounded-xl border border-sky-400/25 bg-sky-500/10 px-3 py-2 text-[11px] text-sky-100">
                  Used automatically for players without a bundle:{" "}
                  <strong>Attended (Present + Late) × Amount</strong> (e.g. 5 × ₱500 = ₱2,500).
                </p>
              )}

              <div className="flex flex-wrap items-center justify-end gap-2 pt-1">
                {editingFeeId && (
                  <button
                    type="button"
                    onClick={() => {
                      setEditingFeeId(null);
                      setNewFeeName("");
                      setNewFeeAmount("");
                      setNewFeeBillingType("fixed");
                      setNewFeeSessions("");
                    }}
                    className="rounded-xl border border-blue-400/25 px-4 py-2 text-xs font-semibold text-blue-200 hover:bg-white/5"
                  >
                    Cancel Edit
                  </button>
                )}
                <button
                  type="submit"
                  disabled={savingFee}
                  className="inline-flex items-center gap-1.5 rounded-xl bg-gradient-to-r from-emerald-600 to-teal-500 px-5 py-2.5 text-xs font-bold text-white shadow-[0_0_18px_rgba(16,185,129,0.45)] transition hover:brightness-110 disabled:opacity-50"
                >
                  <PlusIcon className="h-4 w-4" />
                  {savingFee ? "Saving..." : editingFeeId ? "Update Club Fee" : "Save Club Fee"}
                </button>
              </div>
            </form>
          </div>

          {/* Right: Saved Club Fees List */}
          <div className="dash-card rounded-2xl p-5 lg:col-span-7">
            <div className="mb-4 flex flex-wrap items-center justify-between gap-2 border-b border-blue-400/20 pb-3">
              <div>
                <h3 className="text-base font-bold text-white">
                  Saved Club Fees ({clubFees.length})
                </h3>
                <p className="text-xs text-blue-200/75">
                  Click &ldquo;Bill Player&rdquo; on any fee to create an SOA pre-filled with that
                  charge.
                </p>
              </div>
            </div>

            {clubFees.length === 0 ? (
              <div className="flex flex-col items-center justify-center rounded-2xl border border-dashed border-blue-400/25 bg-[#040f30]/50 py-12 text-center">
                <ClipboardCheckIcon className="h-8 w-8 text-emerald-400/70" />
                <p className="mt-2.5 text-sm font-bold text-white">No club fees saved yet</p>
                <p className="mt-1 max-w-xs text-xs text-blue-200/70">
                  Add your first fee on the left (e.g., Monthly Training — ₱1,500) to reuse it
                  across all player SOAs.
                </p>
              </div>
            ) : (
              <div className="grid gap-3 sm:grid-cols-2">
                {clubFees.map((f) => {
                  const isEditing = editingFeeId === f.fee_id;
                  return (
                    <div
                      key={f.fee_id}
                      className={`flex flex-col justify-between gap-3 rounded-2xl border p-4 transition ${
                        isEditing
                          ? "border-sky-400 bg-sky-500/15"
                          : "border-blue-400/20 bg-[#040f30]/85 hover:border-sky-400/45"
                      }`}
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <p className="truncate text-sm font-bold text-white">{f.name}</p>
                            {f.billing_type === "bundle" ? (
                              <span className="rounded-full border border-emerald-400/45 bg-emerald-500/20 px-2 py-0.5 text-[10px] font-bold text-emerald-200">
                                {f.sessions ? `Bundle • ${f.sessions} sessions` : "Bundle • Fixed"}
                              </span>
                            ) : f.billing_type === "per_session" ? (
                              <span className="rounded-full border border-sky-400/45 bg-sky-500/20 px-2 py-0.5 text-[10px] font-bold text-sky-200">
                                Per Session
                              </span>
                            ) : (
                              <span className="rounded-full border border-blue-400/30 bg-blue-500/15 px-2 py-0.5 text-[10px] font-semibold text-blue-200">
                                Fixed Fee
                              </span>
                            )}
                          </div>
                          <p className="mt-1 font-mono text-base font-extrabold text-emerald-300">
                            {formatPeso(f.fee)}
                            {f.billing_type === "per_session" && (
                              <span className="ml-1 font-sans text-[11px] font-semibold text-sky-200">
                                / session
                              </span>
                            )}
                          </p>
                        </div>
                        <div className="flex shrink-0 items-center gap-1">
                          <button
                            type="button"
                            onClick={() => {
                              setEditingFeeId(f.fee_id);
                              setNewFeeName(f.name);
                              setNewFeeAmount(String(f.fee));
                              setNewFeeBillingType(f.billing_type || "fixed");
                              setNewFeeSessions(f.sessions ? String(f.sessions) : "");
                            }}
                            title={`Edit ${f.name}`}
                            aria-label={`Edit ${f.name}`}
                            className="flex h-7 w-7 items-center justify-center rounded-lg border border-sky-400/30 bg-sky-500/10 text-sky-200 transition hover:bg-sky-500/25 hover:text-white"
                          >
                            <EditIcon className="h-3.5 w-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => setDeletingFee(f)}
                            title={`Delete ${f.name}`}
                            aria-label={`Delete ${f.name}`}
                            className="flex h-7 w-7 items-center justify-center rounded-lg border border-rose-400/30 bg-rose-500/10 text-rose-300 transition hover:bg-rose-500/25 hover:text-white"
                          >
                            <TrashIcon className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      </div>

                      <button
                        type="button"
                        onClick={() => openCreateModal(f)}
                        className="inline-flex w-full items-center justify-center gap-1.5 rounded-xl border border-sky-400/35 bg-sky-500/15 py-2 text-xs font-bold text-sky-200 transition hover:bg-sky-500/30 hover:text-white"
                      >
                        <PlusIcon className="h-3.5 w-3.5" />
                        Bill a Player with This Fee
                      </button>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      )}

      {/* ==================== CREATE SOA MODAL (GUIDED 1-2-3 FLOW) ==================== */}
      {createOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4">
          <div
            className="fixed inset-0 bg-slate-950/75 backdrop-blur-xs"
            onClick={() => setCreateOpen(false)}
          />
          <div className="dash-card sidebar-scroll relative z-10 max-h-[92dvh] w-full max-w-2xl overflow-y-auto rounded-2xl border border-sky-400/35 p-4 shadow-2xl sm:p-5">
            <div className="mb-4 flex items-center justify-between border-b border-blue-400/20 pb-3">
              <div className="flex items-center gap-3">
                <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br from-sky-400 to-blue-600 text-white">
                  <ReceiptIcon className="h-5 w-5" />
                </span>
                <div>
                  <h3 className="text-base font-bold text-white">Create Statement of Account</h3>
                  <p className="text-xs text-blue-200/75">
                    Select a parent to view their linked players, choose applicable fees, and issue
                    the statement.
                  </p>
                </div>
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
              {/* Step 1: Select Parent -> Linked Players */}
              <div className="space-y-3 rounded-xl border border-blue-400/20 bg-[#040f30]/60 p-3.5">
                <div className="flex items-center gap-2">
                  <span className="flex h-5 w-5 items-center justify-center rounded-full bg-sky-500/25 text-[10px] font-extrabold text-sky-200">
                    1
                  </span>
                  <label className="text-xs font-bold text-white">
                    Parent Name &amp; Linked Players
                  </label>
                </div>

                <div>
                  <label className="mb-1 block text-[11px] font-semibold text-blue-200">
                    Parent Name
                  </label>
                  <CustomSelect
                    ariaLabel="Select parent"
                    leadingIcon={<UserIcon className="h-4 w-4" />}
                    placeholder={
                      parents.length > 0 ? "Select a parent..." : "No parent accounts found"
                    }
                    searchable
                    searchPlaceholder="Search parent name, email, or phone..."
                    emptyMessage="No matching parent found"
                    value={createParentId}
                    onChange={(val) => void loadPlayersForParent(val)}
                    options={parents.map((p) => ({
                      value: String(p.user_id),
                      label: p.full_name,
                      sublabel: p.email || p.phone_number || p.username || undefined,
                      keywords: [p.full_name, p.email, p.phone_number, p.username]
                        .filter(Boolean)
                        .join(" "),
                    }))}
                    className="w-full"
                  />
                </div>

                {/* Linked Players under the selected Parent */}
                {createParentId && (
                  <div className="space-y-2 border-t border-blue-400/15 pt-2.5">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="inline-flex items-center gap-1.5 text-[11px] font-bold text-sky-200">
                        <UsersIcon className="h-3.5 w-3.5 text-sky-400" />
                        Linked Players
                        {!loadingParentPlayers && (
                          <span className="rounded-full bg-sky-500/20 px-1.5 py-0.5 text-[10px] text-sky-200">
                            {parentLinkedPlayers.length}
                          </span>
                        )}
                      </span>
                      {parentLinkedPlayers.length > 1 && !loadingParentPlayers && (
                        <button
                          type="button"
                          onClick={selectAllLinkedPlayers}
                          className="text-[11px] font-bold text-sky-300 transition hover:text-white"
                        >
                          {selectedPlayerIds.length === parentLinkedPlayers.length
                            ? "Select 1 Only"
                            : `Select All (${parentLinkedPlayers.length})`}
                        </button>
                      )}
                    </div>

                    {loadingParentPlayers ? (
                      <div className="rounded-xl border border-blue-400/20 bg-[#06184a]/60 px-3 py-3 text-center text-xs text-sky-200">
                        Loading linked players for {selectedCreateParent?.full_name || "parent"}...
                      </div>
                    ) : parentLinkedPlayers.length === 0 ? (
                      <div className="rounded-xl border border-amber-400/35 bg-amber-500/10 px-3 py-2.5 text-xs text-amber-200">
                        No players are linked to{" "}
                        <strong>{selectedCreateParent?.full_name || "this parent"}</strong> yet.
                        Link a player in the <strong>Players</strong> tab first.
                      </div>
                    ) : (
                      <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                        {parentLinkedPlayers.map((child) => {
                          const checked = selectedPlayerIds.includes(child.player_user_id);
                          return (
                            <button
                              key={`linked-child-${child.player_user_id}`}
                              type="button"
                              onClick={() => toggleLinkedPlayerSelection(child.player_user_id)}
                              className={`flex items-start justify-between gap-2 rounded-xl border px-3 py-2.5 text-left transition ${
                                checked
                                  ? "border-sky-400 bg-sky-500/20 text-white shadow-[0_0_16px_rgba(56,189,248,0.25)]"
                                  : "border-blue-400/20 bg-[#06184a]/70 text-blue-100 hover:border-sky-400/45"
                              }`}
                            >
                              <div className="flex min-w-0 items-start gap-2.5">
                                <span
                                  className={`mt-0.5 flex h-4 w-4 shrink-0 items-center justify-center rounded border ${
                                    checked
                                      ? "border-sky-300 bg-sky-500 text-white"
                                      : "border-blue-400/45 bg-[#040f30]"
                                  }`}
                                >
                                  {checked && <CheckIcon className="h-3 w-3" />}
                                </span>
                                <div className="min-w-0">
                                  <div className="flex flex-wrap items-center gap-1.5">
                                    <span className="truncate text-xs font-bold text-white">
                                      {child.full_name}
                                    </span>
                                    {child.is_scholar && (
                                      <span className="rounded-full border border-amber-400/55 bg-amber-500/20 px-1.5 py-0.5 text-[9.5px] font-bold text-amber-200">
                                        ★ Scholar
                                      </span>
                                    )}
                                  </div>
                                  <p className="mt-0.5 text-[10.5px] text-blue-200/75">
                                    {[
                                      child.age_category || "ALAB FC",
                                      child.jersey_number !== null ? `#${child.jersey_number}` : "",
                                      child.relationship || "",
                                    ]
                                      .filter(Boolean)
                                      .join(" • ")}
                                  </p>
                                </div>
                              </div>
                            </button>
                          );
                        })}
                      </div>
                    )}

                    {selectedCreatePlayers.some((p) => p.is_scholar) && (
                      <p className="rounded-lg border border-amber-400/35 bg-amber-500/15 px-2.5 py-1.5 text-[11px] font-semibold text-amber-200">
                        ★ Includes Full Scholar player — skip training fees if waived, and only
                        include applicable charges.
                      </p>
                    )}
                  </div>
                )}
              </div>

              {/* Step 2: Period & Due Date */}
              <div className="rounded-xl border border-blue-400/20 bg-[#040f30]/60 p-3.5">
                <div className="mb-2 flex items-center gap-2">
                  <span className="flex h-5 w-5 items-center justify-center rounded-full bg-sky-500/25 text-[10px] font-extrabold text-sky-200">
                    2
                  </span>
                  <span className="text-xs font-bold text-white">Billing Period &amp; Due Date</span>
                </div>
                <div className="grid gap-3 sm:grid-cols-2">
                  <div>
                    <label className="mb-1 block text-[11px] font-semibold text-blue-200">
                      Billing Period
                    </label>
                    <input
                      type="text"
                      required
                      value={createPeriod}
                      onChange={(e) => setCreatePeriod(e.target.value)}
                      placeholder="e.g. December 2026"
                      className="w-full rounded-xl border border-blue-400/25 bg-[#06184a] px-3 py-2 text-xs font-semibold text-white focus:border-sky-400 focus:outline-none sm:text-sm"
                    />
                    {periodSuggestions.length > 0 && (
                      <div className="mt-1.5 flex flex-wrap gap-1.5">
                        {periodSuggestions.map((label) => (
                          <button
                            key={label}
                            type="button"
                            onClick={() => setCreatePeriod(label)}
                            className={`rounded-md border px-2 py-0.5 text-[10px] font-bold transition ${
                              createPeriod === label
                                ? "border-sky-400 bg-sky-500/25 text-white"
                                : "border-blue-400/25 bg-[#040f30] text-blue-200/80 hover:text-white"
                            }`}
                          >
                            {label}
                          </button>
                        ))}
                      </div>
                    )}
                  </div>
                  <div>
                    <label className="mb-1 block text-[11px] font-semibold text-blue-200">
                      Due Date
                    </label>
                    <CustomDatePicker
                      ariaLabel="SOA due date"
                      size="sm"
                      value={createDueDate}
                      onChange={(v) => setCreateDueDate(v || getLocalTodayISO())}
                    />
                  </div>
                </div>
              </div>

              {/* Step 3: Select Charges (Independent per player when multiple siblings are selected!) */}
              <div className="space-y-3 rounded-xl border border-blue-400/20 bg-[#040f30]/60 p-3.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <span className="flex h-5 w-5 items-center justify-center rounded-full bg-sky-500/25 text-[10px] font-extrabold text-sky-200">
                      3
                    </span>
                    <span className="text-xs font-bold text-white">
                      {selectedCreatePlayers.length > 1
                        ? "Customize Fees per Player"
                        : activeFeePlayer
                        ? `Select Fees for ${activeFeePlayer.full_name}`
                        : "Select Fees & Charges"}
                    </span>
                  </div>
                  <div className="flex flex-wrap items-center gap-1.5">
                    {selectedCreatePlayers.length > 1 && (
                      <button
                        type="button"
                        onClick={applyActivePlayerFeesToAll}
                        className="rounded-lg border border-blue-400/35 bg-blue-500/15 px-2.5 py-1 text-[10.5px] font-bold text-blue-200 hover:bg-blue-500/30 hover:text-white"
                      >
                        Copy to All Selected
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={addCustomDraftRow}
                      className="inline-flex items-center gap-1 rounded-lg border border-sky-400/35 bg-sky-500/15 px-2.5 py-1 text-[11px] font-bold text-sky-200 hover:bg-sky-500/30"
                    >
                      <PlusIcon className="h-3 w-3" />
                      Custom Charge
                    </button>
                  </div>
                </div>

                {/* Per-Player Tabs when 2+ siblings are selected */}
                {selectedCreatePlayers.length > 1 && (
                  <div className="space-y-1.5">
                    <p className="text-[10.5px] text-blue-200/75">
                      Each player can have different charges (e.g., Kit only for Player 2):
                    </p>
                    <div className="flex flex-wrap gap-1.5">
                      {selectedCreatePlayers.map((child) => {
                        const isActiveTab = child.player_user_id === effectiveFeePlayerId;
                        const childItems =
                          itemsByPlayer[child.player_user_id] ?? defaultDraftItems;
                        const childSub = sumDraftItems(childItems);
                        return (
                          <button
                            key={`fee-tab-${child.player_user_id}`}
                            type="button"
                            onClick={() => setActiveFeePlayerId(child.player_user_id)}
                            className={`inline-flex items-center gap-2 rounded-xl border px-3 py-1.5 text-xs font-bold transition ${
                              isActiveTab
                                ? "border-sky-300 bg-gradient-to-r from-blue-600 to-sky-500 text-white shadow-[0_0_14px_rgba(56,189,248,0.45)]"
                                : "border-blue-400/25 bg-[#06184a]/80 text-blue-100 hover:border-sky-400/50 hover:text-white"
                            }`}
                          >
                            <span className="truncate max-w-[140px]">
                              {child.full_name}
                              {child.is_scholar ? " ★" : ""}
                            </span>
                            <span
                              className={`rounded-md px-1.5 py-0.5 font-mono text-[10.5px] ${
                                isActiveTab
                                  ? "bg-white/20 text-white"
                                  : "bg-emerald-500/15 text-emerald-300"
                              }`}
                            >
                              {formatPeso(childSub)}
                            </span>
                          </button>
                        );
                      })}
                    </div>
                  </div>
                )}

                {/* Clickable Saved Club Fee Toggle Cards */}
                {clubFees.length > 0 && (
                  <div>
                    <p className="mb-1.5 text-[10.5px] font-semibold uppercase tracking-wider text-emerald-300/90">
                      {activeFeePlayer
                        ? `Tap Fees for ${activeFeePlayer.full_name}`
                        : "Tap to Toggle Saved Club Fees"}
                    </p>
                    <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                      {clubFees.map((cf) => {
                        const checked = currentDraftItems.some((it) => it.feeId === cf.fee_id);
                        return (
                          <button
                            key={`toggle-cf-${cf.fee_id}`}
                            type="button"
                            onClick={() => togglePresetFeeInDraft(cf)}
                            className={`flex items-center justify-between gap-2 rounded-xl border px-3 py-2 text-left transition ${
                              checked
                                ? "border-emerald-400/75 bg-emerald-500/20 text-white shadow-[0_0_14px_rgba(16,185,129,0.22)]"
                                : "border-blue-400/20 bg-[#06184a]/70 text-blue-100 hover:border-sky-400/45"
                            }`}
                          >
                            <div className="flex min-w-0 items-center gap-2">
                              <span
                                className={`flex h-4 w-4 shrink-0 items-center justify-center rounded border ${
                                  checked
                                    ? "border-emerald-300 bg-emerald-500 text-white"
                                    : "border-blue-400/45 bg-[#040f30]"
                                }`}
                              >
                                {checked && <CheckIcon className="h-3 w-3" />}
                              </span>
                              <span className="truncate text-xs font-bold">{cf.name}</span>
                            </div>
                            <span className="shrink-0 font-mono text-xs font-extrabold text-emerald-300">
                              {formatPeso(cf.fee)}
                            </span>
                          </button>
                        );
                      })}
                    </div>
                  </div>
                )}

                {/* Editable Line Items */}
                <div className="space-y-2">
                  {currentDraftItems.length === 0 ? (
                    <p className="rounded-lg border border-dashed border-blue-400/25 py-4 text-center text-xs text-blue-200/70">
                      Tap a club fee above or click &ldquo;+ Custom Charge&rdquo; to add an item
                      {activeFeePlayer ? ` for ${activeFeePlayer.full_name}` : ""}.
                    </p>
                  ) : (
                    currentDraftItems.map((it) => (
                      <div
                        key={it.key}
                        className="grid grid-cols-12 items-center gap-2 rounded-xl border border-blue-400/20 bg-[#06184a]/75 p-2"
                      >
                        <input
                          type="text"
                          value={it.add}
                          onChange={(e) =>
                            updateCurrentDraftItems((prev) =>
                              prev.map((row) =>
                                row.key === it.key ? { ...row, add: e.target.value } : row
                              )
                            )
                          }
                          placeholder="Charge description..."
                          className="col-span-12 rounded-lg border border-blue-400/25 bg-[#040f30] px-2.5 py-1.5 text-xs text-white placeholder:text-blue-300/45 focus:border-sky-400 focus:outline-none sm:col-span-7"
                        />
                        <input
                          type="number"
                          min={0}
                          step="0.01"
                          value={it.fee}
                          onChange={(e) =>
                            updateCurrentDraftItems((prev) =>
                              prev.map((row) =>
                                row.key === it.key ? { ...row, fee: e.target.value } : row
                              )
                            )
                          }
                          placeholder="0.00"
                          className="col-span-10 rounded-lg border border-blue-400/25 bg-[#040f30] px-2.5 py-1.5 text-right text-xs font-bold text-white focus:border-sky-400 focus:outline-none sm:col-span-4"
                        />
                        <button
                          type="button"
                          onClick={() =>
                            updateCurrentDraftItems((prev) =>
                              prev.filter((row) => row.key !== it.key)
                            )
                          }
                          className="col-span-2 flex justify-center rounded-lg p-1.5 text-rose-300 hover:bg-rose-500/20 sm:col-span-1"
                          aria-label="Remove item"
                        >
                          <TrashIcon className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    ))
                  )}
                </div>

                {/* Live Total Bar (Individual + Combined Breakdown for Siblings) */}
                <div className="space-y-1.5 rounded-xl border border-sky-400/35 bg-sky-500/15 px-3.5 py-2.5">
                  {selectedCreatePlayers.length > 1 && (
                    <div className="flex flex-wrap gap-x-3 gap-y-1 border-b border-sky-400/20 pb-1.5 text-[11px] text-blue-100/90">
                      {selectedCreatePlayers.map((child) => {
                        const sub = sumDraftItems(
                          itemsByPlayer[child.player_user_id] ?? defaultDraftItems
                        );
                        return (
                          <span key={`sum-${child.player_user_id}`}>
                            {child.full_name}:{" "}
                            <strong className="font-mono text-white">{formatPeso(sub)}</strong>
                          </span>
                        );
                      })}
                    </div>
                  )}
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-bold text-sky-200">
                      {selectedCreatePlayers.length > 1
                        ? `Combined Total (${selectedCreatePlayers.length} SOAs)`
                        : "Total Amount Due"}
                    </span>
                    <span className="font-mono text-base font-extrabold text-white">
                      {formatPeso(
                        selectedCreatePlayers.length > 1 ? combinedCreateTotal : activePlayerTotal
                      )}
                    </span>
                  </div>
                </div>
              </div>

              <div>
                <label className="mb-1 block text-xs font-semibold text-blue-200">
                  Notes (Optional)
                </label>
                <input
                  type="text"
                  value={createNotes}
                  onChange={(e) => setCreateNotes(e.target.value)}
                  placeholder="Optional payment instructions or remarks..."
                  className="w-full rounded-xl border border-blue-400/25 bg-[#040f30] px-3 py-2 text-xs text-white focus:border-sky-400 focus:outline-none"
                />
              </div>

              {/* Instant Email Notification Toggle (ON by default) */}
              <label className="flex cursor-pointer items-start gap-2.5 rounded-xl border border-sky-400/30 bg-sky-500/10 p-3 text-xs transition hover:border-sky-400/55">
                <input
                  type="checkbox"
                  checked={createSendEmail}
                  onChange={(e) => setCreateSendEmail(e.target.checked)}
                  className="mt-0.5 h-4 w-4 shrink-0 accent-sky-400"
                />
                <span className="min-w-0">
                  <span className="flex items-center gap-1.5 font-bold text-white">
                    <MailIcon className="h-3.5 w-3.5 text-sky-300" />
                    Send SOA email to parent immediately
                  </span>
                  <span className="mt-0.5 block text-[11px] text-blue-200/80">
                    {selectedCreateParent?.email
                      ? `Will email itemized fees & due date to ${selectedCreateParent.email}.`
                      : "Emails itemized fees, total due, and payment link to the linked parent right away."}
                  </span>
                </span>
              </label>

              <div className="flex justify-end gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => setCreateOpen(false)}
                  className="rounded-xl border border-blue-400/25 px-4 py-2 text-xs font-semibold text-blue-200 hover:bg-white/5"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={creating || selectedPlayerIds.length === 0}
                  className="rounded-xl bg-gradient-to-r from-blue-600 to-sky-400 px-5 py-2 text-xs font-bold text-white shadow-[0_0_18px_rgba(56,189,248,0.5)] disabled:opacity-50"
                >
                  {creating
                    ? "Issuing..."
                    : selectedPlayerIds.length > 1
                    ? `Issue ${selectedPlayerIds.length} SOAs`
                    : "Issue SOA"}
                </button>
              </div>
            </form>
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
            {/* Invoice-Style Header */}
            <div className="mb-4 flex items-start justify-between gap-3 border-b border-blue-400/20 pb-3.5">
              <div className="flex items-start gap-3">
                <Image src={crest} alt="ALAB FC" className="h-10 w-auto shrink-0" />
                <div>
                  <div className="flex flex-wrap items-center gap-2">
                    <h3 className="font-mono text-base font-extrabold text-white">
                      {selectedSOA.soa_number}
                    </h3>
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
                    {!selectedSOA.is_scholar && selectedSOA.is_guest && (
                      <span className="rounded-full border border-fuchsia-400/50 bg-fuchsia-500/20 px-2 py-0.5 text-[10px] font-bold text-fuchsia-200">
                        Guest Player
                      </span>
                    )}
                  </div>
                  <p className="mt-1 text-xs font-semibold text-white">
                    {selectedSOA.player_name}
                    {selectedSOA.age_category ? ` • ${selectedSOA.age_category}` : ""}
                  </p>
                  <p className="mt-0.5 flex flex-wrap items-center gap-x-2 text-[11px] text-blue-200/75">
                    <span>{selectedSOA.billing_period}</span>
                    <span>•</span>
                    <span className="inline-flex items-center gap-1">
                      <CalendarIcon className="h-3 w-3 text-sky-400" />
                      Due {formatDateLabel(selectedSOA.due_date)}
                    </span>
                  </p>
                </div>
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
              {/* 3-Box Balance Summary */}
              <div className="grid grid-cols-3 gap-2.5 text-xs">
                <div className="rounded-xl border border-blue-400/20 bg-[#040f30]/85 p-3">
                  <p className="text-[10px] uppercase tracking-wider text-blue-200/70">
                    Total Billed
                  </p>
                  <p className="mt-1 font-mono text-sm font-extrabold text-white sm:text-base">
                    {formatPeso(selectedSOA.total_amount)}
                  </p>
                </div>
                <div className="rounded-xl border border-emerald-400/25 bg-emerald-500/10 p-3">
                  <p className="text-[10px] uppercase tracking-wider text-emerald-200/80">Paid</p>
                  <p className="mt-1 font-mono text-sm font-extrabold text-emerald-300 sm:text-base">
                    {formatPeso(selectedSOA.amount_paid)}
                  </p>
                </div>
                <div className="rounded-xl border border-amber-400/30 bg-amber-500/10 p-3">
                  <p className="text-[10px] uppercase tracking-wider text-amber-200/80">
                    Balance Due
                  </p>
                  <p className="mt-1 font-mono text-sm font-extrabold text-amber-300 sm:text-base">
                    {formatPeso(selectedSOA.balance)}
                  </p>
                </div>
              </div>

              {/* Itemized Charges */}
              <div className="rounded-xl border border-blue-400/20 bg-[#040f30]/80 p-3.5">
                <div className="mb-2 flex items-center justify-between gap-2">
                  <p className="text-[11px] font-bold uppercase tracking-wider text-sky-300">
                    Itemized Charges ({selectedSOA.items.length})
                  </p>
                  {canManage && (
                    <button
                      type="button"
                      onClick={() => setAddChargeOpen((v) => !v)}
                      className="inline-flex items-center gap-1 rounded-lg border border-emerald-400/40 bg-emerald-500/15 px-2.5 py-1 text-[10.5px] font-bold text-emerald-200 hover:bg-emerald-500/30"
                    >
                      <PlusIcon className="h-3 w-3" />
                      {addChargeOpen ? "Close" : "Add Extra Charge"}
                    </button>
                  )}
                </div>

                <div className="divide-y divide-blue-400/10 text-xs">
                  {selectedSOA.items.length === 0 ? (
                    <p className="py-2 text-blue-200/65">No line items recorded.</p>
                  ) : (
                    selectedSOA.items.map((it) => {
                      const isEditingThis = canManage && editingItemId === it.item_id;
                      if (isEditingThis) {
                        return (
                          <form
                            key={it.item_id}
                            onSubmit={handleSaveEditedSOAItem}
                            className="my-1.5 space-y-2 rounded-xl border border-sky-400/45 bg-[#06184a]/90 p-2.5"
                          >
                            <div className="grid grid-cols-12 gap-2">
                              <input
                                type="text"
                                required
                                value={editingItemName}
                                onChange={(e) => setEditingItemName(e.target.value)}
                                placeholder="Charge name"
                                className="col-span-12 rounded-lg border border-blue-400/30 bg-[#040f30] px-2.5 py-1.5 text-xs text-white focus:border-sky-400 focus:outline-none sm:col-span-8"
                              />
                              <input
                                type="number"
                                min={0}
                                step="0.01"
                                required
                                value={editingItemAmount}
                                onChange={(e) => setEditingItemAmount(e.target.value)}
                                placeholder="0.00"
                                className="col-span-12 rounded-lg border border-blue-400/30 bg-[#040f30] px-2.5 py-1.5 text-right text-xs font-bold text-white focus:border-sky-400 focus:outline-none sm:col-span-4"
                              />
                            </div>
                            <div className="flex items-center justify-end gap-1.5">
                              <button
                                type="button"
                                onClick={() => setEditingItemId(null)}
                                className="rounded-lg border border-blue-400/25 px-2.5 py-1 text-[11px] font-semibold text-blue-200 hover:bg-white/5"
                              >
                                Cancel
                              </button>
                              <button
                                type="submit"
                                disabled={savingItemEdit}
                                className="rounded-lg bg-gradient-to-r from-blue-600 to-sky-500 px-3 py-1 text-[11px] font-bold text-white disabled:opacity-50"
                              >
                                {savingItemEdit ? "Saving..." : "Save Change"}
                              </button>
                            </div>
                          </form>
                        );
                      }
                      return (
                        <div
                          key={it.item_id}
                          className="flex items-center justify-between gap-2.5 py-2"
                        >
                          <div className="min-w-0">
                            <p className="truncate font-semibold text-white">{it.description}</p>
                            {it.fee_type && it.fee_type !== "Fee" && (
                              <p className="text-[10.5px] text-blue-200/70">{it.fee_type}</p>
                            )}
                          </div>
                          <div className="flex shrink-0 items-center gap-2">
                            <span
                              className={`font-mono font-bold ${
                                it.amount === 0 ? "text-amber-200" : "text-white"
                              }`}
                            >
                              {it.amount === 0 ? "₱0.00 (Waived)" : formatPeso(it.amount)}
                            </span>
                            {canManage && (
                              <div className="inline-flex items-center gap-1">
                                <button
                                  type="button"
                                  onClick={() => startEditSOAItem(it)}
                                  title={`Edit ${it.description}`}
                                  aria-label={`Edit ${it.description}`}
                                  className="flex h-6 w-6 items-center justify-center rounded-md border border-sky-400/30 bg-sky-500/10 text-sky-200 transition hover:bg-sky-500/30 hover:text-white"
                                >
                                  <EditIcon className="h-3 w-3" />
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setDeletingItem(it)}
                                  title={
                                    selectedSOA.items.length <= 1
                                      ? "Edit this item or delete the whole SOA"
                                      : `Remove ${it.description}`
                                  }
                                  aria-label={`Remove ${it.description}`}
                                  className="flex h-6 w-6 items-center justify-center rounded-md border border-rose-400/30 bg-rose-500/10 text-rose-300 transition hover:bg-rose-500/30 hover:text-white"
                                >
                                  <TrashIcon className="h-3 w-3" />
                                </button>
                              </div>
                            )}
                          </div>
                        </div>
                      );
                    })
                  )}
                </div>

                {canManage && addChargeOpen && (
                  <form
                    onSubmit={handleAddExtraItemToSOA}
                    className="mt-3 space-y-2.5 rounded-xl border border-emerald-400/30 bg-[#06184a]/80 p-3"
                  >
                    {clubFees.length > 0 && (
                      <div className="flex flex-wrap gap-1.5">
                        {clubFees.map((cf) => (
                          <button
                            key={`det-cf-${cf.fee_id}`}
                            type="button"
                            onClick={() => {
                              setExtraItemName(cf.name);
                              setExtraItemFee(String(cf.fee));
                            }}
                            className="rounded-md border border-emerald-400/35 bg-emerald-500/15 px-2 py-0.5 text-[10.5px] font-semibold text-emerald-200 hover:bg-emerald-500/30"
                          >
                            + {cf.name} ({formatPeso(cf.fee)})
                          </button>
                        ))}
                      </div>
                    )}
                    <div className="flex flex-wrap gap-2">
                      <input
                        type="text"
                        value={extraItemName}
                        onChange={(e) => setExtraItemName(e.target.value)}
                        placeholder="Charge name"
                        className="min-w-[160px] flex-1 rounded-lg border border-blue-400/25 bg-[#040f30] px-2.5 py-1.5 text-xs text-white placeholder:text-blue-300/45 focus:border-sky-400 focus:outline-none"
                      />
                      <input
                        type="number"
                        min={0}
                        step="0.01"
                        value={extraItemFee}
                        onChange={(e) => setExtraItemFee(e.target.value)}
                        placeholder="Amount (₱)"
                        className="w-28 rounded-lg border border-blue-400/25 bg-[#040f30] px-2.5 py-1.5 text-right text-xs font-bold text-white placeholder:text-blue-300/45 focus:border-sky-400 focus:outline-none"
                      />
                      <button
                        type="submit"
                        disabled={addingExtraItem}
                        className="rounded-lg bg-emerald-600 px-3.5 py-1.5 text-xs font-bold text-white hover:bg-emerald-500 disabled:opacity-50"
                      >
                        {addingExtraItem ? "Adding..." : "Add Charge"}
                      </button>
                    </div>
                  </form>
                )}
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
                          <p className="font-mono font-bold text-emerald-300">
                            {formatPeso(pay.amount_paid)}{" "}
                            <span className="font-sans font-normal text-blue-200">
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
                                <>
                                  <button
                                    type="button"
                                    disabled={verifyingId === pay.payment_id}
                                    onClick={() => void handleVerifyPayment(pay.payment_id)}
                                    className="rounded-lg bg-emerald-600 px-2.5 py-1 text-[10.5px] font-bold text-white hover:bg-emerald-500 disabled:opacity-50"
                                  >
                                    {verifyingId === pay.payment_id ? "..." : "✓ Verify"}
                                  </button>
                                  <button
                                    type="button"
                                    disabled={verifyingId === pay.payment_id}
                                    onClick={() => void handleRejectPayment(pay.payment_id)}
                                    className="rounded-lg border border-rose-400/45 bg-rose-500/20 px-2 py-1 text-[10.5px] font-bold text-rose-200 hover:bg-rose-500/35 disabled:opacity-50"
                                  >
                                    ✕ Reject
                                  </button>
                                </>
                              )}
                            </>
                          )}
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {/* Submit / Record Payment Form (1-Tap Method Pills!) */}
              {selectedSOA.balance > 0 && (canPay || isAdmin) && (
                <form
                  onSubmit={handleSubmitPayment}
                  className="space-y-3 rounded-xl border border-emerald-400/35 bg-emerald-500/10 p-3.5"
                >
                  <p className="text-xs font-bold text-emerald-200">
                    {isAdmin ? "Record Payment (Auto-Verified)" : "Submit Payment Reference"}
                  </p>

                  <div>
                    <label className="mb-1.5 block text-[11px] font-semibold text-blue-100">
                      Payment Method
                    </label>
                    <div className="grid grid-cols-2 gap-1.5 sm:grid-cols-4">
                      {PAYMENT_METHODS.map((method) => {
                        const active = payMethod === method;
                        return (
                          <button
                            key={method}
                            type="button"
                            onClick={() => setPayMethod(method)}
                            className={`rounded-lg border px-2.5 py-2 text-xs font-bold transition ${
                              active
                                ? "border-emerald-300 bg-emerald-500/30 text-white shadow-[0_0_12px_rgba(16,185,129,0.3)]"
                                : "border-blue-400/25 bg-[#040f30] text-blue-200 hover:border-sky-400/50 hover:text-white"
                            }`}
                          >
                            {method}
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  <div className="grid gap-2.5 sm:grid-cols-2">
                    <div>
                      <label className="mb-1 block text-[11px] font-semibold text-blue-100">
                        Amount Paid (₱)
                      </label>
                      <input
                        type="number"
                        min={1}
                        step="0.01"
                        required
                        value={payAmount}
                        onChange={(e) => setPayAmount(e.target.value)}
                        className="w-full rounded-lg border border-blue-400/30 bg-[#040f30] px-3 py-2 text-xs font-bold text-white focus:border-sky-400 focus:outline-none"
                      />
                    </div>
                    <div>
                      <label className="mb-1 block text-[11px] font-semibold text-blue-100">
                        Reference # (Optional)
                      </label>
                      <input
                        type="text"
                        value={payRef}
                        onChange={(e) => setPayRef(e.target.value)}
                        placeholder="GCash / Maya / Bank Ref"
                        className="w-full rounded-lg border border-blue-400/30 bg-[#040f30] px-3 py-2 text-xs text-white focus:border-sky-400 focus:outline-none"
                      />
                    </div>
                  </div>

                  <div className="flex justify-end">
                    <button
                      type="submit"
                      disabled={paySubmitting}
                      className="rounded-xl bg-gradient-to-r from-emerald-600 to-teal-500 px-5 py-2 text-xs font-bold text-white shadow-[0_0_16px_rgba(16,185,129,0.4)] disabled:opacity-50"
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

              {canManage && (
                <div className="flex flex-wrap items-center justify-end gap-2 border-t border-blue-400/15 pt-3">
                  <button
                    type="button"
                    disabled={sendingSOAEmail}
                    onClick={() => void handleSendSingleSOAEmail(selectedSOA, false)}
                    className="inline-flex items-center gap-1.5 rounded-xl border border-sky-400/45 bg-sky-500/20 px-4 py-2 text-xs font-bold text-sky-100 hover:bg-sky-500/35 disabled:opacity-50"
                  >
                    <MailIcon className="h-4 w-4 text-sky-300" />
                    {sendingSOAEmail ? "Sending..." : "Email SOA"}
                  </button>
                  {selectedSOA.balance > 0 &&
                    selectedSOA.status.toLowerCase() === "overdue" && (
                      <button
                        type="button"
                        disabled={sendingReminders}
                        onClick={() => void handleSendOverdueReminders(selectedSOA.soa_id, true)}
                        className="inline-flex items-center gap-1.5 rounded-xl border border-amber-400/45 bg-amber-500/20 px-4 py-2 text-xs font-bold text-amber-100 hover:bg-amber-500/35 disabled:opacity-50"
                      >
                        <MailIcon className="h-4 w-4 text-amber-300" />
                        {sendingReminders ? "Sending..." : "Send Overdue Reminder Email Now"}
                      </button>
                    )}
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* ==================== DELETE SOA CONFIRMATION ==================== */}
      <ConfirmModal
        open={Boolean(deletingSOA)}
        title="Delete Statement of Account?"
        message={
          deletingSOA
            ? deletingSOA.is_emailed
              ? `Are you sure you want to permanently delete ${deletingSOA.soa_number} for ${deletingSOA.player_name}? Because this SOA was already emailed, a cancellation notice will be sent to the linked parent.`
              : `Are you sure you want to permanently delete draft ${deletingSOA.soa_number} for ${deletingSOA.player_name}? No email will be sent because this draft was never emailed.`
            : ""
        }
        confirmLabel="Delete SOA"
        busy={deletingBusy}
        onCancel={() => setDeletingSOA(null)}
        onConfirm={() => void confirmDeleteSOA()}
      />

      {/* ==================== BULK DELETE / DELETE ALL SOA MODAL ==================== */}
      {bulkDeleteTargets && bulkDeleteTargets.length > 0 && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm"
          onClick={() => {
            if (!bulkDeleting) setBulkDeleteTargets(null);
          }}
        >
          <div
            className="w-full max-w-lg overflow-hidden rounded-2xl border border-rose-400/40 bg-[#05143f] shadow-[0_24px_70px_-14px_rgba(244,63,94,0.45)]"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-3 border-b border-rose-400/20 bg-gradient-to-r from-rose-950/60 via-[#071a52] to-[#05143f] px-5 py-4">
              <div className="flex items-center gap-3">
                <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-rose-400/40 bg-rose-500/20 text-rose-300">
                  <TrashIcon className="h-5 w-5" />
                </span>
                <div>
                  <h3 className="text-base font-extrabold text-white">
                    Delete {bulkDeleteSummary.total} Statement
                    {bulkDeleteSummary.total === 1 ? "" : "s"} of Account?
                  </h3>
                  <p className="text-xs text-rose-200/80">
                    This action permanently deletes the selected statements and cannot be undone.
                  </p>
                </div>
              </div>
              {!bulkDeleting && (
                <button
                  type="button"
                  onClick={() => setBulkDeleteTargets(null)}
                  className="rounded-lg p-1.5 text-blue-200 hover:bg-white/10"
                  aria-label="Close"
                >
                  <CloseIcon className="h-4 w-4" />
                </button>
              )}
            </div>

            <div className="space-y-3.5 px-5 py-4">
              {/* Breakdown badges */}
              <div className="flex flex-wrap gap-2">
                {bulkDeleteSummary.unsentCount > 0 && (
                  <span className="rounded-full border border-sky-400/35 bg-sky-500/15 px-2.5 py-1 text-[11px] font-bold text-sky-200">
                    {bulkDeleteSummary.unsentCount} Not Emailed draft(s) — no email sent
                  </span>
                )}
                {bulkDeleteSummary.emailedCount > 0 && (
                  <span className="rounded-full border border-emerald-400/35 bg-emerald-500/15 px-2.5 py-1 text-[11px] font-bold text-emerald-200">
                    {bulkDeleteSummary.emailedCount} Already Emailed
                  </span>
                )}
                {bulkDeleteSummary.paidOrPartialCount > 0 && (
                  <span className="rounded-full border border-amber-400/45 bg-amber-500/20 px-2.5 py-1 text-[11px] font-bold text-amber-200">
                    ⚠ {bulkDeleteSummary.paidOrPartialCount} with recorded payment(s)
                  </span>
                )}
              </div>

              {/* Preview of first 5 targets */}
              <div className="rounded-xl border border-blue-400/20 bg-[#040f30]/85 p-3">
                <p className="mb-1.5 text-[10.5px] font-bold uppercase tracking-wider text-blue-200/70">
                  Statements to be deleted
                </p>
                <div className="space-y-1 text-xs">
                  {bulkDeleteTargets.slice(0, 5).map((s) => (
                    <div key={s.soa_id} className="flex items-center justify-between gap-2">
                      <span className="truncate font-semibold text-white">
                        {s.player_name}{" "}
                        <span className="font-mono text-[11px] font-normal text-sky-300">
                          ({s.soa_number})
                        </span>
                      </span>
                      <span className="shrink-0 font-semibold text-blue-100">
                        {formatPeso(s.total_amount)}
                      </span>
                    </div>
                  ))}
                  {bulkDeleteTargets.length > 5 && (
                    <p className="pt-1 text-[11px] font-semibold text-blue-200/75">
                      + {bulkDeleteTargets.length - 5} more statement(s)...
                    </p>
                  )}
                </div>
              </div>

              {/* Email notification toggle (only relevant if any were already emailed) */}
              {bulkDeleteSummary.emailedCount > 0 && !bulkDeleting && (
                <label className="flex cursor-pointer items-start gap-2.5 rounded-xl border border-blue-400/25 bg-[#040f30]/80 p-3 text-xs text-blue-100">
                  <input
                    type="checkbox"
                    checked={bulkDeleteNotifyEmailed}
                    onChange={(e) => setBulkDeleteNotifyEmailed(e.target.checked)}
                    className="mt-0.5 h-4 w-4 shrink-0 rounded border-blue-400/40 bg-[#06184a] accent-sky-400"
                  />
                  <span>
                    Send <strong>&ldquo;SOA Cancelled&rdquo;</strong> email to parents of the{" "}
                    <strong>{bulkDeleteSummary.emailedCount} already-emailed</strong> statement(s).{" "}
                    <span className="text-blue-200/70">
                      (Uncheck if you are only cleaning up test statements.)
                    </span>
                  </span>
                </label>
              )}

              {/* Live Progress Bar while deleting */}
              {bulkDeleting && (
                <div className="space-y-2 rounded-xl border border-rose-400/35 bg-rose-500/10 p-3.5">
                  <div className="flex items-center justify-between text-xs font-bold text-rose-100">
                    <span>
                      Deleting {bulkDeleteProgress.done} / {bulkDeleteProgress.total}...
                    </span>
                    <span>
                      {bulkDeleteProgress.total > 0
                        ? Math.round((bulkDeleteProgress.done / bulkDeleteProgress.total) * 100)
                        : 0}
                      %
                    </span>
                  </div>
                  <div className="h-2 w-full overflow-hidden rounded-full bg-blue-950/90">
                    <div
                      className="h-full rounded-full bg-gradient-to-r from-rose-500 to-amber-400 transition-all duration-200"
                      style={{
                        width: `${
                          bulkDeleteProgress.total > 0
                            ? Math.min(
                                100,
                                Math.round(
                                  (bulkDeleteProgress.done / bulkDeleteProgress.total) * 100
                                )
                              )
                            : 0
                        }%`,
                      }}
                    />
                  </div>
                  <p className="text-[11px] text-rose-200/80">
                    Please keep this window open until deletion completes.
                  </p>
                </div>
              )}
            </div>

            <div className="flex items-center justify-end gap-2 border-t border-blue-400/20 bg-[#040f30]/90 px-5 py-3.5">
              <button
                type="button"
                disabled={bulkDeleting}
                onClick={() => setBulkDeleteTargets(null)}
                className="rounded-xl border border-blue-400/25 px-4 py-2 text-xs font-semibold text-blue-200 hover:bg-white/5 disabled:opacity-50"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={bulkDeleting}
                onClick={() => void confirmBulkDelete()}
                className="inline-flex items-center gap-1.5 rounded-xl bg-gradient-to-r from-rose-600 to-red-500 px-4 py-2 text-xs font-bold text-white shadow-[0_0_18px_rgba(244,63,94,0.45)] transition hover:from-rose-500 hover:to-red-400 disabled:opacity-50"
              >
                <TrashIcon className="h-3.5 w-3.5" />
                {bulkDeleting
                  ? `Deleting (${bulkDeleteProgress.done}/${bulkDeleteProgress.total})...`
                  : `Delete ${bulkDeleteSummary.total} SOA(s)`}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ==================== DELETE SOA ITEM CONFIRMATION ==================== */}
      <ConfirmModal
        open={Boolean(deletingItem)}
        title="Remove Charge from SOA?"
        message={
          deletingItem && selectedSOA
            ? `Remove "${deletingItem.description}" (${formatPeso(deletingItem.amount)}) from ${selectedSOA.soa_number}? Total Billed, Balance Due, and Status will automatically update and send a Revised SOA email to the parent.`
            : ""
        }
        confirmLabel="Remove Charge"
        busy={deletingItemBusy}
        onCancel={() => setDeletingItem(null)}
        onConfirm={() => void confirmDeleteSOAItem()}
      />

      {/* ==================== AUTO-GENERATE SOA MODAL ==================== */}
      <AutoGenerateSOAModal
        open={autoGenOpen}
        onClose={() => setAutoGenOpen(false)}
        onGenerated={(msg) => {
          setActiveTab("statements");
          setToast({ type: "success", message: msg });
          void loadAll();
          if (onDataChanged) onDataChanged();
        }}
      />

      {/* ==================== DELETE CLUB FEE CONFIRMATION ==================== */}
      <ConfirmModal
        open={Boolean(deletingFee)}
        title="Delete Club Fee?"
        message={
          deletingFee
            ? `Remove "${deletingFee.name}" (${formatPeso(deletingFee.fee)}) from saved club fees? Existing SOAs will not be affected.`
            : ""
        }
        confirmLabel="Delete Fee"
        busy={deletingFeeBusy}
        onCancel={() => setDeletingFee(null)}
        onConfirm={() => void confirmDeleteClubFee()}
      />
    </div>
  );
}
