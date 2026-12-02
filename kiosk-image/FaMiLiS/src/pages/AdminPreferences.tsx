import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { PageHeader, PageTitle } from "../components/PageHeader";
import { apiFetch } from "../lib/api";

type Preferences = {
  consent: Record<string, { label: string; helper: string }>;
  consentPage: { body: string };
  additionalRoles: string[];
  roleTabAccess: Record<string, string[]>;
  frameRetentionYears: number;
  retainFramesManually: boolean;
  backup: { frequency: "daily" | "weekly" | "monthly"; destination: "local" | "cloud"; time: string; cloudUrl?: string };
};
type FoodOption = { id: number; name: string };
type DeletionPreview = { foodName: string; sessionCount: number; imageCount: number };
const CONSENT_LABELS: Record<string, string> = {
  facialRecording: "Data collected",
  dataUsage: "How data is used",
  participant: "Choice and privacy rights",
  dataStorage: "Storage and access",
};
const TABS = [
  { key: "food", label: "Food Management", description: "Set up products and taste tests." },
  { key: "participants", label: "Tester history", description: "View tester profiles and session history." },
  { key: "stats", label: "Statistics and reports", description: "View results and generate reports." },
  { key: "monitor", label: "Kiosk Management", description: "Track kiosks and live testing progress." },
  { key: "preferences", label: "Settings", description: "Change these settings." },
];

const inputClass = "mt-1.5 w-full rounded-lg border border-gray-300 bg-white px-3.5 py-3 text-sm text-gray-900 shadow-sm focus:border-[#e8174a] focus:outline-none focus:ring-2 focus:ring-[#e8174a]/15";
const cardClass = "scroll-mt-6 rounded-2xl border border-gray-200 bg-white p-5 shadow-sm sm:p-7";

export default function AdminPreferences() {
  const [value, setValue] = useState<Preferences | null>(null);
  const [newRole, setNewRole] = useState("");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [foods, setFoods] = useState<FoodOption[]>([]);
  const [foodId, setFoodId] = useState("");
  const [startDate, setStartDate] = useState("");
  const [endDate, setEndDate] = useState("");
  const [preview, setPreview] = useState<DeletionPreview | null>(null);
  const [deleteBusy, setDeleteBusy] = useState(false);
  const [deleteMessage, setDeleteMessage] = useState("");
  const [confirmDelete, setConfirmDelete] = useState(false);

  useEffect(() => {
    const controller = new AbortController();
    void apiFetch("/api/preferences", { signal: controller.signal })
      .then(response => response.json())
      .then(payload => {
        if (payload?.ok) setValue(payload.preferences);
        else setMessage(payload?.error || "Could not load settings.");
      })
      .catch(() => { if (!controller.signal.aborted) setMessage("Could not load settings."); });
    return () => controller.abort();
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    void apiFetch("/api/preferences/manual-delete/foods", { signal: controller.signal })
      .then(response => response.json())
      .then(payload => { if (payload?.ok) setFoods(payload.foods || []); })
      .catch(() => {});
    return () => controller.abort();
  }, []);

  const updateConsent = (key: string, field: "label" | "helper", text: string) => {
    setValue(current => current ? {
      ...current,
      consent: { ...current.consent, [key]: { ...current.consent[key], [field]: text } },
    } : current);
  };

  const save = async () => {
    if (!value) return;
    setBusy(true);
    setMessage("");
    try {
      const response = await apiFetch("/api/preferences", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ preferences: value }),
      });
      const result = await response.json().catch(() => null);
      if (!response.ok || !result?.ok) throw new Error(result?.error || "Could not save settings.");
      setValue(result.preferences);
      setMessage("Your settings have been saved.");
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "Could not save settings.");
    } finally {
      setBusy(false);
    }
  };

  const addRole = () => {
    if (!value) return;
    const role = newRole.trim().toLowerCase();
    if (!role || value.additionalRoles.includes(role)) return;
    setValue({
      ...value,
      additionalRoles: [...value.additionalRoles, role],
      roleTabAccess: { ...value.roleTabAccess, [role]: [] },
    });
    setNewRole("");
  };

  const updateRoleTabs = (role: string, tab: string, checked: boolean) => {
    if (!value) return;
    const current = value.roleTabAccess[role] || [];
    const tabs = checked ? [...new Set([...current, tab])] : current.filter(item => item !== tab);
    setValue({ ...value, roleTabAccess: { ...value.roleTabAccess, [role]: tabs } });
  };

  const deleteRole = (role: string) => {
    if (!value) return;
    const roleTabAccess = { ...value.roleTabAccess };
    delete roleTabAccess[role];
    setValue({ ...value, additionalRoles: value.additionalRoles.filter(item => item !== role), roleTabAccess });
  };

  const dateRange = { foodId: foodId === "all" ? "all" : Number(foodId), startDate, endDate };
  const previewImages = async () => {
    setDeleteBusy(true);
    setDeleteMessage("");
    setPreview(null);
    setConfirmDelete(false);
    try {
      const response = await apiFetch("/api/preferences/manual-delete/preview", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(dateRange) });
      const result = await response.json().catch(() => null);
      if (!response.ok || !result?.ok) throw new Error(result?.error || "Could not preview matching images.");
      setPreview({ foodName: result.foodName, sessionCount: result.sessionCount, imageCount: result.imageCount });
    } catch (error) {
      setDeleteMessage(error instanceof Error ? error.message : "Could not preview matching images.");
    } finally {
      setDeleteBusy(false);
    }
  };

  const deleteImages = async () => {
    if (!preview) return;
    setDeleteBusy(true);
    setDeleteMessage("");
    try {
      const response = await apiFetch("/api/preferences/manual-delete/confirm", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ ...dateRange, expectedImageCount: preview.imageCount }) });
      const result = await response.json().catch(() => null);
      if (!response.ok || !result?.ok) throw new Error(result?.error || "Could not delete the selected images.");
      setDeleteMessage(`${result.recycledImageCount} frame image${result.recycledImageCount === 1 ? "" : "s"} moved to the recycle bin for 30 days. Session records and taste-test results were kept.${result.unavailableImageCount ? ` ${result.unavailableImageCount} image file${result.unavailableImageCount === 1 ? " was" : "s were"} already missing.` : ""}`);
      setPreview(null);
      setConfirmDelete(false);
    } catch (error) {
      setDeleteMessage(error instanceof Error ? error.message : "Could not delete the selected images.");
    } finally {
      setDeleteBusy(false);
    }
  };

  return (
    <PageHeader>
      <div className="mx-auto max-w-7xl px-4 pb-28 pt-6 sm:px-8 sm:pt-9">
        <PageTitle title="Settings" subtitle="Manage the tester consent form, staff access, image retention, and backups." />

        {!value ? (
          <div className="mt-8 rounded-2xl border border-gray-200 bg-white p-8 text-sm text-gray-600" role="status">
            {message || "Loading settings…"}
          </div>
        ) : (
          <>
            <div className="mt-7 grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
              <SummaryCard title="Tester consent" detail={`${Object.keys(value.consent).length} editable items`} href="#consent" />
              <SummaryCard title="Staff access" detail="Choose what each role can open" href="#access" />
              <SummaryCard title="Image retention" detail={value.retainFramesManually ? "Keep until manually deleted" : `${value.frameRetentionYears} years · manual deletion`} href="#retention" />
              <SummaryCard title="Backups" detail={`${capitalize(value.backup.frequency)} schedule`} href="#backups" />
            </div>

            <div className="mt-7 grid items-start gap-6 lg:grid-cols-[220px_minmax(0,1fr)]">
              <nav aria-label="Settings sections" className="hidden lg:sticky lg:top-6 lg:block">
                <p className="mb-2 px-3 text-xs font-bold uppercase tracking-wider text-gray-500">On this page</p>
                <div className="rounded-2xl border border-gray-200 bg-white p-2 shadow-sm">
                  <SectionLink href="#consent" label="Tester consent" />
                  <SectionLink href="#access" label="Staff access" />
                  <SectionLink href="#retention" label="Image retention" />
                  <SectionLink href="#backups" label="Backups" />
                </div>
                <p className="mt-4 rounded-xl bg-blue-50 p-3 text-xs leading-relaxed text-blue-900">Changes take effect after you select <strong>Save changes</strong>.</p>
              </nav>

              <div className="min-w-0 space-y-6">
                <section id="consent" className={cardClass}>
                  <SectionHeading number="1" title="Tester consent" description="These statements appear before a tester starts a taste-test session. Edit the wording testers will read and agree to." />
                  <div className="mt-6 rounded-xl border border-pink-200 bg-pink-50/50 p-4 sm:p-5">
                    <h3 className="font-semibold text-gray-900">Consent notice</h3>
                    <p className="mt-1 text-sm text-gray-600">Edit the complete text shown above the consent checklist in one field.</p>
                    <label className="mt-4 block text-sm font-semibold text-gray-800">Full consent notice<textarea className={`${inputClass} min-h-[28rem] resize-y leading-relaxed`} rows={18} value={value.consentPage.body} onChange={event => setValue({ ...value, consentPage: { body: event.target.value } })} /></label>
                  </div>
                  <div className="mt-6 space-y-4">
                    {Object.entries(value.consent).map(([key, copy], index) => (
                      <details key={key} open={index === 0} className="group rounded-xl border border-gray-200 bg-gray-50/70">
                        <summary className="flex cursor-pointer list-none items-center justify-between gap-4 p-4 [&::-webkit-details-marker]:hidden">
                          <span className="flex min-w-0 items-center gap-3">
                            <span className="grid h-8 w-8 shrink-0 place-items-center rounded-full bg-pink-100 text-sm font-bold text-[#b80f3b]">{index + 1}</span>
                            <span className="min-w-0"><span className="block text-sm font-semibold text-gray-900">{CONSENT_LABELS[key] || "Custom consent item"}</span><span className="block truncate text-xs text-gray-500">{copy.label || "Add checkbox wording"}</span></span>
                          </span>
                          <span className="flex shrink-0 items-center gap-3"><span className="text-xs font-medium text-gray-500 group-open:hidden">Edit</span><span className="hidden text-xs font-medium text-gray-500 group-open:inline">Close</span>{Object.keys(value.consent).length > 1 && <button type="button" onClick={event => { event.preventDefault(); event.stopPropagation(); const consent = { ...value.consent }; delete consent[key]; setValue({ ...value, consent }); }} className="rounded-md px-2 py-1 text-xs font-semibold text-red-700 hover:bg-red-50">Remove</button>}<span aria-hidden="true" className="text-gray-500 transition-transform group-open:rotate-180">⌄</span></span>
                        </summary>
                        <div className="grid gap-4 border-t border-gray-200 p-4 md:grid-cols-2">
                          <label className="block text-sm font-semibold text-gray-800">Checkbox wording<span className="mt-1 block text-xs font-normal text-gray-500">Keep this short and specific.</span><input className={inputClass} value={copy.label} placeholder="What the tester is agreeing to" onChange={event => updateConsent(key, "label", event.target.value)} /></label>
                          <label className="block text-sm font-semibold text-gray-800">Details shown to tester<span className="mt-1 block text-xs font-normal text-gray-500">Explain the data, purpose, access, retention, and privacy contact.</span><textarea className={`${inputClass} min-h-32 resize-y leading-relaxed`} rows={5} value={copy.helper} placeholder="Enter the details the tester should know." onChange={event => updateConsent(key, "helper", event.target.value)} /></label>
                        </div>
                      </details>
                    ))}
                  </div>
                  <button type="button" onClick={() => { const key = `consent_${Date.now()}`; setValue({ ...value, consent: { ...value.consent, [key]: { label: "", helper: "" } } }); }} className="mt-4 rounded-lg border border-gray-300 bg-white px-4 py-2.5 text-sm font-semibold text-gray-800 hover:bg-gray-50">+ Add consent item</button>
                </section>

                <section id="access" className={cardClass}>
                  <SectionHeading number="2" title="Staff access" description="Choose which parts of FaMiLiS each role can use. Operators can facilitate tests, track progress, view history and results, and generate reports when these areas are enabled." />
                  <div className="mt-5 flex flex-col gap-2 sm:flex-row">
                    <label className="sr-only" htmlFor="new-role">New role name</label>
                    <input id="new-role" className={`${inputClass} mt-0 sm:max-w-xs`} value={newRole} onChange={event => setNewRole(event.target.value)} placeholder="Add a role, e.g. observer" onKeyDown={event => { if (event.key === "Enter") { event.preventDefault(); addRole(); } }} />
                    <button type="button" onClick={addRole} className="rounded-lg bg-gray-900 px-4 py-3 text-sm font-semibold text-white hover:bg-gray-700">Add role</button>
                  </div>
                  <div className="mt-5 space-y-4">
                    {[{ role: "admin", fixed: true }, { role: "staff", fixed: true }, { role: "tester", fixed: true }, ...value.additionalRoles.map(role => ({ role, fixed: false }))].map(({ role, fixed }) => (
                      <div key={role} className="rounded-xl border border-gray-200 p-4 sm:p-5">
                        <div className="mb-4 flex items-start justify-between gap-3">
                          <div><h3 className="font-semibold capitalize text-gray-900">{role === "staff" ? "Operator" : role === "admin" ? "Administrator" : role === "tester" ? "Tester" : role}</h3><p className="mt-1 text-xs text-gray-500">{role === "admin" ? "Can access all areas." : "Select the areas this role can access."}</p></div>
                          {!fixed && <button type="button" onClick={() => deleteRole(role)} className="rounded-md px-2 py-1 text-sm font-medium text-red-700 hover:bg-red-50">Remove role</button>}
                        </div>
                        {role === "admin" ? <p className="rounded-lg bg-gray-50 px-3 py-2 text-sm text-gray-600">Full access to all areas</p> : <div className="grid gap-2 sm:grid-cols-2">{TABS.map(tab => <label key={tab.key} className="flex cursor-pointer items-start gap-3 rounded-xl border border-gray-200 p-3 hover:border-gray-300 hover:bg-gray-50"><input type="checkbox" className="mt-0.5 h-4 w-4 accent-[#e8174a]" checked={Boolean(value.roleTabAccess[role]?.includes(tab.key))} onChange={event => updateRoleTabs(role, tab.key, event.target.checked)} /><span><span className="block text-sm font-semibold text-gray-800">{tab.label}</span><span className="mt-0.5 block text-xs leading-relaxed text-gray-500">{tab.description}</span></span></label>)}</div>}
                      </div>
                    ))}
                  </div>
                </section>

                <section id="retention" className={cardClass}>
                  <SectionHeading number="3" title="Image retention" description="Choose a retention period or keep images until an operator manually deletes them. Expiry dates do not delete images automatically." />
                  <div className="mt-5 space-y-3">
                    <label className="flex cursor-pointer items-start gap-3 rounded-xl border border-gray-200 p-4 hover:bg-gray-50"><input type="radio" name="image-retention" checked={!value.retainFramesManually} onChange={() => setValue({ ...value, retainFramesManually: false })} className="mt-1 h-4 w-4 accent-[#e8174a]" /><span className="flex-1"><span className="block text-sm font-semibold text-gray-900">Set a retention period</span><span className="mt-1 block text-sm text-gray-600">Record an expiry date for each frame. Expiry is a reminder; images still require manual deletion.</span>{!value.retainFramesManually && <span className="mt-3 flex items-center gap-2"><label htmlFor="retention-years" className="text-sm font-medium text-gray-800">Keep images for</label><input id="retention-years" type="number" min={1} max={20} value={value.frameRetentionYears} onChange={event => setValue({ ...value, frameRetentionYears: Number(event.target.value) })} className="w-20 rounded-lg border border-gray-300 px-3 py-2 text-sm" /><span className="text-sm text-gray-700">years</span></span>}</span></label>
                    <label className="flex cursor-pointer items-start gap-3 rounded-xl border border-gray-200 p-4 hover:bg-gray-50"><input type="radio" name="image-retention" checked={value.retainFramesManually} onChange={() => setValue({ ...value, retainFramesManually: true })} className="mt-1 h-4 w-4 accent-[#e8174a]" /><span><span className="block text-sm font-semibold text-gray-900">Keep until manually deleted</span><span className="mt-1 block text-sm text-gray-600">Do not set an expiry date. An operator must delete frame images manually.</span></span></label>
                    {value.retainFramesManually && <div className="rounded-xl border border-gray-200 bg-gray-50 p-4 sm:p-5">
                      <h3 className="font-semibold text-gray-900">Delete images by food and test date</h3>
                      <p className="mt-1 text-sm text-gray-600">The date range selects sessions by their start date. This removes frame images only; session records and taste-test results stay available. Deleted images can be restored for 30 days.</p>
                      <div className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-[1.3fr_1fr_1fr_auto] lg:items-end">
                        <label className="block text-sm font-semibold text-gray-800">Delete<select className={`${inputClass} mt-1`} value={foodId} onChange={event => { setFoodId(event.target.value); setPreview(null); setConfirmDelete(false); }}><option value="">Choose food</option><option value="all">All foods</option>{foods.map(food => <option key={food.id} value={food.id}>{food.name}</option>)}</select></label>
                        <label className="block text-sm font-semibold text-gray-800">From<input type="date" className={inputClass} value={startDate} onChange={event => { setStartDate(event.target.value); setPreview(null); setConfirmDelete(false); }} /></label>
                        <label className="block text-sm font-semibold text-gray-800">To<input type="date" className={inputClass} value={endDate} onChange={event => { setEndDate(event.target.value); setPreview(null); setConfirmDelete(false); }} /></label>
                        <button type="button" disabled={!foodId || !startDate || !endDate || deleteBusy} onClick={() => void previewImages()} className="rounded-lg border border-gray-300 bg-white px-4 py-3 text-sm font-semibold text-gray-800 hover:bg-gray-100 disabled:cursor-not-allowed disabled:opacity-50">{deleteBusy ? "Working…" : "Preview"}</button>
                      </div>
                      {preview && <div className="mt-4 rounded-xl border border-blue-200 bg-blue-50 p-4 text-sm text-blue-950"><p><strong>{preview.imageCount}</strong> frame image{preview.imageCount === 1 ? "" : "s"} in <strong>{preview.sessionCount}</strong> session{preview.sessionCount === 1 ? "" : "s"} for <strong>{preview.foodName}</strong> match this range.</p>{preview.imageCount > 0 && !confirmDelete && <button type="button" onClick={() => setConfirmDelete(true)} className="mt-3 rounded-lg bg-red-700 px-4 py-2.5 font-semibold text-white hover:bg-red-800">Delete {preview.imageCount} image{preview.imageCount === 1 ? "" : "s"}</button>}{confirmDelete && <div className="mt-3 rounded-lg border border-red-200 bg-white p-3"><p className="font-semibold text-red-800">Move these {preview.imageCount} images to the recycle bin?</p><div className="mt-3 flex flex-wrap gap-2"><button type="button" disabled={deleteBusy} onClick={() => void deleteImages()} className="rounded-lg bg-red-700 px-4 py-2 font-semibold text-white hover:bg-red-800 disabled:opacity-50">{deleteBusy ? "Moving…" : "Confirm delete"}</button><button type="button" disabled={deleteBusy} onClick={() => setConfirmDelete(false)} className="rounded-lg border border-gray-300 px-4 py-2 font-semibold text-gray-700 hover:bg-gray-50">Cancel</button></div></div>}</div>}
                      {deleteMessage && <p role="status" className="mt-3 text-sm text-gray-700">{deleteMessage}</p>}
                      <Link to="/admin/preferences/image-retention" className="mt-4 inline-flex rounded-lg border border-gray-300 bg-white px-4 py-2.5 text-sm font-semibold text-gray-800 hover:bg-gray-100">Open recycle bin</Link>
                    </div>}
                  </div>
                </section>

                <section id="backups" className={cardClass}>
                  <SectionHeading number="4" title="Backups" description="Choose when backups run and where the archive is sent." />
                  <div className="mt-5 grid gap-4 sm:grid-cols-3">
                    <label className="block text-sm font-semibold text-gray-800">How often<select className={inputClass} value={value.backup.frequency} onChange={event => setValue({ ...value, backup: { ...value.backup, frequency: event.target.value as Preferences["backup"]["frequency"] } })}><option value="daily">Every day</option><option value="weekly">Every week</option><option value="monthly">Every month</option></select></label>
                    <label className="block text-sm font-semibold text-gray-800">Where to save<select className={inputClass} value={value.backup.destination} onChange={event => setValue({ ...value, backup: { ...value.backup, destination: event.target.value as Preferences["backup"]["destination"] } })}><option value="local">This server</option><option value="cloud">Cloud upload endpoint</option></select></label>
                    <label className="block text-sm font-semibold text-gray-800">Run at (server time)<input type="time" className={inputClass} value={value.backup.time} onChange={event => setValue({ ...value, backup: { ...value.backup, time: event.target.value } })} /></label>
                  </div>
                  {value.backup.destination === "cloud" ? <label className="mt-4 block text-sm font-semibold text-gray-800">Secure upload address<input type="url" required className={inputClass} placeholder="https://your-backup-service/upload" value={value.backup.cloudUrl || ""} onChange={event => setValue({ ...value, backup: { ...value.backup, cloudUrl: event.target.value } })} /><span className="mt-1 block text-xs font-normal text-gray-500">The endpoint must accept an HTTPS PUT request containing a compressed archive.</span></label> : <p className="mt-4 rounded-lg bg-blue-50 p-3 text-sm text-blue-900">Backups are saved to the server’s local backup folder. The archive includes database records and uploaded images.</p>}
                </section>
              </div>
            </div>

            <div className="fixed inset-x-0 bottom-0 z-20 border-t border-gray-200 bg-white/95 px-4 py-3 backdrop-blur sm:px-8">
              <div className="mx-auto flex max-w-7xl items-center justify-between gap-4">
                <p aria-live="polite" className={`min-w-0 truncate text-sm ${message.includes("saved") ? "text-green-700" : "text-gray-600"}`}>{message || "Remember to save your changes."}</p>
                <button type="button" disabled={busy} onClick={() => void save()} className="shrink-0 rounded-lg bg-[#e8174a] px-5 py-3 text-sm font-bold text-white shadow-sm hover:bg-[#c9143f] disabled:cursor-not-allowed disabled:opacity-50">{busy ? "Saving…" : "Save changes"}</button>
              </div>
            </div>
          </>
        )}
      </div>
    </PageHeader>
  );
}

function SummaryCard({ title, detail, href }: { title: string; detail: string; href: string }) {
  return <a href={href} className="rounded-xl border border-gray-200 bg-white p-4 shadow-sm transition hover:-translate-y-0.5 hover:border-gray-300 hover:shadow"><span className="block text-sm font-bold text-gray-900">{title}</span><span className="mt-1 block text-xs text-gray-600">{detail}</span></a>;
}

function SectionLink({ href, label }: { href: string; label: string }) {
  return <a href={href} className="block rounded-lg px-3 py-2.5 text-sm font-medium text-gray-700 hover:bg-pink-50 hover:text-[#b80f3b]">{label}</a>;
}

function SectionHeading({ number, title, description }: { number: string; title: string; description: string }) {
  return <div className="flex items-start gap-3"><span className="grid h-9 w-9 shrink-0 place-items-center rounded-xl bg-pink-100 text-sm font-bold text-[#b80f3b]">{number}</span><div><h2 className="text-lg font-bold text-gray-950">{title}</h2><p className="mt-1 max-w-3xl text-sm leading-relaxed text-gray-600">{description}</p></div></div>;
}

function capitalize(value: string) {
  return value.charAt(0).toUpperCase() + value.slice(1);
}
