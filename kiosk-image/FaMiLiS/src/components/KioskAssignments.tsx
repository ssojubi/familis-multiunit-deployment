import { useState } from "react";
import { apiFetch } from "../lib/api";

export type RegisteredKiosk = { number: number; enabled: boolean; userId: number | null; username?: string | null };
type Taster = { online?: boolean; id: number; username: string; kioskNumber?: number | null };

async function save(path: string, body: object, method = "PATCH") {
  const response = await apiFetch(path, { method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  const data = await response.json();
  if (!response.ok || !data.ok) throw new Error(data.error || "Could not update kiosks.");
}

export default function KioskAssignments({ kiosks, onChanged }: { kiosks: RegisteredKiosk[]; onChanged: () => Promise<void> }) {
  const [number, setNumber] = useState("");
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");
  async function run(action: string) {
    if (action === "add" && (!Number.isInteger(Number(number)) || Number(number) < 1 || Number(number) > 30)) { setNotice("This system can only handle 30 kiosks. Use kiosk IDs 001–030."); return; }
    setBusy(true); setNotice("");
    try {
      if (action === "add") {
        await save(`/api/kiosk-assignments/${Number(number)}`, { userId: null });
        setNumber("");
      } else await save("/api/kiosk-assignments/bulk", { action }, "POST");
      await onChanged();
      setNotice(action === "unbind-all" ? "All users unbound." : action === "enable-all" ? "All kiosks enabled, including 001–030." : action === "disable-all" ? "All kiosks disabled." : "Kiosk added.");
    } catch (error) { setNotice((error as Error).message); }
    finally { setBusy(false); }
  }
  return <section aria-label="Kiosk quick controls" className="bg-white rounded-xl border border-gray-200 p-4 mb-5">
    <div className="flex flex-wrap items-center gap-3">
      <button disabled={busy} onClick={() => void run("enable-all")} className="rounded bg-green-700 px-4 py-2 text-sm font-semibold text-white disabled:opacity-40">Enable all kiosks</button>
      <button disabled={busy} onClick={() => void run("disable-all")} className="rounded border border-red-200 px-4 py-2 text-sm font-semibold text-red-700 disabled:opacity-40">Disable All Kiosks</button>
      <button disabled={busy} onClick={() => void run("unbind-all")} className="rounded border px-4 py-2 text-sm font-semibold disabled:opacity-40">Unbind all users</button>
      <form className="flex flex-wrap items-center gap-2" onSubmit={event => { event.preventDefault(); void run("add"); }}>
        <input aria-label="New kiosk number" type="number" min="1" max="30" required value={number} onChange={event => { setNumber(event.target.value); setNotice(Number(event.target.value) > 30 ? "This system can only handle 30 kiosks. Use kiosk IDs 001–030." : ""); }} placeholder="Enter kiosk number (001–030)" className="w-72 max-w-full rounded border px-3 py-2 text-sm" />
        <button disabled={busy || kiosks.some(k => k.number === Number(number))} className="rounded bg-gray-900 px-4 py-2 text-sm font-semibold text-white disabled:opacity-40">Add kiosk</button>
      </form>
    </div>
    {notice && <p role="status" className="mt-3 text-sm text-gray-700">{notice}</p>}
  </section>;
}

export function KioskAssignmentControl({ kiosk, tasters, onChanged }: { kiosk: RegisteredKiosk; tasters: Taster[]; onChanged: () => Promise<void> }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [confirmDelete, setConfirmDelete] = useState(false);
  async function update(change: { userId: number | null } | { enabled: boolean }) {
    setBusy(true); setError("");
    try { await save(`/api/kiosk-assignments/${kiosk.number}`, change); await onChanged(); }
    catch (error) { setError((error as Error).message); }
    finally { setBusy(false); }
  }
  async function deleteKiosk() {
    if (busy || !confirmDelete) return;
    setBusy(true); setError("");
    try { await save(`/api/kiosk-assignments/${kiosk.number}`, {}, "DELETE"); setConfirmDelete(false); await onChanged(); }
    catch (error) { setError((error as Error).message); }
    finally { setBusy(false); }
  }
  const sortedTasters = [...tasters].sort((a, b) => Number(Boolean(b.online)) - Number(Boolean(a.online)) || a.username.localeCompare(b.username));
  return <div className="p-5 space-y-3">
    <label className="block text-sm font-semibold">Assigned taster
      <select aria-label={`Taster for kiosk ${String(kiosk.number).padStart(3, "0")}`} value={kiosk.userId ?? ""} disabled={busy || !kiosk.enabled} onChange={event => void update({ userId: event.target.value ? Number(event.target.value) : null })} className="mt-2 block w-full rounded border px-3 py-2 font-normal disabled:opacity-50">
        <option value="">No User</option>
        {sortedTasters.map(taster => <option key={taster.id} value={taster.id} className={taster.online ? "text-gray-900" : "text-gray-400"} disabled={!taster.online || (kiosk.userId != null && kiosk.userId !== taster.id) || (taster.kioskNumber != null && taster.kioskNumber !== kiosk.number)}>{taster.username}{taster.online ? " (Online)" : " (Offline)"}{taster.kioskNumber != null && taster.kioskNumber !== kiosk.number ? " (assigned)" : ""}</option>)}
      </select>
    </label>
    {kiosk.userId != null && <p className="text-xs text-gray-500">Select No User to release the current taster before assigning another.</p>}
    {!kiosk.enabled && <p className="text-sm text-gray-500">This kiosk is disabled. Re-enable it before assigning a taster.</p>}
    {kiosk.userId == null && <button disabled={busy} onClick={() => void update({ enabled: !kiosk.enabled })} className="rounded border px-3 py-2 text-sm font-semibold disabled:opacity-40">{kiosk.enabled ? "Disable kiosk" : "Re-enable kiosk"}</button>}
    <button type="button" disabled={busy} onClick={() => { setError(""); setConfirmDelete(true); }} className="block rounded border border-red-200 px-3 py-2 text-sm font-semibold text-red-700 disabled:opacity-40">Delete kiosk</button>
    {confirmDelete && <div role="alertdialog" aria-label={`Delete kiosk ${String(kiosk.number).padStart(3, "0")}`} className="rounded-lg border border-red-200 bg-red-50 p-4">
      <h3 className="font-semibold text-red-900">Delete kiosk {String(kiosk.number).padStart(3, "0")}?</h3>
      <p className="mt-2 text-sm text-gray-700">This will remove the kiosk, unbind its assigned taster, and stop any active testing session for that taster as Incomplete. You will need to add the kiosk again to use it.</p>
      <div className="mt-4 flex justify-end gap-3">
        <button type="button" disabled={busy} onClick={() => setConfirmDelete(false)} className="rounded border border-gray-300 bg-white px-3 py-2 text-sm font-semibold disabled:opacity-40">Cancel</button>
        <button type="button" disabled={busy} onClick={() => void deleteKiosk()} className="rounded bg-red-700 px-3 py-2 text-sm font-semibold text-white disabled:opacity-40">{busy ? "Deleting…" : "Delete kiosk"}</button>
      </div>
    </div>}
    {error && <p role="alert" className="text-sm text-red-700">{error}</p>}
  </div>;
}
