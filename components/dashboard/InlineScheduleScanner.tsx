"use client";

import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type ChangeEvent,
  type DragEvent,
} from "react";
import { getAuthToken, getLocalTodayISO } from "@/lib/api";
import {
  CameraIcon,
  CheckIcon,
  RefreshIcon,
  UploadIcon,
} from "@/components/icons";

export interface ScannedDraftMatch {
  age_category: string;
  game_label: string;
  home_team: string;
  opponent: string;
  match_date: string;
  match_time: string;
  pitch: string;
  remarks: string;
}

interface InlineScheduleScannerProps {
  tournamentTitle: string;
  defaultCategory: string;
  defaultDate: string;
  availableCategories: string[];
  disabled?: boolean;
  onMatchesExtracted: (matches: ScannedDraftMatch[], autoSave: boolean) => Promise<void> | void;
}

async function compressPhotoForScan(file: File, maxDimension = 1800): Promise<{
  dataUrl: string;
  mimeType: string;
}> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error("Could not read selected image."));
    reader.onload = () => {
      const original = String(reader.result ?? "");
      const img = new window.Image();
      img.onerror = () => reject(new Error("Selected file is not a valid image."));
      img.onload = () => {
        const w = img.naturalWidth || img.width;
        const h = img.naturalHeight || img.height;
        const scale = Math.min(1, maxDimension / Math.max(w, h, 1));
        const targetW = Math.max(1, Math.round(w * scale));
        const targetH = Math.max(1, Math.round(h * scale));

        const canvas = document.createElement("canvas");
        canvas.width = targetW;
        canvas.height = targetH;
        const ctx = canvas.getContext("2d");
        if (!ctx) {
          resolve({ dataUrl: original, mimeType: file.type || "image/jpeg" });
          return;
        }
        ctx.fillStyle = "#ffffff";
        ctx.fillRect(0, 0, targetW, targetH);
        ctx.drawImage(img, 0, 0, targetW, targetH);
        resolve({
          dataUrl: canvas.toDataURL("image/jpeg", 0.86),
          mimeType: "image/jpeg",
        });
      };
      img.src = original;
    };
    reader.readAsDataURL(file);
  });
}

export default function InlineScheduleScanner({
  tournamentTitle,
  defaultCategory,
  defaultDate,
  availableCategories,
  disabled = false,
  onMatchesExtracted,
}: InlineScheduleScannerProps) {
  const cameraRef = useRef<HTMLInputElement | null>(null);
  const uploadRef = useRef<HTMLInputElement | null>(null);

  const [divisionLabel, setDivisionLabel] = useState<string>(defaultCategory);
  const [onlyAlab, setOnlyAlab] = useState<boolean>(false);
  const [autoSave, setAutoSave] = useState<boolean>(true);
  const [thumbUrl, setThumbUrl] = useState<string | null>(null);
  const [scanning, setScanning] = useState<boolean>(false);
  const [isDragging, setIsDragging] = useState<boolean>(false);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [activationUrl, setActivationUrl] = useState<string | null>(null);

  const runScanFile = useCallback(
    async (file: File) => {
      if (scanning || disabled) return;
      if (!file.type.startsWith("image/")) {
        setErrorMsg("Please choose an image file (JPG, PNG, or WebP).");
        return;
      }

      const token = getAuthToken();
      if (!token) {
        setErrorMsg("Please log in again before scanning.");
        return;
      }

      setScanning(true);
      setErrorMsg(null);
      setActivationUrl(null);
      setStatusMsg(null);

      try {
        const { dataUrl, mimeType } = await compressPhotoForScan(file);
        setThumbUrl(dataUrl);

        const targetCat = divisionLabel.trim() || defaultCategory;
        const res = await fetch("/api/tournaments/scan-schedule", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${token}`,
          },
          body: JSON.stringify({
            imageBase64: dataUrl,
            mimeType,
            targetCategory: targetCat,
            fallbackCategory: defaultCategory,
            availableCategories,
            teamFilter: onlyAlab ? "ALAB" : "",
            defaultDate: defaultDate || getLocalTodayISO(),
            tournamentTitle,
          }),
        });

        const data = (await res.json().catch(() => ({}))) as {
          message?: string;
          activationUrl?: string;
          matches?: Array<{
            game_label: string;
            home_team: string;
            opponent: string;
            match_date: string;
            match_time: string;
            pitch: string;
            age_category: string;
            remarks: string;
          }>;
        };

        if (!res.ok) {
          setErrorMsg(data.message || `Schedule scan failed (HTTP ${res.status}).`);
          if (data.activationUrl) setActivationUrl(data.activationUrl);
          return;
        }

        const extracted: ScannedDraftMatch[] = (data.matches ?? [])
          .filter((m) => Boolean(m.opponent?.trim()))
          .map((m, idx) => ({
            age_category: availableCategories.includes(m.age_category)
              ? m.age_category
              : defaultCategory,
            game_label: m.game_label?.trim() || `Game ${idx + 1}`,
            home_team: m.home_team?.trim() || (onlyAlab ? "ALAB FC" : "Team A"),
            opponent: m.opponent.trim(),
            match_date: m.match_date || defaultDate || getLocalTodayISO(),
            match_time: m.match_time || "08:00",
            pitch: m.pitch?.trim() || "",
            remarks: m.remarks?.trim() || "",
          }));

        if (extracted.length === 0) {
          setErrorMsg(
            `No ${onlyAlab ? "ALAB " : ""}${targetCat} matches were found in that photo. Try turning off "Only ALAB", clearing the division label, or using a clearer crop.`
          );
          return;
        }

        setStatusMsg(
          autoSave
            ? `Found ${extracted.length} match${extracted.length === 1 ? "" : "es"} — saving to schedule...`
            : `Auto-filled ${extracted.length} match${extracted.length === 1 ? "" : "es"} below! Review and click Save.`
        );
        await onMatchesExtracted(extracted, autoSave);
      } catch (err) {
        setErrorMsg(
          err instanceof Error ? err.message : "Failed to scan schedule image."
        );
      } finally {
        setScanning(false);
      }
    },
    [
      scanning,
      disabled,
      divisionLabel,
      defaultCategory,
      availableCategories,
      onlyAlab,
      defaultDate,
      tournamentTitle,
      autoSave,
      onMatchesExtracted,
    ]
  );

  // Allow Ctrl+V paste directly inside Add Match modal
  useEffect(() => {
    function handlePaste(e: ClipboardEvent) {
      const items = e.clipboardData?.items;
      if (!items) return;
      for (const item of Array.from(items)) {
        if (item.type.startsWith("image/")) {
          const file = item.getAsFile();
          if (file) {
            e.preventDefault();
            void runScanFile(file);
            break;
          }
        }
      }
    }
    window.addEventListener("paste", handlePaste);
    return () => window.removeEventListener("paste", handlePaste);
  }, [runScanFile]);

  function onFileSelected(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (file) void runScanFile(file);
    e.target.value = "";
  }

  function onDrop(e: DragEvent<HTMLDivElement>) {
    e.preventDefault();
    setIsDragging(false);
    const file = e.dataTransfer.files?.[0];
    if (file) void runScanFile(file);
  }

  return (
    <div
      onDragOver={(e) => {
        e.preventDefault();
        setIsDragging(true);
      }}
      onDragLeave={() => setIsDragging(false)}
      onDrop={onDrop}
      className={`space-y-3 rounded-xl border p-3.5 transition ${
        isDragging
          ? "border-emerald-300 bg-emerald-500/20"
          : "border-emerald-400/35 bg-gradient-to-br from-emerald-950/45 via-[#06184a]/90 to-[#040f30]/95"
      }`}
    >
      <input
        ref={cameraRef}
        type="file"
        accept="image/*"
        capture="environment"
        onChange={onFileSelected}
        className="hidden"
      />
      <input
        ref={uploadRef}
        type="file"
        accept="image/*"
        onChange={onFileSelected}
        className="hidden"
      />

      <div className="flex flex-col gap-2.5 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex min-w-0 items-center gap-2">
          <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-emerald-500/25 text-emerald-300 ring-1 ring-emerald-400/40">
            <CameraIcon className="h-4 w-4" />
          </span>
          <div className="min-w-0">
            <p className="text-xs font-extrabold text-white">
              Quick Auto-Set from Schedule Photo
            </p>
            <p className="text-[10.5px] text-emerald-200/80">
              Extracts all matches in your schedule photo automatically (all teams).
            </p>
          </div>
        </div>

        <div className="grid grid-cols-2 gap-1.5 sm:flex sm:shrink-0 sm:items-center">
          <button
            type="button"
            disabled={scanning || disabled}
            onClick={() => cameraRef.current?.click()}
            className="inline-flex items-center justify-center gap-1.5 rounded-lg bg-gradient-to-r from-emerald-600 to-teal-500 px-3 py-2 text-xs font-bold text-white shadow-[0_0_14px_rgba(16,185,129,0.4)] transition hover:from-emerald-500 hover:to-teal-400 disabled:opacity-50 sm:py-1.5"
          >
            <CameraIcon className="h-3.5 w-3.5 shrink-0" />
            Take Photo
          </button>
          <button
            type="button"
            disabled={scanning || disabled}
            onClick={() => uploadRef.current?.click()}
            className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-sky-400/40 bg-sky-500/15 px-3 py-2 text-xs font-bold text-sky-100 transition hover:bg-sky-500/30 disabled:opacity-50 sm:py-1.5"
          >
            <UploadIcon className="h-3.5 w-3.5 shrink-0" />
            Upload Photo
          </button>
        </div>
      </div>

      {/* Compact Scan Controls */}
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2 border-t border-blue-400/15 pt-2.5 text-[11px]">
        <div className="flex items-center gap-1.5">
          <span className="font-semibold text-blue-200/80">Division on photo:</span>
          <input
            type="text"
            value={divisionLabel}
            onChange={(e) => setDivisionLabel(e.target.value)}
            placeholder={defaultCategory}
            className="w-28 rounded-lg border border-blue-400/25 bg-[#040f30] px-2 py-1 text-[11px] font-bold text-sky-200 placeholder:text-blue-300/45 focus:border-sky-400 focus:outline-none"
          />
        </div>

        <button
          type="button"
          onClick={() => setAutoSave((v) => !v)}
          className="inline-flex cursor-pointer items-center gap-1.5 font-semibold text-emerald-100"
        >
          <span
            className={`flex h-4 w-4 items-center justify-center rounded border transition ${
              autoSave
                ? "border-emerald-300 bg-emerald-500 text-white"
                : "border-blue-400/45 bg-[#040f30]"
            }`}
          >
            {autoSave && <CheckIcon className="h-3 w-3" />}
          </span>
          Auto-save immediately
        </button>

        <button
          type="button"
          onClick={() => setOnlyAlab((v) => !v)}
          className="inline-flex cursor-pointer items-center gap-1.5 font-semibold text-blue-100"
        >
          <span
            className={`flex h-4 w-4 items-center justify-center rounded border transition ${
              onlyAlab
                ? "border-sky-300 bg-sky-500 text-white"
                : "border-blue-400/45 bg-[#040f30]"
            }`}
          >
            {onlyAlab && <CheckIcon className="h-3 w-3" />}
          </span>
          Only ALAB matches
        </button>
      </div>

      {/* Live Scanning State */}
      {scanning && (
        <div className="flex items-center gap-3 rounded-lg border border-sky-400/35 bg-sky-500/15 px-3 py-2 text-xs text-sky-100">
          {thumbUrl && (
            /* eslint-disable-next-line @next/next/no-img-element */
            <img
              src={thumbUrl}
              alt="Scanning preview"
              className="h-10 w-10 shrink-0 rounded-md border border-sky-300/40 object-cover"
            />
          )}
          <div className="flex items-center gap-2 font-semibold">
            <RefreshIcon className="h-4 w-4 shrink-0 animate-spin text-sky-300" />
            <span>
              Reading {divisionLabel.trim() || defaultCategory} schedule from photo...
            </span>
          </div>
        </div>
      )}

      {!scanning && statusMsg && (
        <div className="rounded-lg border border-emerald-400/40 bg-emerald-500/15 px-3 py-2 text-xs font-semibold text-emerald-200">
          {statusMsg}
        </div>
      )}

      {!scanning && errorMsg && (
        <div className="space-y-1.5 rounded-lg border border-rose-400/40 bg-rose-500/15 px-3 py-2 text-xs text-rose-100">
          <p className="font-semibold">{errorMsg}</p>
          {activationUrl && (
            <a
              href={activationUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1 rounded-md border border-amber-300/50 bg-amber-500/20 px-2.5 py-1 text-[11px] font-bold text-amber-100 hover:bg-amber-500/35"
            >
              Enable Vertex AI API in Google Cloud ↗
            </a>
          )}
        </div>
      )}
    </div>
  );
}
