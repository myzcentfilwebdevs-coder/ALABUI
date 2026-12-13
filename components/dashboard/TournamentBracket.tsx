"use client";

import { useEffect, useMemo, useState } from "react";
import Image from "next/image";
import crest from "@/app/logo/logoALAB.png";
import {
  addTournamentMatches,
  getLocalTodayISO,
  updateTournamentMatch,
  type CreateMatchPayload,
  type TournamentMatch,
} from "@/lib/api";
import {
  CheckIcon,
  CloseIcon,
  EditIcon,
  RefreshIcon,
  TrophyIcon,
} from "@/components/icons";
import CustomSelect from "@/components/ui/CustomSelect";

export interface BracketStandingSeed {
  team: string;
  pts: number;
  gd: number;
  played: number;
}

interface TournamentBracketProps {
  tournamentId: number;
  tournamentTitle: string;
  tournamentStartDate: string;
  categories: string[];
  selectedCategory: string;
  matches: TournamentMatch[];
  standingsByCategory: Array<{
    category: string;
    rows: BracketStandingSeed[];
  }>;
  canEdit: boolean;
  onSelectCategory?: (cat: string) => void;
  onBracketSaved?: (message: string) => Promise<void> | void;
}

type BracketSize = 4 | 8 | 16;

interface BracketSlotMatch {
  id: string; // e.g. "R16-1", "QF-1", "SF-1", "FINAL"
  round: "R16" | "QF" | "SF" | "FINAL";
  label: string;
  teamA: string;
  teamB: string;
  scoreA: number | null;
  scoreB: number | null;
  winner: "A" | "B" | null;
  dbMatchId?: number;
}

interface StoredBracketState {
  size: BracketSize;
  matches: Record<string, BracketSlotMatch>;
}

const STORAGE_PREFIX = "alab_tournament_bracket_v1";

function isAlabName(name: string): boolean {
  return /\balab\b/i.test(name);
}

function getStorageKey(tournamentId: number, category: string): string {
  return `${STORAGE_PREFIX}:${tournamentId}:${category.toLowerCase()}`;
}

function getSeedPairs(size: BracketSize): Array<[number, number]> {
  if (size === 4) {
    return [
      [1, 4],
      [2, 3],
    ];
  }
  if (size === 8) {
    return [
      [1, 8],
      [4, 5],
      [2, 7],
      [3, 6],
    ];
  }
  return [
    [1, 16],
    [8, 9],
    [4, 13],
    [5, 12],
    [2, 15],
    [7, 10],
    [3, 14],
    [6, 11],
  ];
}

function resolveWinnerFromScores(
  scoreA: number | null,
  scoreB: number | null,
  existingWinner: "A" | "B" | null
): "A" | "B" | null {
  if (scoreA !== null && scoreB !== null) {
    if (scoreA > scoreB) return "A";
    if (scoreB > scoreA) return "B";
  }
  return existingWinner;
}

function getWinnerTeamName(m: BracketSlotMatch | undefined): string {
  if (!m) return "";
  if (m.winner === "A") return m.teamA;
  if (m.winner === "B") return m.teamB;
  if (m.teamA && /^bye$/i.test(m.teamB.trim())) return m.teamA;
  if (m.teamB && /^bye$/i.test(m.teamA.trim())) return m.teamB;
  return "";
}

function matchKnockoutIdFromDb(match: TournamentMatch): string | null {
  const hay = `${match.game_label} ${match.remarks}`.toUpperCase();
  const r16 = hay.match(/\bR16[-\s#]*([1-8])\b/);
  if (r16) return `R16-${r16[1]}`;
  const qf = hay.match(/\b(?:QF|QUARTERFINAL|QUARTER-FINAL)[-\s#]*([1-4])\b/);
  if (qf) return `QF-${qf[1]}`;
  const sf = hay.match(/\b(?:SF|SEMIFINAL|SEMI-FINAL)[-\s#]*([1-2])\b/);
  if (sf) return `SF-${sf[1]}`;
  if (/\b(GRAND\s*FINAL|CHAMPIONSHIP|FINAL)\b/.test(hay) && !/SEMI|QUARTER/.test(hay)) {
    return "FINAL";
  }
  return null;
}

function buildBracketMatches(
  size: BracketSize,
  seededTeams: string[],
  dbMatches: TournamentMatch[],
  previous?: Record<string, BracketSlotMatch>
): Record<string, BracketSlotMatch> {
  const result: Record<string, BracketSlotMatch> = {};
  const dbMap = new Map<string, TournamentMatch>();
  for (const m of dbMatches) {
    const slotId = matchKnockoutIdFromDb(m);
    if (slotId) dbMap.set(slotId, m);
  }

  const pickTeam = (seedIdx: number) =>
    seededTeams[seedIdx - 1] || `TEAM ${seedIdx}`;

  const hydrateFromDbOrPrev = (
    id: string,
    round: BracketSlotMatch["round"],
    label: string,
    fallbackA: string,
    fallbackB: string
  ): BracketSlotMatch => {
    const dbm = dbMap.get(id);
    const prev = previous?.[id];

    const teamA = dbm
      ? dbm.home_team || fallbackA
      : prev?.teamA || fallbackA;
    const teamB = dbm
      ? dbm.opponent || fallbackB
      : prev?.teamB || fallbackB;
    const scoreA = dbm ? dbm.alab_score : prev?.scoreA ?? null;
    const scoreB = dbm ? dbm.opponent_score : prev?.scoreB ?? null;
    const winner = resolveWinnerFromScores(scoreA, scoreB, prev?.winner ?? null);

    return {
      id,
      round,
      label,
      teamA,
      teamB,
      scoreA,
      scoreB,
      winner,
      dbMatchId: dbm?.id,
    };
  };

  if (size === 16) {
    const pairs = getSeedPairs(16);
    pairs.forEach(([sA, sB], idx) => {
      const id = `R16-${idx + 1}`;
      result[id] = hydrateFromDbOrPrev(
        id,
        "R16",
        `Round of 16 #${idx + 1}`,
        pickTeam(sA),
        pickTeam(sB)
      );
    });
    for (let i = 1; i <= 4; i++) {
      const id = `QF-${i}`;
      const fA = getWinnerTeamName(result[`R16-${i * 2 - 1}`]) || "TBD";
      const fB = getWinnerTeamName(result[`R16-${i * 2}`]) || "TBD";
      result[id] = hydrateFromDbOrPrev(id, "QF", `Quarterfinal ${i}`, fA, fB);
    }
  } else if (size === 8) {
    const pairs = getSeedPairs(8);
    pairs.forEach(([sA, sB], idx) => {
      const id = `QF-${idx + 1}`;
      result[id] = hydrateFromDbOrPrev(
        id,
        "QF",
        `Quarterfinal ${idx + 1}`,
        pickTeam(sA),
        pickTeam(sB)
      );
    });
  }

  if (size === 4) {
    const pairs = getSeedPairs(4);
    pairs.forEach(([sA, sB], idx) => {
      const id = `SF-${idx + 1}`;
      result[id] = hydrateFromDbOrPrev(
        id,
        "SF",
        `Semifinal ${idx + 1}`,
        pickTeam(sA),
        pickTeam(sB)
      );
    });
  } else {
    for (let i = 1; i <= 2; i++) {
      const id = `SF-${i}`;
      const fA = getWinnerTeamName(result[`QF-${i * 2 - 1}`]) || "TBD";
      const fB = getWinnerTeamName(result[`QF-${i * 2}`]) || "TBD";
      result[id] = hydrateFromDbOrPrev(id, "SF", `Semifinal ${i}`, fA, fB);
    }
  }

  const finalA = getWinnerTeamName(result["SF-1"]) || "TBD";
  const finalB = getWinnerTeamName(result["SF-2"]) || "TBD";
  result["FINAL"] = hydrateFromDbOrPrev("FINAL", "FINAL", "Championship Final", finalA, finalB);

  return result;
}

function propagateWinners(
  size: BracketSize,
  source: Record<string, BracketSlotMatch>
): Record<string, BracketSlotMatch> {
  const next: Record<string, BracketSlotMatch> = {};
  for (const [k, v] of Object.entries(source)) {
    next[k] = { ...v };
  }

  if (size === 16) {
    for (let i = 1; i <= 4; i++) {
      const id = `QF-${i}`;
      const cur = next[id];
      if (!cur) continue;
      const wA = getWinnerTeamName(next[`R16-${i * 2 - 1}`]);
      const wB = getWinnerTeamName(next[`R16-${i * 2}`]);
      if (wA && cur.teamA !== wA) {
        cur.teamA = wA;
        if (cur.winner === "A") cur.winner = null;
      }
      if (wB && cur.teamB !== wB) {
        cur.teamB = wB;
        if (cur.winner === "B") cur.winner = null;
      }
    }
  }

  if (size >= 8) {
    for (let i = 1; i <= 2; i++) {
      const id = `SF-${i}`;
      const cur = next[id];
      if (!cur) continue;
      const wA = getWinnerTeamName(next[`QF-${i * 2 - 1}`]);
      const wB = getWinnerTeamName(next[`QF-${i * 2}`]);
      if (wA && cur.teamA !== wA) {
        cur.teamA = wA;
        if (cur.winner === "A") cur.winner = null;
      }
      if (wB && cur.teamB !== wB) {
        cur.teamB = wB;
        if (cur.winner === "B") cur.winner = null;
      }
    }
  }

  const fin = next["FINAL"];
  if (fin) {
    const wA = getWinnerTeamName(next["SF-1"]);
    const wB = getWinnerTeamName(next["SF-2"]);
    if (wA && fin.teamA !== wA) {
      fin.teamA = wA;
      if (fin.winner === "A") fin.winner = null;
    }
    if (wB && fin.teamB !== wB) {
      fin.teamB = wB;
      if (fin.winner === "B") fin.winner = null;
    }
  }

  return next;
}

function GoldTrophyGraphic({ className = "h-24 w-24" }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 120 130"
      className={`${className} drop-shadow-[0_10px_24px_rgba(251,191,36,0.5)]`}
      aria-hidden="true"
    >
      <defs>
        <linearGradient id="goldCupGrad" x1="0%" y1="0%" x2="100%" y2="100%">
          <stop offset="0%" stopColor="#fef08a" />
          <stop offset="32%" stopColor="#facc15" />
          <stop offset="70%" stopColor="#d97706" />
          <stop offset="100%" stopColor="#92400e" />
        </linearGradient>
        <linearGradient id="goldHighlight" x1="0%" y1="0%" x2="0%" y2="100%">
          <stop offset="0%" stopColor="#fffbeb" stopOpacity="0.9" />
          <stop offset="100%" stopColor="#f59e0b" stopOpacity="0.1" />
        </linearGradient>
        <linearGradient id="goldBaseGrad" x1="0%" y1="0%" x2="100%" y2="0%">
          <stop offset="0%" stopColor="#92400e" />
          <stop offset="45%" stopColor="#fde047" />
          <stop offset="100%" stopColor="#78350f" />
        </linearGradient>
      </defs>
      {/* Left handle */}
      <path
        d="M32 28 C12 28, 12 62, 34 65"
        fill="none"
        stroke="url(#goldCupGrad)"
        strokeWidth="7"
        strokeLinecap="round"
      />
      {/* Right handle */}
      <path
        d="M88 28 C108 28, 108 62, 86 65"
        fill="none"
        stroke="url(#goldCupGrad)"
        strokeWidth="7"
        strokeLinecap="round"
      />
      {/* Cup Body */}
      <path
        d="M28 18 H92 L86 58 C84 74, 72 84, 60 84 C48 84, 36 74, 34 58 Z"
        fill="url(#goldCupGrad)"
      />
      {/* Rim */}
      <rect x="24" y="14" width="72" height="8" rx="4" fill="#fef08a" />
      {/* Shine */}
      <path
        d="M38 26 H50 L47 64 C46 70, 44 74, 41 72 C37 68, 36 58, 38 26 Z"
        fill="url(#goldHighlight)"
      />
      {/* Stem */}
      <rect x="52" y="82" width="16" height="18" rx="3" fill="url(#goldCupGrad)" />
      {/* Collar */}
      <ellipse cx="60" cy="100" rx="16" ry="5" fill="#fde047" />
      {/* Pedestal */}
      <path d="M36 104 H84 L90 120 H30 Z" fill="url(#goldBaseGrad)" />
      <rect x="26" y="118" width="68" height="7" rx="3.5" fill="#facc15" />
    </svg>
  );
}

function TeamCapsule({
  name,
  score,
  isWinner,
  isFinal = false,
  canEdit,
  onClick,
}: {
  name: string;
  score: number | null;
  isWinner: boolean;
  isFinal?: boolean;
  canEdit: boolean;
  onClick: () => void;
}) {
  const display = name.trim() || "TBD";
  const isTbd = /^tbd$/i.test(display);
  const isAlab = isAlabName(display);

  return (
    <button
      type="button"
      onClick={onClick}
      disabled={!canEdit}
      title={canEdit ? `${display} — click to edit match / score` : display}
      className={`group relative flex w-full items-center justify-between gap-1.5 rounded-xl px-2.5 py-1.5 text-left transition ${
        isFinal ? "h-9" : "h-8"
      } ${
        isAlab
          ? "bg-gradient-to-r from-amber-500 via-yellow-500 to-amber-400 text-slate-950 shadow-[0_0_16px_rgba(251,191,36,0.55)] ring-1 ring-amber-200/80"
          : isTbd
          ? "border border-sky-400/25 bg-[#06184a]/80 text-blue-200/55"
          : "bg-gradient-to-r from-sky-400 via-blue-500 to-indigo-500 text-white shadow-[0_0_14px_rgba(56,189,248,0.4)]"
      } ${
        isWinner
          ? "ring-2 ring-white/95 brightness-110"
          : ""
      } ${canEdit ? "cursor-pointer hover:brightness-110" : "cursor-default"}`}
    >
      <span className="flex min-w-0 items-center gap-1.5">
        {isAlab && (
          <Image
            src={crest}
            alt="ALAB FC"
            className="h-4 w-4 shrink-0 object-contain drop-shadow"
          />
        )}
        <span
          className={`truncate text-[10.5px] font-extrabold uppercase tracking-wide ${
            isAlab ? "text-slate-950" : isTbd ? "font-semibold text-blue-200/60" : "text-white"
          }`}
        >
          {display}
        </span>
      </span>

      <span className="flex shrink-0 items-center gap-1">
        {score !== null && (
          <span
            className={`rounded-md px-1.5 py-0.5 font-mono text-[10px] font-extrabold ${
              isAlab
                ? "bg-slate-950/20 text-slate-950"
                : "bg-slate-950/35 text-white"
            }`}
          >
            {score}
          </span>
        )}
        {isWinner && (
          <span
            className={`flex h-4 w-4 items-center justify-center rounded-full ${
              isAlab ? "bg-slate-950 text-amber-300" : "bg-white/25 text-white"
            }`}
          >
            <CheckIcon className="h-2.5 w-2.5" />
          </span>
        )}
      </span>
    </button>
  );
}

function MatchPairBox({
  match,
  isFinal = false,
  canEdit,
  onEdit,
}: {
  match: BracketSlotMatch;
  isFinal?: boolean;
  canEdit: boolean;
  onEdit: (m: BracketSlotMatch) => void;
}) {
  return (
    <div
      className={`relative flex flex-col gap-1 ${
        isFinal ? "w-[176px]" : "w-[152px]"
      }`}
    >
      <TeamCapsule
        name={match.teamA}
        score={match.scoreA}
        isWinner={match.winner === "A"}
        isFinal={isFinal}
        canEdit={canEdit}
        onClick={() => onEdit(match)}
      />
      <TeamCapsule
        name={match.teamB}
        score={match.scoreB}
        isWinner={match.winner === "B"}
        isFinal={isFinal}
        canEdit={canEdit}
        onClick={() => onEdit(match)}
      />
    </div>
  );
}

export default function TournamentBracket({
  tournamentId,
  tournamentTitle,
  tournamentStartDate,
  categories,
  selectedCategory,
  matches,
  standingsByCategory,
  canEdit,
  onSelectCategory,
  onBracketSaved,
}: TournamentBracketProps) {
  const effectiveCategories = useMemo(
    () => (categories.length > 0 ? categories : ["U-8", "U-10", "U-12", "U-14", "U-16", "U-18"]),
    [categories]
  );

  const [activeCat, setActiveCat] = useState<string>(() =>
    selectedCategory && selectedCategory !== "all" && effectiveCategories.includes(selectedCategory)
      ? selectedCategory
      : effectiveCategories[0] || "U-12"
  );

  // Sync activeCat when user taps a category pill at the top of TournamentsManager
  const currentCat =
    selectedCategory && selectedCategory !== "all" && effectiveCategories.includes(selectedCategory)
      ? selectedCategory
      : effectiveCategories.includes(activeCat)
      ? activeCat
      : effectiveCategories[0] || "U-12";

  const categoryMatches = useMemo(
    () => matches.filter((m) => m.age_category === currentCat),
    [matches, currentCat]
  );

  const categoryTeams = useMemo(() => {
    const standing = standingsByCategory.find((s) => s.category === currentCat);
    if (standing && standing.rows.length > 0) {
      return standing.rows.map((r) => r.team);
    }
    const set = new Set<string>();
    for (const m of categoryMatches) {
      if (m.home_team) set.add(m.home_team);
      if (m.opponent) set.add(m.opponent);
    }
    return Array.from(set);
  }, [standingsByCategory, currentCat, categoryMatches]);

  const defaultSizeForCat: BracketSize = useMemo(() => {
    // Check if DB already has R16 or QF matches
    const hasR16 = categoryMatches.some((m) => matchKnockoutIdFromDb(m)?.startsWith("R16-"));
    if (hasR16 || categoryTeams.length > 8) return 16;
    const hasQF = categoryMatches.some((m) => matchKnockoutIdFromDb(m)?.startsWith("QF-"));
    if (hasQF || categoryTeams.length > 4) return 8;
    return 4;
  }, [categoryMatches, categoryTeams.length]);

  const [bracketSize, setBracketSize] = useState<BracketSize>(defaultSizeForCat);
  const [slotMap, setSlotMap] = useState<Record<string, BracketSlotMatch>>(() =>
    buildBracketMatches(defaultSizeForCat, categoryTeams, categoryMatches)
  );
  const [editingSlot, setEditingSlot] = useState<BracketSlotMatch | null>(null);
  const [editTeamA, setEditTeamA] = useState<string>("");
  const [editTeamB, setEditTeamB] = useState<string>("");
  const [editScoreA, setEditScoreA] = useState<string>("");
  const [editScoreB, setEditScoreB] = useState<string>("");
  const [editWinner, setEditWinner] = useState<"A" | "B" | null>(null);
  const [savingDb, setSavingDb] = useState<boolean>(false);
  const [mobileViewMode, setMobileViewMode] = useState<"rounds" | "tree">("rounds");
  const [mobileRound, setMobileRound] = useState<"R16" | "QF" | "SF" | "FINAL">("SF");
  const [localMsg, setLocalMsg] = useState<{ type: "success" | "error"; text: string } | null>(
    null
  );

  // Hydrate bracket state when tournament / category changes
  useEffect(() => {
    const t = setTimeout(() => {
      let stored: StoredBracketState | null = null;
      try {
        const raw = localStorage.getItem(getStorageKey(tournamentId, currentCat));
        if (raw) {
          const parsed = JSON.parse(raw) as StoredBracketState;
          if (
            parsed &&
            (parsed.size === 4 || parsed.size === 8 || parsed.size === 16) &&
            parsed.matches
          ) {
            stored = parsed;
          }
        }
      } catch {
        // ignore storage errors
      }
      const nextSize = stored?.size ?? defaultSizeForCat;
      setBracketSize(nextSize);
      setSlotMap(
        propagateWinners(
          nextSize,
          buildBracketMatches(nextSize, categoryTeams, categoryMatches, stored?.matches)
        )
      );
      setLocalMsg(null);
    }, 0);
    return () => clearTimeout(t);
  }, [tournamentId, currentCat, defaultSizeForCat, categoryTeams, categoryMatches]);

  function persistLocal(size: BracketSize, map: Record<string, BracketSlotMatch>) {
    try {
      localStorage.setItem(
        getStorageKey(tournamentId, currentCat),
        JSON.stringify({ size, matches: map } satisfies StoredBracketState)
      );
    } catch {
      // ignore
    }
  }

  function handleChangeSize(nextSize: BracketSize) {
    setBracketSize(nextSize);
    const rebuilt = propagateWinners(
      nextSize,
      buildBracketMatches(nextSize, categoryTeams, categoryMatches)
    );
    setSlotMap(rebuilt);
    persistLocal(nextSize, rebuilt);
    setLocalMsg({
      type: "success",
      text: `Switched ${currentCat} bracket to ${nextSize}-team knockout layout.`,
    });
  }

  function handleAutoSeedFromStandings() {
    const seeded = propagateWinners(
      bracketSize,
      buildBracketMatches(bracketSize, categoryTeams, [])
    );
    setSlotMap(seeded);
    persistLocal(bracketSize, seeded);
    setLocalMsg({
      type: "success",
      text:
        categoryTeams.length > 0
          ? `Seeded ${Math.min(categoryTeams.length, bracketSize)} team(s) from ${currentCat} Standings!`
          : `Reset ${currentCat} bracket to ${bracketSize} default team slots.`,
    });
  }

  function openEditSlot(slot: BracketSlotMatch) {
    if (!canEdit) return;
    setEditingSlot(slot);
    setEditTeamA(slot.teamA);
    setEditTeamB(slot.teamB);
    setEditScoreA(slot.scoreA !== null ? String(slot.scoreA) : "");
    setEditScoreB(slot.scoreB !== null ? String(slot.scoreB) : "");
    setEditWinner(slot.winner);
  }

  function handleSaveSlotEdit() {
    if (!editingSlot) return;
    const sA = editScoreA.trim() !== "" && !Number.isNaN(Number(editScoreA)) ? Number(editScoreA) : null;
    const sB = editScoreB.trim() !== "" && !Number.isNaN(Number(editScoreB)) ? Number(editScoreB) : null;
    const resolvedWinner = resolveWinnerFromScores(sA, sB, editWinner);

    const updated: Record<string, BracketSlotMatch> = {
      ...slotMap,
      [editingSlot.id]: {
        ...editingSlot,
        teamA: editTeamA.trim() || "TBD",
        teamB: editTeamB.trim() || "TBD",
        scoreA: sA,
        scoreB: sB,
        winner: resolvedWinner,
      },
    };
    const propagated = propagateWinners(bracketSize, updated);
    setSlotMap(propagated);
    persistLocal(bracketSize, propagated);
    setEditingSlot(null);
  }

  async function handleSaveBracketToSchedule() {
    if (!canEdit || savingDb) return;
    const playableSlots = Object.values(slotMap).filter(
      (s) =>
        s.teamA.trim() &&
        s.teamB.trim() &&
        !/^tbd$/i.test(s.teamA.trim()) &&
        !/^tbd$/i.test(s.teamB.trim()) &&
        !/^team\s+\d+$/i.test(s.teamA.trim()) &&
        !/^team\s+\d+$/i.test(s.teamB.trim())
    );

    if (playableSlots.length === 0) {
      setLocalMsg({
        type: "error",
        text: "Seed or edit at least one real matchup (not placeholder TEAM 1 / TBD) before saving to the live schedule.",
      });
      return;
    }

    setSavingDb(true);
    setLocalMsg(null);
    let createdCount = 0;
    let updatedCount = 0;
    const toCreate: CreateMatchPayload[] = [];

    for (const slot of playableSlots) {
      if (slot.dbMatchId) {
        const res = await updateTournamentMatch(slot.dbMatchId, {
          age_category: currentCat,
          game_label: slot.id,
          home_team: slot.teamA.trim(),
          opponent: slot.teamB.trim(),
          alab_score: slot.scoreA,
          opponent_score: slot.scoreB,
          status:
            slot.scoreA !== null && slot.scoreB !== null ? "Completed" : "Scheduled",
          remarks: `Bracket ${slot.label}`,
        });
        if (res.ok) updatedCount += 1;
      } else {
        toCreate.push({
          age_category: currentCat,
          game_label: slot.id,
          home_team: slot.teamA.trim(),
          opponent: slot.teamB.trim(),
          match_date: tournamentStartDate || getLocalTodayISO(),
          match_time: "14:00",
          pitch: "",
          remarks: `Bracket ${slot.label}`,
        });
      }
    }

    if (toCreate.length > 0) {
      const addRes = await addTournamentMatches(tournamentId, toCreate);
      if (addRes.ok) createdCount = toCreate.length;
    }

    setSavingDb(false);
    const totalSaved = createdCount + updatedCount;
    if (totalSaved > 0) {
      const msg = `Saved ${totalSaved} knockout bracket match${totalSaved === 1 ? "" : "es"} to ${currentCat} schedule!`;
      setLocalMsg({ type: "success", text: msg });
      if (onBracketSaved) await onBracketSaved(msg);
    } else {
      setLocalMsg({
        type: "error",
        text: "Could not save bracket matches. Please try again.",
      });
    }
  }

  const finalSlot = slotMap["FINAL"];
  const championName = getWinnerTeamName(finalSlot);

  const availableRounds: Array<{ id: "R16" | "QF" | "SF" | "FINAL"; label: string }> = useMemo(() => {
    const list: Array<{ id: "R16" | "QF" | "SF" | "FINAL"; label: string }> = [];
    if (bracketSize === 16) list.push({ id: "R16", label: "Round of 16" });
    if (bracketSize >= 8) list.push({ id: "QF", label: "Quarterfinals" });
    list.push({ id: "SF", label: "Semifinals" });
    list.push({ id: "FINAL", label: "Final" });
    return list;
  }, [bracketSize]);

  const activeMobileRound: "R16" | "QF" | "SF" | "FINAL" = availableRounds.some(
    (r) => r.id === mobileRound
  )
    ? mobileRound
    : availableRounds[0]?.id ?? "SF";

  const activeMobileRoundMatches: BracketSlotMatch[] = useMemo(() => {
    const orderedIds =
      activeMobileRound === "R16"
        ? ["R16-1", "R16-2", "R16-3", "R16-4", "R16-5", "R16-6", "R16-7", "R16-8"]
        : activeMobileRound === "QF"
        ? ["QF-1", "QF-2", "QF-3", "QF-4"]
        : activeMobileRound === "SF"
        ? ["SF-1", "SF-2"]
        : ["FINAL"];
    return orderedIds.map((id) => slotMap[id]).filter((m): m is BracketSlotMatch => Boolean(m));
  }, [activeMobileRound, slotMap]);

  // Build symmetrical left & right wing slot arrays
  const leftR16 = bracketSize === 16 ? [slotMap["R16-1"], slotMap["R16-2"], slotMap["R16-3"], slotMap["R16-4"]].filter(Boolean) : [];
  const rightR16 = bracketSize === 16 ? [slotMap["R16-5"], slotMap["R16-6"], slotMap["R16-7"], slotMap["R16-8"]].filter(Boolean) : [];
  const leftQF = bracketSize >= 8 ? [slotMap["QF-1"], slotMap["QF-2"]].filter(Boolean) : [];
  const rightQF = bracketSize >= 8 ? [slotMap["QF-3"], slotMap["QF-4"]].filter(Boolean) : [];
  const leftSF = slotMap["SF-1"];
  const rightSF = slotMap["SF-2"];

  // Helper to render a column of paired feeder matches + orthogonal white bracket connectors
  const renderBracketSide = (side: "left" | "right") => {
    const isLeft = side === "left";
    const r16 = isLeft ? leftR16 : rightR16;
    const qf = isLeft ? leftQF : rightQF;
    const sf = isLeft ? leftSF : rightSF;

    const r16Col = bracketSize === 16 && (
      <div className="flex flex-col justify-between gap-7">
        {/* Top half pair (feeds QF 1 / QF 3) */}
        <div className="flex items-center">
          {!isLeft && <ConnectorFork direction="left" heightClass="h-[88px]" />}
          <div className="flex flex-col gap-5">
            {r16[0] && <MatchPairBox match={r16[0]} canEdit={canEdit} onEdit={openEditSlot} />}
            {r16[1] && <MatchPairBox match={r16[1]} canEdit={canEdit} onEdit={openEditSlot} />}
          </div>
          {isLeft && <ConnectorFork direction="right" heightClass="h-[88px]" />}
        </div>
        {/* Bottom half pair (feeds QF 2 / QF 4) */}
        <div className="flex items-center">
          {!isLeft && <ConnectorFork direction="left" heightClass="h-[88px]" />}
          <div className="flex flex-col gap-5">
            {r16[2] && <MatchPairBox match={r16[2]} canEdit={canEdit} onEdit={openEditSlot} />}
            {r16[3] && <MatchPairBox match={r16[3]} canEdit={canEdit} onEdit={openEditSlot} />}
          </div>
          {isLeft && <ConnectorFork direction="right" heightClass="h-[88px]" />}
        </div>
      </div>
    );

    const qfCol = bracketSize >= 8 && (
      <div className="flex items-center">
        {!isLeft && (
          <ConnectorFork
            direction="left"
            heightClass={bracketSize === 16 ? "h-[184px]" : "h-[116px]"}
          />
        )}
        <div
          className={`flex flex-col justify-around ${
            bracketSize === 16 ? "gap-[116px]" : "gap-12"
          }`}
        >
          {qf[0] && <MatchPairBox match={qf[0]} canEdit={canEdit} onEdit={openEditSlot} />}
          {qf[1] && <MatchPairBox match={qf[1]} canEdit={canEdit} onEdit={openEditSlot} />}
        </div>
        {isLeft && (
          <ConnectorFork
            direction="right"
            heightClass={bracketSize === 16 ? "h-[184px]" : "h-[116px]"}
          />
        )}
      </div>
    );

    const sfCol = sf && (
      <div className="flex items-center">
        {!isLeft && <div className="h-[2px] w-5 bg-white/85" />}
        <MatchPairBox match={sf} canEdit={canEdit} onEdit={openEditSlot} />
        {isLeft && <div className="h-[2px] w-5 bg-white/85" />}
      </div>
    );

    return (
      <div className="flex items-center">
        {isLeft ? (
          <>
            {r16Col}
            {qfCol}
            {sfCol}
          </>
        ) : (
          <>
            {sfCol}
            {qfCol}
            {r16Col}
          </>
        )}
      </div>
    );
  };

  return (
    <div className="space-y-4">
      {/* Controls Bar */}
      <div className="dash-card flex flex-wrap items-center justify-between gap-3 rounded-2xl p-3.5 sm:p-4">
        <div className="flex flex-wrap items-center gap-2">
          <div className="w-36">
            <CustomSelect
              ariaLabel="Bracket category"
              size="sm"
              value={currentCat}
              onChange={(val) => {
                setActiveCat(val);
                if (onSelectCategory) onSelectCategory(val);
              }}
              options={effectiveCategories.map((c) => ({
                value: c,
                label: `Division: ${c}`,
              }))}
            />
          </div>

          <div className="inline-flex items-center rounded-xl border border-blue-400/25 bg-[#040f30]/90 p-0.5 text-[11px] font-bold">
            {([4, 8, 16] as const).map((sz) => (
              <button
                key={sz}
                type="button"
                onClick={() => handleChangeSize(sz)}
                className={`rounded-lg px-2.5 py-1.5 transition ${
                  bracketSize === sz
                    ? "bg-gradient-to-r from-blue-600 to-sky-400 text-white shadow-[0_0_12px_rgba(56,189,248,0.5)]"
                    : "text-blue-200/80 hover:text-white"
                }`}
              >
                {sz} Teams
              </button>
            ))}
          </div>
        </div>

        {canEdit && (
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={handleAutoSeedFromStandings}
              className="inline-flex items-center gap-1.5 rounded-xl border border-sky-400/40 bg-sky-500/15 px-3 py-1.5 text-xs font-bold text-sky-100 transition hover:bg-sky-500/30"
            >
              <RefreshIcon className="h-3.5 w-3.5" />
              Auto-Seed ({categoryTeams.length} Teams)
            </button>
            <button
              type="button"
              disabled={savingDb}
              onClick={() => void handleSaveBracketToSchedule()}
              className="inline-flex items-center gap-1.5 rounded-xl bg-gradient-to-r from-emerald-600 to-teal-500 px-3.5 py-1.5 text-xs font-bold text-white shadow-[0_0_14px_rgba(16,185,129,0.4)] transition hover:from-emerald-500 hover:to-teal-400 disabled:opacity-55"
            >
              <CheckIcon className="h-3.5 w-3.5" />
              {savingDb ? "Saving..." : "Save to Live Schedule"}
            </button>
          </div>
        )}
      </div>

      {localMsg && (
        <div
          className={`rounded-xl border px-3.5 py-2.5 text-xs font-semibold ${
            localMsg.type === "success"
              ? "border-emerald-400/40 bg-emerald-500/15 text-emerald-200"
              : "border-rose-400/40 bg-rose-500/15 text-rose-200"
          }`}
        >
          {localMsg.text}
        </div>
      )}

      {/* ==================== SYMMETRICAL TOURNAMENT BRACKET STAGE ==================== */}
      <div className="relative overflow-hidden rounded-2xl border border-sky-400/30 bg-[#040d24] p-4 shadow-[0_20px_60px_-18px_rgba(37,99,235,0.55)] sm:p-6">
        {/* Subtle Geometric Diagonal Background Matching Mockup */}
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 opacity-35"
          style={{
            backgroundImage:
              "linear-gradient(135deg, rgba(14,165,233,0.16) 0%, transparent 28%, rgba(30,58,138,0.22) 50%, transparent 72%, rgba(56,189,248,0.14) 100%)",
          }}
        />
        <div className="pointer-events-none absolute inset-x-0 top-0 h-px bg-gradient-to-r from-transparent via-sky-300/60 to-transparent" />

        {/* Centered Glowing "TOURNAMENT BRACKET" Banner */}
        <div className="relative mb-5 flex flex-col items-center text-center">
          <div className="inline-flex items-center gap-2 rounded-2xl bg-gradient-to-r from-sky-400 via-blue-500 to-cyan-400 px-6 py-2 shadow-[0_0_26px_rgba(56,189,248,0.65)] sm:px-10 sm:py-2.5">
            <TrophyIcon className="h-4 w-4 text-white sm:h-5 sm:w-5" />
            <h3 className="text-sm font-black uppercase tracking-[0.14em] text-white sm:text-lg">
              TOURNAMENT BRACKET
            </h3>
          </div>
          <p className="mt-2 text-[11px] font-semibold text-sky-200/80 sm:text-xs">
            {tournamentTitle} • <span className="text-white">{currentCat}</span> ({bracketSize}-Team Knockout)
            {canEdit ? " • Tap any team pill to edit or advance winner" : ""}
          </p>
        </div>

        {/* Mobile Mode Switcher (Rounds vs Full Tree) */}
        <div className="relative mb-3 flex items-center justify-center md:hidden">
          <div className="inline-flex rounded-xl border border-blue-400/25 bg-[#06184a]/90 p-0.5 text-[11px] font-bold">
            <button
              type="button"
              onClick={() => setMobileViewMode("rounds")}
              className={`rounded-lg px-3 py-1 transition ${
                mobileViewMode === "rounds"
                  ? "bg-gradient-to-r from-blue-600 to-sky-400 text-white shadow"
                  : "text-blue-200/80"
              }`}
            >
              Round View
            </button>
            <button
              type="button"
              onClick={() => setMobileViewMode("tree")}
              className={`rounded-lg px-3 py-1 transition ${
                mobileViewMode === "tree"
                  ? "bg-gradient-to-r from-blue-600 to-sky-400 text-white shadow"
                  : "text-blue-200/80"
              }`}
            >
              Full Tree
            </button>
          </div>
        </div>

        {/* MOBILE CLEAN ROUND-BY-ROUND VIEW (< md when mobileViewMode === "rounds") */}
        {mobileViewMode === "rounds" && (
          <div className="relative space-y-3 md:hidden">
            <div className="sidebar-scroll flex items-center gap-1.5 overflow-x-auto pb-1">
              {availableRounds.map((r) => {
                const active = activeMobileRound === r.id;
                return (
                  <button
                    key={r.id}
                    type="button"
                    onClick={() => setMobileRound(r.id)}
                    className={`shrink-0 rounded-full border px-3 py-1.5 text-[11px] font-bold transition ${
                      active
                        ? "border-sky-300/80 bg-gradient-to-r from-blue-600 to-sky-400 text-white shadow-[0_0_12px_rgba(56,189,248,0.45)]"
                        : "border-blue-400/25 bg-[#06184a]/80 text-blue-200"
                    }`}
                  >
                    {r.label}
                  </button>
                );
              })}
            </div>

            {activeMobileRound === "FINAL" && (
              <div className="flex flex-col items-center py-2">
                <GoldTrophyGraphic className="h-24 w-24" />
                {championName && !/^tbd$/i.test(championName) && (
                  <div className="mt-1.5 inline-flex items-center gap-1.5 rounded-full border border-amber-300/80 bg-amber-500/25 px-3 py-1 text-[11px] font-black uppercase tracking-wider text-amber-200">
                    🏆 Champion: {championName}
                  </div>
                )}
              </div>
            )}

            <div className="space-y-2.5">
              {activeMobileRoundMatches.map((m) => (
                <div
                  key={`mob-${m.id}`}
                  className="space-y-1.5 rounded-xl border border-blue-400/25 bg-[#06184a]/65 p-3"
                >
                  <div className="flex items-center justify-between text-[10.5px] font-bold uppercase tracking-wider text-sky-300/90">
                    <span>{m.label}</span>
                    {canEdit && <span className="text-[10px] text-blue-200/70">Tap to edit</span>}
                  </div>
                  <TeamCapsule
                    name={m.teamA}
                    score={m.scoreA}
                    isWinner={m.winner === "A"}
                    isFinal={m.round === "FINAL"}
                    canEdit={canEdit}
                    onClick={() => openEditSlot(m)}
                  />
                  <TeamCapsule
                    name={m.teamB}
                    score={m.scoreB}
                    isWinner={m.winner === "B"}
                    isFinal={m.round === "FINAL"}
                    canEdit={canEdit}
                    onClick={() => openEditSlot(m)}
                  />
                </div>
              ))}
            </div>
          </div>
        )}

        {/* Scrollable Symmetrical Bracket Canvas (Always on >= md, or on mobile when Full Tree selected) */}
        <div
          className={`sidebar-scroll relative overflow-x-auto pb-3 pt-2 ${
            mobileViewMode === "rounds" ? "hidden md:block" : "block"
          }`}
        >
          <p className="mb-2 text-center text-[10.5px] font-semibold text-sky-300/75 lg:hidden">
            ← Swipe sideways to view full bracket →
          </p>
          <div className="mx-auto flex w-max min-w-full items-center justify-center px-2 py-2">
            {/* LEFT WING */}
            {renderBracketSide("left")}

            {/* CENTER STAGE: GOLD TROPHY + CHAMPIONSHIP FINAL */}
            <div className="flex flex-col items-center justify-center px-1">
              <div className="mb-3 flex flex-col items-center">
                <GoldTrophyGraphic className="h-24 w-24 sm:h-28 sm:w-28" />
                {championName && !/^tbd$/i.test(championName) ? (
                  <div className="mt-1.5 inline-flex items-center gap-1.5 rounded-full border border-amber-300/80 bg-gradient-to-r from-amber-500/30 via-yellow-500/25 to-amber-500/30 px-3 py-1 text-[10.5px] font-black uppercase tracking-wider text-amber-200 shadow-[0_0_16px_rgba(251,191,36,0.45)]">
                    🏆 Champion: {championName}
                  </div>
                ) : (
                  <span className="mt-1 text-[10px] font-extrabold uppercase tracking-[0.16em] text-amber-300/90">
                    Championship Final
                  </span>
                )}
              </div>

              {finalSlot && (
                <MatchPairBox
                  match={finalSlot}
                  isFinal
                  canEdit={canEdit}
                  onEdit={openEditSlot}
                />
              )}
            </div>

            {/* RIGHT WING (MIRRORED) */}
            {renderBracketSide("right")}
          </div>
        </div>

        {/* Footer Brand */}
        <div className="relative mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-blue-400/15 pt-3 text-[11px] text-blue-200/70">
          <span className="inline-flex items-center gap-1.5 font-semibold text-amber-200/90">
            <span className="h-2.5 w-2.5 rounded-full bg-amber-400 shadow-[0_0_8px_rgba(251,191,36,0.8)]" />
            ALAB FC highlighted in gold
          </span>
          <span className="font-bold tracking-wider text-sky-300/85">ALAB FOOTBALL CLUB</span>
        </div>
      </div>

      {/* ==================== EDIT BRACKET MATCH MODAL ==================== */}
      {editingSlot && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/80 p-3 backdrop-blur-xs sm:p-4"
          onClick={() => setEditingSlot(null)}
        >
          <div
            className="dash-card w-full max-w-md overflow-hidden rounded-2xl border border-sky-400/40 shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between border-b border-blue-400/20 bg-gradient-to-r from-[#0a2368] to-[#07184a] px-4 py-3.5">
              <div className="flex items-center gap-2">
                <EditIcon className="h-4 w-4 text-sky-300" />
                <div>
                  <h4 className="text-sm font-extrabold text-white">{editingSlot.label}</h4>
                  <p className="text-[11px] text-blue-200/75">
                    Edit teams, enter score, or pick the advancing winner.
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setEditingSlot(null)}
                aria-label="Close"
                className="rounded-lg p-1 text-blue-200 hover:bg-white/10"
              >
                <CloseIcon className="h-4 w-4" />
              </button>
            </div>

            <div className="space-y-3.5 p-4">
              {/* Team A */}
              <div className="space-y-1.5 rounded-xl border border-blue-400/20 bg-[#040f30]/85 p-3">
                <div className="flex items-center justify-between gap-2">
                  <label className="text-[10.5px] font-bold uppercase text-sky-300">
                    Top Team (Slot A)
                  </label>
                  <button
                    type="button"
                    onClick={() => setEditWinner(editWinner === "A" ? null : "A")}
                    className={`rounded-full px-2.5 py-0.5 text-[10px] font-extrabold transition ${
                      editWinner === "A"
                        ? "bg-emerald-500 text-white shadow-[0_0_10px_rgba(16,185,129,0.5)]"
                        : "border border-blue-400/30 text-blue-200 hover:border-emerald-400/60"
                    }`}
                  >
                    {editWinner === "A" ? "✓ Winner (Advances)" : "Set as Winner"}
                  </button>
                </div>
                <div className="flex items-center gap-2">
                  <input
                    type="text"
                    value={editTeamA}
                    onChange={(e) => setEditTeamA(e.target.value)}
                    placeholder="Team A name"
                    className="min-w-0 flex-1 rounded-lg border border-blue-400/25 bg-[#06184a] px-2.5 py-1.5 text-xs font-bold text-white focus:border-sky-400 focus:outline-none"
                  />
                  <input
                    type="number"
                    min={0}
                    value={editScoreA}
                    onChange={(e) => setEditScoreA(e.target.value)}
                    placeholder="Score"
                    className="w-16 rounded-lg border border-blue-400/25 bg-[#06184a] px-2 py-1.5 text-center font-mono text-xs font-extrabold text-white focus:border-sky-400 focus:outline-none"
                  />
                </div>
                {categoryTeams.length > 0 && (
                  <div className="flex flex-wrap gap-1 pt-1">
                    {categoryTeams.slice(0, 8).map((tm) => (
                      <button
                        key={`a-${tm}`}
                        type="button"
                        onClick={() => setEditTeamA(tm)}
                        className="rounded-md border border-blue-400/20 bg-blue-950/70 px-1.5 py-0.5 text-[10px] font-semibold text-blue-200 hover:border-sky-400 hover:text-white"
                      >
                        {tm}
                      </button>
                    ))}
                  </div>
                )}
              </div>

              {/* Team B */}
              <div className="space-y-1.5 rounded-xl border border-blue-400/20 bg-[#040f30]/85 p-3">
                <div className="flex items-center justify-between gap-2">
                  <label className="text-[10.5px] font-bold uppercase text-sky-300">
                    Bottom Team (Slot B)
                  </label>
                  <button
                    type="button"
                    onClick={() => setEditWinner(editWinner === "B" ? null : "B")}
                    className={`rounded-full px-2.5 py-0.5 text-[10px] font-extrabold transition ${
                      editWinner === "B"
                        ? "bg-emerald-500 text-white shadow-[0_0_10px_rgba(16,185,129,0.5)]"
                        : "border border-blue-400/30 text-blue-200 hover:border-emerald-400/60"
                    }`}
                  >
                    {editWinner === "B" ? "✓ Winner (Advances)" : "Set as Winner"}
                  </button>
                </div>
                <div className="flex items-center gap-2">
                  <input
                    type="text"
                    value={editTeamB}
                    onChange={(e) => setEditTeamB(e.target.value)}
                    placeholder="Team B name"
                    className="min-w-0 flex-1 rounded-lg border border-blue-400/25 bg-[#06184a] px-2.5 py-1.5 text-xs font-bold text-white focus:border-sky-400 focus:outline-none"
                  />
                  <input
                    type="number"
                    min={0}
                    value={editScoreB}
                    onChange={(e) => setEditScoreB(e.target.value)}
                    placeholder="Score"
                    className="w-16 rounded-lg border border-blue-400/25 bg-[#06184a] px-2 py-1.5 text-center font-mono text-xs font-extrabold text-white focus:border-sky-400 focus:outline-none"
                  />
                </div>
                {categoryTeams.length > 0 && (
                  <div className="flex flex-wrap gap-1 pt-1">
                    {categoryTeams.slice(0, 8).map((tm) => (
                      <button
                        key={`b-${tm}`}
                        type="button"
                        onClick={() => setEditTeamB(tm)}
                        className="rounded-md border border-blue-400/20 bg-blue-950/70 px-1.5 py-0.5 text-[10px] font-semibold text-blue-200 hover:border-sky-400 hover:text-white"
                      >
                        {tm}
                      </button>
                    ))}
                  </div>
                )}
              </div>

              <div className="flex items-center justify-end gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => setEditingSlot(null)}
                  className="rounded-xl border border-blue-400/25 px-4 py-2 text-xs font-semibold text-blue-200 hover:bg-white/5"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  onClick={handleSaveSlotEdit}
                  className="inline-flex items-center gap-1.5 rounded-xl bg-gradient-to-r from-blue-600 to-sky-400 px-4 py-2 text-xs font-bold text-white shadow-[0_0_16px_rgba(56,189,248,0.5)]"
                >
                  <CheckIcon className="h-3.5 w-3.5" />
                  Apply to Bracket
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

function ConnectorFork({
  direction,
  heightClass,
}: {
  direction: "right" | "left";
  heightClass: string;
}) {
  if (direction === "right") {
    return (
      <div className="flex items-center">
        <div
          className={`w-4 rounded-r-sm border-y-2 border-r-2 border-white/85 ${heightClass}`}
        />
        <div className="h-[2px] w-4 bg-white/85" />
      </div>
    );
  }
  return (
    <div className="flex items-center">
      <div className="h-[2px] w-4 bg-white/85" />
      <div
        className={`w-4 rounded-l-sm border-y-2 border-l-2 border-white/85 ${heightClass}`}
      />
    </div>
  );
}
