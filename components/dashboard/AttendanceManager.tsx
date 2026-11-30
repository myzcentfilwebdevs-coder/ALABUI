"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import Image from "next/image";
import crest from "@/app/logo/logoALAB.png";
import stadiumBg from "@/app/logo/backgoundimage.png";
import {
  createTrainingSession,
  deleteTrainingSession,
  fetchAllAttendanceHistory,
  fetchDailyAttendance,
  fetchTrainingSessions,
  getLocalTodayISO,
  markBulkDailyAttendance,
  markSingleDailyAttendance,
  updateTrainingSession,
  type AllAttendanceHistoryResponse,
  type AttendanceStatus,
  type DailyAttendancePlayer,
  type DailyAttendanceResponse,
  type TrainingSession,
} from "@/lib/api";
import {
  CalendarIcon,
  CheckIcon,
  ClockIcon,
  CloseIcon,
  DownloadIcon,
  EditIcon,
  FilterIcon,
  HistoryIcon,
  MapPinIcon,
  PlusIcon,
  SearchIcon,
  TrashIcon,
  UsersIcon,
} from "@/components/icons";
import AddPlayerModal from "./AddPlayerModal";
import CoachAttendancePanel from "./CoachAttendancePanel";
import ConfirmModal from "./ConfirmModal";
import PlayerAttendanceDetail, { type PlayerAttendanceSummaryItem } from "./PlayerAttendanceDetail";
import CustomSelect from "@/components/ui/CustomSelect";
import CustomDatePicker from "@/components/ui/CustomDatePicker";
import VenueLocationLink from "@/components/ui/VenueLocationLink";
import VenueMapPickerModal from "@/components/ui/VenueMapPickerModal";
import { formatVenueLocation, parseVenueLocation } from "@/lib/venueLocation";

type ViewMode = "daily" | "history-month" | "history-all";
type StatusFilter = "all" | "Present" | "Absent" | "unmarked";

const STATUS_META: Record<
  Exclude<AttendanceStatus, "">,
  { pill: string; btnActive: string; symbol: string }
> = {
  Present: {
    pill: "border-emerald-400/50 bg-emerald-500/20 text-emerald-300 shadow-[0_0_12px_rgba(16,185,129,0.3)]",
    btnActive: "border-emerald-400 bg-emerald-500 text-white shadow-[0_0_14px_rgba(16,185,129,0.55)]",
    symbol: "✓",
  },
  Late: {
    pill: "border-amber-400/50 bg-amber-500/20 text-amber-300 shadow-[0_0_12px_rgba(245,158,11,0.25)]",
    btnActive: "border-amber-400 bg-amber-500 text-slate-950 shadow-[0_0_14px_rgba(245,158,11,0.5)]",
    symbol: "◔",
  },
  Absent: {
    pill: "border-rose-400/50 bg-rose-500/20 text-rose-300 shadow-[0_0_12px_rgba(244,63,94,0.3)]",
    btnActive: "border-rose-400 bg-rose-600 text-white shadow-[0_0_14px_rgba(244,63,94,0.55)]",
    symbol: "✕",
  },
  Excused: {
    pill: "border-sky-400/50 bg-sky-500/20 text-sky-200 shadow-[0_0_12px_rgba(56,189,248,0.25)]",
    btnActive: "border-sky-400 bg-sky-500 text-slate-950 shadow-[0_0_14px_rgba(56,189,248,0.5)]",
    symbol: "★",
  },
};

const DEFAULT_DIVISIONS = ["U-8", "U-10", "U-12", "U-14", "U-16", "U-18", "Senior"];

function normalizeDivisionKey(val: string): string {
  return val.toLowerCase().replace(/[^a-z0-9]/g, "");
}

function formatLongDate(iso: string): string {
  const parts = iso.split("-").map(Number);
  if (parts.length !== 3 || parts.some(Number.isNaN)) return iso;
  return new Date(parts[0], parts[1] - 1, parts[2]).toLocaleDateString("en-US", {
    month: "long",
    day: "numeric",
    year: "numeric",
  });
}

function formatTime(val: string | null): string {
  if (!val) return "-";
  const parsed = new Date(val);
  if (Number.isNaN(parsed.getTime())) return val;
  return parsed.toLocaleTimeString("en-US", { hour: "2-digit", minute: "2-digit" });
}

function formatClockRange(start: string, end: string): string {
  const fmt = (hhmm: string) => {
    const m = /^(\d{1,2}):(\d{2})/.exec(hhmm.trim());
    if (!m) return hhmm;
    const h = Number(m[1]);
    const min = m[2];
    const ampm = h >= 12 ? "PM" : "AM";
    const h12 = h % 12 || 12;
    return `${h12}:${min} ${ampm}`;
  };
  if (start && end) return `${fmt(start)} – ${fmt(end)}`;
  if (start) return fmt(start);
  if (end) return `Until ${fmt(end)}`;
  return "";
}

function getInitials(first: string, last: string): string {
  const a = first.trim().charAt(0).toUpperCase();
  const b = last.trim().charAt(0).toUpperCase();
  return `${a}${b}` || "P";
}

function statusPillBadge(status: AttendanceStatus): string {
  if (!status) return "border-slate-500/40 bg-slate-800/70 text-slate-300";
  return STATUS_META[status].pill;
}

interface AttendanceManagerProps {
  canRecord: boolean;
  canAddPlayer: boolean;
  isAdmin?: boolean;
  roleId?: number;
  onAttendanceChanged?: () => void;
}

export default function AttendanceManager({
  canRecord,
  canAddPlayer,
  isAdmin = false,
  roleId,
  onAttendanceChanged,
}: AttendanceManagerProps) {
  const today = getLocalTodayISO();
  const canViewCoachAttendance = Boolean(isAdmin || roleId === 6);
  const [attendanceTab, setAttendanceTab] = useState<"players" | "coaches">("players");

  // Applied filter state
  const [viewMode, setViewMode] = useState<ViewMode>("daily");
  const [date, setDate] = useState<string>(today);
  const [teamFilter, setTeamFilter] = useState<string>("all");
  const [statusFilter, setStatusFilter] = useState<StatusFilter>("all");
  const [search, setSearch] = useState<string>("");

  // Sidebar draft filter inputs (applied on "Apply" or immediately via table top bar)
  const [draftDate, setDraftDate] = useState<string>(today);
  const [draftViewMode, setDraftViewMode] = useState<ViewMode>("daily");
  const [draftTeam, setDraftTeam] = useState<string>("all");
  const [draftStatus, setDraftStatus] = useState<StatusFilter>("all");

  // Pagination
  const [page, setPage] = useState<number>(1);
  const [pageSize, setPageSize] = useState<number>(8);

  // Data
  const [daily, setDaily] = useState<DailyAttendanceResponse | null>(null);
  const [daySessions, setDaySessions] = useState<TrainingSession[]>([]);
  const [allSessions, setAllSessions] = useState<TrainingSession[]>([]);
  const [sessionListTab, setSessionListTab] = useState<"selected-date" | "all">("all");
  const [activeSessionId, setActiveSessionId] = useState<number | null>(null);
  const [allHistory, setAllHistory] = useState<AllAttendanceHistoryResponse | null>(null);
  const [loading, setLoading] = useState<boolean>(true);
  const [error, setError] = useState<string | null>(null);
  const [toast, setToast] = useState<{ type: "success" | "error"; message: string } | null>(null);

  // Selection & Bulk Actions
  const [selectedIds, setSelectedIds] = useState<Set<number>>(new Set());
  const [saving, setSaving] = useState<boolean>(false);

  // Training Session Modal (Add / Edit / Delete Weekday or Custom Sessions)
  const [sessionModalOpen, setSessionModalOpen] = useState<boolean>(false);
  const [editingSession, setEditingSession] = useState<TrainingSession | null>(null);
  const [sessTitle, setSessTitle] = useState<string>("");
  const [sessDate, setSessDate] = useState<string>(today);
  const [sessStartTime, setSessStartTime] = useState<string>("16:00");
  const [sessEndTime, setSessEndTime] = useState<string>("18:00");
  const [sessLocation, setSessLocation] = useState<string>("ALAB Football Field");
  const [sessCoords, setSessCoords] = useState<{ lat: number; lng: number } | null>(null);
  const [sessMapOpen, setSessMapOpen] = useState<boolean>(false);
  const [sessCategories, setSessCategories] = useState<string[]>([]);
  const [sessRemarks, setSessRemarks] = useState<string>("");
  const [savingSession, setSavingSession] = useState<boolean>(false);
  const [sessionError, setSessionError] = useState<string | null>(null);
  const [deletingSession, setDeletingSession] = useState<TrainingSession | null>(null);
  const [deletingSessionBusy, setDeletingSessionBusy] = useState<boolean>(false);

  // Modals & Player Detail View
  const [addPlayerOpen, setAddPlayerOpen] = useState<boolean>(false);
  const [markModalOpen, setMarkModalOpen] = useState<boolean>(false);
  const [editingPlayer, setEditingPlayer] = useState<DailyAttendancePlayer | null>(null);
  const [modalDate, setModalDate] = useState<string>(today);
  const [modalStatus, setModalStatus] = useState<Exclude<AttendanceStatus, "">>("Present");
  const [modalRemarks, setModalRemarks] = useState<string>("");
  const [modalPlayerId, setModalPlayerId] = useState<number>(0);

  // Full-Page Player Attendance Detail (GET /api/attendance/player/:id)
  const [detailPlayer, setDetailPlayer] = useState<PlayerAttendanceSummaryItem | null>(null);
  const [detailRefreshTick, setDetailRefreshTick] = useState<number>(0);

  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(null), 3600);
    return () => clearTimeout(t);
  }, [toast]);

  const loadData = useCallback(async () => {
    setLoading(true);
    setError(null);

    if (viewMode === "daily") {
      const [res, allSessionsRes] = await Promise.all([
        fetchDailyAttendance({
          date,
          age_category: teamFilter !== "all" ? teamFilter : undefined,
          session_id: activeSessionId,
        }),
        fetchTrainingSessions(),
      ]);
      setLoading(false);

      const visibleAllSessions = allSessionsRes.ok ? allSessionsRes.data : [];
      setAllSessions(visibleAllSessions);

      const dateMatchedFromAll = visibleAllSessions.filter((s) => s.session_date === date);
      const mergedSessions =
        dateMatchedFromAll.length > 0
          ? dateMatchedFromAll
          : res.ok && res.data
          ? res.data.sessions
          : [];
      setDaySessions(mergedSessions);

      if (res.ok && res.data) {
        setDaily(res.data);
        if (mergedSessions.length > 0) {
          setActiveSessionId((prev) =>
            prev && mergedSessions.some((s) => s.id === prev)
              ? prev
              : res.data?.session_id && mergedSessions.some((s) => s.id === res.data?.session_id)
              ? res.data.session_id
              : mergedSessions[0].id
          );
        } else {
          setActiveSessionId(null);
        }
      } else {
        setError(res.message || "Failed to load daily attendance.");
      }
    } else {
      const month = viewMode === "history-month" ? date.slice(0, 7) : undefined;
      const [res, allSessionsRes] = await Promise.all([
        fetchAllAttendanceHistory({
          age_category: teamFilter !== "all" ? teamFilter : undefined,
          month,
        }),
        fetchTrainingSessions(),
      ]);
      setLoading(false);
      if (allSessionsRes.ok) setAllSessions(allSessionsRes.data);
      if (res.ok && res.data) {
        setAllHistory(res.data);
      } else {
        setError(res.message || "Failed to load attendance history.");
      }
    }
  }, [viewMode, date, teamFilter, activeSessionId]);

  useEffect(() => {
    const timer = setTimeout(() => {
      void loadData();
    }, 0);
    return () => clearTimeout(timer);
  }, [loadData]);

  function openAddSessionModal(targetDate?: string) {
    setEditingSession(null);
    setSessTitle("Weekday Training Session");
    setSessDate(targetDate || date);
    setSessStartTime("16:00");
    setSessEndTime("18:00");
    setSessLocation("ALAB Football Field");
    setSessCoords(null);
    setSessCategories(teamFilter !== "all" ? [teamFilter] : []);
    setSessRemarks("");
    setSessionError(null);
    setSessionModalOpen(true);
  }

  function openEditSessionModal(session: TrainingSession) {
    const parsedLoc = parseVenueLocation(session.location);
    setEditingSession(session);
    setSessTitle(session.title);
    setSessDate(session.session_date || date);
    setSessStartTime(session.start_time || "16:00");
    setSessEndTime(session.end_time || "18:00");
    setSessLocation(parsedLoc.name || "");
    setSessCoords(
      parsedLoc.hasCoords && parsedLoc.lat !== null && parsedLoc.lng !== null
        ? { lat: parsedLoc.lat, lng: parsedLoc.lng }
        : null
    );
    setSessCategories(
      session.age_categories.length > 0
        ? session.age_categories
        : session.age_category
        ? session.age_category.split(",").map((s) => s.trim()).filter(Boolean)
        : []
    );
    setSessRemarks(session.remarks || "");
    setSessionError(null);
    setSessionModalOpen(true);
  }

  function toggleSessionCategory(div: string) {
    setSessCategories((prev) =>
      prev.includes(div) ? prev.filter((item) => item !== div) : [...prev, div]
    );
  }

  async function handleSaveSession(e: React.FormEvent) {
    e.preventDefault();
    if (!canRecord || savingSession) return;
    if (!sessDate.trim()) {
      setSessionError("Please choose a training date.");
      return;
    }

    setSavingSession(true);
    setSessionError(null);

    const encodedLocation = formatVenueLocation(
      sessLocation,
      sessCoords?.lat ?? null,
      sessCoords?.lng ?? null
    );

    const payload = {
      title: sessTitle.trim() || "Training Session",
      session_date: sessDate.trim(),
      start_time: sessStartTime.trim() || undefined,
      end_time: sessEndTime.trim() || undefined,
      location: encodedLocation || undefined,
      age_categories: sessCategories,
      age_category: sessCategories.join(", "),
      remarks: sessRemarks.trim() || undefined,
    };

    const res = editingSession
      ? await updateTrainingSession(editingSession.id, payload)
      : await createTrainingSession(payload);

    setSavingSession(false);

    if (res.ok) {
      const createdId = Number(
        (res.data?.session as Record<string, unknown> | undefined)?.session_id ??
          (res.data?.session as Record<string, unknown> | undefined)?.id ??
          (res.data?.data as Record<string, unknown> | undefined)?.session_id ??
          (res.data?.data as Record<string, unknown> | undefined)?.id ??
          res.data?.session_id ??
          res.data?.id ??
          0
      );
      const nextDate = sessDate.trim();
      const nextSessionId = createdId > 0 ? createdId : nextDate !== date ? null : activeSessionId;
      const stateWillReload =
        nextDate !== date || viewMode !== "daily" || nextSessionId !== activeSessionId;

      setSessionModalOpen(false);
      setDate(nextDate);
      setDraftDate(nextDate);
      setViewMode("daily");
      setDraftViewMode("daily");
      setActiveSessionId(nextSessionId);
      setSelectedIds(new Set());
      setPage(1);
      if (
        sessCategories.length > 0 &&
        teamFilter !== "all" &&
        !sessCategories.some((c) => normalizeDivisionKey(c) === normalizeDivisionKey(teamFilter))
      ) {
        setTeamFilter("all");
        setDraftTeam("all");
      }
      setToast({
        type: "success",
        message: editingSession
          ? `Updated training session "${payload.title}".`
          : `Added training session "${payload.title}" (${formatLongDate(payload.session_date)}). You can now mark attendance!`,
      });
      if (!stateWillReload) {
        await loadData();
      }
      if (onAttendanceChanged) onAttendanceChanged();
    } else {
      setSessionError(res.message || "Failed to save training session.");
    }
  }

  async function handleConfirmDeleteSession() {
    if (!deletingSession || deletingSessionBusy) return;
    setDeletingSessionBusy(true);
    const res = await deleteTrainingSession(deletingSession.id);
    setDeletingSessionBusy(false);

    if (res.ok || res.status === 404) {
      const title = deletingSession.title;
      if (activeSessionId === deletingSession.id) {
        setActiveSessionId(null);
      }
      setDeletingSession(null);
      setToast({ type: "success", message: `Deleted training session "${title}".` });
      await loadData();
      if (onAttendanceChanged) onAttendanceChanged();
    } else {
      setToast({ type: "error", message: res.message || "Failed to delete training session." });
      setDeletingSession(null);
    }
  }

  function openHistoryModal(player: PlayerAttendanceSummaryItem) {
    setDetailPlayer(player);
  }

  function openEditModal(player: DailyAttendancePlayer, targetDate?: string) {
    setEditingPlayer(player);
    setModalPlayerId(player.player_user_id);
    setModalDate(targetDate || date);
    setModalStatus(player.status === "Absent" ? "Absent" : "Present");
    setModalRemarks(player.remarks || "");
    setMarkModalOpen(true);
  }

  const activeSession = useMemo(() => {
    if (viewMode !== "daily" || daySessions.length === 0) return null;
    return (
      (activeSessionId !== null
        ? daySessions.find((s) => s.id === activeSessionId)
        : null) ??
      daySessions[0] ??
      null
    );
  }, [viewMode, daySessions, activeSessionId]);

  const activeSessionCategories = useMemo(() => {
    if (!activeSession) return [] as string[];
    const raw =
      activeSession.age_categories.length > 0
        ? activeSession.age_categories
        : activeSession.age_category
        ? activeSession.age_category
            .split(",")
            .map((s) => s.trim())
            .filter(Boolean)
        : [];
    return raw.filter((c) => !/^all(\s+divisions?)?$/i.test(c));
  }, [activeSession]);

  // Only players belonging to the active session's age categories (if specified)
  const sessionDailyPlayers = useMemo(() => {
    const raw = daily?.players ?? [];
    if (activeSessionCategories.length === 0) return raw;
    const allowed = new Set(activeSessionCategories.map(normalizeDivisionKey));
    return raw.filter((p) => allowed.has(normalizeDivisionKey(p.age_category)));
  }, [daily?.players, activeSessionCategories]);

  function openMarkNewModal() {
    setEditingPlayer(null);
    const eligible = sessionDailyPlayers;
    const firstUnmarked = eligible.find((p) => !p.status) ?? eligible[0];
    setModalPlayerId(firstUnmarked?.player_user_id ?? 0);
    setModalDate(date);
    setModalStatus("Present");
    setModalRemarks("");
    setMarkModalOpen(true);
  }

  // Normalized rows for the table (works smoothly for both Daily & All History!)
  const allRows = useMemo(() => {
    if (viewMode === "daily") {
      return sessionDailyPlayers.map((p) => ({
        player_user_id: p.player_user_id,
        first_name: p.first_name,
        last_name: p.last_name,
        jersey_number: p.jersey_number,
        is_scholar: Boolean(p.is_scholar),
        age_category: p.age_category,
        position: p.position,
        status: p.status,
        attended: p.attended,
        check_in_time: p.check_in_time,
        remarks: p.remarks,
        attendance_rate: null as number | null,
        total_sessions: null as number | null,
        rawDaily: p as DailyAttendancePlayer | null,
      }));
    }
    return (allHistory?.players ?? []).map((p) => ({
      player_user_id: p.player_user_id,
      first_name: p.first_name,
      last_name: p.last_name,
      jersey_number: p.jersey_number,
      is_scholar: Boolean(p.is_scholar),
      age_category: p.age_category,
      position: p.position,
      status: p.today_status,
      attended: p.attended_today,
      check_in_time: p.history[0]?.check_in_time ?? null,
      remarks: `${p.summary.present}P / ${p.summary.absent}A`,
      attendance_rate: p.summary.attendance_rate,
      total_sessions: p.summary.total,
      rawDaily: null as DailyAttendancePlayer | null,
    }));
  }, [viewMode, sessionDailyPlayers, allHistory?.players]);

  const divisionOptions = useMemo(() => {
    const set = new Set<string>(DEFAULT_DIVISIONS);
    for (const r of allRows) {
      if (r.age_category) set.add(r.age_category);
    }
    return Array.from(set);
  }, [allRows]);

  const visibleDivisionFilterOptions = useMemo(() => {
    if (viewMode === "daily" && activeSessionCategories.length > 0) {
      return activeSessionCategories;
    }
    return divisionOptions;
  }, [viewMode, activeSessionCategories, divisionOptions]);

  const filteredRows = useMemo(() => {
    const q = search.trim().toLowerCase();
    return allRows.filter((row) => {
      if (
        teamFilter !== "all" &&
        normalizeDivisionKey(row.age_category) !== normalizeDivisionKey(teamFilter)
      ) {
        return false;
      }
      if (statusFilter === "unmarked" && row.status !== "") return false;
      if (statusFilter !== "all" && statusFilter !== "unmarked" && row.status !== statusFilter) {
        return false;
      }
      if (!q) return true;
      const full = `${row.first_name} ${row.last_name} ${row.last_name}, ${row.first_name}`.toLowerCase();
      return (
        full.includes(q) ||
        row.position.toLowerCase().includes(q) ||
        row.age_category.toLowerCase().includes(q) ||
        String(row.player_user_id).includes(q) ||
        (row.jersey_number !== null && String(row.jersey_number).includes(q))
      );
    });
  }, [allRows, teamFilter, statusFilter, search]);

  const totalPages = Math.max(1, Math.ceil(filteredRows.length / pageSize));
  const safePage = Math.min(page, totalPages);
  const startIdx = (safePage - 1) * pageSize;
  const paginatedRows = filteredRows.slice(startIdx, startIdx + pageSize);

  // Live summary numbers
  const stats = useMemo(() => {
    if (viewMode === "daily" && daily) {
      const scopedBySession = activeSessionCategories.length > 0;
      const total = scopedBySession ? sessionDailyPlayers.length : daily.summary.total_players;
      const present = scopedBySession
        ? sessionDailyPlayers.filter((p) => p.status === "Present" || p.attended).length
        : daily.summary.present;
      const absent = scopedBySession
        ? sessionDailyPlayers.filter((p) => p.status === "Absent").length
        : daily.summary.absent;
      const unmarked = scopedBySession
        ? sessionDailyPlayers.filter((p) => !p.status).length
        : daily.summary.unmarked;
      const presentRate = total > 0 ? Math.round((present / total) * 1000) / 10 : 0;
      const absentRate = total > 0 ? Math.round((absent / total) * 1000) / 10 : 0;
      return {
        total,
        present,
        absent,
        extraCount: 0,
        unmarked,
        presentRate,
        absentRate,
      };
    }
    const list = allHistory?.players ?? [];
    const total = list.length;
    const present = list.filter((p) => p.attended_today).length;
    const absent = list.filter((p) => p.today_status === "Absent").length;
    const avgRate =
      total > 0
        ? Math.round((list.reduce((acc, p) => acc + p.summary.attendance_rate, 0) / total) * 10) / 10
        : 0;
    const absentRate = total > 0 ? Math.round((absent / total) * 1000) / 10 : 0;
    return {
      total,
      present,
      absent,
      extraCount: list.reduce((acc, p) => acc + p.summary.total, 0),
      unmarked: Math.max(0, total - present - absent),
      presentRate: avgRate,
      absentRate,
    };
  }, [viewMode, daily, allHistory, activeSessionCategories.length, sessionDailyPlayers]);

  function handleApplySidebarFilters() {
    if (draftDate !== date) {
      setActiveSessionId(null);
    }
    setDate(draftDate);
    setViewMode(draftViewMode);
    setTeamFilter(draftTeam);
    setStatusFilter(draftStatus);
    setPage(1);
    setSelectedIds(new Set());
  }

  function handleResetFilters() {
    setDate(today);
    setDraftDate(today);
    setActiveSessionId(null);
    setViewMode("daily");
    setDraftViewMode("daily");
    setTeamFilter("all");
    setDraftTeam("all");
    setStatusFilter("all");
    setDraftStatus("all");
    setSearch("");
    setPage(1);
    setSelectedIds(new Set());
  }

  async function handleSaveModalAttendance(e: React.FormEvent) {
    e.preventDefault();
    if (!canRecord || !modalPlayerId || saving) return;

    setSaving(true);
    const res = await markSingleDailyAttendance({
      date: modalDate,
      session_id: modalDate === date ? activeSessionId : undefined,
      player_user_id: modalPlayerId,
      status: modalStatus,
      remarks: modalRemarks,
    });
    setSaving(false);

    if (res.ok) {
      setMarkModalOpen(false);
      setToast({ type: "success", message: `Attendance saved as ${modalStatus} (${modalDate}).` });
      setDetailRefreshTick((t) => t + 1);
      await loadData();
      if (onAttendanceChanged) onAttendanceChanged();
    } else {
      setToast({ type: "error", message: res.message || "Failed to save attendance." });
    }
  }

  async function handleBulkMark(status: Exclude<AttendanceStatus, "">) {
    if (!canRecord || selectedIds.size === 0 || saving) return;
    const eligibleById = new Map(sessionDailyPlayers.map((p) => [p.player_user_id, p]));
    const records = Array.from(selectedIds)
      .filter((id) => eligibleById.size === 0 || eligibleById.has(id))
      .map((id) => ({
        player_user_id: id,
        status,
        remarks: eligibleById.get(id)?.remarks ?? "",
      }));
    if (records.length === 0) return;

    setSaving(true);
    const res = await markBulkDailyAttendance({
      date,
      session_id: activeSessionId,
      records,
    });
    setSaving(false);

    if (res.ok) {
      setSelectedIds(new Set());
      setToast({
        type: "success",
        message: `Updated ${records.length} player(s) to ${status}.`,
      });
      await loadData();
      if (onAttendanceChanged) onAttendanceChanged();
    } else {
      setToast({ type: "error", message: res.message || "Bulk attendance update failed." });
    }
  }

  function handleDownloadCsv() {
    const header = ["Jersey", "Last Name", "First Name", "Position", "Team", "Status", "Check In", "Notes"];
    const lines = [
      header.join(","),
      ...filteredRows.map((r) =>
        [
          r.jersey_number ?? r.player_user_id,
          `"${r.last_name.replace(/"/g, '""')}"`,
          `"${r.first_name.replace(/"/g, '""')}"`,
          `"${r.position.replace(/"/g, '""')}"`,
          `"${r.age_category.replace(/"/g, '""')}"`,
          `"${r.status || "Unmarked"}"`,
          `"${formatTime(r.check_in_time)}"`,
          `"${(r.remarks || "").replace(/"/g, '""')}"`,
        ].join(",")
      ),
    ];
    const blob = new Blob([lines.join("\n")], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `alabfc-attendance-${date}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  }

  const allOnPageSelected =
    paginatedRows.length > 0 && paginatedRows.every((r) => selectedIds.has(r.player_user_id));

  function toggleSelectAllPage() {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (allOnPageSelected) {
        for (const r of paginatedRows) next.delete(r.player_user_id);
      } else {
        for (const r of paginatedRows) next.add(r.player_user_id);
      }
      return next;
    });
  }

  function toggleSelectRow(id: number) {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  // SVG Donut Math
  const ringR = 38;
  const ringCirc = 2 * Math.PI * ringR;
  const ringPct = Math.min(100, Math.max(0, Math.round(stats.presentRate)));
  const ringOffset = ringCirc * (1 - ringPct / 100);

  const isTrainingDay =
    viewMode !== "daily" ||
    Boolean(daily?.is_training_day) ||
    daySessions.length > 0;

  const scheduleLabel =
    daySessions.length > 0
      ? "Added Training Session"
      : daily?.schedule_type || "Regular Training";

  const scheduleBadgeClass =
    /no training/i.test(scheduleLabel)
      ? "border-amber-400/45 bg-amber-500/20 text-amber-200"
      : /added/i.test(scheduleLabel)
      ? "border-sky-400/45 bg-sky-500/20 text-sky-200"
      : "border-emerald-400/45 bg-emerald-500/20 text-emerald-200";

  return (
    <div className="space-y-5">
      {detailPlayer ? (
        <PlayerAttendanceDetail
          player={detailPlayer}
          allPlayers={allRows}
          canRecord={canRecord}
          onSelectPlayer={(next) => setDetailPlayer(next)}
          onBack={() => setDetailPlayer(null)}
          onMarkForPlayer={(target, dateISO) => {
            openEditModal(
              {
                player_user_id: target.player_user_id,
                first_name: target.first_name,
                last_name: target.last_name,
                jersey_number: target.jersey_number,
                age_category: target.age_category,
                position: target.position,
                status: "Present",
                attended: true,
                check_in_time: null,
                remarks: "",
              },
              dateISO
            );
          }}
          refreshTick={detailRefreshTick}
        />
      ) : (
        <>
          {/* ==================== TOP ATTENDANCE HERO BANNER ==================== */}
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

        <div className="relative flex flex-wrap items-center justify-between gap-3.5 sm:gap-4">
          <div className="flex min-w-0 items-center gap-3 sm:gap-4">
            <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl bg-gradient-to-br from-sky-400 via-blue-500 to-blue-700 text-white shadow-[0_0_24px_rgba(56,189,248,0.6)] sm:h-12 sm:w-12">
              <CalendarIcon className="h-5 w-5 sm:h-6 sm:w-6" />
            </span>
            <div className="min-w-0">
              <h2 className="text-xl font-extrabold tracking-tight text-white sm:text-2xl">
                Attendance
              </h2>
              <p className="text-xs text-blue-100/80 sm:text-sm">
                Track and manage player attendance for training sessions, tournaments and events.
              </p>
            </div>
          </div>

          <div className="flex w-full flex-wrap items-center gap-2 sm:w-auto sm:gap-2.5">
            {/* Date + Schedule Type Badge */}
            <div className="flex w-full items-center gap-2.5 rounded-xl border border-blue-400/30 bg-[#051136]/80 px-3 py-2 sm:w-auto sm:px-3.5">
              <CalendarIcon className="h-4 w-4 shrink-0 text-sky-400" />
              <div className="min-w-0 leading-tight">
                <div className="flex flex-wrap items-center gap-1.5">
                  <p className="text-xs font-bold text-white">{formatLongDate(date)}</p>
                  {viewMode === "daily" && daily && (
                    <span
                      className={`rounded-full border px-2 py-0.5 text-[9.5px] font-bold ${scheduleBadgeClass}`}
                    >
                      {scheduleLabel}
                    </span>
                  )}
                </div>
                <p className="text-[10px] text-blue-200/75">
                  {viewMode === "daily"
                    ? date === today
                      ? "Today"
                      : "Selected Date"
                    : viewMode === "history-month"
                    ? "Monthly History"
                    : "All-Time History"}
                </p>
              </div>
            </div>

            {canRecord && (
              <div className="flex w-full flex-wrap items-center gap-2 sm:w-auto">
                <button
                  type="button"
                  onClick={() => openAddSessionModal(date)}
                  className="inline-flex flex-1 items-center justify-center gap-1.5 rounded-xl border border-sky-400/45 bg-[#061a52]/90 px-3 py-2.5 text-xs font-bold text-sky-100 shadow-[0_0_14px_rgba(56,189,248,0.28)] transition hover:border-sky-300 hover:bg-blue-700/60 hover:text-white sm:flex-none sm:px-3.5"
                >
                  <PlusIcon className="h-4 w-4 shrink-0 text-sky-300" />
                  <span className="truncate">Add Session</span>
                </button>
                {(!canViewCoachAttendance || attendanceTab === "players") && (
                  <button
                    type="button"
                    onClick={openMarkNewModal}
                    className="inline-flex flex-1 items-center justify-center gap-1.5 rounded-xl bg-gradient-to-r from-blue-600 to-sky-400 px-3 py-2.5 text-xs font-bold text-white shadow-[0_0_20px_rgba(56,189,248,0.65)] transition hover:from-blue-500 hover:to-sky-300 sm:flex-none sm:px-4"
                  >
                    <PlusIcon className="h-4 w-4 shrink-0" />
                    <span className="truncate">Mark Attendance</span>
                  </button>
                )}
              </div>
            )}
          </div>
        </div>
      </div>

      {/* ==================== WEEKDAY / SCHEDULED SESSIONS BAR ==================== */}
      {(!canViewCoachAttendance || attendanceTab === "players") && viewMode === "daily" && !loading && daily && !isTrainingDay && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-amber-400/40 bg-gradient-to-r from-amber-500/15 via-[#181533]/85 to-[#061542]/90 px-4 py-3 shadow-[0_10px_28px_-12px_rgba(245,158,11,0.35)]">
          <div className="flex items-center gap-3">
            <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-amber-500/20 text-amber-300 ring-1 ring-amber-400/45">
              <CalendarIcon className="h-5 w-5" />
            </span>
            <p className="text-sm font-bold text-amber-100">
              No Training Scheduled on {formatLongDate(date)}
            </p>
          </div>
          {canRecord && (
            <button
              type="button"
              onClick={() => openAddSessionModal(date)}
              className="inline-flex items-center gap-1.5 rounded-xl bg-gradient-to-r from-amber-500 to-orange-500 px-4 py-2 text-xs font-bold text-white shadow-[0_0_18px_rgba(245,158,11,0.45)] transition hover:brightness-110"
            >
              <PlusIcon className="h-4 w-4" />
              Add Weekday Training Session
            </button>
          )}
        </div>
      )}

      {allSessions.length > 0 && (
        <div className="dash-card rounded-2xl p-3.5 sm:p-4">
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-2">
              <CalendarIcon className="h-4 w-4 text-sky-400" />
              <h3 className="text-xs font-bold uppercase tracking-wider text-sky-200">
                Scheduled Training Sessions ({allSessions.length})
              </h3>
              <div className="inline-flex max-w-full flex-wrap rounded-lg border border-blue-400/25 bg-[#040f30] p-0.5 text-[11px] font-bold">
                <button
                  type="button"
                  onClick={() => setSessionListTab("all")}
                  className={`rounded-md px-2.5 py-1 transition ${
                    sessionListTab === "all"
                      ? "bg-blue-600 text-white"
                      : "text-blue-200/75 hover:text-white"
                  }`}
                >
                  All ({allSessions.length})
                </button>
                <button
                  type="button"
                  onClick={() => setSessionListTab("selected-date")}
                  className={`rounded-md px-2.5 py-1 transition ${
                    sessionListTab === "selected-date"
                      ? "bg-blue-600 text-white"
                      : "text-blue-200/75 hover:text-white"
                  }`}
                >
                  {formatLongDate(date)} ({daySessions.length})
                </button>
              </div>
            </div>
            {canRecord && (
              <button
                type="button"
                onClick={() => openAddSessionModal(date)}
                className="inline-flex items-center gap-1 rounded-lg border border-sky-400/35 bg-sky-500/15 px-2.5 py-1 text-[11px] font-bold text-sky-200 transition hover:bg-sky-500/30 hover:text-white"
              >
                <PlusIcon className="h-3.5 w-3.5" />
                Add Session
              </button>
            )}
          </div>

          {(sessionListTab === "all" ? allSessions : daySessions).length === 0 ? (
            <p className="rounded-xl border border-blue-400/15 bg-[#040f30]/60 px-3.5 py-3 text-xs text-blue-200/75">
              No training session scheduled on {formatLongDate(date)}. Switch to &ldquo;All&rdquo; to
              view other scheduled training dates.
            </p>
          ) : (
            <div className="grid gap-2.5 sm:grid-cols-2 lg:grid-cols-3">
              {(sessionListTab === "all" ? allSessions : daySessions).map((sess) => {
                const isSelected = activeSessionId === sess.id && date === sess.session_date;
                const timeRange = formatClockRange(sess.start_time, sess.end_time);
                const badges =
                  sess.age_categories.length > 0
                    ? sess.age_categories
                    : sess.age_category
                    ? [sess.age_category]
                    : ["All Divisions"];
                return (
                  <div
                    key={sess.id}
                    className={`flex items-start justify-between gap-2 rounded-xl border p-3 transition ${
                      isSelected
                        ? "border-sky-400/75 bg-gradient-to-r from-blue-600/30 via-sky-500/15 to-[#06184c]/90 shadow-[0_0_16px_rgba(56,189,248,0.28)]"
                        : "border-blue-400/20 bg-[#040f30]/80 hover:border-sky-400/45"
                    }`}
                  >
                    <div className="min-w-0 flex-1">
                      <button
                        type="button"
                        onClick={() => {
                          setDate(sess.session_date);
                          setDraftDate(sess.session_date);
                          setViewMode("daily");
                          setDraftViewMode("daily");
                          setActiveSessionId(sess.id);
                          setTeamFilter("all");
                          setDraftTeam("all");
                          setSelectedIds(new Set());
                          setPage(1);
                        }}
                        className="w-full text-left"
                      >
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="truncate text-xs font-extrabold text-white">
                            {sess.title}
                          </span>
                          {badges.map((cat) => (
                            <span
                              key={`${sess.id}-${cat}`}
                              className="rounded bg-sky-500/25 px-1.5 py-0.5 text-[10px] font-bold text-sky-200"
                            >
                              {cat}
                            </span>
                          ))}
                        </div>
                        <div className="mt-1 flex flex-wrap items-center gap-x-2.5 gap-y-0.5 text-[11px] text-blue-200/80">
                          <span className="inline-flex items-center gap-1 font-semibold text-sky-300">
                            <CalendarIcon className="h-3 w-3" />
                            {formatLongDate(sess.session_date)}
                            {sess.day_name ? ` (${sess.day_name.slice(0, 3)})` : ""}
                          </span>
                          {timeRange && (
                            <span className="inline-flex items-center gap-1">
                              <ClockIcon className="h-3 w-3 text-sky-400" />
                              {timeRange}
                            </span>
                          )}
                        </div>
                      </button>

                      {sess.location && (
                        <div className="mt-1 flex flex-wrap items-center gap-2 text-[11px]">
                          <VenueLocationLink venue={sess.location} variant="inline" />
                        </div>
                      )}

                      {sess.remarks && (
                        <p className="mt-1 truncate text-[10px] italic text-blue-300/70">
                          {sess.remarks}
                        </p>
                      )}
                    </div>

                    {canRecord && (
                      <div className="flex shrink-0 items-center gap-1">
                        <button
                          type="button"
                          onClick={() => openEditSessionModal(sess)}
                          title="Edit training session"
                          aria-label="Edit training session"
                          className="flex h-7 w-7 items-center justify-center rounded-lg border border-blue-400/25 bg-[#06184a] text-blue-200 transition hover:border-sky-400 hover:text-white"
                        >
                          <EditIcon className="h-3.5 w-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => setDeletingSession(sess)}
                          title="Delete training session"
                          aria-label="Delete training session"
                          className="flex h-7 w-7 items-center justify-center rounded-lg border border-rose-400/30 bg-rose-500/10 text-rose-300 transition hover:bg-rose-500/25 hover:text-white"
                        >
                          <TrashIcon className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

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

      {/* ==================== PLAYERS / COACHES TAB SWITCHER ==================== */}
      {canViewCoachAttendance && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-blue-400/25 bg-[#041033]/85 p-2 shadow-[0_10px_28px_-14px_rgba(37,99,235,0.45)]">
          <div className="inline-flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              onClick={() => setAttendanceTab("players")}
              className={`inline-flex items-center gap-2 rounded-xl px-4 py-2 text-xs font-bold transition ${
                attendanceTab === "players"
                  ? "bg-gradient-to-r from-blue-600 to-sky-500 text-white shadow-[0_0_16px_rgba(56,189,248,0.45)]"
                  : "text-blue-200/80 hover:bg-blue-500/15 hover:text-white"
              }`}
            >
              <UsersIcon className="h-4 w-4" />
              Players Attendance
            </button>
            <button
              type="button"
              onClick={() => setAttendanceTab("coaches")}
              className={`inline-flex items-center gap-2 rounded-xl px-4 py-2 text-xs font-bold transition ${
                attendanceTab === "coaches"
                  ? "bg-gradient-to-r from-blue-600 to-sky-500 text-white shadow-[0_0_16px_rgba(56,189,248,0.45)]"
                  : "text-blue-200/80 hover:bg-blue-500/15 hover:text-white"
              }`}
            >
              <CalendarIcon className="h-4 w-4" />
              Coaches Attendance
              <span
                className={`rounded-full px-2 py-0.5 text-[10px] font-bold ${
                  attendanceTab === "coaches"
                    ? "bg-white/20 text-white"
                    : "bg-sky-500/20 text-sky-300"
                }`}
              >
                {isAdmin ? "All Coaches" : "My Attendance"}
              </span>
            </button>
          </div>
          <p className="px-2 text-[11px] text-blue-200/70">
            {attendanceTab === "coaches"
              ? isAdmin
                ? "Admin can record and review attendance for all coaching staff."
                : "Record and review your own coaching attendance."
              : "Track player attendance per training session."}
          </p>
        </div>
      )}

      {/* ==================== 2-COLUMN WORKSPACE ==================== */}
      <div className="grid gap-5 xl:grid-cols-12">
        {/* LEFT COLUMN (9/12): 4 KPI Cards + Attendance Table (or Coaches Attendance Panel) */}
        <div className="space-y-5 xl:col-span-9">
          {canViewCoachAttendance && attendanceTab === "coaches" ? (
            <CoachAttendancePanel
              date={date}
              viewMode={viewMode}
              activeSessionId={activeSessionId}
              isAdmin={isAdmin}
              sessionSyncKey={`${allSessions.length}-${daySessions.map((s) => s.id).join(",")}`}
              onAddSessionClick={() => openAddSessionModal(date)}
              onChanged={onAttendanceChanged}
            />
          ) : (
            <>
          {/* 4 KPI Cards matching mockup */}
          <div className="grid grid-cols-2 gap-2.5 sm:gap-3.5 lg:grid-cols-4">
            <KpiCard
              icon={<UsersIcon className="h-5 w-5" />}
              iconClass="bg-gradient-to-br from-sky-400 to-blue-600 text-white shadow-[0_0_16px_rgba(56,189,248,0.5)]"
              label="Total Players"
              value={String(stats.total)}
              valueClass="text-white"
              sub="Registered Players"
            />
            <KpiCard
              icon={<CheckIcon className="h-5 w-5" />}
              iconClass="bg-gradient-to-br from-emerald-400 to-green-600 text-white shadow-[0_0_16px_rgba(16,185,129,0.5)]"
              label="Present Today"
              value={String(stats.present)}
              valueClass="text-emerald-400"
              sub={`${stats.presentRate}% Attendance Rate`}
            />
            <KpiCard
              icon={<CloseIcon className="h-5 w-5" />}
              iconClass="bg-gradient-to-br from-rose-400 to-red-600 text-white shadow-[0_0_16px_rgba(244,63,94,0.5)]"
              label="Absent Today"
              value={String(stats.absent)}
              valueClass="text-rose-400"
              sub={`${stats.absentRate}% Absent Rate`}
            />
            <KpiCard
              icon={<CalendarIcon className="h-5 w-5" />}
              iconClass="bg-gradient-to-br from-violet-400 to-purple-600 text-white shadow-[0_0_16px_rgba(139,92,246,0.5)]"
              label={viewMode === "daily" ? "Unmarked" : "Total Logs"}
              value={String(viewMode === "daily" ? stats.unmarked : stats.extraCount)}
              valueClass="text-white"
              sub={viewMode === "daily" ? "Not yet marked" : "Recorded Sessions"}
            />
          </div>

          {/* Attendance List Table Card */}
          <div className="dash-card overflow-hidden rounded-2xl">
            {/* Table Toolbar */}
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-blue-400/20 px-5 py-4">
              <div>
                <div className="flex flex-wrap items-center gap-2">
                  <CalendarIcon className="h-4 w-4 text-sky-400" />
                  <h3 className="text-base font-bold text-white">Attendance List</h3>
                  {viewMode === "daily" && activeSessionCategories.length > 0 && (
                    <span className="rounded-full border border-sky-400/45 bg-sky-500/20 px-2.5 py-0.5 text-[11px] font-bold text-sky-200">
                      {activeSessionCategories.join(", ")} Only
                    </span>
                  )}
                </div>
                <p className="mt-0.5 text-xs text-blue-200/70">
                  {viewMode === "daily"
                    ? activeSession && activeSessionCategories.length > 0
                      ? `Showing ${activeSessionCategories.join(", ")} players only for "${activeSession.title}".`
                      : "Manage and update attendance records for today's session."
                    : "Viewing player attendance rates and history across sessions."}
                </p>
              </div>

              <div className="flex w-full flex-wrap items-center gap-2 sm:w-auto">
                <div className="relative w-full sm:w-56">
                  <SearchIcon className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-blue-300/65" />
                  <input
                    type="search"
                    value={search}
                    onChange={(e) => {
                      setSearch(e.target.value);
                      setPage(1);
                    }}
                    placeholder="Search player name or ID..."
                    className="w-full rounded-lg border border-blue-400/25 bg-[#040f30]/90 py-2 pl-8 pr-3 text-xs text-white placeholder:text-blue-300/50 focus:border-sky-400 focus:outline-none sm:py-1.5"
                  />
                </div>

                <CustomSelect
                  ariaLabel="Team filter"
                  size="sm"
                  value={teamFilter}
                  onChange={(val) => {
                    setTeamFilter(val);
                    setDraftTeam(val);
                    setPage(1);
                  }}
                  leadingIcon={<UsersIcon className="h-3.5 w-3.5" />}
                  className="flex-1 sm:w-36 sm:flex-none"
                  menuMinWidth={155}
                  options={
                    viewMode === "daily" && activeSessionCategories.length === 1
                      ? [{ value: "all", label: `${activeSessionCategories[0]} Only` }]
                      : [
                          {
                            value: "all",
                            label:
                              viewMode === "daily" && activeSessionCategories.length > 1
                                ? "All Session Teams"
                                : "All Teams",
                          },
                          ...visibleDivisionFilterOptions.map((div) => ({ value: div, label: div })),
                        ]
                  }
                />

                <button
                  type="button"
                  onClick={handleDownloadCsv}
                  disabled={filteredRows.length === 0}
                  className="inline-flex flex-1 items-center justify-center gap-1.5 rounded-lg bg-gradient-to-r from-blue-600 to-blue-500 px-3.5 py-2 text-xs font-bold text-white shadow-[0_0_14px_rgba(37,99,235,0.5)] transition hover:from-blue-500 hover:to-sky-500 disabled:opacity-50 sm:flex-none sm:py-1.5"
                >
                  <DownloadIcon className="h-3.5 w-3.5" />
                  Download
                </button>
              </div>
            </div>

            {/* Bulk Selection Action Bar */}
            {canRecord && selectedIds.size > 0 && (
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-sky-400/25 bg-blue-600/20 px-5 py-2.5 text-xs">
                <span className="font-bold text-sky-200">
                  {selectedIds.size} player(s) selected
                </span>
                <div className="flex flex-wrap items-center gap-1.5">
                  {(["Present", "Absent"] as const).map((st) => (
                    <button
                      key={st}
                      type="button"
                      disabled={saving}
                      onClick={() => void handleBulkMark(st)}
                      className={`rounded-lg border px-2.5 py-1 font-bold transition hover:brightness-110 disabled:opacity-50 ${STATUS_META[st].pill}`}
                    >
                      Mark {st}
                    </button>
                  ))}
                  <button
                    type="button"
                    onClick={() => setSelectedIds(new Set())}
                    className="rounded-lg px-2 py-1 text-blue-200/80 hover:text-white"
                  >
                    Clear
                  </button>
                </div>
              </div>
            )}

            {error && (
              <div className="m-4 rounded-xl border border-rose-400/40 bg-rose-500/15 px-4 py-3 text-sm text-rose-200">
                {error}
              </div>
            )}

            {/* Table Body */}
            {loading ? (
              <div className="py-16 text-center text-sm text-blue-200/70">
                Loading attendance records...
              </div>
            ) : paginatedRows.length === 0 ? (
              <div className="flex flex-col items-center justify-center px-4 py-14 text-center">
                <span className="flex h-12 w-12 items-center justify-center rounded-2xl bg-sky-500/15 text-sky-400 ring-1 ring-sky-400/30">
                  <CalendarIcon className="h-6 w-6" />
                </span>
                <p className="mt-3 text-sm font-bold text-white">
                  {viewMode === "daily" && activeSessionCategories.length > 0
                    ? `No ${activeSessionCategories.join(", ")} players found.`
                    : "No players found."}
                </p>
                <p className="mt-1 text-xs text-blue-200/70">
                  {viewMode === "daily" && activeSessionCategories.length > 0
                    ? `This session is set for ${activeSessionCategories.join(", ")} only.`
                    : canAddPlayer
                    ? "Add players to your roster to start recording attendance."
                    : "Try adjusting your search or filter settings."}
                </p>
                {canAddPlayer && (
                  <button
                    type="button"
                    onClick={() => setAddPlayerOpen(true)}
                    className="mt-4 inline-flex items-center gap-1.5 rounded-full bg-gradient-to-r from-blue-600 to-sky-400 px-5 py-2 text-xs font-bold text-white shadow-[0_0_18px_rgba(56,189,248,0.55)]"
                  >
                    <PlusIcon className="h-4 w-4" />
                    Add Player
                  </button>
                )}
              </div>
            ) : (
              <>
                {/* Mobile Attendance Card View (< md) */}
                <div className="divide-y divide-blue-400/15 md:hidden">
                  {paginatedRows.map((row) => {
                    const checked = selectedIds.has(row.player_user_id);
                    const displayName =
                      row.last_name && row.first_name
                        ? `${row.last_name}, ${row.first_name}`
                        : `${row.first_name} ${row.last_name}`.trim() ||
                          `Player #${row.player_user_id}`;

                    return (
                      <div
                        key={`mob-att-${row.player_user_id}`}
                        className={`space-y-3 p-4 ${checked ? "bg-blue-600/15" : ""}`}
                      >
                        <div className="flex items-start justify-between gap-2.5">
                          <div className="flex min-w-0 items-center gap-2.5">
                            <input
                              type="checkbox"
                              aria-label={`Select ${displayName}`}
                              checked={checked}
                              onChange={() => toggleSelectRow(row.player_user_id)}
                              className="h-4 w-4 shrink-0 rounded border-blue-400/40 bg-transparent accent-blue-500"
                            />
                            <button
                              type="button"
                              onClick={() => openHistoryModal(row)}
                              className="flex min-w-0 items-center gap-2.5 text-left"
                            >
                              <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full border border-sky-400/35 bg-gradient-to-br from-blue-600/80 to-sky-500/70 text-[11px] font-bold text-white">
                                {getInitials(row.first_name, row.last_name)}
                              </span>
                              <div className="min-w-0 leading-tight">
                                <div className="flex flex-wrap items-center gap-1.5">
                                  <p className="truncate text-sm font-bold text-white">{displayName}</p>
                                  {row.is_scholar && (
                                    <span className="inline-flex shrink-0 items-center rounded-full border border-amber-400/50 bg-amber-500/20 px-1.5 py-0.5 text-[9.5px] font-bold text-amber-200">
                                      ★ Scholar
                                    </span>
                                  )}
                                </div>
                                <p className="mt-0.5 text-[11px] text-blue-200/70">
                                  {[row.age_category || "ALAB", row.position || "Player"]
                                    .filter(Boolean)
                                    .join(" • ")}
                                </p>
                              </div>
                            </button>
                          </div>

                          <span
                            className={`inline-flex shrink-0 select-none items-center gap-1 rounded-full border px-2.5 py-1 text-[11px] font-bold ${statusPillBadge(row.status)}`}
                          >
                            {row.status ? (
                              <>
                                <span>{STATUS_META[row.status].symbol}</span>
                                <span>{row.status}</span>
                              </>
                            ) : (
                              <span>Unmarked</span>
                            )}
                          </span>
                        </div>

                        <div className="flex items-center justify-between gap-2 text-xs text-blue-200/75">
                          <span>
                            {viewMode === "daily"
                              ? `Check In: ${formatTime(row.check_in_time)}`
                              : `Rate: ${row.attendance_rate ?? 0}%`}
                          </span>
                          {row.remarks && <span className="truncate">{row.remarks}</span>}
                        </div>

                        <div className="flex items-center gap-2">
                          <button
                            type="button"
                            onClick={() => openHistoryModal(row)}
                            className="inline-flex flex-1 items-center justify-center gap-1.5 rounded-xl bg-gradient-to-r from-blue-600 to-sky-500 px-3 py-2 text-xs font-bold text-white"
                          >
                            <HistoryIcon className="h-3.5 w-3.5" />
                            Calendar
                          </button>
                          {canRecord && (
                            <button
                              type="button"
                              onClick={() =>
                                openEditModal(
                                  row.rawDaily ?? {
                                    player_user_id: row.player_user_id,
                                    first_name: row.first_name,
                                    last_name: row.last_name,
                                    jersey_number: row.jersey_number,
                                    age_category: row.age_category,
                                    position: row.position,
                                    status: row.status,
                                    attended: row.attended,
                                    check_in_time: row.check_in_time,
                                    remarks: row.remarks,
                                  }
                                )
                              }
                              className="inline-flex items-center justify-center gap-1 rounded-xl border border-sky-400/40 bg-sky-500/15 px-3.5 py-2 text-xs font-bold text-sky-200"
                            >
                              <EditIcon className="h-3.5 w-3.5" />
                              Edit
                            </button>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>

                {/* Desktop Table View (>= md) */}
                <div className="hidden overflow-x-auto md:block">
                  <table className="w-full text-left text-xs sm:text-sm">
                  <thead>
                    <tr className="border-b border-blue-400/15 bg-blue-950/60 text-[11px] font-semibold uppercase tracking-wider text-blue-200/75">
                      <th className="w-10 py-3 pl-5 pr-2">
                        <input
                          type="checkbox"
                          aria-label="Select all players on page"
                          checked={allOnPageSelected}
                          onChange={toggleSelectAllPage}
                          className="h-4 w-4 rounded border-blue-400/40 bg-transparent accent-blue-500"
                        />
                      </th>
                      <th className="px-2 py-3">#</th>
                      <th className="px-3 py-3">Player</th>
                      <th className="px-3 py-3">Team</th>
                      <th className="px-3 py-3">Status</th>
                      <th className="px-3 py-3">
                        {viewMode === "daily" ? "Check In" : "Rate"}
                      </th>
                      <th className="px-3 py-3">Notes</th>
                      <th className="py-3 pl-3 pr-5 text-right">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-blue-400/10">
                    {paginatedRows.map((row, idx) => {
                      const checked = selectedIds.has(row.player_user_id);
                      const displayName =
                        row.last_name && row.first_name
                          ? `${row.last_name}, ${row.first_name}`
                          : `${row.first_name} ${row.last_name}`.trim() ||
                            `Player #${row.player_user_id}`;

                      return (
                        <tr
                          key={row.player_user_id}
                          className={`transition hover:bg-blue-500/[0.07] ${
                            checked ? "bg-blue-600/15" : ""
                          }`}
                        >
                          <td className="py-3 pl-5 pr-2">
                            <input
                              type="checkbox"
                              aria-label={`Select ${displayName}`}
                              checked={checked}
                              onChange={() => toggleSelectRow(row.player_user_id)}
                              className="h-4 w-4 rounded border-blue-400/40 bg-transparent accent-blue-500"
                            />
                          </td>
                          <td className="px-2 py-3 font-mono text-xs text-blue-200/80">
                            {row.jersey_number ?? startIdx + idx + 1}
                          </td>
                          <td className="px-3 py-3">
                            <button
                              type="button"
                              onClick={() => openHistoryModal(row)}
                              className="flex items-center gap-3 text-left group"
                            >
                              <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full border border-sky-400/35 bg-gradient-to-br from-blue-600/80 to-sky-500/70 text-[11px] font-bold text-white">
                                {getInitials(row.first_name, row.last_name)}
                              </span>
                              <div className="leading-tight">
                                <div className="flex flex-wrap items-center gap-1.5">
                                  <p className="font-bold text-white group-hover:text-sky-300">
                                    {displayName}
                                  </p>
                                  {row.is_scholar && (
                                    <span className="inline-flex shrink-0 items-center rounded-full border border-amber-400/50 bg-amber-500/20 px-1.5 py-0.5 text-[9.5px] font-bold text-amber-200">
                                      ★ Scholar
                                    </span>
                                  )}
                                </div>
                                <p className="text-[11px] text-blue-200/70">
                                  {row.position || "Player"}
                                </p>
                              </div>
                            </button>
                          </td>
                          <td className="px-3 py-3 whitespace-nowrap">
                            <div className="inline-flex items-center gap-1.5 text-xs font-semibold text-blue-100">
                              <Image src={crest} alt="ALAB" className="h-4 w-auto" />
                              <span>{row.age_category || "ALAB"}</span>
                            </div>
                          </td>
                          <td className="px-3 py-3 whitespace-nowrap">
                            <span
                              className={`inline-flex select-none items-center gap-1 rounded-full border px-2.5 py-0.5 text-[11px] font-bold ${statusPillBadge(row.status)}`}
                            >
                              {row.status ? (
                                <>
                                  <span>{STATUS_META[row.status].symbol}</span>
                                  <span>{row.status}</span>
                                </>
                              ) : (
                                <span>Unmarked</span>
                              )}
                            </span>
                          </td>
                          <td className="px-3 py-3 whitespace-nowrap text-xs font-medium text-blue-100/85">
                            {viewMode === "daily" ? (
                              formatTime(row.check_in_time)
                            ) : (
                              <span className="font-bold text-emerald-300">
                                {row.attendance_rate ?? 0}%
                              </span>
                            )}
                          </td>
                          <td className="max-w-[160px] truncate px-3 py-3 text-xs text-blue-200/75">
                            {row.remarks || "-"}
                          </td>
                          <td className="py-3 pl-3 pr-5 text-right whitespace-nowrap">
                            <div className="inline-flex items-center gap-1">
                              {canRecord && (
                                <button
                                  type="button"
                                  onClick={() =>
                                    openEditModal(
                                      row.rawDaily ?? {
                                        player_user_id: row.player_user_id,
                                        first_name: row.first_name,
                                        last_name: row.last_name,
                                        jersey_number: row.jersey_number,
                                        age_category: row.age_category,
                                        position: row.position,
                                        status: row.status,
                                        attended: row.attended,
                                        check_in_time: row.check_in_time,
                                        remarks: row.remarks,
                                      }
                                    )
                                  }
                                  title="Edit status & remarks"
                                  className="rounded-lg p-1.5 text-blue-200/80 transition hover:bg-blue-500/20 hover:text-white"
                                >
                                  <EditIcon className="h-4 w-4" />
                                </button>
                              )}
                              <button
                                type="button"
                                onClick={() => openHistoryModal(row)}
                                title="View player daily attendance history"
                                className="rounded-lg p-1.5 text-sky-300/85 transition hover:bg-sky-500/20 hover:text-white"
                              >
                                <HistoryIcon className="h-4 w-4" />
                              </button>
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

            {/* Table Pagination Footer */}
            <div className="flex flex-wrap items-center justify-between gap-3 border-t border-blue-400/15 bg-blue-950/40 px-5 py-3 text-xs text-blue-200/80">
              <span>
                Showing{" "}
                <strong className="text-white">
                  {filteredRows.length === 0 ? 0 : startIdx + 1} -{" "}
                  {Math.min(startIdx + pageSize, filteredRows.length)}
                </strong>{" "}
                of <strong className="text-white">{filteredRows.length}</strong> players
              </span>

              <div className="flex items-center gap-1">
                <button
                  type="button"
                  disabled={safePage <= 1}
                  onClick={() => setPage((p) => Math.max(1, p - 1))}
                  className="flex h-7 w-7 items-center justify-center rounded-lg border border-blue-400/20 bg-blue-950/70 text-blue-200 hover:bg-blue-800/60 disabled:opacity-40"
                >
                  ‹
                </button>
                {Array.from({ length: totalPages }, (_, i) => i + 1)
                  .slice(0, 5)
                  .map((p) => (
                    <button
                      key={p}
                      type="button"
                      onClick={() => setPage(p)}
                      className={`flex h-7 w-7 items-center justify-center rounded-lg text-xs font-bold transition ${
                        p === safePage
                          ? "bg-gradient-to-r from-blue-600 to-sky-500 text-white shadow-[0_0_12px_rgba(56,189,248,0.5)]"
                          : "border border-blue-400/20 bg-blue-950/60 text-blue-200 hover:bg-blue-800/50"
                      }`}
                    >
                      {p}
                    </button>
                  ))}
                <button
                  type="button"
                  disabled={safePage >= totalPages}
                  onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                  className="flex h-7 w-7 items-center justify-center rounded-lg border border-blue-400/20 bg-blue-950/70 text-blue-200 hover:bg-blue-800/60 disabled:opacity-40"
                >
                  ›
                </button>
              </div>

              <div className="flex items-center gap-2">
                <span>Items per page:</span>
                <CustomSelect
                  ariaLabel="Items per page"
                  size="xs"
                  value={String(pageSize)}
                  onChange={(val) => {
                    setPageSize(Number(val));
                    setPage(1);
                  }}
                  className="w-[70px]"
                  menuMinWidth={88}
                  options={[8, 15, 25, 50].map((n) => ({
                    value: String(n),
                    label: String(n),
                  }))}
                />
              </div>
            </div>
          </div>
            </>
          )}
        </div>

        {/* RIGHT SIDEBAR COLUMN (3/12): Filter & Search + Attendance Summary Donut */}
        <div className="space-y-5 xl:col-span-3">
          {/* Filter & Search Card */}
          <div className="dash-card rounded-2xl p-4 space-y-3.5">
            <div className="flex items-center gap-2 border-b border-blue-400/15 pb-3">
              <FilterIcon className="h-4 w-4 text-sky-400" />
              <h3 className="text-sm font-bold text-white">Filter &amp; Search</h3>
            </div>

            <div>
              <label className="mb-1 flex items-center gap-1.5 text-[11px] font-semibold text-blue-200/85">
                <CalendarIcon className="h-3.5 w-3.5 text-sky-400" />
                Date
              </label>
              <CustomDatePicker
                ariaLabel="Filter date"
                size="sm"
                value={draftDate}
                onChange={(val) => setDraftDate(val || today)}
                clearFallback={today}
              />
            </div>

            <div>
              <label className="mb-1 block text-[11px] font-semibold text-blue-200/80">
                Session View
              </label>
              <CustomSelect
                ariaLabel="Session view"
                size="sm"
                value={draftViewMode}
                onChange={(val) => setDraftViewMode(val as ViewMode)}
                leadingIcon={<HistoryIcon className="h-3.5 w-3.5" />}
                className="w-full"
                options={[
                  { value: "daily", label: "Daily Session" },
                  { value: "history-month", label: "Monthly History" },
                  { value: "history-all", label: "All-Time History" },
                ]}
              />
            </div>

            <div>
              <label className="mb-1 block text-[11px] font-semibold text-blue-200/80">Team</label>
              <CustomSelect
                ariaLabel="Filter team"
                size="sm"
                value={draftTeam}
                onChange={setDraftTeam}
                leadingIcon={<UsersIcon className="h-3.5 w-3.5" />}
                className="w-full"
                options={[
                  { value: "all", label: "All Teams" },
                  ...divisionOptions.map((div) => ({ value: div, label: div })),
                ]}
              />
            </div>

            <div>
              <label className="mb-1 block text-[11px] font-semibold text-blue-200/80">Status</label>
              <CustomSelect
                ariaLabel="Filter status"
                size="sm"
                value={draftStatus}
                onChange={(val) => setDraftStatus(val as StatusFilter)}
                className="w-full"
                options={[
                  {
                    value: "all",
                    label: "All Status",
                    icon: <FilterIcon className="h-3.5 w-3.5" />,
                  },
                  {
                    value: "Present",
                    label: "Present",
                    icon: <span className="h-2.5 w-2.5 rounded-full bg-emerald-400 shadow-[0_0_8px_#34d399]" />,
                  },
                  {
                    value: "Absent",
                    label: "Absent",
                    icon: <span className="h-2.5 w-2.5 rounded-full bg-rose-400 shadow-[0_0_8px_#fb7185]" />,
                  },
                  {
                    value: "unmarked",
                    label: "Unmarked",
                    icon: <span className="h-2.5 w-2.5 rounded-full bg-slate-400" />,
                  },
                ]}
              />
            </div>

            <div className="grid grid-cols-2 gap-2 pt-1">
              <button
                type="button"
                onClick={handleResetFilters}
                className="rounded-xl border border-blue-400/25 bg-[#051136] py-2 text-xs font-bold text-blue-200 transition hover:bg-blue-900/60 hover:text-white"
              >
                Reset
              </button>
              <button
                type="button"
                onClick={handleApplySidebarFilters}
                className="rounded-xl bg-gradient-to-r from-blue-600 to-sky-500 py-2 text-xs font-bold text-white shadow-[0_0_16px_rgba(56,189,248,0.5)] transition hover:from-blue-500 hover:to-sky-400"
              >
                Apply
              </button>
            </div>
          </div>

          {/* Attendance Summary Donut Card */}
          <div className="dash-card rounded-2xl p-4 space-y-4">
            <div className="flex items-center gap-2 border-b border-blue-400/15 pb-3">
              <CalendarIcon className="h-4 w-4 text-sky-400" />
              <h3 className="text-sm font-bold text-white">Attendance Summary</h3>
            </div>

            <div className="flex items-center justify-between gap-3">
              {/* Glowing Teal-Blue Donut Ring */}
              <div className="relative flex h-24 w-24 shrink-0 items-center justify-center">
                <svg className="h-full w-full -rotate-90" viewBox="0 0 96 96">
                  <circle
                    cx="48"
                    cy="48"
                    r={ringR}
                    fill="none"
                    stroke="rgba(59,130,246,0.22)"
                    strokeWidth="9"
                  />
                  <circle
                    cx="48"
                    cy="48"
                    r={ringR}
                    fill="none"
                    stroke="url(#attSummaryGrad)"
                    strokeWidth="9"
                    strokeLinecap="round"
                    strokeDasharray={ringCirc}
                    strokeDashoffset={ringOffset}
                  />
                  <defs>
                    <linearGradient id="attSummaryGrad" x1="0%" y1="0%" x2="100%" y2="0%">
                      <stop offset="0%" stopColor="#10b981" />
                      <stop offset="100%" stopColor="#38bdf8" />
                    </linearGradient>
                  </defs>
                </svg>
                <div className="absolute text-center leading-tight">
                  <p className="text-lg font-extrabold text-white">{ringPct}%</p>
                  <p className="text-[10px] font-medium text-blue-200/80">Present</p>
                </div>
              </div>

              <div className="flex-1 space-y-2 text-xs">
                <div className="flex items-center justify-between">
                  <span className="flex items-center gap-1.5 text-blue-100/85">
                    <span className="h-2 w-2 rounded-full bg-emerald-400" />
                    Present
                  </span>
                  <span className="font-bold text-white">{stats.present}</span>
                </div>
                <div className="flex items-center justify-between">
                  <span className="flex items-center gap-1.5 text-blue-100/85">
                    <span className="h-2 w-2 rounded-full bg-rose-400" />
                    Absent
                  </span>
                  <span className="font-bold text-white">{stats.absent}</span>
                </div>
                <div className="flex items-center justify-between">
                  <span className="flex items-center gap-1.5 text-blue-100/85">
                    <span className="h-2 w-2 rounded-full bg-slate-400" />
                    Total
                  </span>
                  <span className="font-bold text-white">{stats.total}</span>
                </div>
              </div>
            </div>

            <div className="rounded-xl border border-blue-400/20 bg-blue-950/60 p-3 text-[11px] leading-relaxed text-blue-200/80">
              Attendance records are automatically saved. Use the pencil icon or Mark Attendance to
              update anytime.
            </div>
          </div>
        </div>
      </div>
        </>
      )}

      {/* ==================== MARK / EDIT ATTENDANCE MODAL ==================== */}
      {markModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
          <div
            className="fixed inset-0 bg-slate-950/75 backdrop-blur-xs"
            onClick={() => setMarkModalOpen(false)}
          />
          <div className="dash-card relative z-10 w-full max-w-md overflow-hidden rounded-2xl border border-sky-400/35 shadow-2xl">
            <div className="flex items-center justify-between border-b border-blue-400/20 bg-gradient-to-r from-[#0a2368] to-[#07184a] px-5 py-4">
              <div>
                <h3 className="text-base font-bold text-white">
                  {editingPlayer
                    ? `Edit Attendance — ${editingPlayer.first_name} ${editingPlayer.last_name}`
                    : "Mark Player Attendance"}
                </h3>
                <p className="text-xs text-blue-200/75">
                  {formatLongDate(modalDate)}
                  {modalDate === date && activeSession
                    ? ` • ${activeSession.title}${
                        activeSessionCategories.length > 0
                          ? ` (${activeSessionCategories.join(", ")})`
                          : ""
                      }`
                    : ""}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setMarkModalOpen(false)}
                aria-label="Close modal"
                className="rounded-lg p-1.5 text-blue-200 hover:bg-white/10 hover:text-white"
              >
                <CloseIcon className="h-5 w-5" />
              </button>
            </div>

            <form method="post" onSubmit={handleSaveModalAttendance} className="space-y-4 p-5">
              {modalDate === date && !isTrainingDay && daySessions.length === 0 && (
                <div className="rounded-xl border border-amber-400/45 bg-amber-500/15 p-3 text-xs text-amber-100">
                  <p className="font-bold">No training session scheduled on {formatLongDate(modalDate)}.</p>
                  <p className="mt-0.5 text-[11px] text-amber-100/85">
                    Add a weekday training session first before saving attendance.
                  </p>
                  <button
                    type="button"
                    onClick={() => {
                      setMarkModalOpen(false);
                      openAddSessionModal(modalDate);
                    }}
                    className="mt-2 inline-flex items-center gap-1 rounded-lg bg-amber-500 px-3 py-1.5 text-[11px] font-bold text-white hover:bg-amber-400"
                  >
                    <PlusIcon className="h-3.5 w-3.5" />
                    Add Training Session for This Date
                  </button>
                </div>
              )}

              {!editingPlayer && (
                <div>
                  <div className="mb-1 flex items-center justify-between gap-2">
                    <label className="block text-xs font-semibold text-blue-200">
                      Select Player
                    </label>
                    {activeSessionCategories.length > 0 && (
                      <span className="rounded-full border border-sky-400/35 bg-sky-500/15 px-2 py-0.5 text-[10px] font-bold text-sky-200">
                        {activeSessionCategories.join(", ")} Only ({sessionDailyPlayers.length})
                      </span>
                    )}
                  </div>
                  <CustomSelect
                    ariaLabel="Select player"
                    value={String(modalPlayerId)}
                    onChange={(val) => setModalPlayerId(Number(val))}
                    leadingIcon={<UsersIcon className="h-4 w-4" />}
                    searchable
                    searchPlaceholder="Search player name or jersey #..."
                    emptyMessage="No matching player in this session"
                    placeholder={
                      activeSessionCategories.length > 0
                        ? `No ${activeSessionCategories.join(", ")} players available`
                        : "No players available — add a player first"
                    }
                    disabled={sessionDailyPlayers.length === 0}
                    className="w-full"
                    options={sessionDailyPlayers.map((p) => ({
                      value: String(p.player_user_id),
                      label: `${p.jersey_number !== null ? `#${p.jersey_number} ` : ""}${p.first_name} ${p.last_name}`.trim(),
                      sublabel: p.age_category || "ALAB FC",
                      keywords: [
                        p.first_name,
                        p.last_name,
                        p.age_category,
                        p.position,
                        p.jersey_number !== null ? `#${p.jersey_number} ${p.jersey_number}` : "",
                      ]
                        .filter(Boolean)
                        .join(" "),
                    }))}
                  />
                </div>
              )}

              <div>
                <label className="mb-2 block text-xs font-semibold text-blue-200">Status</label>
                <div className="grid grid-cols-2 gap-2">
                  {(["Present", "Absent"] as const).map((st) => (
                    <button
                      key={st}
                      type="button"
                      onClick={() => setModalStatus(st)}
                      className={`rounded-xl border py-2.5 text-xs font-bold transition ${
                        modalStatus === st
                          ? STATUS_META[st].btnActive
                          : "border-blue-400/25 bg-[#040f30] text-blue-200 hover:border-blue-400/50 hover:text-white"
                      }`}
                    >
                      {STATUS_META[st].symbol} {st}
                    </button>
                  ))}
                </div>
              </div>

              <div>
                <label className="mb-1 block text-xs font-semibold text-blue-200">
                  Notes / Remarks (Optional)
                </label>
                <input
                  type="text"
                  value={modalRemarks}
                  onChange={(e) => setModalRemarks(e.target.value)}
                  placeholder="e.g. On time, Injured, Family matter..."
                  className="w-full rounded-xl border border-blue-400/25 bg-[#040f30] px-3.5 py-2 text-sm text-white placeholder:text-blue-300/45 focus:border-sky-400 focus:outline-none"
                />
              </div>

              <div className="flex items-center justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setMarkModalOpen(false)}
                  className="rounded-xl border border-blue-400/25 bg-blue-950/60 px-4 py-2 text-xs font-semibold text-blue-200 hover:bg-blue-900/60"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={saving || !modalPlayerId}
                  className="inline-flex items-center gap-1.5 rounded-xl bg-gradient-to-r from-blue-600 to-sky-500 px-5 py-2 text-xs font-bold text-white shadow-[0_0_18px_rgba(56,189,248,0.55)] disabled:opacity-50"
                >
                  <CheckIcon className="h-4 w-4" />
                  {saving ? "Saving..." : "Save Attendance"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* ==================== ADD / EDIT TRAINING SESSION MODAL ==================== */}
      {sessionModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4">
          <div
            className="fixed inset-0 bg-slate-950/75 backdrop-blur-xs"
            onClick={() => {
              if (!savingSession) setSessionModalOpen(false);
            }}
          />
          <div className="dash-card relative z-10 flex max-h-[90dvh] w-full max-w-md flex-col overflow-hidden rounded-2xl border border-sky-400/35 shadow-2xl">
            <div className="flex shrink-0 items-center justify-between border-b border-blue-400/20 bg-gradient-to-r from-[#0a2368] to-[#07184a] px-5 py-4">
              <div className="flex items-center gap-3">
                <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-sky-500/20 text-sky-300 ring-1 ring-sky-400/40">
                  <CalendarIcon className="h-5 w-5" />
                </span>
                <div>
                  <h3 className="text-base font-bold text-white">
                    {editingSession ? "Edit Training Session" : "Add Training Session"}
                  </h3>
                  <p className="text-xs text-blue-200/75">
                    Schedule a weekday or extra training session
                  </p>
                </div>
              </div>
              <button
                type="button"
                disabled={savingSession}
                onClick={() => setSessionModalOpen(false)}
                aria-label="Close session modal"
                className="rounded-lg p-1.5 text-blue-200 hover:bg-white/10 hover:text-white disabled:opacity-40"
              >
                <CloseIcon className="h-5 w-5" />
              </button>
            </div>

            <form
              method="post"
              onSubmit={handleSaveSession}
              className="sidebar-scroll flex-1 space-y-3.5 overflow-y-auto p-5"
            >
              {sessionError && (
                <div
                  role="alert"
                  className="rounded-xl border border-rose-400/45 bg-rose-500/15 px-3.5 py-2.5 text-xs text-rose-200"
                >
                  {sessionError}
                </div>
              )}

              <div>
                <label className="mb-1 block text-xs font-semibold text-blue-200">
                  Session Title
                </label>
                <input
                  type="text"
                  required
                  value={sessTitle}
                  onChange={(e) => setSessTitle(e.target.value)}
                  placeholder="e.g. Weekday Conditioning & Drills"
                  className="w-full rounded-xl border border-blue-400/25 bg-[#040f30] px-3.5 py-2 text-sm text-white placeholder:text-blue-300/45 focus:border-sky-400 focus:outline-none"
                />
              </div>

              <div>
                <label className="mb-1 flex items-center gap-1.5 text-xs font-semibold text-blue-200">
                  <CalendarIcon className="h-3.5 w-3.5 text-sky-400" />
                  Training Date
                </label>
                <CustomDatePicker
                  ariaLabel="Training session date"
                  size="sm"
                  value={sessDate}
                  onChange={setSessDate}
                  clearFallback={today}
                />
              </div>

              <div>
                <div className="mb-1.5 flex items-center justify-between gap-2">
                  <label className="text-xs font-semibold text-blue-200">
                    Age Categories (Select one or multiple, e.g. U-8 to U-12)
                  </label>
                  <span className="text-[10px] font-bold text-sky-300">
                    {sessCategories.length === 0 ? "All Divisions" : sessCategories.join(", ")}
                  </span>
                </div>
                <div className="flex flex-wrap gap-1.5 rounded-xl border border-blue-400/25 bg-[#040f30] p-2.5">
                  <button
                    type="button"
                    onClick={() => setSessCategories([])}
                    className={`rounded-lg border px-2.5 py-1 text-[11px] font-bold transition ${
                      sessCategories.length === 0
                        ? "border-sky-400 bg-sky-500 text-slate-950 shadow-[0_0_10px_rgba(56,189,248,0.45)]"
                        : "border-blue-400/25 bg-[#06184a] text-blue-200 hover:border-sky-400/50 hover:text-white"
                    }`}
                  >
                    All Divisions
                  </button>
                  {divisionOptions.map((div) => {
                    const active = sessCategories.includes(div);
                    return (
                      <button
                        key={div}
                        type="button"
                        onClick={() => toggleSessionCategory(div)}
                        className={`rounded-lg border px-2.5 py-1 text-[11px] font-bold transition ${
                          active
                            ? "border-sky-400 bg-blue-600 text-white shadow-[0_0_10px_rgba(37,99,235,0.5)]"
                            : "border-blue-400/25 bg-[#06184a] text-blue-200 hover:border-sky-400/50 hover:text-white"
                        }`}
                      >
                        {active ? "✓ " : ""}
                        {div}
                      </button>
                    );
                  })}
                </div>
                <p className="mt-1 text-[10px] text-blue-300/70">
                  Only parents with linked players in the selected age categories will see this session.
                </p>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="mb-1 block text-xs font-semibold text-blue-200">
                    Start Time
                  </label>
                  <input
                    type="time"
                    value={sessStartTime}
                    onChange={(e) => setSessStartTime(e.target.value)}
                    className="w-full rounded-xl border border-blue-400/25 bg-[#040f30] px-3 py-2 text-xs font-semibold text-white focus:border-sky-400 focus:outline-none [color-scheme:dark]"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-semibold text-blue-200">
                    End Time
                  </label>
                  <input
                    type="time"
                    value={sessEndTime}
                    onChange={(e) => setSessEndTime(e.target.value)}
                    className="w-full rounded-xl border border-blue-400/25 bg-[#040f30] px-3 py-2 text-xs font-semibold text-white focus:border-sky-400 focus:outline-none [color-scheme:dark]"
                  />
                </div>
              </div>

              <div>
                <div className="mb-1 flex items-center justify-between gap-2">
                  <label className="block text-xs font-semibold text-blue-200">
                    Venue / Location
                  </label>
                  {sessCoords && (
                    <div className="flex items-center gap-1.5">
                      <span className="rounded-full border border-emerald-400/40 bg-emerald-500/15 px-2 py-0.5 text-[10px] font-bold text-emerald-300">
                        Exact Pin Set
                      </span>
                      <button
                        type="button"
                        onClick={() => setSessCoords(null)}
                        className="text-[10px] font-semibold text-blue-300/75 hover:text-rose-300"
                      >
                        Clear
                      </button>
                    </div>
                  )}
                </div>
                <div className="flex flex-col gap-2 sm:flex-row">
                  <input
                    type="text"
                    value={sessLocation}
                    onChange={(e) => setSessLocation(e.target.value)}
                    placeholder="e.g. ALAB Football Field"
                    className="min-w-0 flex-1 rounded-xl border border-blue-400/25 bg-[#040f30] px-3.5 py-2 text-sm text-white placeholder:text-blue-300/45 focus:border-sky-400 focus:outline-none"
                  />
                  <button
                    type="button"
                    onClick={() => setSessMapOpen(true)}
                    className="inline-flex shrink-0 items-center justify-center gap-1.5 rounded-xl border border-sky-400/45 bg-gradient-to-r from-blue-600/80 to-sky-500/80 px-3 py-2 text-xs font-bold text-white shadow-[0_0_14px_rgba(56,189,248,0.35)] transition hover:from-blue-500 hover:to-sky-400"
                  >
                    <MapPinIcon className="h-3.5 w-3.5" />
                    {sessCoords ? "Edit Pin" : "Pin Map"}
                  </button>
                </div>
              </div>

              <div>
                <label className="mb-1 block text-xs font-semibold text-blue-200">
                  Notes / Remarks (Optional)
                </label>
                <input
                  type="text"
                  value={sessRemarks}
                  onChange={(e) => setSessRemarks(e.target.value)}
                  placeholder="e.g. Bring blue training kit & shin guards"
                  className="w-full rounded-xl border border-blue-400/25 bg-[#040f30] px-3.5 py-2 text-sm text-white placeholder:text-blue-300/45 focus:border-sky-400 focus:outline-none"
                />
              </div>

              <div className="flex items-center justify-end gap-2 pt-2">
                <button
                  type="button"
                  disabled={savingSession}
                  onClick={() => setSessionModalOpen(false)}
                  className="rounded-xl border border-blue-400/25 bg-blue-950/60 px-4 py-2 text-xs font-semibold text-blue-200 hover:bg-blue-900/60"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={savingSession}
                  className="inline-flex items-center gap-1.5 rounded-xl bg-gradient-to-r from-blue-600 to-sky-500 px-5 py-2 text-xs font-bold text-white shadow-[0_0_18px_rgba(56,189,248,0.55)] disabled:opacity-50"
                >
                  <CheckIcon className="h-4 w-4" />
                  {savingSession
                    ? "Saving..."
                    : editingSession
                    ? "Update Session"
                    : "Save Training Session"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* ==================== INTERACTIVE MAP VENUE PICKER MODAL ==================== */}
      <VenueMapPickerModal
        open={sessMapOpen}
        initialValue={formatVenueLocation(
          sessLocation,
          sessCoords?.lat ?? null,
          sessCoords?.lng ?? null
        )}
        title="Pin Training Venue Location"
        onClose={() => setSessMapOpen(false)}
        onConfirm={(res) => {
          setSessLocation(res.name);
          setSessCoords({ lat: res.lat, lng: res.lng });
        }}
      />

      {/* ==================== DELETE SESSION CONFIRMATION MODAL ==================== */}
      <ConfirmModal
        open={deletingSession !== null}
        title="Delete Training Session?"
        message={`Are you sure you want to delete "${deletingSession?.title ?? ""}" (${
          deletingSession ? formatLongDate(deletingSession.session_date) : ""
        })?`}
        confirmLabel="Delete Session"
        busy={deletingSessionBusy}
        onCancel={() => {
          if (!deletingSessionBusy) setDeletingSession(null);
        }}
        onConfirm={() => void handleConfirmDeleteSession()}
      />

      {/* ==================== ADD PLAYER MODAL ==================== */}
      <AddPlayerModal
        open={addPlayerOpen}
        onClose={() => setAddPlayerOpen(false)}
        onCreated={() => {
          setToast({ type: "success", message: "Player added successfully!" });
          void loadData();
          if (onAttendanceChanged) onAttendanceChanged();
        }}
      />
    </div>
  );
}

function KpiCard({
  icon,
  iconClass,
  label,
  value,
  valueClass,
  sub,
}: {
  icon: React.ReactNode;
  iconClass: string;
  label: string;
  value: string;
  valueClass: string;
  sub: string;
}) {
  return (
    <div className="dash-card flex items-center gap-2.5 rounded-2xl p-3 sm:gap-3.5 sm:p-4">
      <span className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-xl sm:h-11 sm:w-11 ${iconClass}`}>
        {icon}
      </span>
      <div className="min-w-0 leading-tight">
        <p className="truncate text-[10.5px] font-semibold text-blue-200/80 sm:text-[11px]">{label}</p>
        <p className={`mt-1 text-xl font-extrabold leading-none sm:text-2xl ${valueClass}`}>{value}</p>
        <p className="mt-1 truncate text-[9.5px] text-blue-200/65 sm:text-[10px]">{sub}</p>
      </div>
    </div>
  );
}
