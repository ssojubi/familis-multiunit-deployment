import { useEffect, useState } from "react";
import type { UserListItem } from "./UserRow";

export type UserFormValues = {
  email: string;
  contactNumber: string;
  gcashNumber: string;
  password: string;
  role: UserListItem["role"];
  age: string;
  gender: string;
  dietaryRestrictions: string;
};

type UserFormModalProps = {
  mode: "create" | "edit";
  initial?: Pick<UserListItem, "email" | "role"> &
    Partial<Pick<UserListItem, "contactNumber" | "gcashNumber" | "age" | "gender" | "dietaryRestrictions">> | null;
  saving?: boolean;
  error?: string | null;
  onClose: () => void;
  onSubmit: (values: UserFormValues) => void;
  roleOptions?: string[];
};

const inputClass =
  "w-full border border-gray-200 rounded-md px-3 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-[#e8174a]/30 bg-white";
const labelClass = "block text-sm text-gray-700 mb-1.5 font-semibold";

export function UserFormModal({
  mode,
  initial = null,
  saving = false,
  error = null,
  onClose,
  onSubmit,
  roleOptions = ["admin", "staff", "tester"],
}: UserFormModalProps) {
  const [email, setEmail] = useState(initial?.email ?? "");
  const [contactNumber, setContactNumber] = useState(initial?.contactNumber ?? "");
  const [gcashNumber, setGcashNumber] = useState(initial?.gcashNumber ?? "");
  const [gcashSameAsPhone, setGcashSameAsPhone] = useState(Boolean(initial?.contactNumber && initial?.gcashNumber === initial.contactNumber));
  const [password, setPassword] = useState("");
  const [role, setRole] = useState<string>(initial?.role ?? "tester");
  const [age, setAge] = useState(initial?.age != null ? String(initial.age) : "");
  const [gender, setGender] = useState(initial?.gender ?? "");
  const [dietaryRestrictions, setDietaryRestrictions] = useState(initial?.dietaryRestrictions ?? "");

  useEffect(() => {
    setEmail(initial?.email ?? "");
    setContactNumber(initial?.contactNumber ?? "");
    setGcashNumber(initial?.gcashNumber ?? "");
    setGcashSameAsPhone(Boolean(initial?.contactNumber && initial?.gcashNumber === initial.contactNumber));
    setPassword("");
    setRole(initial?.role ?? "tester");
    setAge(initial?.age != null ? String(initial.age) : "");
    setGender(initial?.gender ?? "");
    setDietaryRestrictions(initial?.dietaryRestrictions ?? "");
  }, [initial]);

  const isTaster = role === "tester";
  const canSubmit =
    email.trim().length > 0 &&
    (mode === "edit" || password.length >= 6) &&
    (!isTaster || contactNumber.trim().length > 0) &&
    !saving;

  return (
    <div className="fixed inset-0 bg-black/40 flex items-center justify-center z-50 p-4">
      <div
        className="bg-white rounded-xl shadow-xl p-6 w-full max-w-lg max-h-[92vh] overflow-y-auto"
        role="dialog"
        aria-modal="true"
        aria-labelledby="user-form-title"
      >
        <h2 id="user-form-title" className="text-gray-900 font-bold mb-1">
          {mode === "create" ? "Add account" : "Edit account"}
        </h2>
        <p className="text-sm text-gray-500 mb-4">
          {mode === "create"
            ? "Create an Admin, Operator, or Taster account. The email is the account's identifier; share the password with them directly."
            : "Update the account's email, contact details and taster profile. Use Reset access or Change role for those."}
        </p>

        <div className="space-y-3">
          <div>
            <label className={labelClass}>
              Email <span className="text-[#e8174a]">*</span>
            </label>
            <input
              type="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="e.g. taster05@familis.com"
              className={inputClass}
              autoFocus
            />
            <p className="text-[11px] text-gray-400 mt-1">Used to sign in. No confirmation email is sent.</p>
          </div>

          {mode === "create" ? (
            <div>
              <label className={labelClass}>
                Role <span className="text-[#e8174a]">*</span>
              </label>
              <select value={role} onChange={(e) => setRole(e.target.value)} className={inputClass}>
                {roleOptions.map(value => <option key={value} value={value}>{value === "staff" ? "Operator" : value === "tester" ? "Taster" : value[0].toUpperCase()+value.slice(1)}</option>)}
              </select>
            </div>
          ) : null}

          <div>
            <label className={labelClass}>
              Phone number {isTaster ? <span className="text-[#e8174a]">*</span> : <span className="font-normal text-gray-400">(optional)</span>}
            </label>
            <input type="tel" value={contactNumber} onChange={(e) => { const next = e.target.value; setContactNumber(next); if (gcashSameAsPhone) setGcashNumber(next); }} placeholder="e.g. +63 912 345 6789" className={inputClass} />
          </div>
          <div>
            <label className={labelClass}>GCash number <span className="font-normal text-gray-400">(optional)</span></label>
            <input type="tel" value={gcashNumber} disabled={gcashSameAsPhone} onChange={(e) => setGcashNumber(e.target.value)} placeholder="Enter GCash number" className={`${inputClass} disabled:bg-gray-50`} />
            <label className="mt-2 flex items-center gap-2 text-sm text-gray-600">
              <input type="checkbox" checked={gcashSameAsPhone} onChange={(e) => { setGcashSameAsPhone(e.target.checked); if (e.target.checked) setGcashNumber(contactNumber); }} />
              Same as phone number
            </label>
          </div>

          {isTaster ? (
            <fieldset className="border border-gray-200 rounded-lg p-3 space-y-3">
              <legend className="px-1 text-xs font-semibold uppercase tracking-wide text-gray-500">Taster profile</legend>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className={labelClass}>Age</label>
                  <input type="number" min={0} max={120} step={1} value={age} onChange={(e) => setAge(e.target.value)} placeholder="Optional" className={inputClass} />
                </div>
                <div>
                  <label className={labelClass}>Gender</label>
                  <select value={gender} onChange={(e) => setGender(e.target.value)} className={inputClass}>
                    <option value="">Not specified</option>
                    <option value="male">Male</option>
                    <option value="female">Female</option>
                    <option value="other">Other</option>
                  </select>
                </div>
              </div>
              <div>
                <label className={labelClass}>Dietary information</label>
                <textarea
                  value={dietaryRestrictions}
                  onChange={(e) => setDietaryRestrictions(e.target.value)}
                  rows={2}
                  maxLength={2000}
                  placeholder="Optional allergies, intolerances, or dietary notes"
                  className={inputClass}
                />
              </div>
            </fieldset>
          ) : null}

          {mode === "create" ? (
            <div>
              <label className={labelClass}>
                Password <span className="text-[#e8174a]">*</span>
              </label>
              <input
                type="text"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="At least 6 characters"
                className={inputClass}
                autoComplete="new-password"
              />
            </div>
          ) : null}
        </div>

        {error ? <p className="text-xs text-red-600 mt-3">{error}</p> : null}

        <div className="flex gap-3 mt-5">
          <button
            type="button"
            onClick={onClose}
            disabled={saving}
            className="flex-1 border border-gray-200 text-gray-700 hover:bg-gray-50 py-2 rounded-md text-sm font-semibold transition-colors"
          >
            Cancel
          </button>
          <button
            type="button"
            onClick={() => onSubmit({ email, contactNumber, gcashNumber: gcashSameAsPhone ? contactNumber : gcashNumber, password, role, age, gender, dietaryRestrictions })}
            disabled={!canSubmit}
            className={`flex-1 py-2 rounded-md text-sm font-semibold transition-colors ${
              canSubmit
                ? "bg-[#e8174a] hover:bg-[#c9143f] text-white"
                : "bg-gray-200 text-gray-400 cursor-not-allowed"
            }`}
          >
            {saving ? "Saving…" : mode === "create" ? "Add account" : "Save"}
          </button>
        </div>
      </div>
    </div>
  );
}
