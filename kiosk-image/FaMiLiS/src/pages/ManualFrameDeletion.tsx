import { useCallback, useEffect, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { PageHeader, PageTitle } from "../components/PageHeader";
import { apiFetch } from "../lib/api";

type RecycleImage = { id: number; sessionId: number; foodName: string; deletedAt: string | null; daysLeft: number; canRestore: boolean };

export default function ManualFrameDeletion() {
  const navigate = useNavigate();
  const [images, setImages] = useState<RecycleImage[]>([]);
  const [loading, setLoading] = useState(true);
  const [busyId, setBusyId] = useState<number | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<number | null>(null);
  const [message, setMessage] = useState("");

  const loadRecycleBin = useCallback(async (signal?: AbortSignal) => {
    setLoading(true);
    try {
      const response = await apiFetch("/api/preferences/manual-delete/recycle-bin", { signal });
      const payload = await response.json();
      if (!payload?.ok) throw new Error(payload?.error || "Could not load the recycle bin.");
      setImages(payload.images || []);
    } catch (error) {
      if (!signal?.aborted) setMessage(error instanceof Error ? error.message : "Could not load the recycle bin.");
    } finally {
      if (!signal?.aborted) setLoading(false);
    }
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    void loadRecycleBin(controller.signal);
    return () => controller.abort();
  }, [loadRecycleBin]);

  const restoreImage = async (image: RecycleImage) => {
    setBusyId(image.id);
    setMessage("");
    try {
      const response = await apiFetch(`/api/preferences/manual-delete/recycle-bin/${image.id}/restore`, { method: "POST" });
      const payload = await response.json().catch(() => null);
      if (!response.ok || !payload?.ok) throw new Error(payload?.error || "Could not restore this image.");
      setImages(current => current.filter(item => item.id !== image.id));
      setMessage("Frame image restored to its session.");
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "Could not restore this image.");
    } finally {
      setBusyId(null);
    }
  };

  const permanentlyDeleteImage = async (image: RecycleImage) => {
    setBusyId(image.id);
    setMessage("");
    try {
      const response = await apiFetch(`/api/preferences/manual-delete/recycle-bin/${image.id}`, { method: "DELETE" });
      const payload = await response.json().catch(() => null);
      if (!response.ok || !payload?.ok) throw new Error(payload?.error || "Could not permanently delete this image.");
      setImages(current => current.filter(item => item.id !== image.id));
      setConfirmDeleteId(null);
      setMessage("Frame image permanently deleted.");
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "Could not permanently delete this image.");
    } finally {
      setBusyId(null);
    }
  };

  return (
    <PageHeader hideDashboardNav onLogoClick={() => navigate("/admin/preferences")} logoAriaLabel="Back to Settings">
      <div className="mx-auto max-w-5xl px-4 pb-10 pt-6 sm:px-8 sm:pt-9">
        <Link to="/admin/preferences" className="mb-5 inline-flex items-center gap-2 rounded-lg px-2 py-2 text-sm font-semibold text-gray-700 hover:bg-gray-100 hover:text-gray-950">
          <span aria-hidden="true">←</span> Back to Settings
        </Link>
        <PageTitle title="Recycle bin" subtitle="Deleted frame images stay here for 30 days. Restore an image to return it to its original session, or permanently delete it now." hideBack />

        <section className="mt-7 rounded-2xl border border-gray-200 bg-white p-5 shadow-sm sm:p-7">
          <div className="flex flex-wrap items-baseline justify-between gap-2"><h2 className="text-lg font-bold text-gray-950">Deleted frame images</h2><span className="text-xs text-gray-500">Images are permanently removed after 30 days.</span></div>
          {loading ? <p className="mt-4 text-sm text-gray-500">Loading recycle bin…</p> : images.length === 0 ? <p className="mt-4 rounded-xl bg-gray-50 p-4 text-sm text-gray-600">No deleted images in the recycle bin.</p> : <ul className="mt-4 divide-y divide-gray-200 rounded-xl border border-gray-200 bg-white">{images.map(image => <li key={image.id} className="flex flex-col gap-3 p-4 sm:flex-row sm:items-center sm:justify-between"><div className="min-w-0"><p className="truncate text-sm font-semibold text-gray-900">{image.foodName} · Session {image.sessionId}</p><p className="mt-1 text-xs text-gray-600">Deleted {image.deletedAt ? new Date(image.deletedAt).toLocaleString() : "recently"} · {image.daysLeft} day{image.daysLeft === 1 ? "" : "s"} left</p>{!image.canRestore && <p className="mt-1 text-xs text-amber-800">The original session is no longer available; this image cannot be restored.</p>}</div><div className="flex shrink-0 flex-wrap gap-2">{image.canRestore && <button type="button" disabled={busyId === image.id} onClick={() => void restoreImage(image)} className="rounded-lg border border-gray-300 px-3 py-2 text-sm font-semibold text-gray-800 hover:bg-gray-50 disabled:opacity-50">{busyId === image.id ? "Working…" : "Restore"}</button>}{confirmDeleteId === image.id ? <><button type="button" disabled={busyId === image.id} onClick={() => void permanentlyDeleteImage(image)} className="rounded-lg bg-red-700 px-3 py-2 text-sm font-semibold text-white hover:bg-red-800 disabled:opacity-50">Permanently delete</button><button type="button" onClick={() => setConfirmDeleteId(null)} className="rounded-lg border border-gray-300 px-3 py-2 text-sm font-semibold text-gray-700">Cancel</button></> : <button type="button" disabled={busyId === image.id} onClick={() => setConfirmDeleteId(image.id)} className="rounded-lg px-3 py-2 text-sm font-semibold text-red-700 hover:bg-red-50 disabled:opacity-50">Delete now</button>}</div></li>)}</ul>}
          {message && <p role="status" className="mt-4 rounded-lg bg-gray-50 p-3 text-sm text-gray-700">{message}</p>}
        </section>
      </div>
    </PageHeader>
  );
}
