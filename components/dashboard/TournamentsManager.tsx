"use client";

import { useCallback, useEffect, useMemo, useState, type FormEvent } from "react";
import Image from "next/image";
import crest from "@/app/logo/logoALAB.png";
import alabBall from "@/app/logo/ball.png";
import stadiumBg from "@/app/logo/backgoundimage.png";
import {
  addPlayersToTournamentRoster,
  addTournamentMatches,
  createTournament,
  deleteTournament,
  deleteTournamentMatch,
  fetchAllPlayersRoster,
  fetchMyPlayers,
  fetchTournamentDetail,
  fetchTournaments,
  getLocalTodayISO,
  removeRosterPlayer,
  updateRosterParentConsent,
  updateTournament,
  updateTournamentMatch,
  type CreateMatchPayload,
  type LinkedPlayer,
  type TournamentDetail,
  type TournamentItem,
  type TournamentMatch,
} from "@/lib/api";
import {
  BarChartIcon,
  BellIcon,
  CalendarIcon,
  CameraIcon,
  CheckIcon,
  ChevronDownIcon,
  ClockIcon,
  CloseIcon,
  DownloadIcon,
  EditIcon,
  FilterIcon,
  GridIcon,
  MapPinIcon,
  PlusIcon,
  RefreshIcon,
  SearchIcon,
  SettingsIcon,
  ShieldIcon,
  TrashIcon,
  TrophyIcon,
  UsersIcon,
} from "@/components/icons";
import CustomSelect from "@/components/ui/CustomSelect";
import CustomDatePicker from "@/components/ui/CustomDatePicker";
import VenueLocationLink from "@/components/ui/VenueLocationLink";
import VenueMapPickerModal from "@/components/ui/VenueMapPickerModal";
import { formatVenueLocation, parseVenueLocation } from "@/lib/venueLocation";
import { useLiveSync } from "@/lib/useLiveSync";
import ConfirmModal from "./ConfirmModal";
import InlineScheduleScanner, { type ScannedDraftMatch } from "./InlineScheduleScanner";
import ScanScheduleModal from "./ScanScheduleModal";
import TournamentBracket from "./TournamentBracket";

const ALL_CATEGORIES = ["U-8", "U-10", "U-12", "U-14", "U-16", "U-18", "Senior"] as const;
const TOURNAMENT_STATUSES = ["Upcoming", "Ongoing", "Completed", "Cancelled"] as const;
const MATCH_STATUSES = ["Scheduled", "Live", "Completed", "Cancelled"] as const;

type WorkspaceTab =
  | "schedule"
  | "bracket"
  | "categories"
  | "standings"
  | "teams"
  | "results"
  | "settings";

interface TournamentsManagerProps {
  roleId: number;
  canCreate: boolean;
  canEdit: boolean;
  canDelete: boolean;
  canManageRoster: boolean;
  canApproveConsent: boolean;
  initialTournamentId?: number | null;
  onDataChanged?: () => void;
}

interface DraftMatchRow {
  key: string;
  age_category: string;
  game_label: string;
  home_team: string;
  opponent: string;
  match_date: string;
  match_time: string;
  pitch: string;
  remarks: string;
}

function formatPeso(amount: number): string {
  if (!amount) return "Free";
  return new Intl.NumberFormat("en-PH", {
    style: "currency",
    currency: "PHP",
    minimumFractionDigits: 0,
    maximumFractionDigits: 2,
  }).format(amount);
}

function formatShortDate(iso: string): string {
  if (!iso) return "TBA";
  const parts = iso.slice(0, 10).split("-").map(Number);
  if (parts.length !== 3 || parts.some(Number.isNaN)) return iso;
  return new Date(parts[0], parts[1] - 1, parts[2]).toLocaleDateString("en-US", {
    month: "short",
    day: "2-digit",
    year: "numeric",
  });
}

function formatPeriodRange(start: string, end: string): string {
  if (!start) return "TBA";
  const sp = start.slice(0, 10).split("-").map(Number);
  const ep = (end || start).slice(0, 10).split("-").map(Number);
  if (sp.length !== 3 || sp.some(Number.isNaN)) return start;
  const sd = new Date(sp[0], sp[1] - 1, sp[2]);
  if (!end || end === start || ep.length !== 3 || ep.some(Number.isNaN)) {
    return sd.toLocaleDateString("en-US", { month: "short", day: "2-digit", year: "numeric" });
  }
  const ed = new Date(ep[0], ep[1] - 1, ep[2]);
  const sLabel = sd.toLocaleDateString("en-US", { month: "short", day: "2-digit" });
  const eLabel = ed.toLocaleDateString("en-US", {
    month: "short",
    day: "2-digit",
    year: "numeric",
  });
  return `${sLabel} – ${eLabel}`;
}

function getDateParts(iso: string): { monthDay: string; weekday: string } {
  const parts = iso.slice(0, 10).split("-").map(Number);
  if (parts.length !== 3 || parts.some(Number.isNaN)) {
    return { monthDay: iso || "TBA", weekday: "" };
  }
  const d = new Date(parts[0], parts[1] - 1, parts[2]);
  return {
    monthDay: d.toLocaleDateString("en-US", { month: "short", day: "2-digit" }).toUpperCase(),
    weekday: d.toLocaleDateString("en-US", { weekday: "short" }),
  };
}

function formatMatchTime(raw: string): string {
  if (!raw) return "TBA";
  const m = raw.match(/^(\d{1,2}):(\d{2})/);
  if (!m) return raw;
  const h24 = Number(m[1]);
  const min = m[2];
  if (Number.isNaN(h24)) return raw;
  const suffix = h24 >= 12 ? "PM" : "AM";
  const h12 = h24 % 12 || 12;
  return `${String(h12).padStart(2, "0")}:${min} ${suffix}`;
}

function toTimeInputValue(raw: string): string {
  const m = raw.match(/^(\d{2}:\d{2})/);
  return m ? m[1] : "08:00";
}

function getInitials(name: string): string {
  const cleaned = name
    .trim()
    .replace(/^#?\d+\s*[-.):\u2013\u2014]+\s*/i, "")
    .replace(/[^a-zA-Z0-9\s]/g, " ")
    .trim();
  const words = cleaned
    .split(/\s+/)
    .filter((w) => w.length > 0 && /[a-zA-Z]/.test(w));
  if (words.length === 0) {
    const fallback = name.replace(/[^a-zA-Z0-9]/g, "").slice(0, 2).toUpperCase();
    return fallback || "FC";
  }
  if (words.length === 1) return words[0].slice(0, 2).toUpperCase();
  return `${words[0][0]}${words[1][0]}`.toUpperCase();
}

function categoryFullLabel(cat: string): string {
  const m = cat.match(/^U-?(\d+)$/i);
  if (m) return `Under ${m[1]} Division`;
  if (/senior/i.test(cat)) return "Senior / Open Division";
  return `${cat} Division`;
}

function categoryShortLabel(cat: string): string {
  const m = cat.match(/^U-?(\d+)$/i);
  if (m) return `Under ${m[1]}`;
  if (/senior/i.test(cat)) return "Open";
  return cat;
}

function categoryBadgeStyle(cat: string): string {
  const c = cat.toUpperCase().replace("-", "");
  if (c === "U8") return "bg-gradient-to-r from-blue-500 to-sky-400 text-white shadow-[0_0_12px_rgba(56,189,248,0.5)]";
  if (c === "U10") return "bg-gradient-to-r from-violet-500 to-purple-500 text-white shadow-[0_0_12px_rgba(167,139,250,0.45)]";
  if (c === "U12") return "bg-gradient-to-r from-emerald-500 to-green-500 text-white shadow-[0_0_12px_rgba(52,211,153,0.45)]";
  if (c === "U14") return "bg-gradient-to-r from-amber-500 to-orange-500 text-white shadow-[0_0_12px_rgba(251,146,60,0.45)]";
  if (c === "U16") return "bg-gradient-to-r from-rose-500 to-pink-500 text-white shadow-[0_0_12px_rgba(244,63,94,0.45)]";
  if (c === "U18") return "bg-gradient-to-r from-cyan-500 to-teal-500 text-white shadow-[0_0_12px_rgba(34,211,238,0.45)]";
  return "bg-gradient-to-r from-indigo-500 to-blue-600 text-white";
}

function matchStatusPill(status: string): { label: string; className: string } {
  const s = status.toLowerCase();
  if (/live/.test(s)) {
    return {
      label: "Live",
      className:
        "border-emerald-400/60 bg-gradient-to-r from-emerald-600 to-green-500 text-white shadow-[0_0_14px_rgba(16,185,129,0.55)]",
    };
  }
  if (/completed|finished/.test(s)) {
    return {
      label: "Finished",
      className:
        "border-violet-400/50 bg-gradient-to-r from-violet-600/80 to-purple-600/80 text-white",
    };
  }
  if (/cancel/.test(s)) {
    return {
      label: "Cancelled",
      className: "border-rose-400/45 bg-rose-500/20 text-rose-200",
    };
  }
  return {
    label: "Upcoming",
    className:
      "border-sky-400/55 bg-gradient-to-r from-blue-600 to-sky-500 text-white shadow-[0_0_14px_rgba(56,189,248,0.45)]",
  };
}

function categoryRangePill(categories: string[]): string {
  if (categories.length === 0) return "All Categories";
  if (categories.length === 1) return `${categories[0]} Category`;
  return `${categories[0]} – ${categories[categories.length - 1]} Categories`;
}

function makeBlankMatchRow(category: string, date: string, index: number): DraftMatchRow {
  const cat = category || "U-8";
  return {
    key: `${Date.now()}-${index}-${Math.random().toString(36).slice(2, 6)}`,
    age_category: cat,
    game_label: `Game ${index + 1}`,
    home_team: `ALAB FC ${cat}`,
    opponent: "",
    match_date: date || getLocalTodayISO(),
    match_time: "08:00",
    pitch: "Pitch A",
    remarks: "",
  };
}

function SilverTrophyGraphic({ className = "h-20 w-20" }: { className?: string }) {
  return (
    <svg viewBox="0 0 120 120" fill="none" aria-hidden="true" className={className}>
      <defs>
        <linearGradient id="silverCup" x1="28" y1="14" x2="92" y2="96" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#f8fafc" />
          <stop offset="30%" stopColor="#cbd5e1" />
          <stop offset="58%" stopColor="#ffffff" />
          <stop offset="85%" stopColor="#64748b" />
          <stop offset="100%" stopColor="#e2e8f0" />
        </linearGradient>
        <linearGradient id="silverBase" x1="36" y1="90" x2="84" y2="112" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#94a3b8" />
          <stop offset="50%" stopColor="#1e293b" />
          <stop offset="100%" stopColor="#475569" />
        </linearGradient>
      </defs>
      {/* Left handle */}
      <path
        d="M34 26H18C14 26 12 31 14 38C17 50 26 58 37 60"
        stroke="url(#silverCup)"
        strokeWidth="6"
        strokeLinecap="round"
      />
      {/* Right handle */}
      <path
        d="M86 26H102C106 26 108 31 106 38C103 50 94 58 83 60"
        stroke="url(#silverCup)"
        strokeWidth="6"
        strokeLinecap="round"
      />
      {/* Cup bowl */}
      <path
        d="M32 18H88L84 52C82 68 72 78 60 78C48 78 38 68 36 52L32 18Z"
        fill="url(#silverCup)"
        stroke="#e2e8f0"
        strokeWidth="1.5"
      />
      {/* Rim shine */}
      <ellipse cx="60" cy="18" rx="28" ry="5" fill="#e2e8f0" stroke="#ffffff" strokeWidth="1" />
      <ellipse cx="60" cy="18" rx="22" ry="3" fill="#0f172a" opacity="0.55" />
      {/* Stem */}
      <path d="M53 77H67L69 92H51L53 77Z" fill="url(#silverCup)" />
      <rect x="42" y="91" width="36" height="6" rx="3" fill="url(#silverCup)" />
      {/* Pedestal */}
      <path d="M36 97H84L88 110H32L36 97Z" fill="url(#silverBase)" stroke="#94a3b8" strokeWidth="1.2" />
      <rect x="48" y="101" width="24" height="5" rx="1.5" fill="#cbd5e1" opacity="0.85" />
    </svg>
  );
}

const OPPONENT_PALETTES = [
  { top: "#38bdf8", bot: "#1d4ed8", ring: "#7dd3fc" },
  { top: "#f43f5e", bot: "#9f1239", ring: "#fda4af" },
  { top: "#f59e0b", bot: "#b45309", ring: "#fcd34d" },
  { top: "#10b981", bot: "#065f46", ring: "#6ee7b7" },
  { top: "#a855f7", bot: "#581c87", ring: "#d8b4fe" },
] as const;

function isAlabTeamName(name: string): boolean {
  return /\balab\b/i.test(name);
}

function TeamCrest({ name, size = "md" }: { name: string; size?: "sm" | "md" }) {
  const isAlab = isAlabTeamName(name);
  const dim = size === "sm" ? "h-6 w-6" : "h-7 w-7";

  if (isAlab) {
    return (
      <Image
        src={crest}
        alt="ALAB FC"
        className={`${dim} shrink-0 object-contain drop-shadow-[0_0_8px_rgba(56,189,248,0.55)]`}
      />
    );
  }

  let hash = 0;
  for (let i = 0; i < name.length; i++) {
    hash = (hash * 31 + name.charCodeAt(i)) % OPPONENT_PALETTES.length;
  }
  const palette = OPPONENT_PALETTES[Math.abs(hash) % OPPONENT_PALETTES.length];
  const initials = getInitials(name);

  return (
    <svg viewBox="0 0 36 36" className={`${dim} shrink-0 drop-shadow-[0_0_6px_rgba(15,23,42,0.8)]`} aria-hidden="true">
      <path
        d="M18 2.5L31 7.2V17.4C31 25.1 25.4 30.8 18 33.5C10.6 30.8 5 25.1 5 17.4V7.2L18 2.5Z"
        fill={palette.bot}
        stroke={palette.ring}
        strokeWidth="1.8"
      />
      <path
        d="M18 4.6L29 8.5V16.8C29 18.2 28.8 19.6 28.4 20.8L7.6 12.6V8.5L18 4.6Z"
        fill={palette.top}
        opacity="0.55"
      />
      <text
        x="18"
        y="21.5"
        textAnchor="middle"
        fill="#ffffff"
        fontSize="11"
        fontWeight="800"
        fontFamily="system-ui, sans-serif"
      >
        {initials}
      </text>
    </svg>
  );
}

export default function TournamentsManager({
  roleId,
  canCreate,
  canEdit,
  canDelete,
  canManageRoster,
  canApproveConsent,
  initialTournamentId,
  onDataChanged,
}: TournamentsManagerProps) {
  const isParent = roleId === 7;
  const todayISO = getLocalTodayISO();

  // Data
  const [tournaments, setTournaments] = useState<TournamentItem[]>([]);
  const [selectedId, setSelectedId] = useState<number | null>(null);
  const [detail, setDetail] = useState<TournamentDetail | null>(null);
  const [loading, setLoading] = useState<boolean>(true);
  const [detailLoading, setDetailLoading] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);
  const [toast, setToast] = useState<{ type: "success" | "error"; message: string } | null>(null);

  // Navigation & Filter state
  const [activeTab, setActiveTab] = useState<WorkspaceTab>("schedule");
  const [selectedCat, setSelectedCat] = useState<string>("all");
  const [matchSearch, setMatchSearch] = useState<string>("");
  const [matchStatusFilter, setMatchStatusFilter] = useState<string>("all");
  const [onlyAlabMatches, setOnlyAlabMatches] = useState<boolean>(false);
  const [expandedCats, setExpandedCats] = useState<Set<string>>(new Set(["U-8", "U-10"]));

  // Club players & parent's children IDs
  const [clubPlayers, setClubPlayers] = useState<LinkedPlayer[]>([]);
  const [myChildIds, setMyChildIds] = useState<Set<number>>(new Set());

  // Modals: Create / Edit Tournament
  const [tourModalOpen, setTourModalOpen] = useState<boolean>(false);
  const [tourModalStep, setTourModalStep] = useState<1 | 2 | 3>(1);
  const [editingTournamentId, setEditingTournamentId] = useState<number | null>(null);
  const [tTitle, setTTitle] = useState<string>("");
  const [tDescription, setTDescription] = useState<string>("");
  const [tVenue, setTVenue] = useState<string>("");
  const [tVenueCoords, setTVenueCoords] = useState<{ lat: number; lng: number } | null>(null);
  const [venueMapOpen, setVenueMapOpen] = useState<boolean>(false);
  const [tStartDate, setTStartDate] = useState<string>(todayISO);
  const [tEndDate, setTEndDate] = useState<string>(todayISO);
  const [tStatus, setTStatus] = useState<string>("Upcoming");
  const [tFee, setTFee] = useState<string>("0");
  const [tNotifyParents, setTNotifyParents] = useState<boolean>(true);
  const [tCategories, setTCategories] = useState<string[]>(["U-8", "U-10", "U-12", "U-14"]);
  const [tLineupIds, setTLineupIds] = useState<Set<number>>(new Set());
  const [tLineupCatTab, setTLineupCatTab] = useState<string>("all");
  const [tLineupSearch, setTLineupSearch] = useState<string>("");
  const [tLineupLoading, setTLineupLoading] = useState<boolean>(false);
  const [tInitialMatches, setTInitialMatches] = useState<DraftMatchRow[]>([]);
  const [tSaving, setTSaving] = useState<boolean>(false);
  const [tModalError, setTModalError] = useState<string | null>(null);

  // Add Matches Modal & AI Schedule Photo Scanner
  const [addMatchesOpen, setAddMatchesOpen] = useState<boolean>(false);
  const [addMatchDefaultCat, setAddMatchDefaultCat] = useState<string>("U-8");
  const [scanScheduleOpen, setScanScheduleOpen] = useState<boolean>(false);
  const [draftMatches, setDraftMatches] = useState<DraftMatchRow[]>([]);
  const [savingMatches, setSavingMatches] = useState<boolean>(false);
  const [matchModalError, setMatchModalError] = useState<string | null>(null);

  // Edit Match / Score Modal
  const [editingMatch, setEditingMatch] = useState<TournamentMatch | null>(null);
  const [mCategory, setMCategory] = useState<string>("U-8");
  const [mLabel, setMLabel] = useState<string>("");
  const [mHomeTeam, setMHomeTeam] = useState<string>("ALAB FC U-8");
  const [mOpponent, setMOpponent] = useState<string>("");
  const [mDate, setMDate] = useState<string>(todayISO);
  const [mTime, setMTime] = useState<string>("08:00");
  const [mPitch, setMPitch] = useState<string>("");
  const [mAlabScore, setMAlabScore] = useState<string>("");
  const [mOppScore, setMOppScore] = useState<string>("");
  const [mStatus, setMStatus] = useState<string>("Scheduled");
  const [mRemarks, setMRemarks] = useState<string>("");
  const [savingEditMatch, setSavingEditMatch] = useState<boolean>(false);
  const [editMatchError, setEditMatchError] = useState<string | null>(null);

  // Add Roster Modal
  const [addRosterOpen, setAddRosterOpen] = useState<boolean>(false);
  const [rosterPickIds, setRosterPickIds] = useState<Set<number>>(new Set());
  const [rosterPickSearch, setRosterPickSearch] = useState<string>("");
  const [rosterPickCat, setRosterPickCat] = useState<string>("all");
  const [rosterPickRemarks, setRosterPickRemarks] = useState<string>("Confirmed lineup");
  const [savingRoster, setSavingRoster] = useState<boolean>(false);
  const [rosterModalError, setRosterModalError] = useState<string | null>(null);

  const [busyId, setBusyId] = useState<string | null>(null);
  const [confirmAction, setConfirmAction] = useState<{
    title: string;
    message: string;
    confirmLabel: string;
    onConfirm: () => Promise<void>;
  } | null>(null);
  const [confirmBusy, setConfirmBusy] = useState<boolean>(false);

  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(null), 3500);
    return () => clearTimeout(t);
  }, [toast]);

  const loadDetail = useCallback(async (id: number, silent = false) => {
    if (!silent) {
      setDetailLoading(true);
      setError(null);
    }
    const res = await fetchTournamentDetail(id);
    if (!silent) setDetailLoading(false);
    if (res.ok && res.data) {
      setDetail(res.data);
      if (!silent) {
        const cats = res.data.age_categories;
        setExpandedCats(new Set(cats.slice(0, 2)));
      }
    } else if (!silent) {
      setError(res.message || "Failed to load tournament details.");
    }
  }, []);

  const loadAll = useCallback(
    async (preferId?: number, silent = false) => {
      if (!silent) {
        setLoading(true);
        setError(null);
      }
      const [listRes, mineRes] = await Promise.all([
        fetchTournaments(),
        isParent ? fetchMyPlayers() : Promise.resolve(null),
      ]);
      if (!silent) setLoading(false);

      if (mineRes && mineRes.ok) {
        setMyChildIds(new Set(mineRes.data.map((c) => c.player_user_id)));
      }

      if (listRes.ok) {
        setTournaments(listRes.data);
        if (listRes.data.length === 0) {
          setSelectedId(null);
          setDetail(null);
          return;
        }
        const targetId =
          preferId && listRes.data.some((t) => t.id === preferId)
            ? preferId
            : selectedId && listRes.data.some((t) => t.id === selectedId)
            ? selectedId
            : listRes.data.find((t) => /ongoing|upcoming/i.test(t.status))?.id ??
              listRes.data[0].id;
        setSelectedId(targetId);
        await loadDetail(targetId, silent);
      } else if (!silent) {
        setError(listRes.message || "Failed to load tournaments.");
      }
    },
    [isParent, selectedId, loadDetail]
  );

  // Silent real-time auto-sync for live tournament scores, schedule, standings, roster & bracket (15s)
  useLiveSync({
    onRefresh: () => (selectedId ? loadDetail(selectedId, true) : loadAll(undefined, true)),
    intervalMs: 15_000,
    paused:
      tourModalOpen ||
      addMatchesOpen ||
      scanScheduleOpen ||
      Boolean(editingMatch) ||
      addRosterOpen ||
      venueMapOpen ||
      confirmAction !== null,
  });

  useEffect(() => {
    const timer = setTimeout(() => {
      void loadAll(initialTournamentId ?? undefined);
    }, 0);
    return () => clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isParent, initialTournamentId]);

  async function handleSwitchTournament(nextId: number) {
    setSelectedId(nextId);
    setSelectedCat("all");
    setMatchSearch("");
    setMatchStatusFilter("all");
    await loadDetail(nextId);
  }

  async function openCreateTournamentModal() {
    setEditingTournamentId(null);
    setTourModalStep(1);
    setTTitle("");
    setTDescription("Play Hard. Dream Big.");
    setTVenue("");
    setTVenueCoords(null);
    setTStartDate(todayISO);
    setTEndDate(todayISO);
    setTStatus("Upcoming");
    setTFee("0");
    setTNotifyParents(true);
    setTCategories(["U-8", "U-10", "U-12", "U-14"]);
    setTLineupIds(new Set());
    setTLineupCatTab("all");
    setTLineupSearch("");
    setTInitialMatches([]);
    setTModalError(null);
    setTourModalOpen(true);

    if (clubPlayers.length === 0) {
      setTLineupLoading(true);
      const res = await fetchAllPlayersRoster();
      setTLineupLoading(false);
      if (res.ok) setClubPlayers(res.data);
    }
  }

  function openEditTournamentModal(item: TournamentItem) {
    const parsedVenue = parseVenueLocation(item.venue);
    setEditingTournamentId(item.id);
    setTourModalStep(1);
    setTTitle(item.title);
    setTDescription(item.description);
    setTVenue(parsedVenue.name === "TBA" ? "" : parsedVenue.name);
    setTVenueCoords(
      parsedVenue.hasCoords && parsedVenue.lat !== null && parsedVenue.lng !== null
        ? { lat: parsedVenue.lat, lng: parsedVenue.lng }
        : null
    );
    setTStartDate(item.start_date || todayISO);
    setTEndDate(item.end_date || item.start_date || todayISO);
    setTStatus(item.status || "Upcoming");
    setTFee(String(item.registration_fee ?? 0));
    setTCategories(item.age_categories.length > 0 ? item.age_categories : ["U-8"]);
    setTInitialMatches([]);
    setTModalError(null);
    setTourModalOpen(true);
  }

  function toggleCategoryChip(cat: string) {
    setTCategories((prev) => {
      const removing = prev.includes(cat);
      const next = removing ? prev.filter((c) => c !== cat) : [...prev, cat];
      if (removing) {
        const removedKey = cat.toLowerCase().replace(/[^a-z0-9]/g, "");
        setTLineupIds((oldIds) => {
          const updated = new Set(oldIds);
          for (const p of clubPlayers) {
            const pKey = (p.age_category || "").toLowerCase().replace(/[^a-z0-9]/g, "");
            if (pKey === removedKey) updated.delete(p.player_user_id);
          }
          return updated;
        });
        if (tLineupCatTab === cat) setTLineupCatTab("all");
      }
      return next;
    });
  }

  const eligibleCreateLineupPlayers = useMemo(() => {
    const allowedCats = new Set(tCategories.map((c) => c.toLowerCase().replace(/[^a-z0-9]/g, "")));
    if (allowedCats.size === 0) return [];
    return clubPlayers.filter((p) => {
      const key = (p.age_category || "").toLowerCase().replace(/[^a-z0-9]/g, "");
      return allowedCats.has(key);
    });
  }, [clubPlayers, tCategories]);

  const visibleCreateLineupPlayers = useMemo(() => {
    const q = tLineupSearch.trim().toLowerCase();
    const tabKey = tLineupCatTab === "all" ? "" : tLineupCatTab.toLowerCase().replace(/[^a-z0-9]/g, "");
    return eligibleCreateLineupPlayers.filter((p) => {
      if (tabKey) {
        const pKey = (p.age_category || "").toLowerCase().replace(/[^a-z0-9]/g, "");
        if (pKey !== tabKey) return false;
      }
      if (!q) return true;
      return (
        p.full_name.toLowerCase().includes(q) ||
        (p.position || "").toLowerCase().includes(q) ||
        (p.age_category || "").toLowerCase().includes(q) ||
        (p.jersey_number !== null && String(p.jersey_number).includes(q))
      );
    });
  }, [eligibleCreateLineupPlayers, tLineupCatTab, tLineupSearch]);

  const activeSelectedLineupIds = useMemo(() => {
    const eligibleSet = new Set(eligibleCreateLineupPlayers.map((p) => p.player_user_id));
    return Array.from(tLineupIds).filter((id) => eligibleSet.has(id));
  }, [tLineupIds, eligibleCreateLineupPlayers]);

  async function handleSaveTournament(e: FormEvent) {
    e.preventDefault();
    setTModalError(null);

    if (!tTitle.trim()) {
      setTourModalStep(1);
      setTModalError("Please enter a tournament title (e.g. Maximo Cup 2026).");
      return;
    }
    if (!tVenue.trim()) {
      setTourModalStep(1);
      setTModalError("Please enter a venue.");
      return;
    }
    if (tCategories.length === 0) {
      setTourModalStep(1);
      setTModalError("Select at least one age category.");
      return;
    }

    const validInitialMatches: CreateMatchPayload[] = [];
    for (const row of tInitialMatches) {
      if (!row.opponent.trim() && !row.game_label.trim()) continue;
      if (!row.opponent.trim()) {
        setTourModalStep(3);
        setTModalError(`Enter an opponent for ${row.age_category} ${row.game_label || "match"}.`);
        return;
      }
      validInitialMatches.push({
        age_category: row.age_category,
        game_label: row.game_label.trim() || "Game 1",
        home_team: row.home_team.trim() || `ALAB FC ${row.age_category}`,
        opponent: row.opponent.trim(),
        match_date: row.match_date || tStartDate,
        match_time: row.match_time || "08:00",
        pitch: row.pitch.trim(),
        remarks: row.remarks.trim(),
      });
    }

    const encodedVenue = formatVenueLocation(
      tVenue,
      tVenueCoords?.lat ?? null,
      tVenueCoords?.lng ?? null
    );

    setTSaving(true);
    const res = editingTournamentId
      ? await updateTournament(editingTournamentId, {
          title: tTitle,
          description: tDescription,
          venue: encodedVenue,
          start_date: tStartDate,
          end_date: tEndDate || tStartDate,
          age_categories: tCategories,
          status: tStatus,
          registration_fee: Number(tFee) || 0,
        })
      : await createTournament({
          title: tTitle,
          description: tDescription,
          venue: encodedVenue,
          start_date: tStartDate,
          end_date: tEndDate || tStartDate,
          age_categories: tCategories,
          status: tStatus,
          registration_fee: Number(tFee) || 0,
          notify_parents: tNotifyParents,
          roster_player_ids: activeSelectedLineupIds,
          matches: validInitialMatches,
        });
    setTSaving(false);

    if (res.ok) {
      setTourModalOpen(false);
      const resObj = res.data as Record<string, unknown> | null;
      const notifiedCount = Number(resObj?.notified_parents_count ?? 0) || 0;
      const rosterAdded = Number(resObj?.roster_added ?? activeSelectedLineupIds.length) || 0;
      const createdId = Number(
        resObj?.id ??
          (resObj?.data as Record<string, unknown> | undefined)?.id ??
          editingTournamentId ??
          0
      );
      setToast({
        type: "success",
        message: editingTournamentId
          ? "Tournament updated!"
          : notifiedCount > 0
          ? `Created "${tTitle.trim()}" with ${rosterAdded} lineup player(s)! Emailing ${notifiedCount} parent(s).`
          : rosterAdded > 0
          ? `Created "${tTitle.trim()}" with ${rosterAdded} lineup player(s)!`
          : `Created "${tTitle.trim()}"! Add players to the lineup to email their parents.`,
      });
      await loadAll(createdId > 0 ? createdId : undefined);
      if (onDataChanged) onDataChanged();
    } else {
      setTModalError(res.message || "Failed to save tournament.");
    }
  }

  function handleDeleteTournament(item: TournamentItem) {
    if (busyId) return;
    setConfirmAction({
      title: "Delete Tournament?",
      message: `Are you sure you want to delete "${item.title}" and all of its match schedules and roster entries? This action cannot be undone.`,
      confirmLabel: "Delete Tournament",
      onConfirm: async () => {
        setBusyId(`del-tour-${item.id}`);
        const res = await deleteTournament(item.id);
        setBusyId(null);

        if (res.ok || res.status === 404) {
          setToast({
            type: "success",
            message:
              res.status === 404
                ? `"${item.title}" was already removed from the database. List refreshed.`
                : `Permanently deleted "${item.title}".`,
          });
          setTournaments((prev) => prev.filter((t) => t.id !== item.id));
          if (selectedId === item.id) {
            setSelectedId(null);
            setDetail(null);
          }
          await loadAll();
          if (onDataChanged) onDataChanged();
        } else {
          setToast({ type: "error", message: res.message || "Failed to delete tournament." });
        }
      },
    });
  }

  function openAddMatchesModal(defaultCategory?: string) {
    if (!detail) return;
    const cat =
      defaultCategory && defaultCategory !== "all"
        ? defaultCategory
        : selectedCat !== "all"
        ? selectedCat
        : detail.age_categories[0] || "U-8";
    const existingCount = detail.matches.filter((m) => m.age_category === cat).length;
    setAddMatchDefaultCat(cat);
    setDraftMatches([makeBlankMatchRow(cat, detail.start_date || todayISO, existingCount)]);
    setMatchModalError(null);
    setAddMatchesOpen(true);
  }

  async function handleInlineScannedMatches(
    scanned: ScannedDraftMatch[],
    autoSaveNow: boolean
  ) {
    if (!detail || scanned.length === 0) return;
    setMatchModalError(null);

    if (autoSaveNow) {
      const payload: CreateMatchPayload[] = scanned.map((m, idx) => ({
        age_category: m.age_category || addMatchDefaultCat,
        game_label: m.game_label || `Game ${idx + 1}`,
        home_team: m.home_team || "ALAB FC",
        opponent: m.opponent,
        match_date: m.match_date || detail.start_date || todayISO,
        match_time: m.match_time || "08:00",
        pitch: m.pitch,
        remarks: m.remarks,
      }));
      setSavingMatches(true);
      const res = await addTournamentMatches(detail.id, payload);
      setSavingMatches(false);
      if (res.ok) {
        setAddMatchesOpen(false);
        setToast({
          type: "success",
          message: `Auto-scheduled ${payload.length} match${payload.length === 1 ? "" : "es"} from your photo!`,
        });
        await loadDetail(detail.id);
        setExpandedCats((prev) => {
          const next = new Set(prev);
          for (const p of payload) next.add(p.age_category);
          return next;
        });
        if (onDataChanged) onDataChanged();
      } else {
        setMatchModalError(res.message || "Scanned matches could not be auto-saved.");
      }
      return;
    }

    const mappedRows: DraftMatchRow[] = scanned.map((m, idx) => ({
      key: `inline-scan-${Date.now()}-${idx}-${Math.random().toString(36).slice(2, 6)}`,
      age_category: m.age_category || addMatchDefaultCat,
      game_label: m.game_label || `Game ${idx + 1}`,
      home_team: m.home_team || "ALAB FC",
      opponent: m.opponent,
      match_date: m.match_date || detail.start_date || todayISO,
      match_time: m.match_time || "08:00",
      pitch: m.pitch,
      remarks: m.remarks,
    }));

    setDraftMatches((prev) => {
      const hasOnlyBlankRow =
        prev.length === 1 && !prev[0].opponent.trim() && !prev[0].pitch.trim();
      return hasOnlyBlankRow ? mappedRows : [...prev, ...mappedRows];
    });
  }

  async function handleSaveNewMatches(e: FormEvent) {
    e.preventDefault();
    if (!detail) return;
    setMatchModalError(null);

    const payload: CreateMatchPayload[] = [];
    for (const row of draftMatches) {
      if (!row.home_team.trim() || !row.opponent.trim()) {
        setMatchModalError("Please enter both Team A and Team B names for each match.");
        return;
      }
      payload.push({
        age_category: row.age_category,
        game_label: row.game_label.trim() || "Game 1",
        home_team: row.home_team.trim(),
        opponent: row.opponent.trim(),
        match_date: row.match_date || detail.start_date || todayISO,
        match_time: row.match_time || "08:00",
        pitch: row.pitch.trim(),
        remarks: row.remarks.trim(),
      });
    }

    setSavingMatches(true);
    const res = await addTournamentMatches(detail.id, payload);
    setSavingMatches(false);

    if (res.ok) {
      setAddMatchesOpen(false);
      setToast({
        type: "success",
        message: `Added ${payload.length} match${payload.length > 1 ? "es" : ""} with ALAB FC logo!`,
      });
      await loadDetail(detail.id);
      setExpandedCats((prev) => {
        const next = new Set(prev);
        for (const p of payload) next.add(p.age_category);
        return next;
      });
    } else {
      setMatchModalError(res.message || "Failed to add match.");
    }
  }

  function openEditMatchModal(match: TournamentMatch) {
    setEditingMatch(match);
    setMCategory(match.age_category || "U-8");
    setMLabel(match.game_label);
    setMHomeTeam(match.home_team || `ALAB FC ${match.age_category || ""}`.trim());
    setMOpponent(match.opponent);
    setMDate(match.match_date || detail?.start_date || todayISO);
    setMTime(toTimeInputValue(match.match_time));
    setMPitch(match.pitch);
    setMAlabScore(match.alab_score !== null ? String(match.alab_score) : "");
    setMOppScore(match.opponent_score !== null ? String(match.opponent_score) : "");
    setMStatus(match.status || "Scheduled");
    setMRemarks(match.remarks);
    setEditMatchError(null);
  }

  async function handleSaveEditMatch(e: FormEvent) {
    e.preventDefault();
    if (!editingMatch || !detail) return;
    setEditMatchError(null);

    const alabNum = mAlabScore.trim() !== "" ? Number(mAlabScore) : null;
    const oppNum = mOppScore.trim() !== "" ? Number(mOppScore) : null;

    setSavingEditMatch(true);
    const res = await updateTournamentMatch(editingMatch.id, {
      age_category: mCategory,
      game_label: mLabel,
      home_team: mHomeTeam,
      opponent: mOpponent,
      match_date: mDate,
      match_time: mTime,
      pitch: mPitch,
      alab_score: alabNum,
      opponent_score: oppNum,
      status: mStatus,
      remarks: mRemarks,
    });
    setSavingEditMatch(false);

    if (res.ok) {
      setEditingMatch(null);
      setToast({ type: "success", message: "Match updated!" });
      await loadDetail(detail.id);
    } else {
      setEditMatchError(res.message || "Failed to update match.");
    }
  }

  function handleDeleteMatch(match: TournamentMatch) {
    if (!detail || busyId) return;
    const tournamentId = detail.id;
    setConfirmAction({
      title: "Delete Match Schedule?",
      message: `Are you sure you want to delete ${match.age_category} ${match.game_label} (${match.home_team} vs ${match.opponent})? This action cannot be undone.`,
      confirmLabel: "Delete Match",
      onConfirm: async () => {
        setBusyId(`del-match-${match.id}`);
        const res = await deleteTournamentMatch(match.id);
        setBusyId(null);
        if (res.ok || res.status === 404) {
          setToast({
            type: "success",
            message:
              res.status === 404 ? "Match was already removed. Schedule refreshed." : "Match deleted.",
          });
          await loadDetail(tournamentId);
        } else {
          setToast({ type: "error", message: res.message || "Failed to delete match." });
        }
      },
    });
  }

  async function openAddRosterModal() {
    if (!detail) return;
    setRosterPickIds(new Set());
    setRosterPickSearch("");
    setRosterPickCat(selectedCat !== "all" ? selectedCat : "all");
    setRosterPickRemarks("Confirmed lineup");
    setRosterModalError(null);
    setAddRosterOpen(true);

    if (clubPlayers.length === 0) {
      const res = await fetchAllPlayersRoster();
      if (res.ok) setClubPlayers(res.data);
    }
  }

  async function handleSaveAddRoster(e: FormEvent) {
    e.preventDefault();
    if (!detail) return;
    const ids = Array.from(rosterPickIds);
    if (ids.length === 0) {
      setRosterModalError("Select at least one player.");
      return;
    }
    setSavingRoster(true);
    const res = await addPlayersToTournamentRoster(detail.id, {
      player_user_ids: ids,
      remarks: rosterPickRemarks,
    });
    setSavingRoster(false);
    if (res.ok) {
      setAddRosterOpen(false);
      const resObj = res.data as Record<string, unknown> | null;
      const notified = Number(resObj?.notified_parents_count ?? 0) || 0;
      setToast({
        type: "success",
        message:
          notified > 0
            ? `Added ${ids.length} player(s) to lineup & emailing ${notified} parent(s)!`
            : `Added ${ids.length} player(s) to lineup!`,
      });
      await loadDetail(detail.id);
    } else {
      setRosterModalError(res.message || "Failed to add players.");
    }
  }

  async function handleSetConsent(rosterId: number, approve: boolean, playerName: string) {
    if (!detail || busyId) return;
    setBusyId(`consent-${rosterId}`);
    const res = await updateRosterParentConsent(rosterId, {
      parent_consent: approve,
      remarks: approve ? "Approved by parent" : "Declined by parent",
    });
    setBusyId(null);
    if (res.ok) {
      setToast({
        type: "success",
        message: approve
          ? `Confirmed participation for ${playerName}.`
          : `Declined participation for ${playerName}.`,
      });
      await loadDetail(detail.id);
    } else {
      setToast({ type: "error", message: res.message || "Failed to update consent." });
    }
  }

  function handleRemoveRoster(rosterId: number, playerName: string) {
    if (!detail || busyId) return;
    const tournamentId = detail.id;
    const tournamentTitle = detail.title;
    setConfirmAction({
      title: "Remove Player from Roster?",
      message: `Are you sure you want to remove "${playerName}" from the ${tournamentTitle} roster?`,
      confirmLabel: "Remove Player",
      onConfirm: async () => {
        setBusyId(`rem-roster-${rosterId}`);
        const res = await removeRosterPlayer(rosterId);
        setBusyId(null);
        if (res.ok || res.status === 404) {
          setToast({
            type: "success",
            message:
              res.status === 404
                ? `${playerName} was already removed. Roster refreshed.`
                : `Removed ${playerName}.`,
          });
          await loadDetail(tournamentId);
        } else {
          setToast({ type: "error", message: res.message || "Failed to remove player." });
        }
      },
    });
  }

  function handleExportScheduleCsv() {
    if (!detail) return;
    const csvCell = (raw: string) => `"${raw.replace(/"/g, '""')}"`;
    // Force Excel / Sheets to display values like "3 - 1" or "Nov 27, 2026" as literal text
    // so Excel never auto-converts scores into dates (e.g. "3-1" -> "3-Jan") or dates into "########".
    const excelTextCell = (raw: string) => (raw ? `"=""${raw.replace(/"/g, '""')}"""` : '""');

    const formatCsvDate = (iso: string) => {
      if (!iso) return "";
      const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso.trim());
      if (!m) return iso;
      const d = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
      return d.toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" });
    };

    const rows = [
      [
        "Category",
        "Game",
        "Date",
        "Time",
        "Home",
        "Opponent",
        "Home Score",
        "Opponent Score",
        "Score",
        "Pitch",
        "Status",
        "Notes",
      ].join(","),
      ...detail.matches.map((m) => {
        const hasScore = m.alab_score !== null && m.opponent_score !== null;
        return [
          csvCell(m.age_category),
          csvCell(m.game_label),
          excelTextCell(formatCsvDate(m.match_date)),
          excelTextCell(formatMatchTime(m.match_time)),
          csvCell(m.home_team),
          csvCell(m.opponent),
          hasScore ? String(m.alab_score) : "",
          hasScore ? String(m.opponent_score) : "",
          hasScore ? excelTextCell(`${m.alab_score} - ${m.opponent_score}`) : '""',
          csvCell(m.pitch),
          csvCell(m.status),
          csvCell(m.remarks),
        ].join(",");
      }),
    ];
    const blob = new Blob(["\uFEFF" + rows.join("\r\n")], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `${detail.title.toLowerCase().replace(/[^a-z0-9]+/g, "-")}-schedule.csv`;
    a.click();
    URL.revokeObjectURL(url);
  }

  function toggleCategoryAccordion(cat: string) {
    setExpandedCats((prev) => {
      const next = new Set(prev);
      if (next.has(cat)) next.delete(cat);
      else next.add(cat);
      return next;
    });
  }

  // Derived categories & filtered matches
  const detailCategories = useMemo(() => {
    if (!detail) return [];
    const set = new Set<string>(detail.age_categories);
    for (const m of detail.matches) if (m.age_category) set.add(m.age_category);
    for (const r of detail.rosters) if (r.age_category) set.add(r.age_category);
    return Array.from(set);
  }, [detail]);

  const filteredMatches = useMemo(() => {
    if (!detail) return [];
    const q = matchSearch.trim().toLowerCase();
    return detail.matches
      .filter((m) => {
        if (selectedCat !== "all" && m.age_category !== selectedCat) return false;
        if (onlyAlabMatches) {
          const homeName = m.home_team || `ALAB FC ${m.age_category}`.trim();
          if (!isAlabTeamName(homeName) && !isAlabTeamName(m.opponent)) return false;
        }
        if (matchStatusFilter !== "all") {
          const st = m.status.toLowerCase();
          if (matchStatusFilter === "upcoming" && !/scheduled|upcoming/.test(st)) return false;
          if (matchStatusFilter === "live" && !/live/.test(st)) return false;
          if (matchStatusFilter === "finished" && !/completed|finished/.test(st)) return false;
        }
        if (!q) return true;
        return (
          m.home_team.toLowerCase().includes(q) ||
          m.opponent.toLowerCase().includes(q) ||
          m.age_category.toLowerCase().includes(q) ||
          m.game_label.toLowerCase().includes(q) ||
          m.pitch.toLowerCase().includes(q) ||
          m.remarks.toLowerCase().includes(q)
        );
      })
      .sort((a, b) => `${a.match_date} ${a.match_time}`.localeCompare(`${b.match_date} ${b.match_time}`));
  }, [detail, selectedCat, onlyAlabMatches, matchStatusFilter, matchSearch]);

  const totalAlabMatchesInScope = useMemo(() => {
    if (!detail) return 0;
    return detail.matches.filter((m) => {
      if (selectedCat !== "all" && m.age_category !== selectedCat) return false;
      const homeName = m.home_team || `ALAB FC ${m.age_category}`.trim();
      return isAlabTeamName(homeName) || isAlabTeamName(m.opponent);
    }).length;
  }, [detail, selectedCat]);

  const categoryAccordionList = useMemo(() => {
    const catsToShow =
      selectedCat === "all" ? detailCategories : detailCategories.filter((c) => c === selectedCat);
    const map = new Map<string, TournamentMatch[]>();
    for (const c of catsToShow) map.set(c, []);
    for (const m of filteredMatches) {
      const key = m.age_category || "General";
      if (!map.has(key)) map.set(key, []);
      map.get(key)!.push(m);
    }
    return Array.from(map.entries());
  }, [detailCategories, selectedCat, filteredMatches]);

  // Complete Multi-Team Tournament Standings ("Tally") per Category — includes ALAB FC AND all opponents/other teams!
  const standingsByCategory = useMemo(() => {
    if (!detail) return [];
    const catsToShow =
      selectedCat === "all" ? detailCategories : detailCategories.filter((c) => c === selectedCat);

    return catsToShow.map((cat) => {
      const catMatches = detail.matches.filter((m) => m.age_category === cat);
      const table = new Map<
        string,
        {
          team: string;
          played: number;
          won: number;
          drawn: number;
          lost: number;
          gf: number;
          ga: number;
          gd: number;
          pts: number;
        }
      >();

      const ensureTeam = (rawName: string) => {
        const clean = rawName.trim();
        if (!clean || clean.toLowerCase() === "tba") return null;
        const key = clean.toLowerCase();
        if (!table.has(key)) {
          table.set(key, {
            team: clean,
            played: 0,
            won: 0,
            drawn: 0,
            lost: 0,
            gf: 0,
            ga: 0,
            gd: 0,
            pts: 0,
          });
        }
        return table.get(key)!;
      };

      // Always include ALAB FC for the category if no custom ALAB match is listed yet
      if (!catMatches.some((m) => /\balab\b/i.test(m.home_team) || /\balab\b/i.test(m.opponent))) {
        ensureTeam(`ALAB FC ${cat}`);
      }

      for (const m of catMatches) {
        const teamA = ensureTeam(m.home_team || `ALAB FC ${cat}`);
        const teamB = ensureTeam(m.opponent);

        if (m.alab_score !== null && m.opponent_score !== null && teamA && teamB) {
          const sA = m.alab_score;
          const sB = m.opponent_score;

          teamA.played++;
          teamA.gf += sA;
          teamA.ga += sB;
          teamA.gd = teamA.gf - teamA.ga;

          teamB.played++;
          teamB.gf += sB;
          teamB.ga += sA;
          teamB.gd = teamB.gf - teamB.ga;

          if (sA > sB) {
            teamA.won++;
            teamA.pts += 3;
            teamB.lost++;
          } else if (sA < sB) {
            teamB.won++;
            teamB.pts += 3;
            teamA.lost++;
          } else {
            teamA.drawn++;
            teamA.pts += 1;
            teamB.drawn++;
            teamB.pts += 1;
          }
        }
      }

      const rows = Array.from(table.values()).sort((a, b) => {
        if (b.pts !== a.pts) return b.pts - a.pts;
        if (b.gd !== a.gd) return b.gd - a.gd;
        if (b.gf !== a.gf) return b.gf - a.gf;
        if (b.played !== a.played) return b.played - a.played;
        return a.team.localeCompare(b.team);
      });

      return { category: cat, matchCount: catMatches.length, rows };
    });
  }, [detail, detailCategories, selectedCat]);

  const completedResults = useMemo(() => {
    return filteredMatches.filter(
      (m) =>
        (m.alab_score !== null && m.opponent_score !== null) ||
        /completed|finished|live/i.test(m.status)
    );
  }, [filteredMatches]);

  const visibleRoster = useMemo(() => {
    if (!detail) return [];
    if (selectedCat === "all") return detail.rosters;
    return detail.rosters.filter((r) => r.age_category === selectedCat);
  }, [detail, selectedCat]);

  const existingRosterPlayerIds = useMemo(
    () => new Set((detail?.rosters ?? []).map((r) => r.player_user_id)),
    [detail?.rosters]
  );

  const modalFilteredClubPlayers = useMemo(() => {
    const q = rosterPickSearch.trim().toLowerCase();
    return clubPlayers.filter((p) => {
      if (rosterPickCat !== "all" && p.age_category !== rosterPickCat) return false;
      if (!q) return true;
      const full = (p.full_name || `${p.first_name} ${p.last_name}`).toLowerCase();
      return (
        full.includes(q) ||
        p.age_category.toLowerCase().includes(q) ||
        p.position.toLowerCase().includes(q)
      );
    });
  }, [clubPlayers, rosterPickCat, rosterPickSearch]);

  // Real Recent Updates derived from live tournament matches & roster
  const recentUpdates = useMemo(() => {
    if (!detail) return [];
    const list: Array<{ id: string; time: string; text: string }> = [];
    for (const m of detail.matches.slice(0, 3)) {
      list.push({
        id: `m-${m.id}`,
        time: `${formatShortDate(m.match_date)} • ${formatMatchTime(m.match_time)}`,
        text: `${m.age_category} ${m.game_label}: ${m.home_team} vs ${m.opponent}`,
      });
    }
    if (detail.rosters.length > 0) {
      const approved = detail.rosters.filter((r) => r.parent_consent).length;
      list.push({
        id: "roster-count",
        time: "Tournament Roster",
        text: `${detail.rosters.length} player(s) listed (${approved} parent consent approved)`,
      });
    }
    return list.slice(0, 4);
  }, [detail]);

  const isSearchingMatches =
    matchSearch.trim().length > 0 || matchStatusFilter !== "all" || onlyAlabMatches;

  return (
    <div className="w-full min-w-0 max-w-full space-y-4 overflow-x-clip">
      {/* ==================== TOP STADIUM HERO BANNER (Matches Mockup!) ==================== */}
      <div className="relative overflow-hidden rounded-2xl border border-sky-400/35 bg-[#06184c] px-4 py-4 shadow-[0_16px_44px_-14px_rgba(37,99,235,0.6)] sm:px-6 sm:py-5">
        <Image
          src={stadiumBg}
          alt=""
          fill
          priority
          sizes="(max-width: 1280px) 100vw, 1152px"
          className="pointer-events-none object-cover object-right opacity-95"
        />
        <div className="pointer-events-none absolute inset-0 bg-gradient-to-r from-[#041038]/92 via-[#072066]/60 to-[#040f33]/40" />
        <div className="pointer-events-none absolute inset-x-0 top-0 h-px bg-gradient-to-r from-transparent via-sky-300/65 to-transparent" />

        {loading && !detail ? (
          <div className="relative py-8 text-center text-sm font-medium text-blue-100">
            Loading tournaments...
          </div>
        ) : !detail ? (
          /* Empty Hero State when no tournament exists yet */
          <div className="relative flex flex-wrap items-center justify-between gap-4 py-2">
            <div className="flex items-center gap-4">
              <div className="hidden shrink-0 drop-shadow-[0_6px_22px_rgba(226,232,240,0.4)] sm:block">
                <SilverTrophyGraphic className="h-20 w-20" />
              </div>
              <div>
                <span className="inline-block rounded-full border border-sky-300/40 bg-blue-600/50 px-3 py-0.5 text-[11px] font-bold text-sky-100">
                  ALAB FC Tournaments
                </span>
                <h2 className="mt-1.5 text-2xl font-extrabold tracking-tight text-white sm:text-3xl">
                  No Tournaments Yet
                </h2>
                <p className="mt-0.5 text-xs italic text-blue-100/85 sm:text-sm">
                  &ldquo;Play Hard. Dream Big.&rdquo; Create your first tournament to build category schedules.
                </p>
              </div>
            </div>

            {canCreate && (
              <button
                type="button"
                onClick={openCreateTournamentModal}
                className="inline-flex items-center gap-1.5 rounded-xl bg-gradient-to-r from-blue-600 to-sky-400 px-5 py-2.5 text-xs font-bold text-white shadow-[0_0_22px_rgba(56,189,248,0.65)] transition hover:from-blue-500 hover:to-sky-300"
              >
                <PlusIcon className="h-4 w-4" />
                Create Tournament
              </button>
            )}
          </div>
        ) : (
          /* Active Tournament Hero Banner */
          <div className="relative flex flex-col justify-between gap-4 lg:flex-row lg:items-center">
            <div className="flex min-w-0 items-center gap-3 sm:gap-4">
              <div className="hidden shrink-0 drop-shadow-[0_8px_24px_rgba(226,232,240,0.35)] sm:block">
                <SilverTrophyGraphic className="h-[82px] w-[82px]" />
              </div>

              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="inline-block rounded-full border border-sky-300/45 bg-gradient-to-r from-blue-600/80 to-sky-500/75 px-3 py-0.5 text-[11px] font-bold text-white shadow-[0_0_14px_rgba(56,189,248,0.4)]">
                    Current Tournament
                  </span>

                  {tournaments.length > 1 && (
                    <CustomSelect
                      ariaLabel="Switch tournament"
                      size="xs"
                      pill
                      value={String(detail.id)}
                      onChange={(val) => void handleSwitchTournament(Number(val))}
                      leadingIcon={<TrophyIcon className="h-3 w-3" />}
                      className="max-w-full sm:max-w-[230px]"
                      menuMinWidth={220}
                      options={tournaments.map((t) => ({
                        value: String(t.id),
                        label: `Switch: ${t.title}`,
                        sublabel: parseVenueLocation(t.venue).name || t.status || undefined,
                      }))}
                    />
                  )}

                  {canCreate && (
                    <button
                      type="button"
                      onClick={openCreateTournamentModal}
                      className="inline-flex items-center gap-1 rounded-full border border-sky-300/40 bg-[#041138]/80 px-2.5 py-0.5 text-[11px] font-bold text-sky-200 backdrop-blur-md transition hover:border-sky-300 hover:bg-blue-700/60 hover:text-white"
                    >
                      <PlusIcon className="h-3 w-3" />
                      New Tournament
                    </button>
                  )}

                  {canEdit && (
                    <button
                      type="button"
                      onClick={() => openEditTournamentModal(detail)}
                      className="inline-flex items-center gap-1 rounded-full border border-blue-300/35 bg-[#041138]/80 px-2.5 py-0.5 text-[11px] font-bold text-blue-100 backdrop-blur-md transition hover:border-sky-300 hover:bg-blue-700/60 hover:text-white"
                    >
                      <EditIcon className="h-3 w-3" />
                      Edit
                    </button>
                  )}

                  {canDelete && (
                    <button
                      type="button"
                      disabled={busyId === `del-tour-${detail.id}`}
                      onClick={() => void handleDeleteTournament(detail)}
                      className="inline-flex items-center gap-1 rounded-full border border-rose-400/45 bg-rose-500/20 px-2.5 py-0.5 text-[11px] font-bold text-rose-200 backdrop-blur-md transition hover:border-rose-300 hover:bg-rose-500/35 hover:text-white disabled:opacity-50"
                    >
                      <TrashIcon className="h-3 w-3" />
                      Delete
                    </button>
                  )}
                </div>

                <h2 className="mt-1.5 break-words text-xl font-extrabold tracking-tight text-white drop-shadow-xs sm:truncate sm:text-3xl">
                  {detail.title}
                </h2>
                <div className="mt-1 flex flex-wrap items-center gap-2.5">
                  <p className="text-xs italic text-blue-100/85 sm:text-sm">
                    {detail.description ? `"${detail.description}"` : '"Play Hard. Dream Big."'}
                  </p>
                  {detail.venue && detail.venue.toLowerCase() !== "tba" && (
                    <VenueLocationLink venue={detail.venue} variant="pill" />
                  )}
                </div>
              </div>
            </div>

            {/* Right: Tournament Period + Category Range Pill */}
            <div className="flex flex-col items-start gap-2 sm:pr-12 lg:items-end lg:pr-24">
              <div className="flex items-center gap-2.5 text-left lg:text-right">
                <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-sky-300/30 bg-[#051442]/80 text-sky-300 backdrop-blur-sm">
                  <CalendarIcon className="h-4 w-4" />
                </span>
                <div className="leading-tight">
                  <p className="text-[11px] font-medium text-blue-200/80">Tournament Period</p>
                  <p className="text-sm font-extrabold text-white">
                    {formatPeriodRange(detail.start_date, detail.end_date)}
                  </p>
                </div>
              </div>
              <span className="inline-block rounded-full border border-sky-400/45 bg-blue-600/40 px-3.5 py-1 text-[11px] font-bold text-sky-100 backdrop-blur-md">
                {categoryRangePill(detailCategories)}
              </span>
            </div>
          </div>
        )}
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

      {detail && (
        <>
          {/* ==================== HORIZONTAL TABS BAR (Schedule | Categories | Standings | Teams | Results | Settings) ==================== */}
          <div className="sidebar-scroll flex w-full min-w-0 max-w-full items-center gap-2 overflow-x-auto pb-1">
            {(
              [
                { id: "schedule", label: "Schedule", icon: CalendarIcon },
                { id: "bracket", label: "Bracket", icon: TrophyIcon },
                { id: "categories", label: "Categories", icon: GridIcon },
                { id: "standings", label: "Standings", icon: BarChartIcon },
                { id: "teams", label: "Teams & Roster", icon: UsersIcon },
                { id: "results", label: "Results", icon: TrophyIcon },
                ...(canEdit || canDelete
                  ? [{ id: "settings" as const, label: "Settings", icon: SettingsIcon }]
                  : []),
              ] as const
            ).map((tab) => {
              const Icon = tab.icon;
              const active = activeTab === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setActiveTab(tab.id)}
                  className={`inline-flex shrink-0 items-center gap-2 rounded-xl border px-4 py-2 text-xs font-bold transition ${
                    active
                      ? "border-sky-300/60 bg-gradient-to-r from-blue-600 to-sky-400 text-white shadow-[0_0_20px_rgba(56,189,248,0.6)]"
                      : "border-blue-400/25 bg-[#05133a]/90 text-blue-200/85 hover:border-sky-400/50 hover:text-white"
                  }`}
                >
                  <Icon className="h-3.5 w-3.5" />
                  <span>{tab.label}</span>
                </button>
              );
            })}
          </div>

          {/* ==================== CATEGORY PILLS + SEARCH + FILTER + REFRESH ==================== */}
          {activeTab !== "settings" && activeTab !== "bracket" && (
            <div className="flex min-w-0 flex-col gap-2.5 lg:flex-row lg:items-center lg:justify-between">
              {/* Category Pills */}
              <div className="sidebar-scroll flex w-full min-w-0 max-w-full items-center gap-1.5 overflow-x-auto pb-0.5 lg:w-auto">
                <button
                  type="button"
                  onClick={() => setSelectedCat("all")}
                  className={`shrink-0 rounded-full px-3.5 py-1.5 text-xs font-bold transition ${
                    selectedCat === "all"
                      ? "bg-gradient-to-r from-blue-600 to-sky-400 text-white shadow-[0_0_16px_rgba(56,189,248,0.55)]"
                      : "border border-blue-400/25 bg-[#05133a]/85 text-blue-200/85 hover:border-sky-400 hover:text-white"
                  }`}
                >
                  All Categories
                </button>
                {detailCategories.map((cat) => (
                  <button
                    key={cat}
                    type="button"
                    onClick={() => {
                      setSelectedCat(cat);
                      setExpandedCats((prev) => new Set(prev).add(cat));
                    }}
                    className={`shrink-0 rounded-full px-3.5 py-1.5 text-xs font-bold transition ${
                      selectedCat === cat
                        ? "bg-gradient-to-r from-blue-600 to-sky-400 text-white shadow-[0_0_16px_rgba(56,189,248,0.55)]"
                        : "border border-blue-400/25 bg-[#05133a]/85 text-blue-200/85 hover:border-sky-400 hover:text-white"
                    }`}
                  >
                    {cat}
                  </button>
                ))}
              </div>

              {/* Search + ALAB Only + Filter + Refresh */}
              <div className="flex flex-wrap items-center gap-2">
                <div className="relative w-full sm:w-52 sm:flex-none">
                  <SearchIcon className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-blue-300/65" />
                  <input
                    type="search"
                    value={matchSearch}
                    onChange={(e) => setMatchSearch(e.target.value)}
                    placeholder="Search matches..."
                    className="w-full rounded-xl border border-blue-400/25 bg-[#05133a]/90 py-2 pl-8 pr-3 text-xs text-white placeholder:text-blue-200/50 focus:border-sky-400 focus:outline-none"
                  />
                </div>

                {activeTab === "schedule" && detail.matches.length > 0 && (
                  <button
                    type="button"
                    onClick={() => setOnlyAlabMatches((v) => !v)}
                    className={`inline-flex items-center gap-1.5 rounded-xl border px-3 py-2 text-xs font-bold transition ${
                      onlyAlabMatches
                        ? "border-amber-300/80 bg-gradient-to-r from-amber-500/35 to-yellow-500/25 text-amber-100 shadow-[0_0_16px_rgba(251,191,36,0.4)]"
                        : "border-amber-400/35 bg-amber-500/10 text-amber-200 hover:border-amber-300/70 hover:bg-amber-500/20"
                    }`}
                  >
                    <span>★</span>
                    <span>ALAB Only</span>
                    <span className="rounded-full bg-amber-400/25 px-1.5 py-0.2 text-[10px] font-extrabold text-amber-100">
                      {totalAlabMatchesInScope}
                    </span>
                  </button>
                )}

                <CustomSelect
                  ariaLabel="Filter match status"
                  size="sm"
                  value={matchStatusFilter}
                  onChange={setMatchStatusFilter}
                  menuMinWidth={155}
                  options={[
                    {
                      value: "all",
                      label: "Filter",
                      icon: <FilterIcon className="h-3.5 w-3.5" />,
                    },
                    {
                      value: "upcoming",
                      label: "Upcoming",
                      icon: <span className="h-2.5 w-2.5 rounded-full bg-emerald-400 shadow-[0_0_8px_#34d399]" />,
                    },
                    {
                      value: "live",
                      label: "Live",
                      icon: <span className="h-2.5 w-2.5 rounded-full bg-sky-400 shadow-[0_0_8px_#38bdf8]" />,
                    },
                    {
                      value: "finished",
                      label: "Finished",
                      icon: <span className="h-2.5 w-2.5 rounded-full bg-violet-400 shadow-[0_0_8px_#a78bfa]" />,
                    },
                  ]}
                />

                <button
                  type="button"
                  onClick={() => void loadDetail(detail.id)}
                  disabled={detailLoading}
                  className="inline-flex items-center gap-1.5 rounded-xl border border-blue-400/30 bg-[#05133a]/90 px-3.5 py-2 text-xs font-bold text-blue-100 transition hover:border-sky-400 hover:text-white disabled:opacity-50"
                >
                  <RefreshIcon className={`h-3.5 w-3.5 ${detailLoading ? "animate-spin" : ""}`} />
                  Refresh
                </button>
              </div>
            </div>
          )}

          {/* ==================== FULL-WIDTH BRACKET TAB ==================== */}
          {activeTab === "bracket" && (
            <TournamentBracket
              tournamentId={detail.id}
              tournamentTitle={detail.title}
              tournamentStartDate={detail.start_date || todayISO}
              categories={detailCategories.length > 0 ? detailCategories : [...ALL_CATEGORIES]}
              selectedCategory={selectedCat}
              matches={detail.matches}
              standingsByCategory={standingsByCategory}
              canEdit={canEdit || canCreate}
              onSelectCategory={(cat) => setSelectedCat(cat)}
              onBracketSaved={async (msg) => {
                setToast({ type: "success", message: msg });
                await loadDetail(detail.id);
                if (onDataChanged) onDataChanged();
              }}
            />
          )}

          {/* ==================== MAIN 2-COLUMN WORKSPACE ==================== */}
          {activeTab !== "bracket" && (
          <div className="grid grid-cols-1 gap-4 sm:gap-5 xl:grid-cols-12">
            {/* LEFT (8/12): Active Tab Content */}
            <div className="min-w-0 space-y-4 xl:col-span-8">
              {activeTab === "schedule" && (
                <div className="dash-card overflow-hidden rounded-2xl p-3 sm:p-5">
                  {/* Card Header + Status Legend */}
                  <div className="mb-4 flex flex-wrap items-center justify-between gap-2 border-b border-blue-400/15 pb-3.5">
                    <div className="flex items-center gap-2.5">
                      <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-sky-500/20 text-sky-300 ring-1 ring-sky-400/35">
                        <CalendarIcon className="h-4 w-4" />
                      </span>
                      <div>
                        <h3 className="text-base font-bold text-white">Tournament Schedule</h3>
                        <p className="text-xs text-blue-200/70">
                          {selectedCat === "all"
                            ? "Match schedule for all categories"
                            : `Match schedule for ${selectedCat}`}
                        </p>
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-2.5 text-[11px] font-semibold text-blue-100/85">
                      <span className="inline-flex items-center gap-1.5">
                        <span className="h-2 w-2 rounded-full bg-emerald-400" /> Upcoming
                      </span>
                      <span className="inline-flex items-center gap-1.5">
                        <span className="h-2 w-2 rounded-full bg-sky-400" /> Live
                      </span>
                      <span className="inline-flex items-center gap-1.5">
                        <span className="h-2 w-2 rounded-full bg-violet-400" /> Finished
                      </span>
                      {canCreate && (
                        <button
                          type="button"
                          onClick={() => setScanScheduleOpen(true)}
                          className="inline-flex items-center gap-1.5 rounded-xl border border-emerald-400/50 bg-emerald-500/20 px-3 py-1.5 text-xs font-bold text-emerald-100 shadow-[0_0_14px_rgba(16,185,129,0.25)] transition hover:bg-emerald-500/35 hover:text-white"
                        >
                          <CameraIcon className="h-3.5 w-3.5 text-emerald-300" />
                          Scan Schedule Photo
                        </button>
                      )}
                    </div>
                  </div>

                  {/* Category Accordion List */}
                  {categoryAccordionList.length === 0 ? (
                    <div className="rounded-xl border border-dashed border-blue-400/25 bg-[#040f30]/55 py-12 text-center">
                      <p className="text-sm font-bold text-white">No matches scheduled yet.</p>
                      <p className="mt-1 text-xs text-blue-200/70">
                        Click &ldquo;+ Add Match&rdquo; to schedule games for each category.
                      </p>
                      {canCreate && (
                        <div className="mt-4 flex flex-wrap items-center justify-center gap-2.5">
                          <button
                            type="button"
                            onClick={() => setScanScheduleOpen(true)}
                            className="inline-flex items-center gap-1.5 rounded-xl border border-emerald-400/50 bg-emerald-500/20 px-4 py-2 text-xs font-bold text-emerald-100 shadow-[0_0_16px_rgba(16,185,129,0.3)] transition hover:bg-emerald-500/35"
                          >
                            <CameraIcon className="h-4 w-4 text-emerald-300" />
                            Scan Schedule Photo
                          </button>
                          <button
                            type="button"
                            onClick={() => openAddMatchesModal()}
                            className="inline-flex items-center gap-1.5 rounded-xl bg-gradient-to-r from-blue-600 to-sky-400 px-4 py-2 text-xs font-bold text-white shadow-[0_0_16px_rgba(56,189,248,0.5)]"
                          >
                            <PlusIcon className="h-4 w-4" />
                            Add Match Manually
                          </button>
                        </div>
                      )}
                    </div>
                  ) : (
                    <div className="space-y-3">
                      {categoryAccordionList.map(([cat, matches]) => {
                        const isOpen =
                          selectedCat !== "all" || isSearchingMatches || expandedCats.has(cat);
                        const alabCountInCat = matches.filter((m) => {
                          const h = m.home_team || `ALAB FC ${m.age_category}`.trim();
                          return isAlabTeamName(h) || isAlabTeamName(m.opponent);
                        }).length;
                        return (
                          <div
                            key={cat}
                            className="overflow-hidden rounded-xl border border-blue-400/25 bg-[#040f30]/80"
                          >
                            {/* Category Accordion Header */}
                            <button
                              type="button"
                              onClick={() => toggleCategoryAccordion(cat)}
                              className="flex w-full min-w-0 items-center justify-between gap-2 bg-gradient-to-r from-[#081d59]/90 via-[#061748]/90 to-[#081d59]/90 px-3 py-2.5 text-left transition hover:brightness-110 sm:gap-3 sm:px-4 sm:py-3"
                            >
                              <div className="flex min-w-0 items-center gap-2 sm:gap-2.5">
                                <span
                                  className={`shrink-0 rounded-lg px-2 py-0.5 text-[11px] font-extrabold sm:px-2.5 sm:text-xs ${categoryBadgeStyle(cat)}`}
                                >
                                  {cat}
                                </span>
                                <span className="truncate text-xs font-bold text-white sm:hidden">
                                  {categoryShortLabel(cat)}
                                </span>
                                <span className="hidden truncate text-sm font-bold text-white sm:inline">
                                  {categoryFullLabel(cat)}
                                </span>
                              </div>

                              <div className="flex shrink-0 items-center gap-1.5 sm:gap-2">
                                {alabCountInCat > 0 && (
                                  <span className="rounded-lg border border-amber-400/50 bg-amber-500/20 px-1.5 py-0.5 text-[10px] font-extrabold text-amber-200 sm:px-2 sm:text-[11px]">
                                    ★ {alabCountInCat} ALAB
                                  </span>
                                )}
                                <span className="rounded-lg border border-sky-400/35 bg-blue-600/30 px-2 py-0.5 text-[10px] font-bold text-sky-200 sm:px-2.5 sm:text-[11px]">
                                  {matches.length} <span className="hidden sm:inline">{matches.length === 1 ? "Match" : "Matches"}</span>
                                  <span className="sm:hidden">{matches.length === 1 ? "Game" : "Games"}</span>
                                </span>
                                <ChevronDownIcon
                                  className={`h-4 w-4 text-blue-200 transition-transform ${
                                    isOpen ? "rotate-180" : ""
                                  }`}
                                />
                              </div>
                            </button>

                            {/* Match Rows */}
                            {isOpen && (
                              <div className="divide-y divide-blue-400/15">
                                {matches.length === 0 ? (
                                  <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-4 text-xs text-blue-200/70">
                                    <span>No matches scheduled for {cat} yet.</span>
                                    {canCreate && (
                                      <button
                                        type="button"
                                        onClick={() => openAddMatchesModal(cat)}
                                        className="inline-flex items-center gap-1 rounded-lg border border-sky-400/40 bg-sky-500/15 px-2.5 py-1 text-[11px] font-bold text-sky-200 hover:bg-sky-500/30"
                                      >
                                        <PlusIcon className="h-3 w-3" />
                                        Add {cat} Match
                                      </button>
                                    )}
                                  </div>
                                ) : (
                                  matches.map((match) => {
                                    const dt = getDateParts(match.match_date);
                                    const st = matchStatusPill(match.status);
                                    const hasScore =
                                      match.alab_score !== null && match.opponent_score !== null;
                                    const homeLabel =
                                      match.home_team || `ALAB FC ${match.age_category}`.trim();
                                    const homeIsAlab = isAlabTeamName(homeLabel);
                                    const oppIsAlab = isAlabTeamName(match.opponent);
                                    const isAlabMatch = homeIsAlab || oppIsAlab;

                                    const homeWon =
                                      hasScore && (match.alab_score ?? 0) > (match.opponent_score ?? 0);
                                    const oppWon =
                                      hasScore && (match.opponent_score ?? 0) > (match.alab_score ?? 0);

                                    return (
                                      <div
                                        key={match.id}
                                        className={`px-3 py-3 transition sm:px-4 sm:py-3.5 ${
                                          isAlabMatch
                                            ? "border-l-[3.5px] border-l-amber-400 bg-gradient-to-r from-amber-500/[0.15] via-sky-500/[0.08] to-blue-950/20 shadow-[inset_0_1px_0_rgba(251,191,36,0.2)] hover:from-amber-500/[0.2]"
                                            : "hover:bg-blue-600/10"
                                        }`}
                                      >
                                        {/* ==================== MOBILE PRO SCOREBOARD CARD (< sm) ==================== */}
                                        <div className="space-y-2.5 sm:hidden">
                                          {/* Top Meta Strip: Game / Time / Pitch + Status */}
                                          <div className="flex items-center justify-between gap-2 text-[10.5px]">
                                            <div className="flex min-w-0 flex-wrap items-center gap-1.5 text-blue-200/85">
                                              {isAlabMatch && (
                                                <span className="inline-flex items-center gap-0.5 rounded-full border border-amber-400/60 bg-amber-500/25 px-1.5 py-0.5 text-[9.5px] font-extrabold uppercase text-amber-200">
                                                  ★ ALAB
                                                </span>
                                              )}
                                              {match.game_label && (
                                                <span className="font-bold text-sky-300">
                                                  {match.game_label}
                                                </span>
                                              )}
                                              <span className="text-blue-300/45">•</span>
                                              <span className="font-semibold text-white">
                                                {formatMatchTime(match.match_time)}
                                              </span>
                                              {match.pitch && (
                                                <>
                                                  <span className="text-blue-300/45">•</span>
                                                  <span className="rounded bg-blue-500/20 px-1.5 py-0.2 font-semibold text-sky-200">
                                                    {match.pitch}
                                                  </span>
                                                </>
                                              )}
                                            </div>
                                            <span
                                              className={`shrink-0 rounded-full border px-2 py-0.5 text-[9.5px] font-bold ${st.className}`}
                                            >
                                              {st.label}
                                            </span>
                                          </div>

                                          {/* Clean 2-Row Scoreboard: Team + Aligned Score on Right */}
                                          <div className="space-y-1.5 rounded-xl border border-blue-400/15 bg-[#030b24]/70 px-3 py-2.5">
                                            <div className="flex items-center justify-between gap-2.5">
                                              <div className="flex min-w-0 flex-1 items-center gap-2">
                                                <TeamCrest name={homeLabel} size="sm" />
                                                <span
                                                  className={`truncate text-[13px] leading-tight ${
                                                    homeIsAlab
                                                      ? "font-extrabold text-amber-200"
                                                      : homeWon
                                                      ? "font-extrabold text-white"
                                                      : hasScore && oppWon
                                                      ? "font-semibold text-blue-200/75"
                                                      : "font-bold text-white"
                                                  }`}
                                                >
                                                  {homeLabel}
                                                </span>
                                              </div>
                                              {hasScore ? (
                                                <span
                                                  className={`flex h-6 min-w-[28px] shrink-0 items-center justify-center rounded-md px-1.5 font-mono text-xs font-extrabold ${
                                                    homeIsAlab
                                                      ? "bg-amber-400/25 text-amber-200 ring-1 ring-amber-400/45"
                                                      : homeWon
                                                      ? "bg-sky-500/25 text-white ring-1 ring-sky-400/40"
                                                      : "bg-blue-950/90 text-blue-200/80"
                                                  }`}
                                                >
                                                  {match.alab_score}
                                                </span>
                                              ) : (
                                                <span className="shrink-0 text-[10px] font-bold uppercase tracking-wider text-blue-300/45">
                                                  HOME
                                                </span>
                                              )}
                                            </div>

                                            <div className="h-px bg-blue-400/10" />

                                            <div className="flex items-center justify-between gap-2.5">
                                              <div className="flex min-w-0 flex-1 items-center gap-2">
                                                <TeamCrest name={match.opponent} size="sm" />
                                                <span
                                                  className={`truncate text-[13px] leading-tight ${
                                                    oppIsAlab
                                                      ? "font-extrabold text-amber-200"
                                                      : oppWon
                                                      ? "font-extrabold text-white"
                                                      : hasScore && homeWon
                                                      ? "font-semibold text-blue-200/75"
                                                      : "font-bold text-blue-100"
                                                  }`}
                                                >
                                                  {match.opponent}
                                                </span>
                                              </div>
                                              {hasScore ? (
                                                <span
                                                  className={`flex h-6 min-w-[28px] shrink-0 items-center justify-center rounded-md px-1.5 font-mono text-xs font-extrabold ${
                                                    oppIsAlab
                                                      ? "bg-amber-400/25 text-amber-200 ring-1 ring-amber-400/45"
                                                      : oppWon
                                                      ? "bg-sky-500/25 text-white ring-1 ring-sky-400/40"
                                                      : "bg-blue-950/90 text-blue-200/80"
                                                  }`}
                                                >
                                                  {match.opponent_score}
                                                </span>
                                              ) : (
                                                <span className="shrink-0 text-[10px] font-bold uppercase tracking-wider text-blue-300/45">
                                                  AWAY
                                                </span>
                                              )}
                                            </div>
                                          </div>

                                          {/* Bottom Footer: Date + Remarks on left, Edit/Delete on right */}
                                          <div className="flex items-center justify-between gap-2 text-[11px]">
                                            <div className="flex min-w-0 items-center gap-1.5 truncate text-blue-200/75">
                                              <CalendarIcon className="h-3 w-3 shrink-0 text-sky-400" />
                                              <span className="font-semibold text-blue-100">
                                                {dt.monthDay}
                                                {dt.weekday ? ` (${dt.weekday})` : ""}
                                              </span>
                                              {match.remarks && (
                                                <span className="truncate italic text-blue-200/65">
                                                  • {match.remarks}
                                                </span>
                                              )}
                                            </div>

                                            {canEdit && (
                                              <div className="flex shrink-0 items-center gap-1.5">
                                                <button
                                                  type="button"
                                                  onClick={() => openEditMatchModal(match)}
                                                  title="Edit match or enter score"
                                                  aria-label="Edit match"
                                                  className="flex h-7 w-7 items-center justify-center rounded-lg border border-blue-400/25 bg-[#06184a] text-blue-200 hover:border-sky-400 hover:text-white"
                                                >
                                                  <EditIcon className="h-3.5 w-3.5" />
                                                </button>
                                                <button
                                                  type="button"
                                                  disabled={busyId === `del-match-${match.id}`}
                                                  onClick={() => void handleDeleteMatch(match)}
                                                  title="Delete match"
                                                  aria-label="Delete match"
                                                  className="flex h-7 w-7 items-center justify-center rounded-lg border border-rose-400/30 bg-rose-500/10 text-rose-300 hover:bg-rose-500/25 hover:text-white disabled:opacity-50"
                                                >
                                                  <TrashIcon className="h-3.5 w-3.5" />
                                                </button>
                                              </div>
                                            )}
                                          </div>
                                        </div>

                                        {/* ==================== DESKTOP / TABLET HORIZONTAL ROW (>= sm) ==================== */}
                                        <div className="hidden space-y-2.5 sm:block">
                                          <div className="flex min-w-0 items-center justify-between gap-4">
                                            <div className="flex min-w-0 flex-1 items-center justify-end gap-2.5 text-right">
                                              <TeamCrest name={homeLabel} />
                                              <span
                                                title={homeLabel}
                                                className={`min-w-0 break-words [overflow-wrap:anywhere] text-sm leading-snug ${
                                                  homeIsAlab
                                                    ? "font-extrabold text-amber-200 drop-shadow-[0_0_8px_rgba(251,191,36,0.35)]"
                                                    : "font-bold text-white"
                                                }`}
                                              >
                                                {homeLabel}
                                              </span>
                                            </div>

                                            <div className="flex shrink-0 items-center justify-center">
                                              {hasScore ? (
                                                <span
                                                  className={`rounded-lg border px-3 py-0.5 font-mono text-xs font-extrabold text-white ${
                                                    isAlabMatch
                                                      ? "border-amber-300/70 bg-amber-500/30 shadow-[0_0_14px_rgba(251,191,36,0.4)]"
                                                      : "border-sky-400/50 bg-blue-700/70 shadow-[0_0_12px_rgba(56,189,248,0.45)]"
                                                  }`}
                                                >
                                                  {match.alab_score} - {match.opponent_score}
                                                </span>
                                              ) : (
                                                <span
                                                  className={`rounded-md border px-2.5 py-0.5 text-[11px] font-extrabold uppercase tracking-wider ${
                                                    isAlabMatch
                                                      ? "border-amber-400/55 bg-amber-500/20 text-amber-200"
                                                      : "border-blue-400/25 bg-blue-950/80 text-sky-200"
                                                  }`}
                                                >
                                                  VS
                                                </span>
                                              )}
                                            </div>

                                            <div className="flex min-w-0 flex-1 items-center justify-start gap-2.5 text-left">
                                              <TeamCrest name={match.opponent} />
                                              <span
                                                title={match.opponent}
                                                className={`min-w-0 break-words [overflow-wrap:anywhere] text-sm leading-snug ${
                                                  oppIsAlab
                                                    ? "font-extrabold text-amber-200 drop-shadow-[0_0_8px_rgba(251,191,36,0.35)]"
                                                    : "font-bold text-blue-100"
                                                }`}
                                              >
                                                {match.opponent}
                                              </span>
                                            </div>
                                          </div>

                                          <div
                                            className={`flex flex-wrap items-center justify-between gap-2 border-t pt-2 text-xs ${
                                              isAlabMatch ? "border-amber-400/20" : "border-blue-400/10"
                                            }`}
                                          >
                                            <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-blue-200/85">
                                              {isAlabMatch && (
                                                <span className="inline-flex items-center gap-1 rounded-full border border-amber-400/60 bg-amber-500/25 px-2 py-0.5 text-[10px] font-extrabold uppercase tracking-wide text-amber-200 shadow-[0_0_10px_rgba(251,191,36,0.3)]">
                                                  ★ ALAB Match
                                                </span>
                                              )}
                                              <span className="inline-flex items-center gap-1 font-bold text-white">
                                                <CalendarIcon className="h-3.5 w-3.5 text-sky-400" />
                                                {dt.monthDay}
                                                {dt.weekday ? ` (${dt.weekday})` : ""}
                                              </span>
                                              {match.game_label && (
                                                <span className="rounded bg-blue-900/70 px-1.5 py-0.5 text-[10px] font-bold text-blue-200">
                                                  {match.game_label}
                                                </span>
                                              )}
                                              <span className="inline-flex items-center gap-1 font-semibold text-blue-100/90">
                                                <ClockIcon className="h-3.5 w-3.5 text-sky-400" />
                                                {formatMatchTime(match.match_time)}
                                              </span>
                                              {match.pitch && (
                                                <span className="rounded bg-blue-500/20 px-1.5 py-0.5 text-[10px] font-semibold text-sky-200">
                                                  {match.pitch}
                                                </span>
                                              )}
                                              {match.remarks && (
                                                <span className="text-[11px] italic text-blue-200/70">
                                                  • {match.remarks}
                                                </span>
                                              )}
                                            </div>

                                            <div className="flex items-center gap-2">
                                              <span
                                                className={`inline-flex rounded-full border px-3 py-0.5 text-[11px] font-bold ${st.className}`}
                                              >
                                                {st.label}
                                              </span>

                                              {canEdit && (
                                                <div className="flex items-center gap-1">
                                                  <button
                                                    type="button"
                                                    onClick={() => openEditMatchModal(match)}
                                                    title="Edit match or enter score"
                                                    aria-label="Edit match"
                                                    className="flex h-7 w-7 items-center justify-center rounded-lg border border-blue-400/25 bg-[#06184a] text-blue-200 transition hover:border-sky-400 hover:text-white"
                                                  >
                                                    <EditIcon className="h-3.5 w-3.5" />
                                                  </button>
                                                  <button
                                                    type="button"
                                                    disabled={busyId === `del-match-${match.id}`}
                                                    onClick={() => void handleDeleteMatch(match)}
                                                    title="Delete match"
                                                    aria-label="Delete match"
                                                    className="flex h-7 w-7 items-center justify-center rounded-lg border border-rose-400/30 bg-rose-500/10 text-rose-300 transition hover:bg-rose-500/25 hover:text-white disabled:opacity-50"
                                                  >
                                                    <TrashIcon className="h-3.5 w-3.5" />
                                                  </button>
                                                </div>
                                              )}
                                            </div>
                                          </div>
                                        </div>
                                      </div>
                                    );
                                  })
                                )}
                                {matches.length > 0 && canCreate && (
                                  <div className="flex justify-end bg-[#040f30]/50 px-4 py-2.5">
                                    <button
                                      type="button"
                                      onClick={() => openAddMatchesModal(cat)}
                                      className="inline-flex items-center gap-1 rounded-lg border border-sky-400/35 bg-sky-500/15 px-2.5 py-1 text-[11px] font-bold text-sky-200 transition hover:bg-sky-500/30 hover:text-white"
                                    >
                                      <PlusIcon className="h-3 w-3" />
                                      Add / Scan {cat} Match
                                    </button>
                                  </div>
                                )}
                              </div>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              )}

              {activeTab === "categories" && (
                <div className="grid gap-3.5 sm:grid-cols-2">
                  {detailCategories.map((cat) => {
                    const catMatches = detail.matches.filter((m) => m.age_category === cat);
                    const catRoster = detail.rosters.filter((r) => r.age_category === cat);
                    const nextGame = catMatches[0];
                    return (
                      <div key={cat} className="dash-card flex flex-col justify-between gap-4 rounded-2xl p-4">
                        <div>
                          <div className="flex items-center justify-between gap-2">
                            <span
                              className={`rounded-lg px-2.5 py-1 text-xs font-extrabold ${categoryBadgeStyle(cat)}`}
                            >
                              {cat}
                            </span>
                            <span className="text-xs font-semibold text-blue-200/80">
                              {catMatches.length} Matches • {catRoster.length} Players
                            </span>
                          </div>
                          <h4 className="mt-2.5 text-base font-bold text-white">
                            {categoryFullLabel(cat)}
                          </h4>
                          <p className="mt-1 text-xs text-blue-200/75">
                            {nextGame
                              ? `Next: ${nextGame.game_label} vs ${nextGame.opponent} (${formatShortDate(nextGame.match_date)} • ${formatMatchTime(nextGame.match_time)})`
                              : "No games scheduled yet for this division."}
                          </p>
                        </div>

                        <div className="flex items-center gap-2 border-t border-blue-400/15 pt-3">
                          <button
                            type="button"
                            onClick={() => {
                              setSelectedCat(cat);
                              setExpandedCats(new Set([cat]));
                              setActiveTab("schedule");
                            }}
                            className="flex-1 rounded-xl border border-sky-400/35 bg-sky-500/15 py-2 text-xs font-bold text-sky-200 hover:bg-sky-500/30 hover:text-white"
                          >
                            View Schedule
                          </button>
                          {canCreate && (
                            <button
                              type="button"
                              onClick={() => openAddMatchesModal(cat)}
                              className="inline-flex items-center gap-1 rounded-xl bg-gradient-to-r from-blue-600 to-sky-500 px-3 py-2 text-xs font-bold text-white"
                            >
                              <PlusIcon className="h-3.5 w-3.5" />
                              Add Game
                            </button>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}

              {activeTab === "standings" && (
                <div className="space-y-4">
                  {standingsByCategory.length === 0 ? (
                    <div className="dash-card rounded-2xl p-8 text-center text-xs text-blue-200/75">
                      No categories configured yet.
                    </div>
                  ) : (
                    standingsByCategory.map((group) => (
                      <div key={group.category} className="dash-card overflow-hidden rounded-2xl">
                        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-blue-400/20 bg-[#051238]/75 px-4 py-3.5 sm:px-5">
                          <div className="flex items-center gap-2.5">
                            <span
                              className={`rounded-lg px-2.5 py-0.5 text-xs font-extrabold ${categoryBadgeStyle(group.category)}`}
                            >
                              {group.category}
                            </span>
                            <div>
                              <h3 className="text-sm font-bold text-white sm:text-base">
                                {categoryFullLabel(group.category)} — Tally / Standings
                              </h3>
                              <p className="text-[11px] text-blue-200/70">
                                {group.rows.length} {group.rows.length === 1 ? "team" : "teams"} •{" "}
                                {group.matchCount} {group.matchCount === 1 ? "match" : "matches"}
                              </p>
                            </div>
                          </div>

                          {canCreate && (
                            <button
                              type="button"
                              onClick={() => openAddMatchesModal(group.category)}
                              className="inline-flex items-center gap-1 rounded-lg border border-sky-400/40 bg-sky-500/15 px-2.5 py-1 text-[11px] font-bold text-sky-200 hover:bg-sky-500/30 hover:text-white"
                            >
                              <PlusIcon className="h-3 w-3" />
                              Add Match
                            </button>
                          )}
                        </div>

                        <div className="sidebar-scroll overflow-x-auto">
                          <table className="w-full min-w-[460px] text-left text-xs">
                            <thead>
                              <tr className="border-b border-blue-400/15 bg-[#040f30]/75 text-[11px] font-bold uppercase text-blue-200/75">
                                <th className="w-10 px-3 py-2.5 text-center">#</th>
                                <th className="px-3 py-2.5">Team</th>
                                <th className="px-2 py-2.5 text-center">P</th>
                                <th className="px-2 py-2.5 text-center">W</th>
                                <th className="px-2 py-2.5 text-center">D</th>
                                <th className="px-2 py-2.5 text-center">L</th>
                                <th className="px-2 py-2.5 text-center">GF</th>
                                <th className="px-2 py-2.5 text-center">GA</th>
                                <th className="px-2 py-2.5 text-center">GD</th>
                                <th className="px-3 py-2.5 text-center text-sky-300">PTS</th>
                              </tr>
                            </thead>
                            <tbody className="divide-y divide-blue-400/15">
                              {group.rows.map((row, idx) => {
                                const rank = idx + 1;
                                const isAlab = /\balab\b/i.test(row.team);
                                const rankClass =
                                  rank === 1 && row.played > 0
                                    ? "bg-amber-400/25 text-amber-300 ring-1 ring-amber-400/50"
                                    : rank === 2 && row.played > 0
                                    ? "bg-slate-300/20 text-slate-200 ring-1 ring-slate-300/40"
                                    : rank === 3 && row.played > 0
                                    ? "bg-orange-500/20 text-orange-300 ring-1 ring-orange-400/40"
                                    : "text-blue-200/75";
                                return (
                                  <tr
                                    key={row.team}
                                    className={`transition hover:bg-blue-600/15 ${
                                      isAlab
                                        ? "border-l-4 border-l-amber-400 bg-amber-500/[0.14]"
                                        : ""
                                    }`}
                                  >
                                    <td className="px-3 py-3 text-center">
                                      <span
                                        className={`inline-flex h-6 w-6 items-center justify-center rounded-full text-[11px] font-extrabold ${rankClass}`}
                                      >
                                        {rank}
                                      </span>
                                    </td>
                                    <td className="px-3 py-3">
                                      <div className="flex items-center gap-2.5">
                                        <TeamCrest name={row.team} size="sm" />
                                        <span
                                          className={`font-bold ${
                                            isAlab ? "font-extrabold text-amber-200" : "text-white"
                                          }`}
                                        >
                                          {row.team}
                                        </span>
                                      </div>
                                    </td>
                                    <td className="px-2 py-3 text-center text-blue-100">
                                      {row.played}
                                    </td>
                                    <td className="px-2 py-3 text-center font-bold text-emerald-300">
                                      {row.won}
                                    </td>
                                    <td className="px-2 py-3 text-center text-blue-200">
                                      {row.drawn}
                                    </td>
                                    <td className="px-2 py-3 text-center text-rose-300">
                                      {row.lost}
                                    </td>
                                    <td className="px-2 py-3 text-center text-blue-100">
                                      {row.gf}
                                    </td>
                                    <td className="px-2 py-3 text-center text-blue-100">
                                      {row.ga}
                                    </td>
                                    <td className="px-2 py-3 text-center font-semibold text-blue-100">
                                      {row.gd > 0 ? `+${row.gd}` : row.gd}
                                    </td>
                                    <td className="px-3 py-3 text-center font-extrabold text-sky-300">
                                      {row.pts}
                                    </td>
                                  </tr>
                                );
                              })}
                            </tbody>
                          </table>
                        </div>
                      </div>
                    ))
                  )}
                </div>
              )}

              {activeTab === "teams" && (
                <div className="dash-card overflow-hidden rounded-2xl">
                  <div className="flex flex-wrap items-center justify-between gap-3 border-b border-blue-400/20 px-5 py-4">
                    <div className="flex items-center gap-2.5">
                      <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-sky-500/20 text-sky-300 ring-1 ring-sky-400/35">
                        <UsersIcon className="h-4 w-4" />
                      </span>
                      <div>
                        <h3 className="text-base font-bold text-white">
                          Tournament Roster &amp; Parent Consent ({visibleRoster.length})
                        </h3>
                        <p className="text-xs text-blue-200/70">
                          Confirmed ALAB FC players and parent consent approvals.
                        </p>
                      </div>
                    </div>

                    {canManageRoster && (
                      <button
                        type="button"
                        onClick={() => void openAddRosterModal()}
                        className="inline-flex items-center gap-1.5 rounded-xl bg-gradient-to-r from-blue-600 to-sky-500 px-3.5 py-2 text-xs font-bold text-white shadow-[0_0_16px_rgba(56,189,248,0.45)]"
                      >
                        <PlusIcon className="h-3.5 w-3.5" />
                        Add Player(s)
                      </button>
                    )}
                  </div>

                  {visibleRoster.length === 0 ? (
                    <div className="px-4 py-12 text-center text-xs text-blue-200/70">
                      No players added to this tournament roster yet.
                    </div>
                  ) : (
                    <div className="divide-y divide-blue-400/15">
                      {visibleRoster.map((item) => {
                        const canThisConsent =
                          canApproveConsent && (!isParent || myChildIds.has(item.player_user_id));
                        return (
                          <div
                            key={item.id}
                            className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 transition hover:bg-blue-600/10 sm:px-5"
                          >
                            <div className="flex min-w-0 items-center gap-3">
                              <TeamCrest name="ALAB FC" size="sm" />
                              <div className="min-w-0">
                                <p className="truncate text-sm font-bold text-white">
                                  {item.full_name}
                                </p>
                                <p className="text-[11px] text-blue-200/75">
                                  {[
                                    item.age_category,
                                    item.position,
                                    item.jersey_number !== null ? `#${item.jersey_number}` : "",
                                    item.remarks,
                                  ]
                                    .filter(Boolean)
                                    .join(" • ")}
                                </p>
                              </div>
                            </div>

                            <div className="flex flex-wrap items-center gap-2">
                              {(() => {
                                const isDeclined =
                                  !item.parent_consent && /declined/i.test(item.remarks || "");
                                return (
                                  <>
                                    <span
                                      className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-[11px] font-bold ${
                                        item.parent_consent
                                          ? "border-emerald-400/40 bg-emerald-500/15 text-emerald-300"
                                          : isDeclined
                                          ? "border-rose-400/45 bg-rose-500/15 text-rose-300"
                                          : "border-amber-400/40 bg-amber-500/15 text-amber-300"
                                      }`}
                                    >
                                      {item.parent_consent
                                        ? "✓ Consent Approved"
                                        : isDeclined
                                        ? "✕ Declined"
                                        : "Pending Consent"}
                                    </span>

                                    {canThisConsent && (
                                      <>
                                        {!item.parent_consent && (
                                          <button
                                            type="button"
                                            disabled={busyId === `consent-${item.id}`}
                                            onClick={() =>
                                              void handleSetConsent(item.id, true, item.full_name)
                                            }
                                            className="inline-flex items-center gap-1 rounded-lg border border-emerald-400/45 bg-emerald-500/20 px-2.5 py-1 text-[11px] font-bold text-emerald-200 transition hover:bg-emerald-500/35 disabled:opacity-50"
                                          >
                                            <ShieldIcon className="h-3 w-3" />
                                            Confirm
                                          </button>
                                        )}
                                        {!isDeclined && (
                                          <button
                                            type="button"
                                            disabled={busyId === `consent-${item.id}`}
                                            onClick={() =>
                                              void handleSetConsent(item.id, false, item.full_name)
                                            }
                                            className="inline-flex items-center gap-1 rounded-lg border border-rose-400/40 bg-rose-500/15 px-2.5 py-1 text-[11px] font-bold text-rose-200 transition hover:bg-rose-500/30 disabled:opacity-50"
                                          >
                                            <CloseIcon className="h-3 w-3" />
                                            Decline
                                          </button>
                                        )}
                                      </>
                                    )}
                                  </>
                                );
                              })()}

                              {canManageRoster && (
                                <button
                                  type="button"
                                  disabled={busyId === `rem-roster-${item.id}`}
                                  onClick={() => void handleRemoveRoster(item.id, item.full_name)}
                                  title="Remove player"
                                  aria-label={`Remove ${item.full_name}`}
                                  className="flex h-7 w-7 items-center justify-center rounded-lg border border-rose-400/30 bg-rose-500/10 text-rose-300 hover:bg-rose-500/25"
                                >
                                  <TrashIcon className="h-3.5 w-3.5" />
                                </button>
                              )}
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              )}

              {activeTab === "results" && (
                <div className="dash-card overflow-hidden rounded-2xl p-5">
                  <div className="mb-4 flex items-center gap-2.5">
                    <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-sky-500/20 text-sky-300 ring-1 ring-sky-400/35">
                      <TrophyIcon className="h-4 w-4" />
                    </span>
                    <div>
                      <h3 className="text-base font-bold text-white">Match Results</h3>
                      <p className="text-xs text-blue-200/70">
                        Completed and live scored matches across divisions.
                      </p>
                    </div>
                  </div>

                  {completedResults.length === 0 ? (
                    <p className="py-10 text-center text-xs text-blue-200/70">
                      No scored results recorded yet. Use &ldquo;Edit&rdquo; on any match to enter final scores.
                    </p>
                  ) : (
                    <div className="space-y-2.5">
                      {completedResults.map((m) => {
                        const homeIsAlab = isAlabTeamName(m.home_team);
                        const oppIsAlab = isAlabTeamName(m.opponent);
                        const isAlabResult = homeIsAlab || oppIsAlab;
                        return (
                        <div
                          key={m.id}
                          className={`flex flex-wrap items-center justify-between gap-3 rounded-xl border px-4 py-3 ${
                            isAlabResult
                              ? "border-amber-400/50 border-l-4 border-l-amber-400 bg-gradient-to-r from-amber-500/[0.15] via-sky-500/[0.08] to-[#040f30]/85"
                              : "border-blue-400/20 bg-[#040f30]/80"
                          }`}
                        >
                          <div className="flex flex-wrap items-center gap-2">
                            {isAlabResult && (
                              <span className="rounded-full border border-amber-400/60 bg-amber-500/25 px-2 py-0.5 text-[10px] font-extrabold text-amber-200">
                                ★ ALAB
                              </span>
                            )}
                            <span
                              className={`rounded-md px-2 py-0.5 text-[10px] font-extrabold ${categoryBadgeStyle(m.age_category)}`}
                            >
                              {m.age_category}
                            </span>
                            <span className="text-xs text-blue-200/75">
                              {formatShortDate(m.match_date)} • {m.game_label}
                            </span>
                          </div>

                          <div className="flex min-w-0 flex-wrap items-center gap-2 sm:gap-3">
                            <span
                              className={`inline-flex min-w-0 items-center gap-1.5 text-xs sm:text-sm ${
                                homeIsAlab ? "font-extrabold text-amber-200" : "font-bold text-white"
                              }`}
                            >
                              <TeamCrest name={m.home_team} size="sm" />
                              <span className="break-words [overflow-wrap:anywhere]">{m.home_team}</span>
                            </span>
                            <span className="shrink-0 rounded-lg border border-sky-400/50 bg-blue-600/60 px-2.5 py-0.5 font-mono text-xs font-extrabold text-white sm:px-3 sm:text-sm">
                              {m.alab_score ?? 0} - {m.opponent_score ?? 0}
                            </span>
                            <span
                              className={`inline-flex min-w-0 items-center gap-1.5 text-xs sm:text-sm ${
                                oppIsAlab ? "font-extrabold text-amber-200" : "font-bold text-blue-100"
                              }`}
                            >
                              <TeamCrest name={m.opponent} size="sm" />
                              <span className="break-words [overflow-wrap:anywhere]">{m.opponent}</span>
                            </span>
                          </div>
                        </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              )}

              {activeTab === "settings" && (
                <div className="dash-card space-y-4 rounded-2xl p-5">
                  <div className="flex flex-wrap items-center justify-between gap-3 border-b border-blue-400/15 pb-4">
                    <div>
                      <h3 className="text-base font-bold text-white">Tournament Settings</h3>
                      <p className="text-xs text-blue-200/70">
                        Manage event details, categories, or delete {detail.title}.
                      </p>
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      {canEdit && (
                        <button
                          type="button"
                          onClick={() => openEditTournamentModal(detail)}
                          className="inline-flex items-center gap-1.5 rounded-xl bg-gradient-to-r from-blue-600 to-sky-500 px-4 py-2 text-xs font-bold text-white"
                        >
                          <EditIcon className="h-3.5 w-3.5" />
                          Edit Tournament Details
                        </button>
                      )}
                      {canDelete && (
                        <button
                          type="button"
                          disabled={busyId === `del-tour-${detail.id}`}
                          onClick={() => void handleDeleteTournament(detail)}
                          className="inline-flex items-center gap-1.5 rounded-xl border border-rose-400/40 bg-rose-500/15 px-4 py-2 text-xs font-bold text-rose-200 hover:bg-rose-500/30 disabled:opacity-50"
                        >
                          <TrashIcon className="h-3.5 w-3.5" />
                          Delete Tournament
                        </button>
                      )}
                    </div>
                  </div>

                  {tournaments.length > 0 && (
                    <div className="space-y-2">
                      <p className="text-xs font-bold uppercase tracking-wider text-blue-300/75">
                        All Club Tournaments ({tournaments.length})
                      </p>
                      <div className="space-y-2">
                        {tournaments.map((t) => (
                          <div
                            key={t.id}
                            className={`flex flex-wrap items-center justify-between gap-2 rounded-xl border px-3.5 py-2.5 text-xs ${
                              t.id === detail.id
                                ? "border-sky-400/55 bg-blue-600/20"
                                : "border-blue-400/20 bg-[#040f30]/75"
                            }`}
                          >
                            <div>
                              <p className="font-bold text-white">{t.title}</p>
                              <p className="text-[11px] text-blue-200/70">
                                {formatPeriodRange(t.start_date, t.end_date)} •{" "}
                                {parseVenueLocation(t.venue).name || "TBA"}
                              </p>
                            </div>
                            <div className="flex items-center gap-2">
                              <button
                                type="button"
                                onClick={() => {
                                  void handleSwitchTournament(t.id);
                                  setActiveTab("schedule");
                                }}
                                className="rounded-lg border border-sky-400/35 bg-sky-500/15 px-2.5 py-1 font-bold text-sky-200 hover:bg-sky-500/30"
                              >
                                {t.id === detail.id ? "Viewing" : "Open"}
                              </button>
                              {canDelete && (
                                <button
                                  type="button"
                                  onClick={() => void handleDeleteTournament(t)}
                                  className="rounded-lg border border-rose-400/35 bg-rose-500/10 p-1.5 text-rose-300 hover:bg-rose-500/25"
                                >
                                  <TrashIcon className="h-3.5 w-3.5" />
                                </button>
                              )}
                            </div>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}
                </div>
              )}
            </div>

            {/* RIGHT (4/12): Tournament Info + Quick Actions + Recent Updates (Matches Mockup!) */}
            <div className="min-w-0 space-y-4 xl:col-span-4">
              {/* Card 1: Tournament Info */}
              <div className="dash-card relative overflow-hidden rounded-2xl p-4 sm:p-5">
                <Image
                  src={alabBall}
                  alt=""
                  className="pointer-events-none absolute -bottom-6 -right-6 h-28 w-28 object-contain opacity-25"
                />
                <div className="relative flex items-center justify-between gap-2 border-b border-blue-400/15 pb-3">
                  <div className="flex items-center gap-2">
                    <span className="flex h-7 w-7 items-center justify-center rounded-lg bg-amber-500/20 text-amber-300 ring-1 ring-amber-400/35">
                      <TrophyIcon className="h-4 w-4" />
                    </span>
                    <h3 className="text-sm font-bold text-white">Tournament Info</h3>
                  </div>
                  <span className="rounded-full border border-emerald-400/45 bg-emerald-500/20 px-2.5 py-0.5 text-[10px] font-bold text-emerald-300">
                    {detail.status === "Upcoming" ? "Active" : detail.status}
                  </span>
                </div>

                <div className="relative mt-3.5">
                  <h4 className="text-lg font-extrabold text-white">{detail.title}</h4>
                  <p className="text-xs text-blue-200/75">
                    {detail.description || "Youth Football Tournament"}
                  </p>

                  <div className="mt-4 space-y-2.5 text-xs">
                    <div className="flex items-start gap-2.5">
                      <CalendarIcon className="mt-0.5 h-4 w-4 shrink-0 text-sky-400" />
                      <div>
                        <p className="text-[10px] font-semibold uppercase tracking-wider text-blue-300/70">
                          Duration
                        </p>
                        <p className="font-bold text-white">
                          {formatPeriodRange(detail.start_date, detail.end_date)}
                        </p>
                      </div>
                    </div>
                    <div className="flex items-start gap-2.5">
                      <MapPinIcon className="mt-0.5 h-4 w-4 shrink-0 text-sky-400" />
                      <div className="min-w-0 flex-1">
                        <p className="text-[10px] font-semibold uppercase tracking-wider text-blue-300/70">
                          Venue (Tap to Navigate)
                        </p>
                        <div className="mt-0.5">
                          <VenueLocationLink venue={detail.venue} variant="card" />
                        </div>
                      </div>
                    </div>
                    <div className="flex items-start gap-2.5">
                      <UsersIcon className="mt-0.5 h-4 w-4 shrink-0 text-sky-400" />
                      <div>
                        <p className="text-[10px] font-semibold uppercase tracking-wider text-blue-300/70">
                          Age Groups
                        </p>
                        <p className="font-bold text-white">
                          {detailCategories.join(", ") || "All Divisions"}
                        </p>
                      </div>
                    </div>
                    {detail.registration_fee > 0 && (
                      <div className="flex items-center justify-between rounded-xl border border-blue-400/15 bg-[#040f30]/70 px-3 py-2">
                        <span className="text-blue-200/75">Registration Fee</span>
                        <span className="font-extrabold text-emerald-300">
                          {formatPeso(detail.registration_fee)}
                        </span>
                      </div>
                    )}
                  </div>
                </div>
              </div>

              {/* Card 2: Quick Actions (2x2 Grid Matching Mockup!) */}
              <div className="dash-card rounded-2xl p-4 sm:p-5">
                <div className="mb-3.5 flex items-center gap-2">
                  <span className="text-amber-400">⚡</span>
                  <h3 className="text-sm font-bold text-white">Quick Actions</h3>
                </div>

                <div className="grid grid-cols-2 gap-2 sm:gap-2.5">
                  {canCreate && (
                    <button
                      type="button"
                      onClick={() => setScanScheduleOpen(true)}
                      className="col-span-2 inline-flex items-center justify-center gap-1.5 rounded-xl border border-emerald-400/50 bg-gradient-to-r from-emerald-600/85 to-teal-500/85 px-3 py-2.5 text-xs font-bold text-white shadow-[0_0_16px_rgba(16,185,129,0.35)] transition hover:from-emerald-500 hover:to-teal-400"
                    >
                      <CameraIcon className="h-4 w-4 shrink-0" />
                      Scan Schedule Photo (AI)
                    </button>
                  )}

                  {canCreate && (
                    <button
                      type="button"
                      onClick={() => openAddMatchesModal()}
                      className="inline-flex min-w-0 items-center justify-center gap-1.5 rounded-xl bg-gradient-to-r from-blue-600 to-sky-500 px-2.5 py-2.5 text-[11.5px] font-bold text-white shadow-[0_0_16px_rgba(56,189,248,0.45)] transition hover:from-blue-500 hover:to-sky-400 sm:px-3 sm:text-xs"
                    >
                      <PlusIcon className="h-3.5 w-3.5 shrink-0" />
                      <span className="truncate">Add Match</span>
                    </button>
                  )}

                  <button
                    type="button"
                    onClick={() => {
                      if (canManageRoster) void openAddRosterModal();
                      else setActiveTab("teams");
                    }}
                    className="inline-flex min-w-0 items-center justify-center gap-1.5 rounded-xl border border-sky-400/35 bg-blue-600/25 px-2.5 py-2.5 text-[11.5px] font-bold text-sky-100 transition hover:bg-blue-600/45 hover:text-white sm:px-3 sm:text-xs"
                  >
                    <UsersIcon className="h-3.5 w-3.5 shrink-0" />
                    <span className="truncate">Manage Teams</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => setActiveTab("standings")}
                    className="inline-flex min-w-0 items-center justify-center gap-1.5 rounded-xl border border-blue-400/25 bg-[#06184c]/90 px-2.5 py-2.5 text-[11.5px] font-bold text-blue-100 transition hover:border-sky-400 hover:text-white sm:px-3 sm:text-xs"
                  >
                    <BarChartIcon className="h-3.5 w-3.5 shrink-0 text-sky-300" />
                    <span className="truncate">Standings</span>
                  </button>

                  <button
                    type="button"
                    onClick={handleExportScheduleCsv}
                    disabled={detail.matches.length === 0}
                    className="inline-flex min-w-0 items-center justify-center gap-1.5 rounded-xl border border-blue-400/25 bg-[#06184c]/90 px-2.5 py-2.5 text-[11.5px] font-bold text-blue-100 transition hover:border-sky-400 hover:text-white disabled:opacity-45 sm:px-3 sm:text-xs"
                  >
                    <DownloadIcon className="h-3.5 w-3.5 shrink-0 text-sky-300" />
                    <span className="truncate">Export CSV</span>
                  </button>
                </div>
              </div>

              {/* Card 3: Recent Updates (Real Live Data) */}
              <div className="dash-card rounded-2xl p-5">
                <div className="mb-3.5 flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <span className="flex h-7 w-7 items-center justify-center rounded-lg bg-amber-500/20 text-amber-300 ring-1 ring-amber-400/35">
                      <BellIcon className="h-3.5 w-3.5" />
                    </span>
                    <h3 className="text-sm font-bold text-white">Recent Updates</h3>
                  </div>
                  <button
                    type="button"
                    onClick={() => setActiveTab("schedule")}
                    className="text-[11px] font-semibold text-sky-300 hover:text-white"
                  >
                    View All →
                  </button>
                </div>

                {recentUpdates.length === 0 ? (
                  <p className="text-xs text-blue-200/70">
                    Add match schedules or players to see live tournament updates here.
                  </p>
                ) : (
                  <div className="space-y-3">
                    {recentUpdates.map((upd) => (
                      <div key={upd.id} className="flex items-start gap-2.5 text-xs">
                        <span className="mt-1.5 h-2 w-2 shrink-0 rounded-full bg-sky-400 shadow-[0_0_8px_rgba(56,189,248,0.9)]" />
                        <div className="min-w-0 leading-snug">
                          <p className="text-[10px] font-medium text-blue-300/75">{upd.time}</p>
                          <p className="font-semibold text-white">{upd.text}</p>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          </div>
          )}
        </>
      )}

      {/* ==================== MODAL 1: CREATE / EDIT TOURNAMENT (CLEAN 3-STEP GUIDED WIZARD) ==================== */}
      {tourModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-2.5 sm:p-4">
          <div
            className="fixed inset-0 bg-slate-950/80 backdrop-blur-xs"
            onClick={() => !tSaving && setTourModalOpen(false)}
          />
          <div className="dash-card relative z-10 flex max-h-[92dvh] w-full max-w-2xl flex-col overflow-hidden rounded-2xl border border-sky-400/35 shadow-[0_24px_70px_-14px_rgba(37,99,235,0.55)]">
            {/* Sticky Header */}
            <div className="shrink-0 border-b border-blue-400/20 bg-gradient-to-r from-[#0a2368] via-[#07194e] to-[#05143f] px-4 py-3.5 sm:px-5 sm:py-4">
              <div className="flex items-center justify-between gap-3">
                <div className="flex min-w-0 items-center gap-3">
                  <TeamCrest name="ALAB FC" />
                  <div className="min-w-0">
                    <h3 className="truncate text-base font-extrabold text-white">
                      {editingTournamentId ? "Edit Tournament" : "Create New Tournament"}
                    </h3>
                    <p className="text-[11.5px] text-blue-200/75">
                      {editingTournamentId
                        ? "Update tournament details, venue pin, dates, and divisions."
                        : tourModalStep === 1
                        ? "Step 1 of 3 — Enter tournament info, dates, and divisions."
                        : tourModalStep === 2
                        ? "Step 2 of 3 — Select players in the official lineup (optional)."
                        : "Step 3 of 3 — Add opening games or finish right away (optional)."}
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  disabled={tSaving}
                  onClick={() => setTourModalOpen(false)}
                  aria-label="Close modal"
                  className="shrink-0 rounded-lg p-1.5 text-blue-200 hover:bg-white/10 hover:text-white disabled:opacity-50"
                >
                  <CloseIcon className="h-5 w-5" />
                </button>
              </div>

              {/* Clean 3-Step Clickable Progress Tabs (Create mode only) */}
              {!editingTournamentId && (
                <div className="mt-3.5 grid grid-cols-3 gap-1.5 rounded-xl border border-blue-400/20 bg-[#040e2d]/85 p-1">
                  {(
                    [
                      {
                        step: 1 as const,
                        title: "Details",
                        badge: tCategories.length > 0 ? `${tCategories.length} div` : "Required",
                      },
                      {
                        step: 2 as const,
                        title: "Lineup",
                        badge:
                          activeSelectedLineupIds.length > 0
                            ? `${activeSelectedLineupIds.length} picked`
                            : "Optional",
                      },
                      {
                        step: 3 as const,
                        title: "Matches",
                        badge:
                          tInitialMatches.length > 0
                            ? `${tInitialMatches.length} game${tInitialMatches.length === 1 ? "" : "s"}`
                            : "Optional",
                      },
                    ] as const
                  ).map((item) => {
                    const active = tourModalStep === item.step;
                    const completed =
                      (item.step === 1 &&
                        Boolean(tTitle.trim() && tVenue.trim() && tCategories.length > 0) &&
                        tourModalStep > 1) ||
                      (item.step === 2 && activeSelectedLineupIds.length > 0 && tourModalStep > 2);
                    return (
                      <button
                        key={item.step}
                        type="button"
                        onClick={() => {
                          if (item.step > 1 && (!tTitle.trim() || !tVenue.trim() || tCategories.length === 0)) {
                            setTModalError(
                              !tTitle.trim()
                                ? "Enter a tournament name first."
                                : !tVenue.trim()
                                ? "Enter a venue first."
                                : "Select at least one age division first."
                            );
                            setTourModalStep(1);
                            return;
                          }
                          setTModalError(null);
                          setTourModalStep(item.step);
                        }}
                        className={`flex items-center justify-center gap-1.5 rounded-lg px-2 py-2 text-left transition sm:justify-between sm:px-3 ${
                          active
                            ? "bg-gradient-to-r from-blue-600 to-sky-500 text-white shadow-[0_0_16px_rgba(56,189,248,0.45)]"
                            : "text-blue-200/80 hover:bg-white/5 hover:text-white"
                        }`}
                      >
                        <span className="flex min-w-0 items-center gap-1.5">
                          <span
                            className={`flex h-5 w-5 shrink-0 items-center justify-center rounded-full text-[10px] font-extrabold ${
                              active
                                ? "bg-white/25 text-white"
                                : completed
                                ? "bg-emerald-500/25 text-emerald-300"
                                : "bg-blue-900/80 text-blue-200"
                            }`}
                          >
                            {completed ? <CheckIcon className="h-3 w-3" /> : item.step}
                          </span>
                          <span className="truncate text-xs font-bold">{item.title}</span>
                        </span>
                        <span
                          className={`hidden shrink-0 rounded-full px-1.5 py-0.5 text-[9.5px] font-bold sm:inline-block ${
                            active
                              ? "bg-white/20 text-white"
                              : completed
                              ? "bg-emerald-500/20 text-emerald-200"
                              : "bg-blue-950/90 text-blue-300/75"
                          }`}
                        >
                          {item.badge}
                        </span>
                      </button>
                    );
                  })}
                </div>
              )}
            </div>

            {/* Form Wrapper: Scrollable Content + Always-Visible Sticky Footer */}
            <form
              method="post"
              onSubmit={handleSaveTournament}
              className="flex min-h-0 flex-1 flex-col overflow-hidden"
            >
              <div className="sidebar-scroll flex-1 space-y-4 overflow-y-auto p-4 sm:p-5">
                {tModalError && (
                  <div
                    role="alert"
                    className="rounded-xl border border-rose-400/45 bg-rose-500/15 px-3.5 py-2.5 text-xs font-semibold text-rose-200"
                  >
                    {tModalError}
                  </div>
                )}

                {/* ==================== STEP 1: EVENT DETAILS (Always visible in Edit mode) ==================== */}
                {(editingTournamentId || tourModalStep === 1) && (
                  <div className="space-y-4">
                    {/* Section Card A: Basic Info & Venue */}
                    <div className="space-y-3.5 rounded-2xl border border-blue-400/20 bg-[#040f30]/80 p-3.5 sm:p-4">
                      <p className="text-[11px] font-extrabold uppercase tracking-wider text-sky-300">
                        Event Details
                      </p>

                      <div>
                        <label className="mb-1.5 block text-xs font-semibold text-blue-100">
                          Tournament Name <span className="text-rose-400">*</span>
                        </label>
                        <input
                          type="text"
                          required
                          value={tTitle}
                          onChange={(e) => {
                            setTTitle(e.target.value);
                            if (tModalError) setTModalError(null);
                          }}
                          placeholder="e.g. Pasiklaban Youth Cup 2026"
                          className="w-full rounded-xl border border-blue-400/25 bg-[#06184a] px-3.5 py-2.5 text-sm font-semibold text-white placeholder:font-normal placeholder:text-blue-300/45 focus:border-sky-400 focus:outline-none"
                        />
                      </div>

                      <div>
                        <div className="mb-1.5 flex items-center justify-between gap-2">
                          <label className="text-xs font-semibold text-blue-100">
                            Venue / Location <span className="text-rose-400">*</span>
                          </label>
                          {tVenueCoords && (
                            <div className="flex items-center gap-1.5">
                              <span className="rounded-full border border-emerald-400/40 bg-emerald-500/15 px-2 py-0.5 text-[10px] font-bold text-emerald-300">
                                ✓ Map Pinned
                              </span>
                              <button
                                type="button"
                                onClick={() => setTVenueCoords(null)}
                                className="text-[10.5px] font-semibold text-blue-300/75 hover:text-rose-300"
                              >
                                Clear
                              </button>
                            </div>
                          )}
                        </div>
                        <div className="flex flex-col gap-2 sm:flex-row">
                          <input
                            type="text"
                            required
                            value={tVenue}
                            onChange={(e) => {
                              setTVenue(e.target.value);
                              if (tModalError) setTModalError(null);
                            }}
                            placeholder="e.g. The Outlets at LIMA, Lipa"
                            className="min-w-0 flex-1 rounded-xl border border-blue-400/25 bg-[#06184a] px-3.5 py-2.5 text-sm text-white placeholder:text-blue-300/45 focus:border-sky-400 focus:outline-none"
                          />
                          <button
                            type="button"
                            onClick={() => setVenueMapOpen(true)}
                            className="inline-flex shrink-0 items-center justify-center gap-1.5 rounded-xl border border-sky-400/50 bg-gradient-to-r from-blue-600/85 to-sky-500/85 px-3.5 py-2.5 text-xs font-bold text-white shadow-[0_0_14px_rgba(56,189,248,0.35)] transition hover:from-blue-500 hover:to-sky-400"
                          >
                            <MapPinIcon className="h-3.5 w-3.5" />
                            {tVenueCoords ? "Edit Pin" : "Pin on Map"}
                          </button>
                        </div>
                        <p className="mt-1 text-[10.5px] text-blue-200/65">
                          {tVenueCoords
                            ? `Pinned (${tVenueCoords.lat.toFixed(4)}, ${tVenueCoords.lng.toFixed(4)}) — parents can tap to open GPS navigation.`
                            : "Optional: Pin on Map so parents can 1-tap navigate straight to the field."}
                        </p>
                      </div>

                      <div>
                        <label className="mb-1.5 block text-xs font-semibold text-blue-100">
                          Tagline / Short Note{" "}
                          <span className="font-normal text-blue-300/65">(Optional)</span>
                        </label>
                        <input
                          type="text"
                          value={tDescription}
                          onChange={(e) => setTDescription(e.target.value)}
                          placeholder="Play Hard. Dream Big."
                          className="w-full rounded-xl border border-blue-400/25 bg-[#06184a] px-3.5 py-2 text-xs text-white placeholder:text-blue-300/45 focus:border-sky-400 focus:outline-none sm:text-sm"
                        />
                      </div>
                    </div>

                    {/* Section Card B: Dates, Status, Fee & Divisions */}
                    <div className="space-y-3.5 rounded-2xl border border-blue-400/20 bg-[#040f30]/80 p-3.5 sm:p-4">
                      <p className="text-[11px] font-extrabold uppercase tracking-wider text-sky-300">
                        Dates, Fee &amp; Divisions
                      </p>

                      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                        <div>
                          <label className="mb-1 flex items-center gap-1.5 text-xs font-semibold text-blue-100">
                            <CalendarIcon className="h-3.5 w-3.5 text-sky-400" />
                            Start Date
                          </label>
                          <CustomDatePicker
                            ariaLabel="Tournament start date"
                            size="sm"
                            value={tStartDate}
                            onChange={(nextStart) => {
                              setTStartDate(nextStart);
                              if (!tEndDate || tEndDate < nextStart) setTEndDate(nextStart);
                            }}
                            placeholder="Start date..."
                          />
                        </div>
                        <div>
                          <label className="mb-1 flex items-center gap-1.5 text-xs font-semibold text-blue-100">
                            <CalendarIcon className="h-3.5 w-3.5 text-sky-400" />
                            End Date
                          </label>
                          <CustomDatePicker
                            ariaLabel="Tournament end date"
                            size="sm"
                            value={tEndDate}
                            onChange={setTEndDate}
                            placeholder="End date..."
                          />
                        </div>
                        <div>
                          <label className="mb-1 block text-xs font-semibold text-blue-100">
                            Status
                          </label>
                          <CustomSelect
                            ariaLabel="Tournament status"
                            size="sm"
                            value={tStatus}
                            onChange={setTStatus}
                            className="w-full"
                            options={TOURNAMENT_STATUSES.map((st) => ({
                              value: st,
                              label: st,
                            }))}
                          />
                        </div>
                        <div>
                          <label className="mb-1 block text-xs font-semibold text-blue-100">
                            Registration Fee (₱)
                          </label>
                          <input
                            type="number"
                            min={0}
                            step="0.01"
                            value={tFee}
                            onChange={(e) => setTFee(e.target.value)}
                            placeholder="0 (Free)"
                            className="w-full rounded-xl border border-blue-400/25 bg-[#06184a] px-3 py-2 text-xs font-bold text-white focus:border-sky-400 focus:outline-none"
                          />
                        </div>
                      </div>

                      {/* Age Categories */}
                      <div className="border-t border-blue-400/15 pt-3">
                        <div className="mb-2 flex items-center justify-between gap-2">
                          <label className="text-xs font-semibold text-blue-100">
                            Age Divisions <span className="text-rose-400">*</span>{" "}
                            <span className="font-normal text-sky-300">
                              ({tCategories.length} selected)
                            </span>
                          </label>
                          <button
                            type="button"
                            onClick={() =>
                              setTCategories(
                                tCategories.length === ALL_CATEGORIES.length ? [] : [...ALL_CATEGORIES]
                              )
                            }
                            className="text-[11px] font-bold text-sky-300 hover:text-white"
                          >
                            {tCategories.length === ALL_CATEGORIES.length ? "Clear All" : "Select All"}
                          </button>
                        </div>
                        <div className="flex flex-wrap gap-2">
                          {ALL_CATEGORIES.map((cat) => {
                            const active = tCategories.includes(cat);
                            return (
                              <button
                                key={cat}
                                type="button"
                                onClick={() => toggleCategoryChip(cat)}
                                className={`rounded-xl border px-3 py-1.5 text-xs font-bold transition ${
                                  active
                                    ? "border-sky-300 bg-gradient-to-r from-blue-600 to-sky-500 text-white shadow-[0_0_12px_rgba(56,189,248,0.45)]"
                                    : "border-blue-400/25 bg-[#06184a] text-blue-200 hover:border-sky-400/50 hover:text-white"
                                }`}
                              >
                                {active ? `✓ ${cat}` : cat}
                              </button>
                            );
                          })}
                        </div>
                      </div>
                    </div>
                  </div>
                )}

                {/* ==================== STEP 2: OFFICIAL LINEUP & EMAIL ALERTS ==================== */}
                {!editingTournamentId && tourModalStep === 2 && (
                  <div className="space-y-3.5">
                    <div className="space-y-3 rounded-2xl border border-sky-400/25 bg-[#040f30]/85 p-3.5 sm:p-4">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div>
                          <div className="flex items-center gap-2">
                            <p className="text-sm font-extrabold text-white">Official Lineup</p>
                            <span className="rounded-full border border-sky-400/45 bg-sky-500/20 px-2 py-0.5 text-[10.5px] font-extrabold text-sky-200">
                              {activeSelectedLineupIds.length} selected
                            </span>
                          </div>
                          <p className="mt-0.5 text-[11px] text-blue-200/75">
                            Pick which players are joining. You can also skip this and add players later.
                          </p>
                        </div>
                        {visibleCreateLineupPlayers.length > 0 && (
                          <div className="flex items-center gap-2 text-[11px] font-bold">
                            <button
                              type="button"
                              onClick={() =>
                                setTLineupIds((prev) => {
                                  const next = new Set(prev);
                                  for (const p of visibleCreateLineupPlayers) next.add(p.player_user_id);
                                  return next;
                                })
                              }
                              className="rounded-lg border border-sky-400/35 bg-sky-500/15 px-2.5 py-1 text-sky-200 hover:bg-sky-500/30"
                            >
                              Select All ({visibleCreateLineupPlayers.length})
                            </button>
                            {activeSelectedLineupIds.length > 0 && (
                              <button
                                type="button"
                                onClick={() => setTLineupIds(new Set())}
                                className="rounded-lg border border-rose-400/30 bg-rose-500/10 px-2.5 py-1 text-rose-200 hover:bg-rose-500/25"
                              >
                                Clear
                              </button>
                            )}
                          </div>
                        )}
                      </div>

                      {/* Division Filter Chips */}
                      {tCategories.length > 0 && (
                        <div className="sidebar-scroll flex items-center gap-1.5 overflow-x-auto pb-0.5">
                          <button
                            type="button"
                            onClick={() => setTLineupCatTab("all")}
                            className={`shrink-0 rounded-full px-3 py-1 text-[11px] font-bold transition ${
                              tLineupCatTab === "all"
                                ? "bg-gradient-to-r from-blue-600 to-sky-500 text-white shadow"
                                : "border border-blue-400/25 bg-[#06184a] text-blue-200/80 hover:text-white"
                            }`}
                          >
                            All ({eligibleCreateLineupPlayers.length})
                          </button>
                          {tCategories.map((cat) => {
                            const cKey = cat.toLowerCase().replace(/[^a-z0-9]/g, "");
                            const count = eligibleCreateLineupPlayers.filter(
                              (p) => (p.age_category || "").toLowerCase().replace(/[^a-z0-9]/g, "") === cKey
                            ).length;
                            return (
                              <button
                                key={`lp-${cat}`}
                                type="button"
                                onClick={() => setTLineupCatTab(cat)}
                                className={`shrink-0 rounded-full px-3 py-1 text-[11px] font-bold transition ${
                                  tLineupCatTab === cat
                                    ? "bg-gradient-to-r from-blue-600 to-sky-500 text-white shadow"
                                    : "border border-blue-400/25 bg-[#06184a] text-blue-200/80 hover:text-white"
                                }`}
                              >
                                {cat} ({count})
                              </button>
                            );
                          })}
                        </div>
                      )}

                      {eligibleCreateLineupPlayers.length > 0 && (
                        <div className="relative">
                          <SearchIcon className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-blue-300/60" />
                          <input
                            type="search"
                            value={tLineupSearch}
                            onChange={(e) => setTLineupSearch(e.target.value)}
                            placeholder="Search player name, position, or jersey #..."
                            className="w-full rounded-xl border border-blue-400/25 bg-[#06184a] py-2 pl-9 pr-3 text-xs text-white placeholder:text-blue-300/45 focus:border-sky-400 focus:outline-none"
                          />
                        </div>
                      )}

                      {tLineupLoading ? (
                        <p className="py-8 text-center text-xs text-blue-200/70">
                          Loading club players...
                        </p>
                      ) : visibleCreateLineupPlayers.length === 0 ? (
                        <p className="rounded-xl border border-dashed border-blue-400/25 py-8 text-center text-xs text-blue-200/70">
                          No players found in {tLineupCatTab === "all" ? tCategories.join(", ") : tLineupCatTab}.
                        </p>
                      ) : (
                        <div className="sidebar-scroll grid max-h-[38dvh] gap-2 overflow-y-auto pr-1 sm:grid-cols-2">
                          {visibleCreateLineupPlayers.map((p) => {
                            const checked = tLineupIds.has(p.player_user_id);
                            return (
                              <button
                                key={`crt-lp-${p.player_user_id}`}
                                type="button"
                                onClick={() =>
                                  setTLineupIds((prev) => {
                                    const next = new Set(prev);
                                    if (next.has(p.player_user_id)) next.delete(p.player_user_id);
                                    else next.add(p.player_user_id);
                                    return next;
                                  })
                                }
                                className={`flex items-center gap-2.5 rounded-xl border px-3 py-2.5 text-left text-xs transition ${
                                  checked
                                    ? "border-sky-400/80 bg-sky-500/20 text-white shadow-[0_0_12px_rgba(56,189,248,0.2)]"
                                    : "border-blue-400/20 bg-[#06184a]/70 text-blue-100 hover:border-sky-400/45"
                                }`}
                              >
                                <span
                                  className={`flex h-4 w-4 shrink-0 items-center justify-center rounded border transition ${
                                    checked
                                      ? "border-sky-300 bg-sky-500 text-white shadow-[0_0_8px_rgba(56,189,248,0.6)]"
                                      : "border-blue-400/45 bg-[#040f30]"
                                  }`}
                                >
                                  {checked && <CheckIcon className="h-3 w-3" />}
                                </span>
                                <div className="min-w-0 flex-1 leading-tight">
                                  <div className="flex items-center gap-1.5">
                                    <span className="truncate font-bold text-white">{p.full_name}</span>
                                    {p.is_scholar && (
                                      <span className="shrink-0 rounded-full border border-amber-400/50 bg-amber-500/20 px-1.5 py-0.2 text-[9px] font-bold text-amber-200">
                                        ★
                                      </span>
                                    )}
                                  </div>
                                  <p className="mt-0.5 truncate text-[10.5px] text-blue-200/75">
                                    {p.age_category}
                                    {p.position ? ` • ${p.position}` : ""}
                                    {p.jersey_number !== null ? ` • #${p.jersey_number}` : ""}
                                  </p>
                                </div>
                              </button>
                            );
                          })}
                        </div>
                      )}
                    </div>

                    {/* Email Parents Toggle Card */}
                    <button
                      type="button"
                      onClick={() => setTNotifyParents((v) => !v)}
                      className={`flex w-full items-center justify-between gap-3 rounded-2xl border px-4 py-3 text-left transition ${
                        tNotifyParents
                          ? "border-emerald-400/45 bg-emerald-500/12"
                          : "border-blue-400/20 bg-[#040f30]/80"
                      }`}
                    >
                      <div className="min-w-0">
                        <p className="text-xs font-bold text-white">
                          Email parents of selected lineup ({activeSelectedLineupIds.length} player
                          {activeSelectedLineupIds.length === 1 ? "" : "s"})
                        </p>
                        <p className="mt-0.5 text-[11px] text-blue-200/75">
                          {activeSelectedLineupIds.length > 0
                            ? "Only parents of the players checked above will receive the tournament email."
                            : "Select players above to send automatic tournament invitations to their parents."}
                        </p>
                      </div>
                      <span
                        className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full transition ${
                          tNotifyParents ? "bg-emerald-500" : "bg-blue-950 ring-1 ring-blue-400/35"
                        }`}
                      >
                        <span
                          className={`inline-block h-4 w-4 transform rounded-full bg-white shadow transition ${
                            tNotifyParents ? "translate-x-6" : "translate-x-1"
                          }`}
                        />
                      </span>
                    </button>
                  </div>
                )}

                {/* ==================== STEP 3: OPTIONAL INITIAL MATCHES + QUICK SUMMARY ==================== */}
                {!editingTournamentId && tourModalStep === 3 && (
                  <div className="space-y-4">
                    {/* Quick Summary Strip */}
                    <div className="rounded-2xl border border-sky-400/30 bg-gradient-to-r from-blue-950/80 via-[#06184a]/90 to-[#040f30]/90 p-3.5">
                      <p className="text-[10.5px] font-extrabold uppercase tracking-wider text-sky-300">
                        Tournament Summary
                      </p>
                      <p className="mt-1 text-sm font-extrabold text-white">
                        {tTitle.trim() || "Untitled Tournament"}
                      </p>
                      <div className="mt-2 flex flex-wrap gap-1.5 text-[11px]">
                        <span className="rounded-full border border-blue-400/25 bg-[#040f30] px-2.5 py-0.5 font-semibold text-blue-100">
                          📍 {tVenue.trim() || "TBA"}
                        </span>
                        <span className="rounded-full border border-blue-400/25 bg-[#040f30] px-2.5 py-0.5 font-semibold text-blue-100">
                          📅 {formatPeriodRange(tStartDate, tEndDate)}
                        </span>
                        <span className="rounded-full border border-sky-400/35 bg-sky-500/15 px-2.5 py-0.5 font-bold text-sky-200">
                          {tCategories.join(", ")}
                        </span>
                        <span className="rounded-full border border-emerald-400/35 bg-emerald-500/15 px-2.5 py-0.5 font-bold text-emerald-200">
                          {activeSelectedLineupIds.length} Lineup Player{activeSelectedLineupIds.length === 1 ? "" : "s"}
                        </span>
                      </div>
                    </div>

                    {/* Optional Initial Matches */}
                    <div className="space-y-3 rounded-2xl border border-blue-400/20 bg-[#040f30]/80 p-3.5 sm:p-4">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div>
                          <p className="text-xs font-extrabold text-white">
                            Initial Match Schedules{" "}
                            <span className="font-normal text-blue-300/70">(Optional)</span>
                          </p>
                          <p className="mt-0.5 text-[11px] text-blue-200/75">
                            Skip this if you prefer using <strong>Scan Schedule Photo</strong> right after creating!
                          </p>
                        </div>
                        <button
                          type="button"
                          onClick={() =>
                            setTInitialMatches((prev) => [
                              ...prev,
                              makeBlankMatchRow(
                                tCategories[0] || "U-8",
                                tStartDate || todayISO,
                                prev.length
                              ),
                            ])
                          }
                          className="inline-flex items-center gap-1 rounded-xl border border-sky-400/45 bg-sky-500/15 px-3 py-1.5 text-xs font-bold text-sky-200 hover:bg-sky-500/30"
                        >
                          <PlusIcon className="h-3.5 w-3.5" />
                          Add Game
                        </button>
                      </div>

                      {tInitialMatches.length === 0 ? (
                        <div className="rounded-xl border border-dashed border-blue-400/25 bg-[#06184a]/40 px-4 py-6 text-center">
                          <p className="text-xs font-semibold text-blue-100">
                            No opening games added yet — that&apos;s totally fine!
                          </p>
                          <p className="mt-1 text-[11px] text-blue-200/70">
                            Click <strong>Create Tournament</strong> below, then use <strong>Take Photo / Upload Schedule</strong> to auto-fill all matches in seconds.
                          </p>
                        </div>
                      ) : (
                        <div className="space-y-2.5">
                          {tInitialMatches.map((row, idx) => (
                            <MatchRowEditor
                              key={row.key}
                              row={row}
                              categories={tCategories.length > 0 ? tCategories : [...ALL_CATEGORIES]}
                              onChange={(patch) =>
                                setTInitialMatches((prev) =>
                                  prev.map((r, i) => (i === idx ? { ...r, ...patch } : r))
                                )
                              }
                              onRemove={() =>
                                setTInitialMatches((prev) => prev.filter((_, i) => i !== idx))
                              }
                            />
                          ))}
                        </div>
                      )}
                    </div>
                  </div>
                )}
              </div>

              {/* Always-Visible Sticky Footer */}
              <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-t border-blue-400/20 bg-[#040f30]/95 px-4 py-3 sm:px-5">
                {editingTournamentId ? (
                  <>
                    <button
                      type="button"
                      disabled={tSaving}
                      onClick={() => setTourModalOpen(false)}
                      className="rounded-xl border border-blue-400/25 bg-blue-950/60 px-4 py-2 text-xs font-semibold text-blue-200 hover:bg-white/5"
                    >
                      Cancel
                    </button>
                    <button
                      type="submit"
                      disabled={tSaving}
                      className="inline-flex items-center gap-1.5 rounded-xl bg-gradient-to-r from-blue-600 to-sky-400 px-5 py-2 text-xs font-bold text-white shadow-[0_0_18px_rgba(56,189,248,0.55)] disabled:opacity-60"
                    >
                      <CheckIcon className="h-4 w-4" />
                      {tSaving ? "Saving..." : "Save Changes"}
                    </button>
                  </>
                ) : (
                  <>
                    <div>
                      {tourModalStep === 1 ? (
                        <button
                          type="button"
                          disabled={tSaving}
                          onClick={() => setTourModalOpen(false)}
                          className="rounded-xl border border-blue-400/25 bg-blue-950/60 px-3.5 py-2 text-xs font-semibold text-blue-200 hover:bg-white/5"
                        >
                          Cancel
                        </button>
                      ) : (
                        <button
                          type="button"
                          disabled={tSaving}
                          onClick={() =>
                            setTourModalStep((s) => (s === 3 ? 2 : 1))
                          }
                          className="rounded-xl border border-blue-400/30 bg-blue-950/70 px-3.5 py-2 text-xs font-bold text-blue-100 hover:border-sky-400 hover:text-white"
                        >
                          ← Back
                        </button>
                      )}
                    </div>

                    <div className="flex flex-wrap items-center gap-2">
                      {tourModalStep < 3 && (
                        <button
                          type="submit"
                          disabled={tSaving}
                          className="rounded-xl border border-emerald-400/45 bg-emerald-500/15 px-3.5 py-2 text-xs font-bold text-emerald-200 transition hover:bg-emerald-500/30 hover:text-white disabled:opacity-50"
                        >
                          {tSaving ? "Creating..." : "Create Now"}
                        </button>
                      )}

                      {tourModalStep < 3 ? (
                        <button
                          type="button"
                          onClick={() => {
                            if (tourModalStep === 1) {
                              if (!tTitle.trim()) {
                                setTModalError("Please enter a tournament title first.");
                                return;
                              }
                              if (!tVenue.trim()) {
                                setTModalError("Please enter a venue first.");
                                return;
                              }
                              if (tCategories.length === 0) {
                                setTModalError("Select at least one age division.");
                                return;
                              }
                            }
                            setTModalError(null);
                            setTourModalStep((s) => (s === 1 ? 2 : 3));
                          }}
                          className="inline-flex items-center gap-1.5 rounded-xl bg-gradient-to-r from-blue-600 to-sky-400 px-4 py-2 text-xs font-bold text-white shadow-[0_0_18px_rgba(56,189,248,0.5)] transition hover:from-blue-500 hover:to-sky-300"
                        >
                          {tourModalStep === 1 ? "Next: Lineup →" : "Next: Matches →"}
                        </button>
                      ) : (
                        <button
                          type="submit"
                          disabled={tSaving}
                          className="inline-flex items-center gap-1.5 rounded-xl bg-gradient-to-r from-blue-600 to-sky-400 px-5 py-2 text-xs font-bold text-white shadow-[0_0_18px_rgba(56,189,248,0.55)] transition hover:from-blue-500 hover:to-sky-300 disabled:opacity-60"
                        >
                          <CheckIcon className="h-4 w-4" />
                          {tSaving ? "Creating..." : "Create Tournament"}
                        </button>
                      )}
                    </div>
                  </>
                )}
              </div>
            </form>
          </div>
        </div>
      )}

      {/* ==================== MODAL 2: ADD MATCH(ES) ==================== */}
      {addMatchesOpen && detail && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4">
          <div
            className="fixed inset-0 bg-slate-950/75 backdrop-blur-xs"
            onClick={() => setAddMatchesOpen(false)}
          />
          <div className="dash-card relative z-10 flex max-h-[90dvh] w-full max-w-2xl flex-col overflow-hidden rounded-2xl border border-sky-400/35 shadow-2xl">
            <div className="flex shrink-0 items-center justify-between gap-2 border-b border-blue-400/20 bg-gradient-to-r from-[#0a2368] to-[#07184a] px-3.5 py-3 sm:px-5 sm:py-4">
              <div className="flex min-w-0 items-center gap-2.5 sm:gap-3">
                <TeamCrest name="ALAB FC" />
                <div className="min-w-0">
                  <h3 className="truncate text-sm font-bold text-white sm:text-base">
                    Add {addMatchDefaultCat} Match — {detail.title}
                  </h3>
                  <p className="text-[11px] text-blue-200/75 sm:text-xs">
                    Upload/take a photo of the schedule to auto-set, or fill in matches manually below.
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setAddMatchesOpen(false)}
                aria-label="Close modal"
                className="shrink-0 rounded-lg p-1.5 text-blue-200 hover:bg-white/10 hover:text-white"
              >
                <CloseIcon className="h-5 w-5" />
              </button>
            </div>

            <form
              method="post"
              onSubmit={handleSaveNewMatches}
              className="flex-1 space-y-3 overflow-y-auto p-3.5 sm:p-5"
            >
              {matchModalError && (
                <div
                  role="alert"
                  className="rounded-xl border border-rose-400/45 bg-rose-500/15 px-3.5 py-2.5 text-xs text-rose-200"
                >
                  {matchModalError}
                </div>
              )}

              {/* Inline Schedule Photo Auto-Scanner */}
              <InlineScheduleScanner
                key={`inline-scanner-${detail.id}-${addMatchDefaultCat}`}
                tournamentTitle={detail.title}
                defaultCategory={addMatchDefaultCat}
                defaultDate={detail.start_date || todayISO}
                availableCategories={
                  detailCategories.length > 0 ? detailCategories : [...ALL_CATEGORIES]
                }
                disabled={savingMatches}
                onMatchesExtracted={handleInlineScannedMatches}
              />

              <div className="flex items-center gap-2 pt-1">
                <div className="h-px flex-1 bg-blue-400/20" />
                <span className="text-[10px] font-bold uppercase tracking-wider text-blue-200/65">
                  Or Enter / Edit Matches Manually
                </span>
                <div className="h-px flex-1 bg-blue-400/20" />
              </div>

              {draftMatches.map((row, idx) => (
                <MatchRowEditor
                  key={row.key}
                  row={row}
                  categories={detailCategories.length > 0 ? detailCategories : [...ALL_CATEGORIES]}
                  onChange={(patch) =>
                    setDraftMatches((prev) =>
                      prev.map((r, i) => (i === idx ? { ...r, ...patch } : r))
                    )
                  }
                  onRemove={
                    draftMatches.length > 1
                      ? () => setDraftMatches((prev) => prev.filter((_, i) => i !== idx))
                      : undefined
                  }
                />
              ))}

              <button
                type="button"
                onClick={() =>
                  setDraftMatches((prev) => [
                    ...prev,
                    makeBlankMatchRow(
                      prev[prev.length - 1]?.age_category || detailCategories[0] || "U-8",
                      prev[prev.length - 1]?.match_date || detail.start_date || todayISO,
                      prev.length
                    ),
                  ])
                }
                className="inline-flex w-full items-center justify-center gap-1.5 rounded-xl border border-dashed border-sky-400/45 bg-sky-500/10 py-2 text-xs font-bold text-sky-200 hover:bg-sky-500/20"
              >
                <PlusIcon className="h-4 w-4" />
                Add Another Match Row
              </button>

              <div className="flex items-center justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setAddMatchesOpen(false)}
                  className="rounded-xl border border-blue-400/25 bg-blue-950/60 px-4 py-2 text-xs font-semibold text-blue-200"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={savingMatches}
                  className="inline-flex items-center gap-1.5 rounded-xl bg-gradient-to-r from-blue-600 to-sky-500 px-5 py-2 text-xs font-bold text-white shadow-[0_0_18px_rgba(56,189,248,0.55)] disabled:opacity-60"
                >
                  <CheckIcon className="h-4 w-4" />
                  {savingMatches
                    ? "Saving..."
                    : `Save ${draftMatches.length} Match${draftMatches.length > 1 ? "es" : ""}`}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* ==================== MODAL 3: EDIT MATCH / SCORE ==================== */}
      {editingMatch && detail && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4">
          <div
            className="fixed inset-0 bg-slate-950/75 backdrop-blur-xs"
            onClick={() => setEditingMatch(null)}
          />
          <div className="dash-card relative z-10 flex max-h-[90dvh] w-full max-w-lg flex-col overflow-hidden rounded-2xl border border-sky-400/35 shadow-2xl">
            <div className="flex shrink-0 items-center justify-between border-b border-blue-400/20 bg-gradient-to-r from-[#0a2368] to-[#07184a] px-5 py-4">
              <div>
                <h3 className="text-base font-bold text-white">Edit Match &amp; Score</h3>
                <p className="text-xs text-blue-200/75">Update schedule or record match score.</p>
              </div>
              <button
                type="button"
                onClick={() => setEditingMatch(null)}
                aria-label="Close modal"
                className="rounded-lg p-1.5 text-blue-200 hover:bg-white/10 hover:text-white"
              >
                <CloseIcon className="h-5 w-5" />
              </button>
            </div>

            <form
              method="post"
              onSubmit={handleSaveEditMatch}
              className="flex-1 space-y-3.5 overflow-y-auto p-5"
            >
              {editMatchError && (
                <div
                  role="alert"
                  className="rounded-xl border border-rose-400/45 bg-rose-500/15 px-3.5 py-2 text-xs text-rose-200"
                >
                  {editMatchError}
                </div>
              )}

              <div className="grid gap-3 sm:grid-cols-2">
                <div>
                  <label className="mb-1 block text-xs font-semibold text-blue-200">Category</label>
                  <CustomSelect
                    ariaLabel="Match category"
                    value={mCategory}
                    onChange={setMCategory}
                    className="w-full"
                    options={(detailCategories.length > 0
                      ? detailCategories
                      : [...ALL_CATEGORIES]
                    ).map((cat) => ({
                      value: cat,
                      label: cat,
                    }))}
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-semibold text-blue-200">Game Label</label>
                  <input
                    type="text"
                    required
                    value={mLabel}
                    onChange={(e) => setMLabel(e.target.value)}
                    className="w-full rounded-xl border border-blue-400/25 bg-[#040f30] px-3 py-2 text-sm text-white focus:border-sky-400 focus:outline-none"
                  />
                </div>
              </div>

              <div className="grid gap-3 sm:grid-cols-2">
                <div>
                  <label className="mb-1 block text-xs font-semibold text-blue-200">
                    Team A (Home)
                  </label>
                  <div className="flex items-center gap-2">
                    <TeamCrest name={mHomeTeam || "ALAB FC"} size="sm" />
                    <input
                      type="text"
                      required
                      value={mHomeTeam}
                      onChange={(e) => setMHomeTeam(e.target.value)}
                      placeholder={`ALAB FC ${mCategory}`}
                      className="min-w-0 flex-1 rounded-xl border border-blue-400/25 bg-[#040f30] px-3 py-2 text-sm text-white placeholder:text-blue-300/45 focus:border-sky-400 focus:outline-none"
                    />
                  </div>
                </div>
                <div>
                  <label className="mb-1 block text-xs font-semibold text-blue-200">
                    Team B (Away)
                  </label>
                  <div className="flex items-center gap-2">
                    <TeamCrest name={mOpponent || "Team"} size="sm" />
                    <input
                      type="text"
                      required
                      value={mOpponent}
                      onChange={(e) => setMOpponent(e.target.value)}
                      placeholder="e.g. Kaya FC Youth"
                      className="min-w-0 flex-1 rounded-xl border border-blue-400/25 bg-[#040f30] px-3 py-2 text-sm text-white placeholder:text-blue-300/45 focus:border-sky-400 focus:outline-none"
                    />
                  </div>
                </div>
              </div>

              <div>
                <label className="mb-1 block text-xs font-semibold text-blue-200">Pitch</label>
                <input
                  type="text"
                  value={mPitch}
                  onChange={(e) => setMPitch(e.target.value)}
                  className="w-full rounded-xl border border-blue-400/25 bg-[#040f30] px-3 py-2 text-sm text-white focus:border-sky-400 focus:outline-none"
                />
              </div>

              <div className="grid gap-3 sm:grid-cols-2">
                <div>
                  <label className="mb-1 flex items-center gap-1.5 text-xs font-semibold text-blue-200">
                    <CalendarIcon className="h-3.5 w-3.5 text-sky-400" />
                    Date
                  </label>
                  <CustomDatePicker
                    ariaLabel="Match date"
                    size="md"
                    value={mDate}
                    onChange={setMDate}
                    placeholder="Pick match date..."
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-semibold text-blue-200">Time</label>
                  <input
                    type="time"
                    value={mTime}
                    onChange={(e) => setMTime(e.target.value)}
                    className="w-full rounded-xl border border-blue-400/25 bg-[#040f30] px-3 py-2 text-sm text-white focus:border-sky-400 focus:outline-none [color-scheme:dark]"
                  />
                </div>
              </div>

              <div className="grid gap-3 rounded-xl border border-sky-400/25 bg-[#030b24]/80 p-3.5 sm:grid-cols-3">
                <div>
                  <label className="mb-1 block truncate text-xs font-bold text-sky-300">
                    {mHomeTeam.trim() || "Team A"} Score
                  </label>
                  <input
                    type="number"
                    min={0}
                    value={mAlabScore}
                    onChange={(e) => setMAlabScore(e.target.value)}
                    placeholder="—"
                    className="w-full rounded-xl border border-blue-400/25 bg-[#040f30] px-3 py-2 text-center text-base font-extrabold text-white focus:border-sky-400 focus:outline-none"
                  />
                </div>
                <div>
                  <label className="mb-1 block truncate text-xs font-bold text-blue-200">
                    {mOpponent.trim() || "Team B"} Score
                  </label>
                  <input
                    type="number"
                    min={0}
                    value={mOppScore}
                    onChange={(e) => setMOppScore(e.target.value)}
                    placeholder="—"
                    className="w-full rounded-xl border border-blue-400/25 bg-[#040f30] px-3 py-2 text-center text-base font-extrabold text-white focus:border-sky-400 focus:outline-none"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-semibold text-blue-200">Status</label>
                  <CustomSelect
                    ariaLabel="Match status"
                    size="sm"
                    value={mStatus}
                    onChange={setMStatus}
                    className="w-full py-2.5"
                    options={MATCH_STATUSES.map((st) => ({
                      value: st,
                      label: st,
                    }))}
                  />
                </div>
              </div>

              <div>
                <label className="mb-1 block text-xs font-semibold text-blue-200">Remarks</label>
                <input
                  type="text"
                  value={mRemarks}
                  onChange={(e) => setMRemarks(e.target.value)}
                  className="w-full rounded-xl border border-blue-400/25 bg-[#040f30] px-3.5 py-2 text-sm text-white focus:border-sky-400 focus:outline-none"
                />
              </div>

              <div className="flex items-center justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setEditingMatch(null)}
                  className="rounded-xl border border-blue-400/25 bg-blue-950/60 px-4 py-2 text-xs font-semibold text-blue-200"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={savingEditMatch}
                  className="inline-flex items-center gap-1.5 rounded-xl bg-gradient-to-r from-blue-600 to-sky-500 px-5 py-2 text-xs font-bold text-white shadow-[0_0_18px_rgba(56,189,248,0.55)] disabled:opacity-60"
                >
                  <CheckIcon className="h-4 w-4" />
                  {savingEditMatch ? "Saving..." : "Save Match"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* ==================== MODAL 4: ADD PLAYERS TO ROSTER ==================== */}
      {addRosterOpen && detail && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4">
          <div
            className="fixed inset-0 bg-slate-950/75 backdrop-blur-xs"
            onClick={() => setAddRosterOpen(false)}
          />
          <div className="dash-card relative z-10 flex max-h-[90dvh] w-full max-w-lg flex-col overflow-hidden rounded-2xl border border-sky-400/35 shadow-2xl">
            <div className="flex shrink-0 items-center justify-between border-b border-blue-400/20 bg-gradient-to-r from-[#0a2368] to-[#07184a] px-5 py-4">
              <div>
                <h3 className="text-base font-bold text-white">Manage Tournament Roster</h3>
                <p className="text-xs text-blue-200/75">{detail.title}</p>
              </div>
              <button
                type="button"
                onClick={() => setAddRosterOpen(false)}
                aria-label="Close modal"
                className="rounded-lg p-1.5 text-blue-200 hover:bg-white/10 hover:text-white"
              >
                <CloseIcon className="h-5 w-5" />
              </button>
            </div>

            <form
              method="post"
              onSubmit={handleSaveAddRoster}
              className="flex-1 space-y-3.5 overflow-y-auto p-5"
            >
              {rosterModalError && (
                <div
                  role="alert"
                  className="rounded-xl border border-rose-400/45 bg-rose-500/15 px-3.5 py-2 text-xs text-rose-200"
                >
                  {rosterModalError}
                </div>
              )}

              <div className="grid gap-2 sm:grid-cols-2">
                <input
                  type="search"
                  value={rosterPickSearch}
                  onChange={(e) => setRosterPickSearch(e.target.value)}
                  placeholder="Search player name..."
                  className="w-full rounded-xl border border-blue-400/25 bg-[#040f30] px-3 py-2 text-xs text-white placeholder:text-blue-300/45 focus:border-sky-400 focus:outline-none"
                />
                <CustomSelect
                  ariaLabel="Filter division"
                  size="sm"
                  value={rosterPickCat}
                  onChange={setRosterPickCat}
                  leadingIcon={<FilterIcon className="h-3.5 w-3.5" />}
                  className="w-full"
                  options={[
                    { value: "all", label: "All Divisions" },
                    ...ALL_CATEGORIES.map((cat) => ({ value: cat, label: cat })),
                  ]}
                />
              </div>

              <div className="max-h-56 space-y-1 overflow-y-auto rounded-xl border border-blue-400/20 bg-[#030b24]/90 p-2">
                {modalFilteredClubPlayers.length === 0 ? (
                  <p className="py-6 text-center text-xs text-blue-200/70">No players found.</p>
                ) : (
                  modalFilteredClubPlayers.map((p) => {
                    const alreadyIn = existingRosterPlayerIds.has(p.player_user_id);
                    const checked = rosterPickIds.has(p.player_user_id);
                    const name =
                      p.full_name || `${p.first_name} ${p.last_name}`.trim() || `Player #${p.player_user_id}`;
                    return (
                      <label
                        key={p.player_user_id}
                        className={`flex items-center justify-between rounded-lg px-2.5 py-2 text-xs transition ${
                          alreadyIn
                            ? "cursor-not-allowed opacity-50"
                            : checked
                            ? "cursor-pointer bg-blue-600/30 text-white"
                            : "cursor-pointer text-blue-100/85 hover:bg-white/5"
                        }`}
                      >
                        <div className="flex min-w-0 items-center gap-2.5">
                          <input
                            type="checkbox"
                            disabled={alreadyIn}
                            checked={alreadyIn || checked}
                            onChange={() => {
                              if (alreadyIn) return;
                              setRosterPickIds((prev) => {
                                const next = new Set(prev);
                                if (next.has(p.player_user_id)) next.delete(p.player_user_id);
                                else next.add(p.player_user_id);
                                return next;
                              });
                            }}
                            className="h-4 w-4 shrink-0 rounded accent-blue-500"
                          />
                          <span className="truncate font-semibold text-white">{name}</span>
                          {p.age_category && (
                            <span className="shrink-0 rounded bg-blue-500/20 px-1.5 py-0.5 text-[10px] font-semibold text-sky-200">
                              {p.age_category}
                            </span>
                          )}
                        </div>
                        <span className="ml-2 shrink-0 text-[10px] text-blue-300/70">
                          {alreadyIn ? "In Roster" : p.position || ""}
                        </span>
                      </label>
                    );
                  })
                )}
              </div>

              <div>
                <label className="mb-1 block text-xs font-semibold text-blue-200">Remarks</label>
                <input
                  type="text"
                  value={rosterPickRemarks}
                  onChange={(e) => setRosterPickRemarks(e.target.value)}
                  className="w-full rounded-xl border border-blue-400/25 bg-[#040f30] px-3.5 py-2 text-xs text-white focus:border-sky-400 focus:outline-none"
                />
              </div>

              <div className="flex items-center justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setAddRosterOpen(false)}
                  className="rounded-xl border border-blue-400/25 bg-blue-950/60 px-4 py-2 text-xs font-semibold text-blue-200"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={savingRoster}
                  className="inline-flex items-center gap-1.5 rounded-xl bg-gradient-to-r from-blue-600 to-sky-500 px-5 py-2 text-xs font-bold text-white shadow-[0_0_18px_rgba(56,189,248,0.55)] disabled:opacity-60"
                >
                  <CheckIcon className="h-4 w-4" />
                  {savingRoster
                    ? "Adding..."
                    : `Add ${rosterPickIds.size || ""} Player${rosterPickIds.size === 1 ? "" : "s"}`}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* ==================== INTERACTIVE MAP VENUE PICKER MODAL ==================== */}
      <VenueMapPickerModal
        open={venueMapOpen}
        initialValue={formatVenueLocation(
          tVenue,
          tVenueCoords?.lat ?? null,
          tVenueCoords?.lng ?? null
        )}
        title="Pin Tournament Venue Location"
        onClose={() => setVenueMapOpen(false)}
        onConfirm={(res) => {
          setTVenue(res.name);
          setTVenueCoords({ lat: res.lat, lng: res.lng });
        }}
      />

      {/* ==================== AI SCHEDULE PHOTO SCANNER MODAL ==================== */}
      {detail && (
        <ScanScheduleModal
          open={scanScheduleOpen}
          tournamentId={detail.id}
          tournamentTitle={detail.title}
          tournamentStartDate={detail.start_date || todayISO}
          availableCategories={
            detailCategories.length > 0 ? detailCategories : [...ALL_CATEGORIES]
          }
          initialCategory={selectedCat !== "all" ? selectedCat : undefined}
          onClose={() => setScanScheduleOpen(false)}
          onSaved={(savedCount, savedCats) => {
            setToast({
              type: "success",
              message: `Scanned & added ${savedCount} match${savedCount === 1 ? "" : "es"} to ${detail.title}!`,
            });
            setActiveTab("schedule");
            void loadDetail(detail.id);
            setExpandedCats((prev) => {
              const next = new Set(prev);
              for (const c of savedCats) next.add(c);
              return next;
            });
            if (onDataChanged) onDataChanged();
          }}
        />
      )}

      {/* ==================== DELETE CONFIRMATION MODAL ==================== */}
      <ConfirmModal
        open={confirmAction !== null}
        title={confirmAction?.title ?? "Confirm Delete"}
        message={confirmAction?.message ?? ""}
        confirmLabel={confirmAction?.confirmLabel ?? "Delete"}
        busy={confirmBusy}
        onCancel={() => {
          if (!confirmBusy) setConfirmAction(null);
        }}
        onConfirm={() => {
          if (!confirmAction || confirmBusy) return;
          setConfirmBusy(true);
          void confirmAction.onConfirm().finally(() => {
            setConfirmBusy(false);
            setConfirmAction(null);
          });
        }}
      />
    </div>
  );
}

function MatchRowEditor({
  row,
  categories,
  onChange,
  onRemove,
}: {
  row: DraftMatchRow;
  categories: string[];
  onChange: (patch: Partial<DraftMatchRow>) => void;
  onRemove?: () => void;
}) {
  return (
    <div className="space-y-3 rounded-xl border border-blue-400/25 bg-[#051238]/90 p-3.5">
      {/* Interactive Matchup Row: Editable Team A (defaults to ALAB FC w/ auto logo) VS Editable Team B */}
      <div className="flex flex-col gap-2 border-b border-blue-400/15 pb-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex flex-1 flex-col gap-2 sm:flex-row sm:items-center">
          <div className="flex min-w-0 flex-1 items-center gap-2">
            <TeamCrest name={row.home_team.trim() || "ALAB FC"} size="sm" />
            <input
              type="text"
              required
              value={row.home_team}
              onChange={(e) => onChange({ home_team: e.target.value })}
              placeholder={`ALAB FC ${row.age_category}`}
              className="min-w-0 flex-1 rounded-lg border border-sky-400/40 bg-[#040f30] px-2.5 py-1.5 text-xs font-bold text-white placeholder:font-normal placeholder:text-blue-200/50 focus:border-sky-300 focus:outline-none"
            />
          </div>

          <span className="shrink-0 self-center rounded-md bg-blue-950/90 px-2 py-0.5 text-[10px] font-extrabold uppercase tracking-wider text-sky-300">
            VS
          </span>

          <div className="flex min-w-0 flex-1 items-center gap-2">
            <TeamCrest name={row.opponent.trim() || "FC"} size="sm" />
            <input
              type="text"
              required
              value={row.opponent}
              onChange={(e) => onChange({ opponent: e.target.value })}
              placeholder="Team B (e.g. Kaya FC Youth)"
              className="min-w-0 flex-1 rounded-lg border border-sky-400/40 bg-[#040f30] px-2.5 py-1.5 text-xs font-bold text-white placeholder:font-normal placeholder:text-blue-200/50 focus:border-sky-300 focus:outline-none"
            />
          </div>
        </div>

        <div className="flex shrink-0 items-center justify-end gap-1.5">
          {!/\balab\b/i.test(row.home_team) && (
            <button
              type="button"
              onClick={() => onChange({ home_team: `ALAB FC ${row.age_category}` })}
              className="rounded-lg border border-sky-400/35 bg-sky-500/15 px-2 py-1 text-[10px] font-bold text-sky-200 hover:bg-sky-500/30"
            >
              Set ALAB
            </button>
          )}
          {onRemove && (
            <button
              type="button"
              onClick={onRemove}
              aria-label="Remove game row"
              className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg border border-rose-400/30 bg-rose-500/15 text-rose-300 hover:bg-rose-500/30"
            >
              <CloseIcon className="h-3.5 w-3.5" />
            </button>
          )}
        </div>
      </div>

      {/* Clean Labeled Match Details */}
      <div className="grid gap-2 sm:grid-cols-3">
        <div>
          <label className="mb-1 block text-[10px] font-semibold uppercase tracking-wider text-blue-300/75">
            Category
          </label>
          <CustomSelect
            ariaLabel="Match category"
            size="xs"
            value={row.age_category}
            onChange={(nextCat) => {
              const isDefaultAlab = /^alab\s+fc(\s+u-?\d+|\s+senior)?$/i.test(row.home_team.trim());
              onChange({
                age_category: nextCat,
                ...(isDefaultAlab ? { home_team: `ALAB FC ${nextCat}` } : {}),
              });
            }}
            className="w-full"
            options={categories.map((cat) => ({
              value: cat,
              label: cat,
            }))}
          />
        </div>

        <div>
          <label className="mb-1 block text-[10px] font-semibold uppercase tracking-wider text-blue-300/75">
            Game / Round
          </label>
          <input
            type="text"
            value={row.game_label}
            onChange={(e) => onChange({ game_label: e.target.value })}
            placeholder="Game 1 / Semi-Finals"
            className="w-full rounded-lg border border-blue-400/25 bg-[#040f30] px-2.5 py-1.5 text-xs text-white placeholder:text-blue-300/45 focus:border-sky-400 focus:outline-none"
          />
        </div>

        <div>
          <label className="mb-1 block text-[10px] font-semibold uppercase tracking-wider text-blue-300/75">
            Pitch / Field
          </label>
          <input
            type="text"
            value={row.pitch}
            onChange={(e) => onChange({ pitch: e.target.value })}
            placeholder="Pitch A"
            className="w-full rounded-lg border border-blue-400/25 bg-[#040f30] px-2.5 py-1.5 text-xs text-white placeholder:text-blue-300/45 focus:border-sky-400 focus:outline-none"
          />
        </div>
      </div>

      <div className="grid gap-2 sm:grid-cols-3">
        <div>
          <label className="mb-1 block text-[10px] font-semibold uppercase tracking-wider text-blue-300/75">
            Match Date
          </label>
          <CustomDatePicker
            ariaLabel="Match date"
            size="xs"
            value={row.match_date}
            onChange={(val) => onChange({ match_date: val })}
            placeholder="Pick date..."
          />
        </div>

        <div>
          <label className="mb-1 block text-[10px] font-semibold uppercase tracking-wider text-blue-300/75">
            Kickoff Time
          </label>
          <input
            type="time"
            aria-label="Match time"
            value={row.match_time}
            onChange={(e) => onChange({ match_time: e.target.value })}
            className="w-full rounded-lg border border-blue-400/25 bg-[#040f30] px-2.5 py-1.5 text-xs text-white focus:border-sky-400 focus:outline-none [color-scheme:dark]"
          />
        </div>

        <div>
          <label className="mb-1 block text-[10px] font-semibold uppercase tracking-wider text-blue-300/75">
            Notes (Optional)
          </label>
          <input
            type="text"
            value={row.remarks}
            onChange={(e) => onChange({ remarks: e.target.value })}
            placeholder="Wear Blue Kit"
            className="w-full rounded-lg border border-blue-400/25 bg-[#040f30] px-2.5 py-1.5 text-xs text-white placeholder:text-blue-300/45 focus:border-sky-400 focus:outline-none"
          />
        </div>
      </div>
    </div>
  );
}
