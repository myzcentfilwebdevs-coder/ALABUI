"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { CalendarIcon, ChevronDownIcon } from "@/components/icons";

interface CustomMonthPickerProps {
  value: string; // YYYY-MM or ""
  onChange: (value: string) => void;
  placeholder?: string;
  ariaLabel?: string;
  disabled?: boolean;
  size?: "xs" | "sm" | "md";
  className?: string;
}

const MONTH_NAMES = [
  "January",
  "February",
  "March",
  "April",
  "May",
  "June",
  "July",
  "August",
  "September",
  "October",
  "November",
  "December",
] as const;

const MONTH_SHORT = [
  "Jan",
  "Feb",
  "Mar",
  "Apr",
  "May",
  "Jun",
  "Jul",
  "Aug",
  "Sep",
  "Oct",
  "Nov",
  "Dec",
] as const;

function pad2(n: number): string {
  return String(n).padStart(2, "0");
}

function getLocalCurrentMonth(): { year: number; month0: number; iso: string } {
  const now = new Date();
  const year = now.getFullYear();
  const month0 = now.getMonth();
  return { year, month0, iso: `${year}-${pad2(month0 + 1)}` };
}

function parseMonthISO(iso: string): { year: number; month0: number } | null {
  const m = /^(\d{4})-(\d{2})/.exec((iso || "").trim());
  if (!m) return null;
  const year = Number(m[1]);
  const month0 = Number(m[2]) - 1;
  if (!Number.isFinite(year) || month0 < 0 || month0 > 11) return null;
  return { year, month0 };
}

function toMonthISO(year: number, month0: number): string {
  return `${year}-${pad2(month0 + 1)}`;
}

function formatDisplayMonth(iso: string): string {
  const parsed = parseMonthISO(iso);
  if (!parsed) return "";
  return `${MONTH_NAMES[parsed.month0]} ${parsed.year}`;
}

export default function CustomMonthPicker({
  value,
  onChange,
  placeholder = "Select month...",
  ariaLabel,
  disabled = false,
  size = "sm",
  className = "",
}: CustomMonthPickerProps) {
  const initialParsed = parseMonthISO(value);

  const [open, setOpen] = useState(false);
  const [currentMonthISO, setCurrentMonthISO] = useState("");
  const [viewYear, setViewYear] = useState(initialParsed?.year ?? 2026);
  const [pickingYear, setPickingYear] = useState(false);

  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const popoverRef = useRef<HTMLDivElement | null>(null);
  const [pos, setPos] = useState<{ top: number; left: number; width: number } | null>(null);

  const updatePosition = useCallback(() => {
    const btn = triggerRef.current;
    if (!btn) return;
    const rect = btn.getBoundingClientRect();
    const viewportW = window.innerWidth;
    const viewportH = window.innerHeight;
    const popWidth = Math.min(284, Math.max(248, viewportW - 16));
    const estHeight = 278;

    const spaceBelow = viewportH - rect.bottom - 10;
    const spaceAbove = rect.top - 10;
    const openUpward = spaceBelow < estHeight && spaceAbove > spaceBelow;

    const top = openUpward
      ? Math.max(8, rect.top - estHeight - 8)
      : Math.min(Math.max(8, rect.bottom + 8), Math.max(8, viewportH - estHeight - 8));

    let left = rect.left;
    if (left + popWidth > viewportW - 8) {
      left = rect.right - popWidth;
    }
    left = Math.min(Math.max(8, left), Math.max(8, viewportW - popWidth - 8));

    setPos({ top, left, width: popWidth });
  }, []);

  useEffect(() => {
    if (!open) return;

    function handleClickOutside(e: MouseEvent) {
      const target = e.target as Node;
      if (triggerRef.current?.contains(target) || popoverRef.current?.contains(target)) {
        return;
      }
      setOpen(false);
      setPickingYear(false);
    }

    function handleKeyDown(e: KeyboardEvent) {
      if (e.key === "Escape") {
        setOpen(false);
        setPickingYear(false);
        triggerRef.current?.focus();
      }
    }

    document.addEventListener("mousedown", handleClickOutside);
    document.addEventListener("keydown", handleKeyDown);
    window.addEventListener("resize", updatePosition);
    window.addEventListener("scroll", updatePosition, true);

    return () => {
      document.removeEventListener("mousedown", handleClickOutside);
      document.removeEventListener("keydown", handleKeyDown);
      window.removeEventListener("resize", updatePosition);
      window.removeEventListener("scroll", updatePosition, true);
    };
  }, [open, updatePosition]);

  const parsedValue = parseMonthISO(value);
  const displayText = formatDisplayMonth(value);

  function handleToggle() {
    if (disabled) return;
    if (!open) {
      const now = getLocalCurrentMonth();
      setCurrentMonthISO(now.iso);
      const parsed = parseMonthISO(value) ?? { year: now.year, month0: now.month0 };
      setViewYear(parsed.year);
      setPickingYear(false);
      updatePosition();
      setOpen(true);
    } else {
      setOpen(false);
      setPickingYear(false);
    }
  }

  function handleSelectMonth(month0: number) {
    onChange(toMonthISO(viewYear, month0));
    setOpen(false);
    setPickingYear(false);
  }

  function handleThisMonth() {
    const now = getLocalCurrentMonth();
    setViewYear(now.year);
    onChange(now.iso);
    setOpen(false);
    setPickingYear(false);
  }

  const sizeClass =
    size === "xs"
      ? "rounded-lg px-2.5 py-1.5 text-xs"
      : size === "sm"
      ? "rounded-xl px-3 py-2 text-xs"
      : "rounded-xl px-3.5 py-2.5 text-sm";

  const baseYear = parseMonthISO(currentMonthISO)?.year ?? viewYear;
  const yearOptions = Array.from({ length: 12 }, (_, i) => baseYear + 3 - i);

  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        disabled={disabled}
        aria-label={ariaLabel || "Select billing month"}
        aria-haspopup="dialog"
        aria-expanded={open}
        onClick={handleToggle}
        className={`group inline-flex w-full items-center justify-between gap-2 border text-left font-semibold transition focus:outline-none disabled:cursor-not-allowed disabled:opacity-55 ${sizeClass} ${
          open
            ? "border-sky-400 bg-gradient-to-r from-[#091f5c] via-[#07194c] to-[#0a2368] text-white shadow-[0_0_20px_rgba(56,189,248,0.45)] ring-1 ring-sky-300/40"
            : "border-blue-400/30 bg-[#041034]/95 text-blue-50 hover:border-sky-400/60 hover:bg-[#07194c]"
        } ${className}`}
      >
        <span className={`truncate ${displayText ? "text-white" : "text-blue-300/55"}`}>
          {displayText || placeholder}
        </span>
        <CalendarIcon
          className={`h-4 w-4 shrink-0 transition ${
            open ? "text-sky-200" : "text-sky-300/85 group-hover:text-white"
          }`}
        />
      </button>

      {open &&
        pos &&
        typeof document !== "undefined" &&
        createPortal(
          <div
            ref={popoverRef}
            role="dialog"
            aria-label={ariaLabel || "Month picker"}
            style={{
              position: "fixed",
              top: pos.top,
              left: pos.left,
              width: pos.width,
              zIndex: 9999,
            }}
            className="relative overflow-hidden rounded-2xl border border-sky-400/65 bg-gradient-to-b from-[#0b2a82] via-[#071b58] to-[#041038] p-3.5 shadow-[0_22px_54px_rgba(2,8,28,0.92),0_0_32px_rgba(56,189,248,0.38)] backdrop-blur-xl"
          >
            {/* Top & bottom cyan light accents */}
            <div className="pointer-events-none absolute inset-x-8 top-0 h-px bg-gradient-to-r from-transparent via-sky-300/90 to-transparent" />
            <div className="pointer-events-none absolute inset-x-8 bottom-0 h-px bg-gradient-to-r from-transparent via-sky-400/75 to-transparent" />

            {/* Header: < 2026 v > */}
            <div className="mb-3 flex items-center justify-between gap-2">
              <button
                type="button"
                aria-label="Previous year"
                onClick={() => setViewYear((y) => y - 1)}
                className="flex h-8 w-8 items-center justify-center rounded-lg border border-sky-400/30 bg-[#06184c]/90 text-sm font-bold text-sky-100 transition hover:border-sky-300 hover:bg-blue-600/45 hover:text-white"
              >
                ‹
              </button>

              <button
                type="button"
                onClick={() => setPickingYear((v) => !v)}
                className="inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1 text-sm font-extrabold tracking-tight text-white transition hover:bg-blue-500/25"
              >
                <span>{viewYear}</span>
                <ChevronDownIcon
                  className={`h-3.5 w-3.5 text-sky-200 transition-transform duration-150 ${
                    pickingYear ? "rotate-180" : ""
                  }`}
                />
              </button>

              <button
                type="button"
                aria-label="Next year"
                onClick={() => setViewYear((y) => y + 1)}
                className="flex h-8 w-8 items-center justify-center rounded-lg border border-sky-400/30 bg-[#06184c]/90 text-sm font-bold text-sky-100 transition hover:border-sky-300 hover:bg-blue-600/45 hover:text-white"
              >
                ›
              </button>
            </div>

            {pickingYear ? (
              <div className="mb-3 grid grid-cols-3 gap-1.5">
                {yearOptions.map((yr) => {
                  const active = yr === viewYear;
                  return (
                    <button
                      key={yr}
                      type="button"
                      onClick={() => {
                        setViewYear(yr);
                        setPickingYear(false);
                      }}
                      className={`rounded-lg py-2 text-xs font-bold transition ${
                        active
                          ? "border border-sky-200/85 bg-gradient-to-b from-sky-400 via-blue-500 to-blue-600 text-white shadow-[0_0_16px_rgba(56,189,248,0.7)]"
                          : "border border-blue-400/20 bg-[#051440]/80 text-blue-100 hover:border-sky-400/50 hover:bg-blue-500/30 hover:text-white"
                      }`}
                    >
                      {yr}
                    </button>
                  );
                })}
              </div>
            ) : (
              <div className="mb-3 grid grid-cols-3 gap-1.5">
                {MONTH_SHORT.map((label, idx) => {
                  const iso = toMonthISO(viewYear, idx);
                  const isSelected =
                    parsedValue !== null &&
                    parsedValue.year === viewYear &&
                    parsedValue.month0 === idx;
                  const isCurrent = iso === currentMonthISO;
                  return (
                    <button
                      key={label}
                      type="button"
                      onClick={() => handleSelectMonth(idx)}
                      className={`rounded-lg py-2 text-xs transition ${
                        isSelected
                          ? "border border-sky-200/85 bg-gradient-to-b from-sky-400 via-blue-500 to-blue-600 font-extrabold text-white shadow-[0_0_18px_rgba(56,189,248,0.8)]"
                          : isCurrent
                          ? "border border-sky-400/65 bg-sky-500/20 font-bold text-sky-100 hover:bg-sky-500/35"
                          : "border border-blue-400/20 bg-[#051440]/80 font-semibold text-blue-100 hover:border-sky-400/50 hover:bg-blue-500/30 hover:text-white"
                      }`}
                    >
                      {label}
                    </button>
                  );
                })}
              </div>
            )}

            {/* Footer: Quick jump to current month */}
            <div className="flex items-center justify-between gap-2 border-t border-sky-400/20 pt-2.5">
              <span className="text-[11px] font-medium text-blue-200/75">
                {displayText || "Choose month"}
              </span>
              <button
                type="button"
                onClick={handleThisMonth}
                className="inline-flex items-center gap-1.5 rounded-xl border border-sky-300/80 bg-gradient-to-r from-blue-600 via-sky-500 to-blue-500 px-3 py-1.5 text-xs font-bold text-white shadow-[0_0_18px_rgba(56,189,248,0.6)] transition hover:brightness-110"
              >
                <CalendarIcon className="h-3.5 w-3.5" />
                This Month
              </button>
            </div>
          </div>,
          document.body
        )}
    </>
  );
}
