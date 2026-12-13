"use client";

import { useEffect, useMemo, useState, type FormEvent } from "react";
import {
  createPlayer,
  fetchParents,
  fetchSOAFees,
  type ParentOption,
  type SOAFeeItem,
} from "@/lib/api";
import {
  CalendarIcon,
  CloseIcon,
  JerseyIcon,
  LinkIcon,
  PlusIcon,
  ShieldIcon,
  UserIcon,
  UsersIcon,
} from "@/components/icons";
import CustomSelect, { type CustomSelectOption } from "@/components/ui/CustomSelect";
import CustomDatePicker from "@/components/ui/CustomDatePicker";

const AGE_CATEGORIES = ["U-8", "U-10", "U-12", "U-14", "U-16", "U-18", "Senior"] as const;
const POSITIONS = ["Forward", "Midfielder", "Defender", "Goalkeeper"] as const;
const GENDERS = ["Male", "Female"] as const;
const RELATIONSHIPS = ["Father", "Mother", "Guardian", "Relative"] as const;

function computeAgeFromBirthdate(birthdateISO: string): number | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(birthdateISO.trim());
  if (!match) return null;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const now = new Date();
  let age = now.getFullYear() - year;
  const mDiff = now.getMonth() + 1 - month;
  if (mDiff < 0 || (mDiff === 0 && now.getDate() < day)) {
    age -= 1;
  }
  return age >= 0 ? age : null;
}

function getAgeCategoryForAge(age: number): (typeof AGE_CATEGORIES)[number] {
  if (age <= 8) return "U-8";
  if (age <= 10) return "U-10";
  if (age <= 12) return "U-12";
  if (age <= 14) return "U-14";
  if (age <= 16) return "U-16";
  if (age <= 18) return "U-18";
  return "Senior";
}

interface AddPlayerModalProps {
  open: boolean;
  onClose: () => void;
  onCreated: () => void;
}

export default function AddPlayerModal({ open, onClose, onCreated }: AddPlayerModalProps) {
  const [firstName, setFirstName] = useState("");
  const [middleName, setMiddleName] = useState("");
  const [lastName, setLastName] = useState("");
  const [birthdate, setBirthdate] = useState("");
  const [computedAge, setComputedAge] = useState<number | null>(null);
  const [gender, setGender] = useState<string>("Male");
  const [ageCategory, setAgeCategory] = useState<string>("U-12");
  const [ageCategoryAuto, setAgeCategoryAuto] = useState(false);
  const [position, setPosition] = useState<string>("Midfielder");
  const [jerseyNumber, setJerseyNumber] = useState<string>("");
  const [isScholar, setIsScholar] = useState<boolean>(false);
  const [isGuest, setIsGuest] = useState<boolean>(false);
  const [trainingFeeId, setTrainingFeeId] = useState<string>("");
  const [trainingFeeOptions, setTrainingFeeOptions] = useState<SOAFeeItem[]>([]);

  function handleBirthdateChange(nextDate: string) {
    setBirthdate(nextDate);
    if (!nextDate.trim()) {
      setComputedAge(null);
      setAgeCategoryAuto(false);
      return;
    }
    const age = computeAgeFromBirthdate(nextDate);
    setComputedAge(age);
    if (age !== null) {
      setAgeCategory(getAgeCategoryForAge(age));
      setAgeCategoryAuto(true);
    } else {
      setAgeCategoryAuto(false);
    }
  }

  // Optional immediate parent link
  const [parents, setParents] = useState<ParentOption[]>([]);
  const [selectedParentId, setSelectedParentId] = useState<string>("");
  const [relationship, setRelationship] = useState<string>("Father");

  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<{ status?: number; message: string; endpoint?: string } | null>(null);

  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    async function loadParentOptions() {
      const [parentsRes, feesRes] = await Promise.all([fetchParents(), fetchSOAFees()]);
      if (!cancelled && parentsRes.ok) {
        setParents(parentsRes.data);
      }
      if (!cancelled && feesRes.ok) {
        setTrainingFeeOptions(
          feesRes.data.filter(
            (f) => f.billing_type === "bundle" || f.billing_type === "per_session"
          )
        );
      }
    }
    void loadParentOptions();
    return () => {
      cancelled = true;
    };
  }, [open]);

  const parentSelectOptions: CustomSelectOption[] = useMemo(
    () => [
      {
        value: "",
        label: "No parent linked (link later)",
        keywords: "none unlinked skip later",
        icon: <UsersIcon className="h-3.5 w-3.5 text-blue-300/75" />,
      },
      ...parents.map((p) => ({
        value: String(p.user_id),
        label: p.username ? `${p.full_name} (@${p.username})` : p.full_name,
        sublabel: p.email || undefined,
        keywords: [p.full_name, p.username, p.email, String(p.user_id)].filter(Boolean).join(" "),
        icon: <UserIcon className="h-3.5 w-3.5" />,
      })),
    ],
    [parents]
  );

  const relationshipOptions: CustomSelectOption[] = useMemo(
    () =>
      RELATIONSHIPS.map((rel) => ({
        value: rel,
        label: rel,
        icon:
          rel === "Guardian" ? (
            <ShieldIcon className="h-3.5 w-3.5" />
          ) : rel === "Mother" ? (
            <UserIcon className="h-3.5 w-3.5" />
          ) : (
            <UsersIcon className="h-3.5 w-3.5" />
          ),
      })),
    []
  );

  if (!open) return null;

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setError(null);

    if (!firstName.trim() || !lastName.trim()) {
      setError({ message: "First name and last name are required." });
      return;
    }

    if (birthdate.trim() && computeAgeFromBirthdate(birthdate) === null) {
      setError({ message: "Birthdate cannot be in the future." });
      return;
    }

    const jerseyNum = Number(jerseyNumber);
    if (!jerseyNumber.trim() || !Number.isInteger(jerseyNum) || jerseyNum < 0 || jerseyNum > 99) {
      setError({ message: "Enter a valid jersey number (0–99)." });
      return;
    }

    const chosenParent = selectedParentId
      ? parents.find((p) => String(p.user_id) === selectedParentId)
      : undefined;

    setSaving(true);
    const res = await createPlayer({
      first_name: firstName,
      middle_name: middleName.trim() || undefined,
      last_name: lastName,
      birthdate: birthdate.trim() || undefined,
      gender,
      age_category: ageCategory,
      position,
      jersey_number: jerseyNum,
      is_scholar: isScholar,
      is_guest: !isScholar && isGuest,
      player_type: isScholar ? "scholar" : isGuest ? "guest" : "regular",
      training_fee_id: !isScholar && Number(trainingFeeId) > 0 ? Number(trainingFeeId) : null,
      ...(chosenParent
        ? {
            parent_user_id: chosenParent.user_id,
            parent_name: chosenParent.full_name,
            relationship,
          }
        : {}),
    });
    setSaving(false);

    if (res.ok) {
      setFirstName("");
      setMiddleName("");
      setLastName("");
      setBirthdate("");
      setComputedAge(null);
      setAgeCategoryAuto(false);
      setJerseyNumber("");
      setIsScholar(false);
      setIsGuest(false);
      setTrainingFeeId("");
      setSelectedParentId("");
      setRelationship("Father");
      onCreated();
      onClose();
    } else {
      setError({
        status: res.status,
        message: res.message || "Failed to add player.",
        endpoint: res.endpoint,
      });
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-5">
      <div className="fixed inset-0 bg-slate-950/75 backdrop-blur-xs" onClick={onClose} />
      <div className="dash-card relative z-10 flex max-h-[92dvh] w-full max-w-2xl flex-col overflow-hidden rounded-2xl border border-sky-400/35 shadow-2xl">
        <div className="flex shrink-0 items-center justify-between border-b border-blue-400/20 bg-gradient-to-r from-[#0a2368] to-[#07184a] px-5 py-4 sm:px-6 sm:py-4.5">
          <div className="flex items-center gap-3.5">
            <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-blue-500/25 text-sky-300 ring-1 ring-sky-400/35">
              <JerseyIcon className="h-5 w-5" />
            </span>
            <div>
              <h3 className="text-lg font-bold text-white">Add New Player</h3>
              <p className="text-xs text-blue-200/75">Enroll a player into the ALAB FC roster</p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close modal"
            className="rounded-lg p-1.5 text-blue-200 hover:bg-white/10 hover:text-white"
          >
            <CloseIcon className="h-5 w-5" />
          </button>
        </div>

        <form
          method="post"
          onSubmit={handleSubmit}
          noValidate
          className="sidebar-scroll flex-1 space-y-4 overflow-y-auto p-5 sm:p-6"
        >
          {error && (
            <div
              role="alert"
              className="rounded-xl border border-rose-400/45 bg-rose-500/15 px-3.5 py-3 text-xs text-rose-100"
            >
              <div className="flex items-center gap-2 font-bold text-rose-200">
                {error.status !== undefined && error.status > 0 && (
                  <span className="rounded bg-rose-500/30 px-1.5 py-0.5 font-mono text-[10px] text-rose-100">
                    HTTP {error.status}
                  </span>
                )}
                <span>Unable to add player</span>
              </div>
              <p className="mt-1 leading-relaxed text-rose-200/90">{error.message}</p>
            </div>
          )}

          {/* Name Row: First, Middle (Optional), Last */}
          <div className="grid gap-3.5 sm:grid-cols-3">
            <div>
              <label className="mb-1.5 block text-xs font-semibold text-blue-200">First Name</label>
              <input
                type="text"
                required
                value={firstName}
                onChange={(e) => setFirstName(e.target.value)}
                placeholder="Miguel"
                className="w-full rounded-xl border border-blue-400/25 bg-[#040f30] px-3.5 py-2.5 text-sm text-white placeholder:text-blue-300/45 focus:border-sky-400 focus:outline-none"
              />
            </div>
            <div>
              <label className="mb-1.5 block text-xs font-semibold text-blue-200">
                Middle Name <span className="font-normal text-blue-300/60">(Opt.)</span>
              </label>
              <input
                type="text"
                value={middleName}
                onChange={(e) => setMiddleName(e.target.value)}
                placeholder="Santos"
                className="w-full rounded-xl border border-blue-400/25 bg-[#040f30] px-3.5 py-2.5 text-sm text-white placeholder:text-blue-300/45 focus:border-sky-400 focus:outline-none"
              />
            </div>
            <div>
              <label className="mb-1.5 block text-xs font-semibold text-blue-200">Last Name</label>
              <input
                type="text"
                required
                value={lastName}
                onChange={(e) => setLastName(e.target.value)}
                placeholder="Dela Cruz"
                className="w-full rounded-xl border border-blue-400/25 bg-[#040f30] px-3.5 py-2.5 text-sm text-white placeholder:text-blue-300/45 focus:border-sky-400 focus:outline-none"
              />
            </div>
          </div>

          {/* Birthdate + Gender */}
          <div className="grid gap-3.5 sm:grid-cols-2">
            <div>
              <div className="mb-1.5 flex items-center justify-between gap-2">
                <label className="flex items-center gap-1.5 text-xs font-semibold text-blue-200">
                  <CalendarIcon className="h-3.5 w-3.5 text-sky-400" />
                  Birthdate
                </label>
                {computedAge !== null ? (
                  <span className="rounded-full border border-sky-400/35 bg-sky-500/15 px-2 py-0.5 text-[10px] font-bold text-sky-200">
                    {computedAge} {computedAge === 1 ? "yr" : "yrs"} old
                  </span>
                ) : birthdate.trim() ? (
                  <span className="text-[10px] font-semibold text-amber-300">
                    Future date invalid
                  </span>
                ) : null}
              </div>
              <CustomDatePicker
                ariaLabel="Player birthdate"
                size="md"
                value={birthdate}
                onChange={handleBirthdateChange}
                placeholder="Select birthdate..."
              />
            </div>
            <div>
              <label className="mb-1.5 block text-xs font-semibold text-blue-200">Gender</label>
              <CustomSelect
                ariaLabel="Gender"
                value={gender}
                onChange={setGender}
                options={GENDERS.map((g) => ({ value: g, label: g }))}
                size="md"
                className="w-full"
              />
            </div>
          </div>

          {/* Age Category + Position + Jersey Number */}
          <div className="grid gap-3.5 sm:grid-cols-3">
            <div>
              <div className="mb-1.5 flex items-center justify-between gap-1.5">
                <label className="block text-xs font-semibold text-blue-200">Age Category</label>
                {ageCategoryAuto && (
                  <span className="rounded-full border border-emerald-400/35 bg-emerald-500/15 px-1.5 py-0.5 text-[9.5px] font-bold text-emerald-200">
                    Auto
                  </span>
                )}
              </div>
              <CustomSelect
                ariaLabel="Age Category"
                value={ageCategory}
                onChange={(val) => {
                  setAgeCategory(val);
                  setAgeCategoryAuto(false);
                }}
                options={AGE_CATEGORIES.map((cat) => ({ value: cat, label: cat }))}
                size="md"
                className="w-full"
              />
            </div>
            <div>
              <label className="mb-1.5 block text-xs font-semibold text-blue-200">Position</label>
              <CustomSelect
                ariaLabel="Position"
                value={position}
                onChange={setPosition}
                options={POSITIONS.map((pos) => ({ value: pos, label: pos }))}
                size="md"
                className="w-full"
              />
            </div>
            <div>
              <label className="mb-1.5 block text-xs font-semibold text-blue-200">Jersey #</label>
              <input
                type="number"
                min={0}
                max={99}
                required
                value={jerseyNumber}
                onChange={(e) => setJerseyNumber(e.target.value)}
                placeholder="10"
                className="w-full rounded-xl border border-blue-400/25 bg-[#040f30] px-3.5 py-2.5 text-sm font-bold text-white placeholder:text-blue-300/45 focus:border-sky-400 focus:outline-none"
              />
            </div>
          </div>

          {/* Player Type: Regular vs Full Scholar vs Guest */}
          <div className="space-y-2 rounded-xl border border-blue-400/20 bg-[#030c28]/80 p-3.5">
            <div className="flex items-center justify-between gap-2">
              <label className="text-xs font-bold text-blue-100">Player Classification</label>
              <span
                className={`rounded-full border px-2 py-0.5 text-[10px] font-bold ${
                  isScholar
                    ? "border-amber-400/50 bg-amber-500/20 text-amber-200"
                    : isGuest
                    ? "border-fuchsia-400/50 bg-fuchsia-500/20 text-fuchsia-200"
                    : "border-sky-400/35 bg-sky-500/15 text-sky-200"
                }`}
              >
                {isScholar ? "★ Full Scholar" : isGuest ? "Guest Player" : "Regular Player"}
              </span>
            </div>
            <div className="grid grid-cols-3 gap-2">
              <button
                type="button"
                onClick={() => {
                  setIsScholar(false);
                  setIsGuest(false);
                }}
                className={`rounded-xl border px-2.5 py-2 text-xs font-bold transition ${
                  !isScholar && !isGuest
                    ? "border-sky-400 bg-sky-500/20 text-white shadow-[0_0_14px_rgba(56,189,248,0.28)]"
                    : "border-blue-400/20 bg-[#040f30] text-blue-200/75 hover:border-blue-400/45 hover:text-white"
                }`}
              >
                Regular
              </button>
              <button
                type="button"
                onClick={() => {
                  setIsScholar(false);
                  setIsGuest(true);
                }}
                className={`rounded-xl border px-2.5 py-2 text-xs font-bold transition ${
                  isGuest && !isScholar
                    ? "border-fuchsia-400 bg-fuchsia-500/20 text-fuchsia-100 shadow-[0_0_14px_rgba(217,70,239,0.3)]"
                    : "border-blue-400/20 bg-[#040f30] text-blue-200/75 hover:border-fuchsia-400/45 hover:text-fuchsia-200"
                }`}
              >
                Guest
              </button>
              <button
                type="button"
                onClick={() => {
                  setIsScholar(true);
                  setIsGuest(false);
                  setTrainingFeeId("");
                }}
                className={`rounded-xl border px-2.5 py-2 text-xs font-bold transition ${
                  isScholar
                    ? "border-amber-400 bg-amber-500/20 text-amber-100 shadow-[0_0_16px_rgba(245,158,11,0.35)]"
                    : "border-blue-400/20 bg-[#040f30] text-blue-200/75 hover:border-amber-400/45 hover:text-amber-200"
                }`}
              >
                ★ Scholar
              </button>
            </div>
            {isGuest && !isScholar && (
              <p className="text-[11px] text-fuchsia-200/85">
                Guest players are billed per session or guest fee (not scholarship-exempt).
              </p>
            )}

            {!isScholar && (
              <div className="pt-1">
                <label className="mb-1 block text-[11px] font-semibold text-blue-200/85">
                  Training Billing Plan{" "}
                  <span className="font-normal text-blue-300/65">(Optional)</span>
                </label>
                <CustomSelect
                  ariaLabel="Training billing plan"
                  size="sm"
                  value={trainingFeeId}
                  onChange={setTrainingFeeId}
                  className="w-full"
                  options={[
                    {
                      value: "",
                      label: "Per Session (Default — Rate × Attended)",
                    },
                    ...trainingFeeOptions.map((f) => ({
                      value: String(f.fee_id),
                      label:
                        f.billing_type === "bundle"
                          ? `Bundle: ${f.name}${f.sessions ? ` (${f.sessions} sessions)` : ""} — ₱${f.fee.toLocaleString("en-PH")} Fixed`
                          : `Per Session: ${f.name} — ₱${f.fee.toLocaleString("en-PH")} / session`,
                    })),
                  ]}
                />
              </div>
            )}
          </div>

          {/* Optional Parent Link Section */}
          <div className="space-y-3 rounded-xl border border-sky-400/25 bg-[#030c28]/80 p-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-1.5 text-xs font-bold text-sky-200">
                <LinkIcon className="h-3.5 w-3.5 text-sky-400" />
                Link to Parent <span className="font-normal text-blue-300/65">(Optional)</span>
              </div>
              <div className="flex items-center gap-2">
                {parents.length > 0 && (
                  <span className="rounded-full border border-sky-400/25 bg-sky-500/10 px-2 py-0.5 text-[10px] font-semibold text-sky-200/85">
                    {parents.length} parent{parents.length === 1 ? "" : "s"}
                  </span>
                )}
                {selectedParentId && (
                  <button
                    type="button"
                    onClick={() => setSelectedParentId("")}
                    className="text-[11px] font-semibold text-sky-300 hover:text-white"
                  >
                    Clear
                  </button>
                )}
              </div>
            </div>

            <div className="grid gap-3 sm:grid-cols-12">
              <div className="sm:col-span-8">
                <label className="mb-1.5 block text-xs font-semibold text-blue-200/85">
                  Parent Account
                </label>
                <CustomSelect
                  ariaLabel="Parent account"
                  value={selectedParentId}
                  onChange={setSelectedParentId}
                  options={parentSelectOptions}
                  searchable
                  searchPlaceholder="Search parent name, @username, or email..."
                  emptyMessage="No matching parent found"
                  menuMinWidth={360}
                  size="md"
                  className="w-full"
                />
              </div>

              <div className="sm:col-span-4">
                <label className="mb-1.5 block text-xs font-semibold text-blue-200/85">
                  Relationship
                </label>
                <CustomSelect
                  ariaLabel="Relationship"
                  value={relationship}
                  onChange={setRelationship}
                  disabled={!selectedParentId}
                  options={relationshipOptions}
                  size="md"
                  className="w-full"
                />
              </div>
            </div>
          </div>

          <div className="flex items-center justify-end gap-2.5 pt-2">
            <button
              type="button"
              onClick={onClose}
              className="rounded-xl border border-blue-400/25 bg-blue-950/60 px-4 py-2.5 text-xs font-semibold text-blue-200 hover:bg-blue-900/60"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={saving}
              className="inline-flex items-center gap-1.5 rounded-xl bg-gradient-to-r from-blue-600 to-sky-500 px-5 py-2.5 text-xs font-bold text-white shadow-[0_0_18px_rgba(56,189,248,0.55)] transition hover:from-blue-500 hover:to-sky-400 disabled:opacity-60"
            >
              <PlusIcon className="h-4 w-4" />
              {saving ? "Adding..." : "Add Player"}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
