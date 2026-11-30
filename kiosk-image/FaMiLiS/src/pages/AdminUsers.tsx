import { useCallback, useEffect, useMemo, useState } from "react";
import { PageHeader, PageTitle } from "../components/PageHeader";
import {
  UserDeactivateDialog,
  UserDeleteDialog,
  UserFormModal,
  UserPasswordModal,
  UserRoleDialog,
  UserRow,
  type UserFormValues,
  type UserListItem,
} from "../components/users";
import { apiFetch } from "../lib/api";
import { roleLabel } from "../lib/roleLabels";
import { FAMILIS_USER_KEY } from "../RequireAuth";

const SORT_STORAGE_KEY = "familis.adminUsers.sort";

type SortKey = "email" | "role" | "createdAt" | "isActive";
type SortDir = "asc" | "desc";
type RoleFilter = "" | UserListItem["role"];

const BASE_ROLES = ["admin", "staff", "tester"];

function getStoredUserId(): number | null {
  try {
    const raw = localStorage.getItem(FAMILIS_USER_KEY);
    if (!raw) return null;
    const u = JSON.parse(raw) as { id?: unknown };
    const id = u?.id;
    if (typeof id === "number" && Number.isFinite(id)) return id;
    if (typeof id === "string") {
      const n = Number.parseInt(id, 10);
      return Number.isFinite(n) ? n : null;
    }
    return null;
  } catch {
    return null;
  }
}

function readStoredSort(): { key: SortKey; dir: SortDir } {
  try {
    const raw = localStorage.getItem(SORT_STORAGE_KEY);
    if (!raw) return { key: "email", dir: "asc" };
    const parsed = JSON.parse(raw) as { key?: string; dir?: string };
    const key = (
      ["email", "role", "createdAt", "isActive"] as SortKey[]
    ).includes(parsed.key as SortKey)
      ? (parsed.key as SortKey)
      : "email";
    const dir = parsed.dir === "desc" ? "desc" : "asc";
    return { key, dir };
  } catch {
    return { key: "email", dir: "asc" };
  }
}

function SortHeader({
  label,
  column,
  sortKey,
  sortDir,
  onSort,
}: {
  label: string;
  column: SortKey;
  sortKey: SortKey;
  sortDir: SortDir;
  onSort: (key: SortKey) => void;
}) {
  const active = sortKey === column;
  return (
    <th className="px-4 py-3 font-semibold">
      <button
        type="button"
        onClick={() => onSort(column)}
        className="inline-flex items-center gap-1 hover:text-gray-800 transition-colors"
      >
        {label}
        <span className={`text-[10px] ${active ? "text-[#e8174a]" : "text-gray-300"}`} aria-hidden="true">
          {active ? (sortDir === "asc" ? "▲" : "▼") : "↕"}
        </span>
      </button>
    </th>
  );
}

export default function AdminUsers() {
  const selfId = getStoredUserId();
  const [users, setUsers] = useState<UserListItem[]>([]);
  const [roleOptions, setRoleOptions] = useState<string[]>(BASE_ROLES);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [search, setSearch] = useState("");
  const [roleFilter, setRoleFilter] = useState<RoleFilter>("");
  const initialSort = readStoredSort();
  const [sortKey, setSortKey] = useState<SortKey>(initialSort.key);
  const [sortDir, setSortDir] = useState<SortDir>(initialSort.dir);
  const [toast, setToast] = useState<string | null>(null);

  const [formMode, setFormMode] = useState<"create" | "edit" | null>(null);
  const [editing, setEditing] = useState<UserListItem | null>(null);
  const [formSaving, setFormSaving] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  const [roleTarget, setRoleTarget] = useState<UserListItem | null>(null);
  const [roleSaving, setRoleSaving] = useState(false);
  const [roleError, setRoleError] = useState<string | null>(null);

  const [passwordTarget, setPasswordTarget] = useState<UserListItem | null>(null);
  const [passwordSaving, setPasswordSaving] = useState(false);
  const [passwordError, setPasswordError] = useState<string | null>(null);

  const [deleteTarget, setDeleteTarget] = useState<UserListItem | null>(null);
  const [deletePending, setDeletePending] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);

  const [activeTarget, setActiveTarget] = useState<UserListItem | null>(null);
  const [activePending, setActivePending] = useState(false);
  const [activeError, setActiveError] = useState<string | null>(null);

  const loadUsers = useCallback(async (signal?: AbortSignal) => {
    setLoading(true);
    setError(null);
    try {
      const res = await apiFetch(`/api/users`, { signal });
      const json = await res.json().catch(() => null);
      if (!res.ok || !json?.ok) {
        throw new Error(json?.error || "Failed to load users.");
      }
      setUsers((json.users ?? []) as UserListItem[]);
    } catch (err: any) {
      if (err?.name === "AbortError") return;
      setError(err?.message || "Failed to load users.");
      setUsers([]);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    const ac = new AbortController();
    void loadUsers(ac.signal);
    void apiFetch("/api/preferences", { signal: ac.signal }).then(r => r.json()).then(j => { if (j?.ok) setRoleOptions([...BASE_ROLES, ...(j.preferences?.additionalRoles || [])]); }).catch(() => {});
    return () => ac.abort();
  }, [loadUsers]);

  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(null), 5000);
    return () => clearTimeout(t);
  }, [toast]);

  useEffect(() => {
    try {
      localStorage.setItem(SORT_STORAGE_KEY, JSON.stringify({ key: sortKey, dir: sortDir }));
    } catch {
      /* ignore */
    }
  }, [sortKey, sortDir]);

  const handleSort = (key: SortKey) => {
    if (sortKey === key) {
      setSortDir((d) => (d === "asc" ? "desc" : "asc"));
    } else {
      setSortKey(key);
      setSortDir("asc");
    }
  };

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    let list = users;
    if (roleFilter) {
      list = list.filter((u) => u.role === roleFilter);
    }
    if (q) {
      list = list.filter(
        (u) =>
          u.email.toLowerCase().includes(q) ||
          u.role.toLowerCase().includes(q) ||
          roleLabel(u.role).toLowerCase().includes(q) ||
          (u.role === "tester" && "taster account".includes(q)) ||
          (u.role === "staff" && "operator".includes(q))
      );
    }

    const dir = sortDir === "asc" ? 1 : -1;
    return [...list].sort((a, b) => {
      let cmp = 0;
      switch (sortKey) {
        case "email":
          cmp = a.email.localeCompare(b.email, undefined, { sensitivity: "base" });
          break;
        case "role":
          cmp = roleOptions.indexOf(a.role) - roleOptions.indexOf(b.role);
          break;
        case "createdAt": {
          const ta = a.createdAt ? new Date(a.createdAt).getTime() : 0;
          const tb = b.createdAt ? new Date(b.createdAt).getTime() : 0;
          cmp = ta - tb;
          break;
        }
        case "isActive":
          cmp = Number(a.isActive) - Number(b.isActive);
          break;
      }
      return cmp * dir;
    });
  }, [users, search, roleFilter, sortKey, sortDir]);

  const openCreate = () => {
    setEditing(null);
    setFormError(null);
    setFormMode("create");
  };

  const openEdit = (u: UserListItem) => {
    setEditing(u);
    setFormError(null);
    setFormMode("edit");
  };

  const closeForm = () => {
    if (formSaving) return;
    setFormMode(null);
    setEditing(null);
    setFormError(null);
  };

  const handleFormSubmit = async (values: UserFormValues) => {
    const email = values.email.trim();
    if (!email) {
      setFormError("Email is required.");
      return;
    }
    const isTaster = (formMode === "edit" ? editing?.role : values.role) === "tester";
    const ageText = values.age.trim();
    if (isTaster && ageText !== "" && !(Number.isInteger(Number(ageText)) && Number(ageText) >= 0 && Number(ageText) <= 120)) {
      setFormError("Age must be a whole number between 0 and 120.");
      return;
    }
    const profile = isTaster
      ? { age: ageText === "" ? null : Number(ageText), gender: values.gender || null, dietaryRestrictions: values.dietaryRestrictions.trim() || null }
      : {};
    if (formMode === "create" && values.password.length < 6) {
      setFormError("Password must be at least 6 characters.");
      return;
    }
    if (isTaster && !values.contactNumber.trim()) {
      setFormError("Phone number is required for taster accounts.");
      return;
    }

    setFormSaving(true);
    setFormError(null);
    try {
      if (formMode === "create") {
        const res = await apiFetch(`/api/users`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            email,
            password: values.password,
            role: values.role,
            contactNumber: values.contactNumber,
            gcashNumber: values.gcashNumber,
            ...profile,
          }),
        });
        const json = await res.json().catch(() => null);
        if (!res.ok || !json?.ok) {
          throw new Error(json?.error || "Failed to add user.");
        }
        setToast(`Account created for ${email}`);
      } else if (formMode === "edit" && editing) {
        const res = await apiFetch(`/api/users/${editing.id}`, {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ email, contactNumber: values.contactNumber, gcashNumber: values.gcashNumber, ...profile }),
        });
        const json = await res.json().catch(() => null);
        if (!res.ok || !json?.ok) {
          throw new Error(json?.error || "Failed to update user.");
        }
        setToast(`Saved changes to ${email}`);
      }

      setFormMode(null);
      setEditing(null);
      await loadUsers();
    } catch (err: any) {
      setFormError(err?.message || "Failed to save user.");
    } finally {
      setFormSaving(false);
    }
  };

  const handleRoleSubmit = async (role: UserListItem["role"]) => {
    if (!roleTarget) return;
    setRoleSaving(true);
    setRoleError(null);
    try {
      const res = await apiFetch(`/api/users/${roleTarget.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ role }),
      });
      const json = await res.json().catch(() => null);
      if (!res.ok || !json?.ok) {
        throw new Error(json?.error || "Failed to update role.");
      }
      setRoleTarget(null);
      setToast("Role updated");
      await loadUsers();
    } catch (err: any) {
      setRoleError(err?.message || "Failed to update role.");
    } finally {
      setRoleSaving(false);
    }
  };

  const handlePasswordSubmit = async (password: string) => {
    if (!passwordTarget) return;
    setPasswordSaving(true);
    setPasswordError(null);
    try {
      const res = await apiFetch(`/api/users/${passwordTarget.id}/reset-access`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ password }),
      });
      const json = await res.json().catch(() => null);
      if (!res.ok || !json?.ok) {
        throw new Error(json?.error || "Failed to reset access.");
      }
      const name = passwordTarget.email;
      setPasswordTarget(null);
      setToast(
        json.revoked
          ? `Access reset for ${name}. ${json.notified ? "Live session notified and signed out." : "No live session was connected; old sign-ins are now invalid."}`
          : "Password updated",
      );
      await loadUsers();
    } catch (err: any) {
      setPasswordError(err?.message || "Failed to reset access.");
    } finally {
      setPasswordSaving(false);
    }
  };

  const handleDeleteConfirm = async () => {
    if (!deleteTarget) return;
    setDeletePending(true);
    setDeleteError(null);
    try {
      const res = await apiFetch(`/api/users/${deleteTarget.id}`, { method: "DELETE" });
      const json = await res.json().catch(() => null);
      if (!res.ok || !json?.ok) {
        throw new Error(json?.error || "Failed to delete user.");
      }
      const name = deleteTarget.email;
      setDeleteTarget(null);
      setToast(`Deleted ${name}.${json.notified ? " Live session was signed out." : ""}`);
      await loadUsers();
    } catch (err: any) {
      setDeleteError(err?.message || "Failed to delete user.");
    } finally {
      setDeletePending(false);
    }
  };

  const handleActiveConfirm = async () => {
    if (!activeTarget) return;
    setActivePending(true);
    setActiveError(null);
    try {
      const res = await apiFetch(`/api/users/${activeTarget.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ isActive: !activeTarget.isActive }),
      });
      const json = await res.json().catch(() => null);
      if (!res.ok || !json?.ok) {
        throw new Error(json?.error || "Failed to update account status.");
      }
      setActiveTarget(null);
      setToast(activeTarget.isActive ? "User deactivated" : "User reactivated");
      await loadUsers();
    } catch (err: any) {
      setActiveError(err?.message || "Failed to update account status.");
    } finally {
      setActivePending(false);
    }
  };

  return (
    <PageHeader variant="expanded">
      {toast ? (
        <div className="fixed top-4 right-4 z-50 max-w-sm bg-green-600 text-white px-5 py-3 rounded-lg shadow-lg text-sm font-semibold">
          {toast}
        </div>
      ) : null}

      <main className="px-6 py-8">
        <div className="max-w-6xl mx-auto">
          <PageTitle
            title="Account Management"
            subtitle="Create and manage Admin, Operator, and Taster accounts. Each account is identified by its email; taster profiles (age, gender, dietary information) are kept here too."
            hideBack
          />

          <div className="bg-white rounded-xl border border-gray-200 shadow-sm">
            <div className="p-4 border-b border-gray-100 flex flex-col sm:flex-row sm:items-center gap-3 sm:justify-between">
              <div className="flex flex-col sm:flex-row gap-3 w-full sm:w-auto">
                <input
                  type="text"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="Search by email or role…"
                  className="w-full max-w-sm border border-gray-200 rounded-md px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-[#e8174a]/30 bg-white"
                />
                <select
                  value={roleFilter}
                  onChange={(e) => setRoleFilter(e.target.value as RoleFilter)}
                  className="border border-gray-200 rounded-md px-3 py-2 text-sm bg-white focus:outline-none focus:ring-2 focus:ring-[#e8174a]/30"
                  aria-label="Filter by role"
                >
                  <option value="">All roles</option>
                  {roleOptions.map((role) => <option key={role} value={role}>{roleLabel(role)}</option>)}
                </select>
              </div>
              <button
                type="button"
                onClick={openCreate}
                className="bg-[#e8174a] hover:bg-[#c9143f] text-white text-sm font-semibold px-4 py-2 rounded-md shadow-sm transition-colors whitespace-nowrap"
              >
                Add account
              </button>
            </div>

            {loading ? (
              <div className="text-center text-gray-500 text-sm py-10">Loading users…</div>
            ) : error ? (
              <div className="text-center text-red-600 text-sm py-10">{error}</div>
            ) : filtered.length === 0 ? (
              <div className="text-center text-gray-500 text-sm py-10">
                {users.length === 0
                  ? "No accounts yet. Add an Admin, Operator, or Taster account."
                  : "No accounts match your search."}
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="min-w-[1180px] w-full text-left">
                  <thead>
                    <tr className="text-xs text-gray-500 bg-gray-50">
                      <SortHeader label="Email" column="email" sortKey={sortKey} sortDir={sortDir} onSort={handleSort} />
                      <th className="px-4 py-3 font-semibold">Phone</th>
                      <th className="px-4 py-3 font-semibold">GCash</th>
                      <SortHeader label="Role" column="role" sortKey={sortKey} sortDir={sortDir} onSort={handleSort} />
                      <th className="px-4 py-3 font-semibold">Age</th>
                      <th className="px-4 py-3 font-semibold">Gender</th>
                      <th className="px-4 py-3 font-semibold">Dietary information</th>
                      <SortHeader label="Created" column="createdAt" sortKey={sortKey} sortDir={sortDir} onSort={handleSort} />
                      <th className="px-4 py-3 font-semibold">Last login</th>
                      <SortHeader label="Status" column="isActive" sortKey={sortKey} sortDir={sortDir} onSort={handleSort} />
                      <th className="px-4 py-3 font-semibold text-right">Actions</th>
                    </tr>
                  </thead>
                  <tbody>
                    {filtered.map((u) => (
                      <UserRow
                        key={u.id}
                        user={u}
                        isSelf={selfId != null && selfId === u.id}
                        onEdit={() => openEdit(u)}
                        onChangeRole={() => {
                          setRoleError(null);
                          setRoleTarget(u);
                        }}
                        onResetAccess={() => {
                          setPasswordError(null);
                          setPasswordTarget(u);
                        }}
                        onDelete={() => {
                          setDeleteError(null);
                          setDeleteTarget(u);
                        }}
                        onToggleActive={() => {
                          setActiveError(null);
                          setActiveTarget(u);
                        }}
                      />
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      </main>

      {formMode ? (
        <UserFormModal
          mode={formMode}
          initial={
            formMode === "edit" && editing
              ? {
                  email: editing.email,
                  role: editing.role,
                  contactNumber: editing.contactNumber,
                  gcashNumber: editing.gcashNumber,
                  age: editing.age,
                  gender: editing.gender,
                  dietaryRestrictions: editing.dietaryRestrictions,
                }
              : null
          }
          saving={formSaving}
          error={formError}
          onClose={closeForm}
          onSubmit={(values) => void handleFormSubmit(values)}
          roleOptions={roleOptions}
        />
      ) : null}

      {roleTarget ? (
        <UserRoleDialog
          username={roleTarget.email}
          currentRole={roleTarget.role}
          isSelf={selfId != null && selfId === roleTarget.id}
          saving={roleSaving}
          error={roleError}
          roleOptions={roleOptions}
          onClose={() => {
            if (roleSaving) return;
            setRoleTarget(null);
            setRoleError(null);
          }}
          onSubmit={(role) => void handleRoleSubmit(role)}
        />
      ) : null}

      {passwordTarget ? (
        <UserPasswordModal
          username={passwordTarget.email}
          isSelf={selfId != null && selfId === passwordTarget.id}
          saving={passwordSaving}
          error={passwordError}
          onClose={() => {
            if (passwordSaving) return;
            setPasswordTarget(null);
            setPasswordError(null);
          }}
          onSubmit={(password) => void handlePasswordSubmit(password)}
        />
      ) : null}

      {deleteTarget ? (
        <UserDeleteDialog
          username={deleteTarget.email}
          role={deleteTarget.role}
          pending={deletePending}
          error={deleteError}
          onClose={() => {
            if (deletePending) return;
            setDeleteTarget(null);
            setDeleteError(null);
          }}
          onConfirm={() => void handleDeleteConfirm()}
        />
      ) : null}

      {activeTarget ? (
        <UserDeactivateDialog
          username={activeTarget.email}
          deactivate={activeTarget.isActive}
          pending={activePending}
          error={activeError}
          onClose={() => {
            if (activePending) return;
            setActiveTarget(null);
            setActiveError(null);
          }}
          onConfirm={() => void handleActiveConfirm()}
        />
      ) : null}
    </PageHeader>
  );
}
