"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import {
  fetchAllCoachesAttendanceHistory,
  fetchDailyCoachAttendance,
  markBulkCoachAttendance,
  markSingleCoachAttendance,
  type AllCoachesHistoryResponse,
  type AttendanceStatus,
  type CoachHistoryItem,
  type DailyCoachAttendanceItem,
  type DailyCoachAttendanceResponse,
} from "@/lib/api";
import {
  CalendarIcon,
  CheckIcon,
  CloseIcon,
  DownloadIcon,
  EditIcon,
  HistoryIcon,
  SearchIcon,
  UsersIcon,
} from "@/components/icons";
import { useLiveSync } from "@/lib/useLiveSync";

type ViewMode = "daily" | "history-month" | "history-all";

interface CoachAttendancePanelProps {
  date: string;
  viewMode: ViewMode;
  activeSessionId: number | null;
  isAdmin: boolean;
  sessionSyncKey?: string;
  onAddSessionClick: () => void;
  onChanged?: () => void;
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

function getInitials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return "C";
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
}

function statusPillClass(status: AttendanceStatus): string {
  if (status === "Present") {
    return "border-emerald-400/50 bg-emerald-500/20 text-emerald-300";
  }
  if (status === "Absent") {
    return "border-rose-400/50 bg-rose-500/20 text-rose-300";
  }
  return "border-slate-500/40 bg-slate-800/70 text-slate-300";
}

export default function CoachAttendancePanel({
  date,
  viewMode,
  activeSessionId,
  isAdmin,
  sessionSyncKey,
  onAddSessionClick,
  onChanged,
}: CoachAttendancePanelProps) {
  const [daily, setDaily] = useState<DailyCoachAttendanceResponse | null>(null);
  const [historyData, setHistoryData] = useState<AllCoachesHistoryResponse | null>(null);
  const [loading, setLoading] = useState<boolean>(true);
  const [error, setError] = useState<string | null>(null);
  const [search, setSearch] = useState<string>("");
  const [selectedIds, setSelectedIds] = useState<Set<number>>(new Set());
  const [saving, setSaving] = useState<boolean>(false);
  const [toast, setToast] = useState<{ type: "success" | "error"; message: string } | null>(null);

  const [editingCoach, setEditingCoach] = useState<DailyCoachAttendanceItem | null>(null);
  const [modalStatus, setModalStatus] = useState<"Present" | "Absent">("Present");
  const [modalRemarks, setModalRemarks] = useState<string>("");
  const [viewingHistory, setViewingHistory] = useState<CoachHistoryItem | null>(null);

  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(null), 3500);
    return () => clearTimeout(t);
  }, [toast]);

  const loadData = useCallback(async (silent = false) => {
    if (!silent) {
      setLoading(true);
      setError(null);
    }

    const month = viewMode === "history-month" ? date.slice(0, 7) : undefined;
    const [dailyRes, histRes] = await Promise.all([
      fetchDailyCoachAttendance({ date, session_id: activeSessionId }),
      fetchAllCoachesAttendanceHistory({ month }),
    ]);

    if (!silent) setLoading(false);

    if (dailyRes.ok && dailyRes.data) {
      setDaily(dailyRes.data);
    } else if (!silent && viewMode === "daily") {
      setError(dailyRes.message || "Failed to load coach attendance.");
    }

    if (histRes.ok && histRes.data) {
      setHistoryData(histRes.data);
    } else if (!silent && viewMode !== "daily") {
      setError(histRes.message || "Failed to load coach attendance history.");
    }
  }, [date, viewMode, activeSessionId]);

  useEffect(() => {
    void sessionSyncKey;
    const timer = setTimeout(() => {
      void loadData(false);
    }, 0);
    return () => clearTimeout(timer);
  }, [loadData, sessionSyncKey]);

  useLiveSync({
    onRefresh: () => loadData(true),
    intervalMs: 20_000,
    paused: saving || Boolean(editingCoach) || Boolean(viewingHistory),
  });

  const historyByCoach = useMemo(() => {
    const map = new Map<number, CoachHistoryItem>();
    for (const c of historyData?.coaches ?? []) {
      map.set(c.coach_user_id, c);
    }
    return map;
  }, [historyData]);

  const rows = useMemo(() => {
    const q = search.trim().toLowerCase();
    const list =
      viewMode === "daily"
        ? (daily?.coaches ?? []).map((c) => {
            const h = historyByCoach.get(c.coach_user_id);
            return {
              ...c,
              attendance_rate: h?.summary.attendance_rate ?? 0,
              total_sessions: h?.summary.total ?? 0,
              present_total: h?.summary.present ?? 0,
              absent_total: h?.summary.absent ?? 0,
            };
          })
        : (historyData?.coaches ?? []).map((h) => ({
            coach_user_id: h.coach_user_id,
            username: h.username,
            email: h.email,
            first_name: h.first_name,
            last_name: h.last_name,
            full_name: h.full_name,
            phone_number: h.phone_number,
            avatar_url: "",
            status: h.today_status,
            attended: h.attended_today,
            check_in_time: h.history[0]?.check_in_time ?? null,
            remarks: `${h.summary.present}P / ${h.summary.absent}A`,
            attendance_rate: h.summary.attendance_rate,
            total_sessions: h.summary.total,
            present_total: h.summary.present,
            absent_total: h.summary.absent,
          }));

    if (!q) return list;
    return list.filter(
      (c) =>
        c.full_name.toLowerCase().includes(q) ||
        c.username.toLowerCase().includes(q) ||
        c.email.toLowerCase().includes(q)
    );
  }, [viewMode, daily, historyData, historyByCoach, search]);

  const summary = useMemo(() => {
    if (viewMode === "daily" && daily) {
      const total = daily.summary.total_coaches;
      const present = daily.summary.present;
      const absent = daily.summary.absent;
      const unmarked = daily.summary.unmarked;
      const rate = total > 0 ? Math.round((present / total) * 1000) / 10 : 0;
      return { total, present, absent, unmarked, rate };
    }
    const list = historyData?.coaches ?? [];
    const total = list.length;
    const present = list.filter((c) => c.attended_today).length;
    const absent = list.filter((c) => c.today_status === "Absent").length;
    const avgRate =
      total > 0
        ? Math.round((list.reduce((acc, c) => acc + c.summary.attendance_rate, 0) / total) * 10) / 10
        : 0;
    return {
      total,
      present,
      absent,
      unmarked: Math.max(0, total - present - absent),
      rate: avgRate,
    };
  }, [viewMode, daily, historyData]);

  async function handleQuickMark(coach: DailyCoachAttendanceItem, status: "Present" | "Absent") {
    if (saving) return;
    setSaving(true);
    const res = await markSingleCoachAttendance({
      date,
      session_id: activeSessionId,
      coach_user_id: coach.coach_user_id,
      status,
      remarks: coach.remarks,
    });
    setSaving(false);

    if (res.ok) {
      setToast({
        type: "success",
        message: `Coach ${coach.full_name} marked as ${status} (${date}).`,
      });
      await loadData();
      if (onChanged) onChanged();
    } else {
      setToast({ type: "error", message: res.message || "Failed to save coach attendance." });
    }
  }

  async function handleSaveModal(e: React.FormEvent) {
    e.preventDefault();
    if (!editingCoach || saving) return;
    setSaving(true);
    const res = await markSingleCoachAttendance({
      date,
      session_id: activeSessionId,
      coach_user_id: editingCoach.coach_user_id,
      status: modalStatus,
      remarks: modalRemarks,
    });
    setSaving(false);

    if (res.ok) {
      setEditingCoach(null);
      setToast({
        type: "success",
        message: `Saved Coach ${editingCoach.full_name} as ${modalStatus}.`,
      });
      await loadData();
      if (onChanged) onChanged();
    } else {
      setToast({ type: "error", message: res.message || "Failed to save coach attendance." });
    }
  }

  async function handleBulkMark(status: "Present" | "Absent") {
    if (!isAdmin || selectedIds.size === 0 || saving) return;
    const records = Array.from(selectedIds).map((id) => ({
      coach_user_id: id,
      status,
      remarks: daily?.coaches.find((c) => c.coach_user_id === id)?.remarks ?? "",
    }));

    setSaving(true);
    const res = await markBulkCoachAttendance({ date, session_id: activeSessionId, records });
    setSaving(false);

    if (res.ok) {
      setSelectedIds(new Set());
      setToast({ type: "success", message: `Updated ${records.length} coach(es) to ${status}.` });
      await loadData();
      if (onChanged) onChanged();
    } else {
      setToast({ type: "error", message: res.message || "Bulk coach attendance update failed." });
    }
  }

  function handleExportCsv() {
    const header = ["Coach ID", "Name", "Username", "Email", "Status", "Check In", "Notes"];
    const lines = [
      header.join(","),
      ...rows.map((r) =>
        [
          r.coach_user_id,
          `"${r.full_name.replace(/"/g, '""')}"`,
          `"${r.username.replace(/"/g, '""')}"`,
          `"${r.email.replace(/"/g, '""')}"`,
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
    a.download = `alabfc-coach-attendance-${date}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  }

  const allSelected = rows.length > 0 && rows.every((r) => selectedIds.has(r.coach_user_id));

  return (
    <div className="space-y-4">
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

      {/* KPI Row */}
      <div className="grid grid-cols-2 gap-3.5 lg:grid-cols-4">
        <div className="dash-card flex items-center gap-3.5 rounded-2xl p-4">
          <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br from-sky-400 to-blue-600 text-white shadow-[0_0_16px_rgba(56,189,248,0.5)]">
            <UsersIcon className="h-5 w-5" />
          </span>
          <div className="min-w-0 leading-tight">
            <p className="truncate text-[11px] font-semibold text-blue-200/80">Total Coaches</p>
            <p className="mt-1 text-2xl font-extrabold leading-none text-white">{summary.total}</p>
            <p className="mt-1 truncate text-[10px] text-blue-200/65">Registered Coaches</p>
          </div>
        </div>
        <div className="dash-card flex items-center gap-3.5 rounded-2xl p-4">
          <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br from-emerald-400 to-green-600 text-white shadow-[0_0_16px_rgba(16,185,129,0.5)]">
            <CheckIcon className="h-5 w-5" />
          </span>
          <div className="min-w-0 leading-tight">
            <p className="truncate text-[11px] font-semibold text-blue-200/80">Present</p>
            <p className="mt-1 text-2xl font-extrabold leading-none text-emerald-400">
              {summary.present}
            </p>
            <p className="mt-1 truncate text-[10px] text-blue-200/65">{summary.rate}% Rate</p>
          </div>
        </div>
        <div className="dash-card flex items-center gap-3.5 rounded-2xl p-4">
          <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br from-rose-400 to-red-600 text-white shadow-[0_0_16px_rgba(244,63,94,0.5)]">
            <CloseIcon className="h-5 w-5" />
          </span>
          <div className="min-w-0 leading-tight">
            <p className="truncate text-[11px] font-semibold text-blue-200/80">Absent</p>
            <p className="mt-1 text-2xl font-extrabold leading-none text-rose-400">
              {summary.absent}
            </p>
            <p className="mt-1 truncate text-[10px] text-blue-200/65">Missed Session</p>
          </div>
        </div>
        <div className="dash-card flex items-center gap-3.5 rounded-2xl p-4">
          <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br from-violet-400 to-purple-600 text-white shadow-[0_0_16px_rgba(139,92,246,0.5)]">
            <CalendarIcon className="h-5 w-5" />
          </span>
          <div className="min-w-0 leading-tight">
            <p className="truncate text-[11px] font-semibold text-blue-200/80">Unmarked</p>
            <p className="mt-1 text-2xl font-extrabold leading-none text-white">
              {summary.unmarked}
            </p>
            <p className="mt-1 truncate text-[10px] text-blue-200/65">{formatLongDate(date)}</p>
          </div>
        </div>
      </div>

      {/* Coaches Table Card */}
      <div className="dash-card overflow-hidden rounded-2xl">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-blue-400/20 px-5 py-4">
          <div>
            <div className="flex items-center gap-2">
              <UsersIcon className="h-4 w-4 text-sky-400" />
              <h3 className="text-base font-bold text-white">Coaches Attendance List</h3>
            </div>
            <p className="mt-0.5 text-xs text-blue-200/70">
              {isAdmin
                ? "Record and track coach attendance for regular weekend and added weekday sessions."
                : "View your training attendance record and check in for active sessions."}
            </p>
          </div>

          <div className="flex w-full flex-wrap items-center gap-2 sm:w-auto">
            <div className="relative w-full sm:w-56">
              <SearchIcon className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-blue-300/65" />
              <input
                type="search"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search coach name or email..."
                className="w-full rounded-lg border border-blue-400/25 bg-[#040f30]/90 py-2 pl-8 pr-3 text-xs text-white placeholder:text-blue-300/50 focus:border-sky-400 focus:outline-none sm:py-1.5"
              />
            </div>

            <button
              type="button"
              onClick={handleExportCsv}
              disabled={rows.length === 0}
              className="inline-flex items-center justify-center gap-1.5 rounded-lg bg-gradient-to-r from-blue-600 to-blue-500 px-3.5 py-2 text-xs font-bold text-white shadow-[0_0_14px_rgba(37,99,235,0.5)] transition hover:from-blue-500 hover:to-sky-500 disabled:opacity-50 sm:py-1.5"
            >
              <DownloadIcon className="h-3.5 w-3.5" />
              Export CSV
            </button>
          </div>
        </div>

        {/* Bulk Mark Bar (Admin only) */}
        {isAdmin && selectedIds.size > 0 && (
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-sky-400/25 bg-blue-600/20 px-5 py-2.5 text-xs">
            <span className="font-bold text-sky-200">{selectedIds.size} coach(es) selected</span>
            <div className="flex items-center gap-1.5">
              {(["Present", "Absent"] as const).map((st) => (
                <button
                  key={st}
                  type="button"
                  disabled={saving}
                  onClick={() => void handleBulkMark(st)}
                  className={`rounded-lg border px-2.5 py-1 font-bold transition hover:brightness-110 disabled:opacity-50 ${statusPillClass(st)}`}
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

        {loading ? (
          <div className="py-14 text-center text-sm text-blue-200/70">
            Loading coach attendance...
          </div>
        ) : rows.length === 0 ? (
          <div className="flex flex-col items-center justify-center px-4 py-14 text-center">
            <span className="flex h-12 w-12 items-center justify-center rounded-2xl bg-sky-500/15 text-sky-400 ring-1 ring-sky-400/30">
              <UsersIcon className="h-6 w-6" />
            </span>
            <p className="mt-3 text-sm font-bold text-white">No coaches found.</p>
            <p className="mt-1 text-xs text-blue-200/70">
              Assign users to the Coach role in User Management to track coach attendance here.
            </p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs sm:text-sm">
              <thead>
                <tr className="border-b border-blue-400/15 bg-blue-950/60 text-[11px] font-semibold uppercase tracking-wider text-blue-200/75">
                  {isAdmin && (
                    <th className="w-10 py-3 pl-5 pr-2">
                      <input
                        type="checkbox"
                        aria-label="Select all coaches"
                        checked={allSelected}
                        onChange={() => {
                          if (allSelected) {
                            setSelectedIds(new Set());
                          } else {
                            setSelectedIds(new Set(rows.map((r) => r.coach_user_id)));
                          }
                        }}
                        className="h-4 w-4 rounded border-blue-400/40 bg-transparent accent-blue-500"
                      />
                    </th>
                  )}
                  <th className="px-4 py-3">Coach</th>
                  <th className="px-3 py-3">Contact</th>
                  <th className="px-3 py-3">Status</th>
                  <th className="px-3 py-3">{viewMode === "daily" ? "Check In" : "Rate"}</th>
                  <th className="px-3 py-3">Remarks</th>
                  <th className="py-3 pl-3 pr-5 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-blue-400/10">
                {rows.map((row) => {
                  const checked = selectedIds.has(row.coach_user_id);
                  const coachHist = historyByCoach.get(row.coach_user_id) ?? null;
                  return (
                    <tr
                      key={row.coach_user_id}
                      className={`transition hover:bg-blue-500/[0.07] ${checked ? "bg-blue-600/15" : ""}`}
                    >
                      {isAdmin && (
                        <td className="py-3 pl-5 pr-2">
                          <input
                            type="checkbox"
                            aria-label={`Select ${row.full_name}`}
                            checked={checked}
                            onChange={() => {
                              setSelectedIds((prev) => {
                                const next = new Set(prev);
                                if (next.has(row.coach_user_id)) next.delete(row.coach_user_id);
                                else next.add(row.coach_user_id);
                                return next;
                              });
                            }}
                            className="h-4 w-4 rounded border-blue-400/40 bg-transparent accent-blue-500"
                          />
                        </td>
                      )}
                      <td className="px-4 py-3">
                        <div className="flex items-center gap-3">
                          <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full border border-sky-400/35 bg-gradient-to-br from-blue-600/80 to-sky-500/70 text-[11px] font-bold text-white">
                            {getInitials(row.full_name)}
                          </span>
                          <div className="leading-tight">
                            <p className="font-bold text-white">{row.full_name}</p>
                            <p className="text-[11px] text-blue-200/70">@{row.username}</p>
                          </div>
                        </div>
                      </td>
                      <td className="px-3 py-3 text-xs text-blue-100/80">
                        <p>{row.email || "-"}</p>
                        {row.phone_number && (
                          <p className="text-[11px] text-blue-300/70">{row.phone_number}</p>
                        )}
                      </td>
                      <td className="px-3 py-3 whitespace-nowrap">
                        <span
                          className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-[11px] font-bold ${statusPillClass(row.status)}`}
                        >
                          {row.status === "Present"
                            ? "✓ Present"
                            : row.status === "Absent"
                            ? "✕ Absent"
                            : "Unmarked"}
                        </span>
                      </td>
                      <td className="px-3 py-3 whitespace-nowrap text-xs font-medium text-blue-100/85">
                        {viewMode === "daily" ? (
                          formatTime(row.check_in_time)
                        ) : (
                          <span className="font-bold text-emerald-300">
                            {Math.round(row.attendance_rate * 10) / 10}% ({row.present_total}/
                            {row.total_sessions})
                          </span>
                        )}
                      </td>
                      <td className="max-w-[180px] truncate px-3 py-3 text-xs text-blue-200/75">
                        {row.remarks || "-"}
                      </td>
                      <td className="py-3 pl-3 pr-5 text-right whitespace-nowrap">
                        <div className="inline-flex items-center gap-1.5">
                          <button
                            type="button"
                            disabled={saving}
                            onClick={() => void handleQuickMark(row, "Present")}
                            className={`rounded-lg border px-2 py-1 text-[11px] font-bold transition disabled:opacity-50 ${
                              row.status === "Present"
                                ? "border-emerald-400 bg-emerald-500 text-white"
                                : "border-emerald-400/40 bg-emerald-500/15 text-emerald-200 hover:bg-emerald-500/30"
                            }`}
                          >
                            ✓ Present
                          </button>
                          <button
                            type="button"
                            disabled={saving}
                            onClick={() => void handleQuickMark(row, "Absent")}
                            className={`rounded-lg border px-2 py-1 text-[11px] font-bold transition disabled:opacity-50 ${
                              row.status === "Absent"
                                ? "border-rose-400 bg-rose-600 text-white"
                                : "border-rose-400/40 bg-rose-500/15 text-rose-200 hover:bg-rose-500/30"
                            }`}
                          >
                            ✕ Absent
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setEditingCoach(row);
                              setModalStatus(row.status === "Absent" ? "Absent" : "Present");
                              setModalRemarks(row.remarks || "");
                            }}
                            title="Edit coach attendance remarks"
                            className="rounded-lg p-1.5 text-blue-200/80 transition hover:bg-blue-500/20 hover:text-white"
                          >
                            <EditIcon className="h-4 w-4" />
                          </button>
                          {coachHist && (
                            <button
                              type="button"
                              onClick={() => setViewingHistory(coachHist)}
                              title="View coach attendance history"
                              className="rounded-lg p-1.5 text-sky-300/85 transition hover:bg-sky-500/20 hover:text-white"
                            >
                              <HistoryIcon className="h-4 w-4" />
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
        )}
      </div>

      {/* Quick tip if weekday with no session */}
      {viewMode === "daily" && daily && !daily.is_training_day && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-amber-400/35 bg-amber-500/10 px-4 py-2.5 text-xs text-amber-200">
          <span>
            No training session scheduled on {formatLongDate(date)}. Add a weekday training session
            first to mark coach attendance.
          </span>
          <button
            type="button"
            onClick={onAddSessionClick}
            className="rounded-lg bg-amber-500 px-3 py-1 font-bold text-slate-950 hover:brightness-110"
          >
            + Add Session
          </button>
        </div>
      )}

      {/* Edit Remarks Modal */}
      {editingCoach && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
          <div
            className="fixed inset-0 bg-slate-950/75 backdrop-blur-xs"
            onClick={() => setEditingCoach(null)}
          />
          <div className="dash-card relative z-10 w-full max-w-md overflow-hidden rounded-2xl border border-sky-400/35 shadow-2xl">
            <div className="flex items-center justify-between border-b border-blue-400/20 bg-gradient-to-r from-[#0a2368] to-[#07184a] px-5 py-4">
              <div>
                <h3 className="text-base font-bold text-white">
                  Coach Attendance — {editingCoach.full_name}
                </h3>
                <p className="text-xs text-blue-200/75">{formatLongDate(date)}</p>
              </div>
              <button
                type="button"
                onClick={() => setEditingCoach(null)}
                className="rounded-lg p-1.5 text-blue-200 hover:bg-white/10 hover:text-white"
              >
                <CloseIcon className="h-5 w-5" />
              </button>
            </div>

            <form onSubmit={handleSaveModal} className="space-y-4 p-5">
              <div className="grid grid-cols-2 gap-2">
                {(["Present", "Absent"] as const).map((st) => (
                  <button
                    key={st}
                    type="button"
                    onClick={() => setModalStatus(st)}
                    className={`rounded-xl border py-2.5 text-xs font-bold transition ${
                      modalStatus === st
                        ? st === "Present"
                          ? "border-emerald-400 bg-emerald-500 text-white"
                          : "border-rose-400 bg-rose-600 text-white"
                        : "border-blue-400/25 bg-[#040f30] text-blue-200 hover:text-white"
                    }`}
                  >
                    {st === "Present" ? "✓ Present" : "✕ Absent"}
                  </button>
                ))}
              </div>

              <div>
                <label className="mb-1 block text-xs font-semibold text-blue-200">
                  Remarks / Notes
                </label>
                <input
                  type="text"
                  value={modalRemarks}
                  onChange={(e) => setModalRemarks(e.target.value)}
                  placeholder="e.g. Led U-10 drills, On leave..."
                  className="w-full rounded-xl border border-blue-400/25 bg-[#040f30] px-3.5 py-2 text-sm text-white placeholder:text-blue-300/45 focus:border-sky-400 focus:outline-none"
                />
              </div>

              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setEditingCoach(null)}
                  className="rounded-xl border border-blue-400/25 bg-blue-950/60 px-4 py-2 text-xs font-semibold text-blue-200"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="rounded-xl bg-gradient-to-r from-blue-600 to-sky-500 px-5 py-2 text-xs font-bold text-white disabled:opacity-50"
                >
                  {saving ? "Saving..." : "Save"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Coach History Modal */}
      {viewingHistory && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
          <div
            className="fixed inset-0 bg-slate-950/75 backdrop-blur-xs"
            onClick={() => setViewingHistory(null)}
          />
          <div className="dash-card relative z-10 flex max-h-[85dvh] w-full max-w-xl flex-col overflow-hidden rounded-2xl border border-sky-400/35 shadow-2xl">
            <div className="flex items-center justify-between border-b border-blue-400/20 bg-gradient-to-r from-[#0a2368] to-[#07184a] px-5 py-4">
              <div>
                <h3 className="text-base font-bold text-white">
                  Coach History — {viewingHistory.full_name}
                </h3>
                <p className="text-xs text-blue-200/75">
                  Present: {viewingHistory.summary.present} • Absent: {viewingHistory.summary.absent} • Rate:{" "}
                  {Math.round(viewingHistory.summary.attendance_rate * 10) / 10}%
                </p>
              </div>
              <button
                type="button"
                onClick={() => setViewingHistory(null)}
                className="rounded-lg p-1.5 text-blue-200 hover:bg-white/10 hover:text-white"
              >
                <CloseIcon className="h-5 w-5" />
              </button>
            </div>
            <div className="sidebar-scroll flex-1 overflow-y-auto p-4">
              {viewingHistory.history.length === 0 ? (
                <p className="py-8 text-center text-xs text-blue-200/70">
                  No coach attendance logs recorded yet.
                </p>
              ) : (
                <div className="space-y-2">
                  {viewingHistory.history.map((rec) => (
                    <div
                      key={`${rec.coach_attendance_id}-${rec.date}`}
                      className="flex items-center justify-between gap-3 rounded-xl border border-blue-400/15 bg-[#040f30]/80 px-3.5 py-2.5 text-xs"
                    >
                      <div>
                        <p className="font-bold text-white">{rec.session_title}</p>
                        <p className="text-[11px] text-blue-200/75">
                          {formatLongDate(rec.date)}
                          {rec.venue ? ` • ${rec.venue}` : ""}
                          {rec.remarks ? ` • ${rec.remarks}` : ""}
                        </p>
                      </div>
                      <span
                        className={`shrink-0 rounded-full border px-2.5 py-0.5 text-[11px] font-bold ${statusPillClass(rec.status)}`}
                      >
                        {rec.status}
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
