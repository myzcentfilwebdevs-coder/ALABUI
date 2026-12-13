"use client";

import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ChangeEvent,
  type DragEvent,
} from "react";
import {
  addTournamentMatches,
  getAuthToken,
  getLocalTodayISO,
  type CreateMatchPayload,
} from "@/lib/api";
import {
  CalendarIcon,
  CameraIcon,
  CheckIcon,
  CloseIcon,
  PlusIcon,
  RefreshIcon,
  TrashIcon,
  UploadIcon,
} from "@/components/icons";
import CustomDatePicker from "@/components/ui/CustomDatePicker";
import CustomSelect from "@/components/ui/CustomSelect";

interface ScanScheduleModalProps {
  open: boolean;
  tournamentId: number;
  tournamentTitle: string;
  tournamentStartDate: string;
  availableCategories: string[];
  initialCategory?: string;
  onClose: () => void;
  onSaved: (savedCount: number, savedCategories: string[]) => void;
}

interface EditableScannedMatch {
  key: string;
  selected: boolean;
  game_label: string;
  home_team: string;
  opponent: string;
  match_date: string;
  match_time: string;
  pitch: string;
  age_category: string;
  detected_category: string;
  remarks: string;
}

const QUICK_DIVISION_CHIPS = [
  "All Divisions",
  "U-8",
  "U-10",
  "U-12",
  "U-14",
  "U-15 Girls",
  "U-16",
  "U-18",
];

function makeRowKey(prefix: string): string {
  return `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
}

async function compressImageToDataUrl(file: File, maxDimension = 1800): Promise<{
  dataUrl: string;
  mimeType: string;
  sizeKB: number;
}> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error("Could not read selected image file."));
    reader.onload = () => {
      const originalDataUrl = String(reader.result ?? "");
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
          resolve({
            dataUrl: originalDataUrl,
            mimeType: file.type || "image/jpeg",
            sizeKB: Math.round(file.size / 1024),
          });
          return;
        }
        ctx.fillStyle = "#ffffff";
        ctx.fillRect(0, 0, targetW, targetH);
        ctx.drawImage(img, 0, 0, targetW, targetH);

        const compressed = canvas.toDataURL("image/jpeg", 0.86);
        const approxBytes = Math.round((compressed.length * 3) / 4);
        resolve({
          dataUrl: compressed,
          mimeType: "image/jpeg",
          sizeKB: Math.max(1, Math.round(approxBytes / 1024)),
        });
      };
      img.src = originalDataUrl;
    };
    reader.readAsDataURL(file);
  });
}

export default function ScanScheduleModal({
  open,
  tournamentId,
  tournamentTitle,
  tournamentStartDate,
  availableCategories,
  initialCategory,
  onClose,
  onSaved,
}: ScanScheduleModalProps) {
  const categories = useMemo(
    () =>
      availableCategories.length > 0
        ? availableCategories
        : ["U-8", "U-10", "U-12", "U-14", "U-16", "U-18", "Senior"],
    [availableCategories]
  );

  const cameraInputRef = useRef<HTMLInputElement | null>(null);
  const uploadInputRef = useRef<HTMLInputElement | null>(null);

  const [targetCategory, setTargetCategory] = useState<string>("");
  const [fallbackCategory, setFallbackCategory] = useState<string>(categories[0] || "U-12");
  const [onlyAlabMatches, setOnlyAlabMatches] = useState<boolean>(false);
  const [teamKeyword, setTeamKeyword] = useState<string>("ALAB");
  const [defaultDate, setDefaultDate] = useState<string>(
    tournamentStartDate || getLocalTodayISO()
  );

  const [previewDataUrl, setPreviewDataUrl] = useState<string | null>(null);
  const [previewMimeType, setPreviewMimeType] = useState<string>("image/jpeg");
  const [previewFileInfo, setPreviewFileInfo] = useState<string>("");
  const [showPhotoPreview, setShowPhotoPreview] = useState<boolean>(true);
  const [isDragging, setIsDragging] = useState<boolean>(false);

  const [scanning, setScanning] = useState<boolean>(false);
  const [saving, setSaving] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);
  const [activationUrl, setActivationUrl] = useState<string | null>(null);
  const [scanSummary, setScanSummary] = useState<string | null>(null);
  const [scanProvider, setScanProvider] = useState<string | null>(null);
  const [rows, setRows] = useState<EditableScannedMatch[]>([]);

  // Reset modal cleanly when opened
  useEffect(() => {
    if (!open) return;
    const t = setTimeout(() => {
      const initCat =
        initialCategory && initialCategory !== "all" ? initialCategory : "";
      setTargetCategory(initCat);
      setFallbackCategory(
        initCat && categories.includes(initCat) ? initCat : categories[0] || "U-12"
      );
      setOnlyAlabMatches(false);
      setTeamKeyword("ALAB");
      setDefaultDate(tournamentStartDate || getLocalTodayISO());
      setPreviewDataUrl(null);
      setPreviewFileInfo("");
      setShowPhotoPreview(true);
      setError(null);
      setActivationUrl(null);
      setScanSummary(null);
      setScanProvider(null);
      setRows([]);
    }, 0);
    return () => clearTimeout(t);
  }, [open, initialCategory, tournamentStartDate, categories]);

  const handleImageFile = useCallback(async (file: File) => {
    if (!file.type.startsWith("image/")) {
      setError("Please choose an image file (JPG, PNG, or WebP).");
      return;
    }
    setError(null);
    setActivationUrl(null);
    try {
      const { dataUrl, mimeType, sizeKB } = await compressImageToDataUrl(file);
      setPreviewDataUrl(dataUrl);
      setPreviewMimeType(mimeType);
      setPreviewFileInfo(`${file.name || "Schedule Photo"} (${sizeKB} KB)`);
      setRows([]);
      setScanSummary(null);
      setScanProvider(null);
      setShowPhotoPreview(true);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to prepare image.");
    }
  }, []);

  // Support Ctrl+V pasting screenshots directly into the modal!
  useEffect(() => {
    if (!open) return;
    function onPaste(e: ClipboardEvent) {
      const items = e.clipboardData?.items;
      if (!items) return;
      for (const item of Array.from(items)) {
        if (item.type.startsWith("image/")) {
          const file = item.getAsFile();
          if (file) {
            e.preventDefault();
            void handleImageFile(file);
            break;
          }
        }
      }
    }
    window.addEventListener("paste", onPaste);
    return () => window.removeEventListener("paste", onPaste);
  }, [open, handleImageFile]);

  function onFileInputChange(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (file) void handleImageFile(file);
    e.target.value = "";
  }

  function onDropFile(e: DragEvent<HTMLDivElement>) {
    e.preventDefault();
    setIsDragging(false);
    const file = e.dataTransfer.files?.[0];
    if (file) void handleImageFile(file);
  }

  function handleChipClick(chip: string) {
    if (chip === "All Divisions") {
      setTargetCategory("");
      return;
    }
    setTargetCategory(chip);
    const exactMatch = categories.find((c) => c.toLowerCase() === chip.toLowerCase());
    if (exactMatch) {
      setFallbackCategory(exactMatch);
    } else if (/15/i.test(chip)) {
      const u16 = categories.find((c) => /16/.test(c));
      if (u16) setFallbackCategory(u16);
    }
  }

  async function handleScanPhoto() {
    if (!previewDataUrl || scanning) return;
    const token = getAuthToken();
    if (!token) {
      setError("Please log in again before scanning a schedule.");
      return;
    }

    setScanning(true);
    setError(null);
    setActivationUrl(null);
    setScanSummary(null);
    setScanProvider(null);

    try {
      const res = await fetch("/api/tournaments/scan-schedule", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          imageBase64: previewDataUrl,
          mimeType: previewMimeType,
          targetCategory: targetCategory.trim(),
          fallbackCategory,
          availableCategories: categories,
          teamFilter: onlyAlabMatches ? teamKeyword.trim() || "ALAB" : "",
          defaultDate: defaultDate || tournamentStartDate || getLocalTodayISO(),
          tournamentTitle,
        }),
      });

      const data = (await res.json().catch(() => ({}))) as {
        message?: string;
        activationUrl?: string;
        provider?: string;
        notes?: string;
        matches?: Array<{
          game_label: string;
          home_team: string;
          opponent: string;
          match_date: string;
          match_time: string;
          pitch: string;
          age_category: string;
          detected_category: string;
          remarks: string;
        }>;
      };

      if (!res.ok) {
        setError(data.message || `Schedule scan failed (HTTP ${res.status}).`);
        if (data.activationUrl) setActivationUrl(data.activationUrl);
        return;
      }

      const extracted = (data.matches ?? []).map((m, idx) => ({
        key: makeRowKey(`scan-${idx}`),
        selected: true,
        game_label: m.game_label || `Game ${idx + 1}`,
        home_team: m.home_team || (onlyAlabMatches ? "ALAB FC" : "Team A"),
        opponent: m.opponent || "",
        match_date: m.match_date || defaultDate || getLocalTodayISO(),
        match_time: m.match_time || "",
        pitch: m.pitch || "",
        age_category: categories.includes(m.age_category)
          ? m.age_category
          : fallbackCategory,
        detected_category: m.detected_category || targetCategory || fallbackCategory,
        remarks: m.remarks || "",
      }));

      setRows(extracted);
      setScanProvider(data.provider || null);
      setScanSummary(
        data.notes ||
          (extracted.length > 0
            ? `Found ${extracted.length} match${extracted.length === 1 ? "" : "es"} from your schedule photo.`
            : "No matching games were found in this photo. Try clearing the division/team filter or uploading a clearer crop.")
      );
      if (extracted.length > 0) {
        setShowPhotoPreview(false);
      }
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : "Network error while scanning the schedule image."
      );
    } finally {
      setScanning(false);
    }
  }

  function updateRow(key: string, patch: Partial<EditableScannedMatch>) {
    setRows((prev) => prev.map((r) => (r.key === key ? { ...r, ...patch } : r)));
  }

  function removeRow(key: string) {
    setRows((prev) => prev.filter((r) => r.key !== key));
  }

  function addBlankRow() {
    setRows((prev) => [
      ...prev,
      {
        key: makeRowKey("manual"),
        selected: true,
        game_label: `Game ${prev.length + 1}`,
        home_team: "ALAB FC",
        opponent: "",
        match_date: defaultDate || tournamentStartDate || getLocalTodayISO(),
        match_time: "",
        pitch: "",
        age_category: fallbackCategory,
        detected_category: targetCategory || fallbackCategory,
        remarks:
          targetCategory && targetCategory.toLowerCase() !== fallbackCategory.toLowerCase()
            ? targetCategory
            : "",
      },
    ]);
  }

  const selectedRows = useMemo(
    () => rows.filter((r) => r.selected && r.opponent.trim().length > 0),
    [rows]
  );

  async function handleSaveToSchedule() {
    if (saving || selectedRows.length === 0) return;
    setError(null);

    const payload: CreateMatchPayload[] = selectedRows.map((r, idx) => ({
      age_category: r.age_category || fallbackCategory,
      game_label: r.game_label.trim() || `Game ${idx + 1}`,
      home_team: r.home_team.trim() || "ALAB FC",
      opponent: r.opponent.trim(),
      match_date: r.match_date || defaultDate || tournamentStartDate || getLocalTodayISO(),
      match_time: r.match_time.trim(),
      pitch: r.pitch.trim(),
      remarks: r.remarks.trim(),
    }));

    setSaving(true);
    const res = await addTournamentMatches(tournamentId, payload);
    setSaving(false);

    if (res.ok) {
      const savedCats = Array.from(new Set(payload.map((p) => p.age_category)));
      onSaved(payload.length, savedCats);
      onClose();
    } else {
      setError(res.message || "Failed to save scanned matches to the tournament schedule.");
    }
  }

  if (!open) return null;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-2.5 sm:p-4">
      <div
        className="fixed inset-0 bg-slate-950/80 backdrop-blur-xs"
        onClick={() => !scanning && !saving && onClose()}
      />

      <div className="dash-card relative z-10 flex max-h-[93dvh] w-full max-w-4xl flex-col overflow-hidden rounded-2xl border border-sky-400/35 shadow-[0_24px_70px_-14px_rgba(37,99,235,0.55)]">
        {/* Header */}
        <div className="flex shrink-0 items-center justify-between gap-3 border-b border-blue-400/20 bg-gradient-to-r from-[#0a2368] via-[#07194e] to-[#05143f] px-4 py-3.5 sm:px-5 sm:py-4">
          <div className="flex items-center gap-3">
            <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br from-sky-400 to-blue-600 text-white shadow-[0_0_18px_rgba(56,189,248,0.55)]">
              <CameraIcon className="h-5 w-5" />
            </span>
            <div>
              <h3 className="text-sm font-extrabold text-white sm:text-base">
                Scan Schedule Photo — {tournamentTitle}
              </h3>
              <p className="text-[11px] text-blue-200/80 sm:text-xs">
                Take a photo or upload a screenshot of the schedule to auto-fill matches into your UI.
              </p>
            </div>
          </div>
          <button
            type="button"
            disabled={scanning || saving}
            onClick={onClose}
            aria-label="Close modal"
            className="rounded-lg p-1.5 text-blue-200 hover:bg-white/10 hover:text-white disabled:opacity-50"
          >
            <CloseIcon className="h-5 w-5" />
          </button>
        </div>

        {/* Body */}
        <div className="sidebar-scroll flex-1 space-y-4 overflow-y-auto p-4 sm:p-5">
          {/* Hidden camera & gallery inputs */}
          <input
            ref={cameraInputRef}
            type="file"
            accept="image/*"
            capture="environment"
            onChange={onFileInputChange}
            className="hidden"
          />
          <input
            ref={uploadInputRef}
            type="file"
            accept="image/*"
            onChange={onFileInputChange}
            className="hidden"
          />

          {/* Step 1: Scan Preferences */}
          <div className="space-y-3 rounded-xl border border-blue-400/20 bg-[#040f30]/85 p-3.5 sm:p-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="inline-flex items-center gap-1.5 text-[11px] font-extrabold uppercase tracking-wider text-sky-300">
                <span className="flex h-5 w-5 items-center justify-center rounded-full bg-sky-500/25 text-[10px] text-sky-200">
                  1
                </span>
                Division &amp; Filter Options
              </span>
              <span className="text-[11px] text-blue-200/70">
                Tip: You can also press <kbd className="rounded bg-blue-950 px-1.5 py-0.5 font-mono text-[10px] text-sky-200">Ctrl+V</kbd> to paste a screenshot
              </span>
            </div>

            {/* Quick Division Chips */}
            <div className="flex flex-wrap gap-1.5">
              {QUICK_DIVISION_CHIPS.map((chip) => {
                const active =
                  chip === "All Divisions"
                    ? targetCategory.trim() === ""
                    : targetCategory.trim().toLowerCase() === chip.toLowerCase();
                return (
                  <button
                    key={chip}
                    type="button"
                    onClick={() => handleChipClick(chip)}
                    className={`rounded-full border px-2.5 py-1 text-[11px] font-bold transition ${
                      active
                        ? "border-sky-300/80 bg-gradient-to-r from-blue-600 to-sky-500 text-white shadow-[0_0_12px_rgba(56,189,248,0.45)]"
                        : "border-blue-400/25 bg-[#06184a]/80 text-blue-200 hover:border-sky-400/55 hover:text-white"
                    }`}
                  >
                    {chip}
                  </button>
                );
              })}
            </div>

            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
              <div>
                <label className="mb-1 block text-[11px] font-semibold text-blue-200">
                  Division on Photo (e.g. U-15 Girls)
                </label>
                <input
                  type="text"
                  value={targetCategory}
                  onChange={(e) => setTargetCategory(e.target.value)}
                  placeholder="Leave blank for all divisions"
                  className="w-full rounded-xl border border-blue-400/25 bg-[#06184a] px-3 py-2 text-xs text-white placeholder:text-blue-200/45 focus:border-sky-400 focus:outline-none"
                />
              </div>

              <div>
                <label className="mb-1 block text-[11px] font-semibold text-blue-200">
                  Save Under Club Category
                </label>
                <CustomSelect
                  ariaLabel="Save under club category"
                  size="sm"
                  value={fallbackCategory}
                  onChange={setFallbackCategory}
                  options={categories.map((c) => ({ value: c, label: c }))}
                />
              </div>

              <div>
                <label className="mb-1 block text-[11px] font-semibold text-blue-200">
                  Default Match Date
                </label>
                <CustomDatePicker
                  ariaLabel="Default match date"
                  size="sm"
                  value={defaultDate}
                  onChange={(v) => setDefaultDate(v || defaultDate)}
                />
              </div>

              <div>
                <label className="mb-1 flex items-center justify-between text-[11px] font-semibold text-blue-200">
                  <span>Team Filter</span>
                  <button
                    type="button"
                    onClick={() => setOnlyAlabMatches((v) => !v)}
                    className={`rounded-full px-2 py-0.5 text-[10px] font-bold transition ${
                      onlyAlabMatches
                        ? "bg-emerald-500/25 text-emerald-200"
                        : "bg-blue-900/70 text-blue-200/75"
                    }`}
                  >
                    {onlyAlabMatches ? "Only ALAB" : "All Teams"}
                  </button>
                </label>
                <input
                  type="text"
                  disabled={!onlyAlabMatches}
                  value={teamKeyword}
                  onChange={(e) => setTeamKeyword(e.target.value)}
                  placeholder="ALAB"
                  className="w-full rounded-xl border border-blue-400/25 bg-[#06184a] px-3 py-2 text-xs font-semibold text-white placeholder:text-blue-200/45 focus:border-sky-400 focus:outline-none disabled:opacity-45"
                />
              </div>
            </div>
          </div>

          {/* Step 2: Capture / Upload Schedule Image */}
          <div
            onDragOver={(e) => {
              e.preventDefault();
              setIsDragging(true);
            }}
            onDragLeave={() => setIsDragging(false)}
            onDrop={onDropFile}
            className={`rounded-xl border-2 border-dashed p-4 transition ${
              isDragging
                ? "border-sky-400 bg-sky-500/15"
                : "border-blue-400/30 bg-[#040f30]/65"
            }`}
          >
            {!previewDataUrl ? (
              <div className="flex flex-col items-center py-4 text-center">
                <span className="flex h-12 w-12 items-center justify-center rounded-2xl bg-sky-500/15 text-sky-300 ring-1 ring-sky-400/35">
                  <CameraIcon className="h-6 w-6" />
                </span>
                <p className="mt-3 text-sm font-bold text-white">
                  Take a photo or upload the tournament schedule
                </p>
                <p className="mt-1 max-w-md text-xs text-blue-200/75">
                  Works with phone camera photos, Messenger/Facebook screenshots, or printed fixture tables.
                </p>
                <div className="mt-4 flex flex-wrap items-center justify-center gap-2.5">
                  <button
                    type="button"
                    onClick={() => cameraInputRef.current?.click()}
                    className="inline-flex items-center gap-1.5 rounded-xl bg-gradient-to-r from-blue-600 to-sky-400 px-4 py-2.5 text-xs font-bold text-white shadow-[0_0_18px_rgba(56,189,248,0.5)] transition hover:from-blue-500 hover:to-sky-300"
                  >
                    <CameraIcon className="h-4 w-4" />
                    Take Photo (Camera)
                  </button>
                  <button
                    type="button"
                    onClick={() => uploadInputRef.current?.click()}
                    className="inline-flex items-center gap-1.5 rounded-xl border border-sky-400/40 bg-sky-500/15 px-4 py-2.5 text-xs font-bold text-sky-100 transition hover:bg-sky-500/30"
                  >
                    <UploadIcon className="h-4 w-4" />
                    Upload Screenshot / Gallery
                  </button>
                </div>
              </div>
            ) : (
              <div className="space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2 text-xs">
                    <span className="rounded-lg bg-emerald-500/20 px-2 py-0.5 font-bold text-emerald-200">
                      Photo Ready
                    </span>
                    <span className="truncate font-medium text-blue-100">{previewFileInfo}</span>
                  </div>
                  <div className="flex flex-wrap items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => setShowPhotoPreview((v) => !v)}
                      className="rounded-lg border border-blue-400/30 bg-[#06184a] px-2.5 py-1 text-[11px] font-semibold text-blue-200 hover:text-white"
                    >
                      {showPhotoPreview ? "Hide Photo" : "Show Photo"}
                    </button>
                    <button
                      type="button"
                      onClick={() => cameraInputRef.current?.click()}
                      className="rounded-lg border border-blue-400/30 bg-[#06184a] px-2.5 py-1 text-[11px] font-semibold text-sky-200 hover:text-white"
                    >
                      Retake
                    </button>
                    <button
                      type="button"
                      onClick={() => uploadInputRef.current?.click()}
                      className="rounded-lg border border-blue-400/30 bg-[#06184a] px-2.5 py-1 text-[11px] font-semibold text-sky-200 hover:text-white"
                    >
                      Change
                    </button>
                    <button
                      type="button"
                      disabled={scanning}
                      onClick={() => void handleScanPhoto()}
                      className="inline-flex items-center gap-1.5 rounded-lg bg-gradient-to-r from-emerald-600 to-teal-500 px-3.5 py-1.5 text-xs font-bold text-white shadow-[0_0_16px_rgba(16,185,129,0.45)] transition hover:from-emerald-500 hover:to-teal-400 disabled:opacity-55"
                    >
                      <RefreshIcon className={`h-3.5 w-3.5 ${scanning ? "animate-spin" : ""}`} />
                      {scanning
                        ? "Scanning Schedule..."
                        : rows.length > 0
                        ? "Re-Scan Photo"
                        : "Scan & Extract Matches"}
                    </button>
                  </div>
                </div>

                {showPhotoPreview && (
                  <div className="overflow-hidden rounded-xl border border-blue-400/20 bg-slate-950/70">
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img
                      src={previewDataUrl}
                      alt="Tournament schedule preview"
                      className="mx-auto max-h-64 w-auto object-contain"
                    />
                  </div>
                )}
              </div>
            )}
          </div>

          {/* Error Banner */}
          {error && (
            <div
              role="alert"
              className="space-y-2 rounded-xl border border-rose-400/45 bg-rose-500/15 px-3.5 py-3 text-xs text-rose-100"
            >
              <p className="font-semibold">{error}</p>
              {activationUrl && (
                <a
                  href={activationUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1.5 rounded-lg border border-amber-300/50 bg-amber-500/20 px-3 py-1.5 text-[11px] font-bold text-amber-100 hover:bg-amber-500/35"
                >
                  Open Google Cloud Activation Page ↗
                </a>
              )}
            </div>
          )}

          {/* Scan Summary */}
          {scanSummary && (
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-sky-400/35 bg-sky-500/10 px-3.5 py-2.5 text-xs text-sky-100">
              <div className="flex items-center gap-2">
                <CalendarIcon className="h-4 w-4 shrink-0 text-sky-300" />
                <span>{scanSummary}</span>
              </div>
              {scanProvider && (
                <span className="rounded-full bg-blue-950/80 px-2.5 py-0.5 text-[10px] font-bold text-sky-300">
                  {scanProvider}
                </span>
              )}
            </div>
          )}

          {/* Step 3: Extracted Matches Editable List */}
          {rows.length > 0 && (
            <div className="space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="text-xs font-extrabold uppercase tracking-wider text-sky-300">
                  Extracted Matches ({selectedRows.length} of {rows.length} selected)
                </p>
                <button
                  type="button"
                  onClick={addBlankRow}
                  className="inline-flex items-center gap-1 rounded-lg border border-sky-400/35 bg-sky-500/15 px-2.5 py-1 text-[11px] font-bold text-sky-200 hover:bg-sky-500/30"
                >
                  <PlusIcon className="h-3.5 w-3.5" />
                  Add Row
                </button>
              </div>

              <div className="space-y-2.5">
                {rows.map((row) => (
                  <div
                    key={row.key}
                    className={`rounded-xl border p-3 transition ${
                      row.selected
                        ? "border-sky-400/35 bg-[#05143f]/90"
                        : "border-blue-400/15 bg-[#040f30]/55 opacity-60"
                    }`}
                  >
                    <div className="mb-2.5 flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          role="checkbox"
                          aria-checked={row.selected}
                          onClick={() => updateRow(row.key, { selected: !row.selected })}
                          className={`flex h-4 w-4 shrink-0 items-center justify-center rounded border transition ${
                            row.selected
                              ? "border-sky-300 bg-sky-500 text-white shadow-[0_0_10px_rgba(56,189,248,0.55)]"
                              : "border-blue-400/45 bg-[#040f30]"
                          }`}
                        >
                          {row.selected && <CheckIcon className="h-3 w-3" />}
                        </button>
                        <input
                          type="text"
                          value={row.game_label}
                          onChange={(e) => updateRow(row.key, { game_label: e.target.value })}
                          placeholder="Game 1"
                          className="w-28 rounded-lg border border-blue-400/25 bg-[#040f30] px-2.5 py-1 text-xs font-bold text-sky-200 focus:border-sky-400 focus:outline-none"
                        />
                        {row.detected_category &&
                          row.detected_category.toLowerCase() !== row.age_category.toLowerCase() && (
                            <span className="rounded-full border border-amber-400/40 bg-amber-500/15 px-2 py-0.5 text-[10px] font-bold text-amber-200">
                              Photo: {row.detected_category}
                            </span>
                          )}
                      </div>
                      <button
                        type="button"
                        onClick={() => removeRow(row.key)}
                        aria-label="Remove match row"
                        className="rounded-lg border border-rose-400/30 bg-rose-500/10 p-1.5 text-rose-300 hover:bg-rose-500/25 hover:text-white"
                      >
                        <TrashIcon className="h-3.5 w-3.5" />
                      </button>
                    </div>

                    <div className="grid gap-2.5 sm:grid-cols-2 lg:grid-cols-3">
                      <div>
                        <label className="mb-1 block text-[10px] font-semibold uppercase text-blue-200/75">
                          Team A
                        </label>
                        <input
                          type="text"
                          value={row.home_team}
                          onChange={(e) => updateRow(row.key, { home_team: e.target.value })}
                          placeholder="Team A name"
                          className="w-full rounded-lg border border-blue-400/25 bg-[#040f30] px-2.5 py-1.5 text-xs font-semibold text-white focus:border-sky-400 focus:outline-none"
                        />
                      </div>
                      <div>
                        <label className="mb-1 block text-[10px] font-semibold uppercase text-blue-200/75">
                          Team B *
                        </label>
                        <input
                          type="text"
                          value={row.opponent}
                          onChange={(e) => updateRow(row.key, { opponent: e.target.value })}
                          placeholder="Team B name"
                          className="w-full rounded-lg border border-blue-400/25 bg-[#040f30] px-2.5 py-1.5 text-xs font-bold text-white focus:border-sky-400 focus:outline-none"
                        />
                      </div>
                      <div>
                        <label className="mb-1 block text-[10px] font-semibold uppercase text-blue-200/75">
                          Club Category
                        </label>
                        <CustomSelect
                          ariaLabel="Match age category"
                          size="xs"
                          value={row.age_category}
                          onChange={(val) => updateRow(row.key, { age_category: val })}
                          options={categories.map((c) => ({ value: c, label: c }))}
                        />
                      </div>
                      <div>
                        <label className="mb-1 block text-[10px] font-semibold uppercase text-blue-200/75">
                          Date
                        </label>
                        <CustomDatePicker
                          ariaLabel="Match date"
                          size="sm"
                          value={row.match_date}
                          onChange={(val) =>
                            updateRow(row.key, { match_date: val || row.match_date })
                          }
                        />
                      </div>
                      <div className="grid grid-cols-2 gap-2">
                        <div>
                          <label className="mb-1 block text-[10px] font-semibold uppercase text-blue-200/75">
                            Time (24h)
                          </label>
                          <input
                            type="text"
                            value={row.match_time}
                            onChange={(e) => updateRow(row.key, { match_time: e.target.value })}
                            placeholder="08:30"
                            className="w-full rounded-lg border border-blue-400/25 bg-[#040f30] px-2.5 py-1.5 text-xs font-mono text-white focus:border-sky-400 focus:outline-none"
                          />
                        </div>
                        <div>
                          <label className="mb-1 block text-[10px] font-semibold uppercase text-blue-200/75">
                            Pitch
                          </label>
                          <input
                            type="text"
                            value={row.pitch}
                            onChange={(e) => updateRow(row.key, { pitch: e.target.value })}
                            placeholder="Pitch 1"
                            className="w-full rounded-lg border border-blue-400/25 bg-[#040f30] px-2.5 py-1.5 text-xs text-white focus:border-sky-400 focus:outline-none"
                          />
                        </div>
                      </div>
                      <div>
                        <label className="mb-1 block text-[10px] font-semibold uppercase text-blue-200/75">
                          Division / Remarks
                        </label>
                        <input
                          type="text"
                          value={row.remarks}
                          onChange={(e) => updateRow(row.key, { remarks: e.target.value })}
                          placeholder="e.g. U-15 Girls • Group A"
                          className="w-full rounded-lg border border-blue-400/25 bg-[#040f30] px-2.5 py-1.5 text-xs text-blue-100 focus:border-sky-400 focus:outline-none"
                        />
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="flex shrink-0 flex-wrap items-center justify-between gap-2.5 border-t border-blue-400/20 bg-[#040f30]/90 px-4 py-3 sm:px-5">
          <p className="text-xs text-blue-200/80">
            {rows.length > 0
              ? `Ready to save ${selectedRows.length} match${selectedRows.length === 1 ? "" : "es"} into ${tournamentTitle}`
              : "Upload or take a photo of the schedule, then click Scan & Extract Matches."}
          </p>
          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={scanning || saving}
              onClick={onClose}
              className="rounded-xl border border-blue-400/25 px-4 py-2 text-xs font-semibold text-blue-200 hover:bg-white/5 disabled:opacity-50"
            >
              Cancel
            </button>
            <button
              type="button"
              disabled={saving || scanning || selectedRows.length === 0}
              onClick={() => void handleSaveToSchedule()}
              className="inline-flex items-center gap-1.5 rounded-xl bg-gradient-to-r from-blue-600 to-sky-400 px-4 py-2 text-xs font-bold text-white shadow-[0_0_18px_rgba(56,189,248,0.5)] transition hover:from-blue-500 hover:to-sky-300 disabled:opacity-50"
            >
              <CheckIcon className="h-4 w-4" />
              {saving
                ? "Saving Schedule..."
                : `Save ${selectedRows.length} Match${selectedRows.length === 1 ? "" : "es"}`}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
