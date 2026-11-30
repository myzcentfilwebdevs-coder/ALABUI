"use client";

import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { createPortal } from "react-dom";
import { CheckIcon, ChevronDownIcon, CloseIcon, SearchIcon } from "@/components/icons";

export interface CustomSelectOption {
  value: string;
  label: string;
  sublabel?: string;
  keywords?: string;
  icon?: ReactNode;
  disabled?: boolean;
}

interface CustomSelectProps {
  value: string;
  onChange: (value: string) => void;
  options: CustomSelectOption[];
  placeholder?: string;
  leadingIcon?: ReactNode;
  ariaLabel?: string;
  disabled?: boolean;
  size?: "xs" | "sm" | "md";
  pill?: boolean;
  className?: string;
  menuMinWidth?: number;
  searchable?: boolean;
  searchPlaceholder?: string;
  emptyMessage?: string;
}

export default function CustomSelect({
  value,
  onChange,
  options,
  placeholder = "Select...",
  leadingIcon,
  ariaLabel,
  disabled = false,
  size = "md",
  pill = false,
  className = "",
  menuMinWidth,
  searchable = false,
  searchPlaceholder = "Search...",
  emptyMessage = "No matching options",
}: CustomSelectProps) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const menuRef = useRef<HTMLDivElement | null>(null);
  const searchInputRef = useRef<HTMLInputElement | null>(null);
  const [menuStyle, setMenuStyle] = useState<{
    top: number;
    left: number;
    width: number;
    maxHeight: number;
  } | null>(null);

  const selectedOption = useMemo(
    () => options.find((o) => o.value === value) ?? null,
    [options, value]
  );

  const filteredOptions = useMemo(() => {
    if (!searchable) return options;
    const q = query.trim().toLowerCase();
    if (!q) return options;
    return options.filter((opt) => {
      const hay = `${opt.label} ${opt.sublabel ?? ""} ${opt.keywords ?? ""}`.toLowerCase();
      return hay.includes(q);
    });
  }, [options, query, searchable]);

  const updatePosition = useCallback(() => {
    const btn = triggerRef.current;
    if (!btn) return;
    const rect = btn.getBoundingClientRect();
    const viewportH = window.innerHeight;
    const viewportW = window.innerWidth;
    const width = Math.min(Math.max(rect.width, menuMinWidth ?? 0), viewportW - 16);

    const spaceBelow = viewportH - rect.bottom - 12;
    const spaceAbove = rect.top - 12;
    const maxCap = searchable ? 340 : 264;
    const searchChrome = searchable ? 56 : 12;
    const estHeight = Math.min(maxCap, options.length * 46 + searchChrome);

    const openUpward = spaceBelow < Math.min(estHeight, 210) && spaceAbove > spaceBelow;
    const maxHeight = Math.max(150, Math.min(maxCap, openUpward ? spaceAbove : spaceBelow));
    const top = openUpward
      ? Math.max(8, rect.top - Math.min(estHeight, maxHeight) - 6)
      : rect.bottom + 6;
    const left = Math.min(Math.max(8, rect.left), Math.max(8, viewportW - width - 8));

    setMenuStyle({ top, left, width, maxHeight });
  }, [menuMinWidth, options.length, searchable]);

  useEffect(() => {
    if (!open) return;

    let rafId = 0;
    if (searchable) {
      rafId = window.requestAnimationFrame(() => {
        searchInputRef.current?.focus();
      });
    }

    function handleClickOutside(e: MouseEvent) {
      const target = e.target as Node;
      if (
        triggerRef.current?.contains(target) ||
        menuRef.current?.contains(target)
      ) {
        return;
      }
      setOpen(false);
    }

    function handleKeyDown(e: KeyboardEvent) {
      if (e.key === "Escape") {
        setOpen(false);
        triggerRef.current?.focus();
      }
    }

    function handleReposition(e?: Event) {
      if (e?.target && menuRef.current?.contains(e.target as Node)) {
        return;
      }
      updatePosition();
    }

    document.addEventListener("mousedown", handleClickOutside);
    document.addEventListener("keydown", handleKeyDown);
    window.addEventListener("resize", handleReposition);
    window.addEventListener("scroll", handleReposition, true);

    return () => {
      if (rafId) window.cancelAnimationFrame(rafId);
      document.removeEventListener("mousedown", handleClickOutside);
      document.removeEventListener("keydown", handleKeyDown);
      window.removeEventListener("resize", handleReposition);
      window.removeEventListener("scroll", handleReposition, true);
    };
  }, [open, searchable, updatePosition]);

  const radiusClass = pill ? "rounded-full" : size === "xs" ? "rounded-lg" : "rounded-xl";
  const sizeClass =
    size === "xs"
      ? `${radiusClass} px-2.5 py-1.5 text-xs`
      : size === "sm"
      ? `${radiusClass} px-3 py-2 text-xs`
      : `${radiusClass} px-3.5 py-2.5 text-sm`;

  const displayIcon = selectedOption?.icon ?? leadingIcon;

  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        disabled={disabled}
        aria-label={ariaLabel}
        aria-haspopup="listbox"
        aria-expanded={open}
        onClick={() => {
          if (disabled) return;
          if (!open) {
            setQuery("");
            updatePosition();
            setOpen(true);
          } else {
            setOpen(false);
          }
        }}
        className={`group inline-flex items-center justify-between gap-2 border text-left font-semibold transition focus:outline-none disabled:cursor-not-allowed disabled:opacity-55 ${sizeClass} ${
          open
            ? "border-sky-400 bg-gradient-to-r from-[#091f5c] via-[#07194c] to-[#0a2368] text-white shadow-[0_0_20px_rgba(56,189,248,0.4)] ring-1 ring-sky-300/35"
            : "border-blue-400/30 bg-[#041034]/95 text-blue-50 hover:border-sky-400/60 hover:bg-[#07194c]"
        } ${className}`}
      >
        <span className="flex min-w-0 items-center gap-2">
          {displayIcon && (
            <span className="flex shrink-0 items-center justify-center text-sky-300">
              {displayIcon}
            </span>
          )}
          <span className={`truncate ${selectedOption ? "text-white" : "text-blue-300/55"}`}>
            {selectedOption ? selectedOption.label : placeholder}
          </span>
        </span>

        <ChevronDownIcon
          className={`h-4 w-4 shrink-0 text-sky-300/85 transition-transform duration-150 ${
            open ? "rotate-180 text-sky-200" : "group-hover:text-white"
          }`}
        />
      </button>

      {open &&
        menuStyle &&
        typeof document !== "undefined" &&
        createPortal(
          <div
            ref={menuRef}
            role="listbox"
            style={{
              position: "fixed",
              top: menuStyle.top,
              left: menuStyle.left,
              width: menuStyle.width,
              maxHeight: menuStyle.maxHeight,
              zIndex: 9999,
            }}
            className="flex flex-col overflow-hidden rounded-xl border border-sky-400/55 bg-gradient-to-b from-[#0b2675] via-[#071952] to-[#041038] shadow-[0_18px_46px_rgba(2,8,28,0.92),0_0_28px_rgba(56,189,248,0.3)] backdrop-blur-xl"
          >
            {searchable && (
              <div className="shrink-0 border-b border-sky-400/25 bg-[#06184c]/95 p-2">
                <div className="relative flex items-center">
                  <SearchIcon className="pointer-events-none absolute left-2.5 h-3.5 w-3.5 text-sky-300/80" />
                  <input
                    ref={searchInputRef}
                    type="text"
                    value={query}
                    onChange={(e) => setQuery(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter") {
                        e.preventDefault();
                        const first = filteredOptions.find((o) => !o.disabled);
                        if (first) {
                          onChange(first.value);
                          setOpen(false);
                        }
                      }
                    }}
                    placeholder={searchPlaceholder}
                    className="w-full rounded-lg border border-sky-400/35 bg-[#030d2c] py-1.5 pl-8 pr-7 text-xs font-medium text-white placeholder:text-blue-300/55 focus:border-sky-300 focus:outline-none focus:ring-1 focus:ring-sky-400/40"
                  />
                  {query && (
                    <button
                      type="button"
                      onClick={() => {
                        setQuery("");
                        searchInputRef.current?.focus();
                      }}
                      aria-label="Clear search"
                      className="absolute right-1.5 rounded p-0.5 text-blue-300/75 hover:bg-white/10 hover:text-white"
                    >
                      <CloseIcon className="h-3.5 w-3.5" />
                    </button>
                  )}
                </div>
                {query.trim() && (
                  <p className="mt-1 px-0.5 text-[10px] font-medium text-sky-200/75">
                    Showing {filteredOptions.length} of {options.length}
                  </p>
                )}
              </div>
            )}

            <div className="sidebar-scroll flex-1 overflow-y-auto p-1.5">
              {filteredOptions.length === 0 ? (
                <div className="px-3 py-3 text-center text-xs text-blue-200/70">
                  {options.length === 0 ? "No options" : emptyMessage}
                </div>
              ) : (
                filteredOptions.map((opt) => {
                  const isSelected = opt.value === value;
                  return (
                    <button
                      key={opt.value}
                      type="button"
                      role="option"
                      aria-selected={isSelected}
                      disabled={opt.disabled}
                      onClick={() => {
                        if (opt.disabled) return;
                        onChange(opt.value);
                        setOpen(false);
                      }}
                      className={`flex w-full items-center justify-between gap-2.5 rounded-lg px-3 py-2 text-left text-xs font-semibold transition disabled:cursor-not-allowed disabled:opacity-45 sm:text-[13px] ${
                        isSelected
                          ? "bg-gradient-to-r from-sky-500 via-blue-500 to-blue-600 text-white shadow-[0_0_16px_rgba(56,189,248,0.5)]"
                          : "text-blue-100/90 hover:bg-blue-500/25 hover:text-white"
                      }`}
                    >
                      <span className="flex min-w-0 items-center gap-2.5">
                        {opt.icon && (
                          <span
                            className={`flex shrink-0 items-center justify-center ${
                              isSelected ? "text-white" : "text-sky-300"
                            }`}
                          >
                            {opt.icon}
                          </span>
                        )}
                        <span className="min-w-0">
                          <span className="block truncate">{opt.label}</span>
                          {opt.sublabel && (
                            <span
                              className={`block truncate text-[10px] font-normal ${
                                isSelected ? "text-blue-100" : "text-blue-300/70"
                              }`}
                            >
                              {opt.sublabel}
                            </span>
                          )}
                        </span>
                      </span>

                      {isSelected && <CheckIcon className="h-4 w-4 shrink-0 text-white" />}
                    </button>
                  );
                })
              )}
            </div>
          </div>,
          document.body
        )}
    </>
  );
}
