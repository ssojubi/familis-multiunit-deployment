import { useCallback, useEffect, useRef, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { PageHeader, PageTitle } from "../components/PageHeader";
import { apiFetch } from "../lib/api";

type RecycleImage = { id: number; sessionId: number; foodId: number; foodName: string; capturedAt: string | null; deletedAt: string | null; daysLeft: number; canRestore: boolean };
type Action = { kind: "restore" | "delete"; images: RecycleImage[]; label: string };
const buttonClass = "rounded-lg border border-gray-300 px-3 py-2 text-sm font-semibold disabled:cursor-not-allowed disabled:opacity-50";

function formatTimestamp(value: string | null) {
  if (!value || Number.isNaN(new Date(value).getTime())) return "Unavailable";
  return new Date(value).toLocaleString(undefined, {
    year: "numeric", month: "long", day: "numeric",
    hour: "numeric", minute: "2-digit", second: "2-digit", timeZoneName: "short",
  });
}

function ImagePreview({ image }: { image: RecycleImage }) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const [url, setUrl] = useState("");
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    const controller = new AbortController();
    let objectUrl = "";
    setUrl("");
    setFailed(false);
    void (async () => {
      try {
        const response = await apiFetch(`/api/preferences/manual-delete/recycle-bin/${image.id}/preview`, { signal: controller.signal });
        if (!response.ok) throw new Error("Preview unavailable");
        const blob = await response.blob();
        if (controller.signal.aborted) return;
        objectUrl = URL.createObjectURL(blob);
        setUrl(objectUrl);
      } catch {
        if (!controller.signal.aborted) setFailed(true);
      }
    })();
    return () => { controller.abort(); if (objectUrl) URL.revokeObjectURL(objectUrl); };
  }, [image.id]);
  return <>
    <div className="flex aspect-video items-center justify-center overflow-hidden rounded-lg bg-gray-100 text-sm text-gray-500">
      {failed ? "Preview unavailable" : url ? <button type="button" onClick={() => dialogRef.current?.showModal()} className="h-full w-full cursor-zoom-in" aria-label={`View image and timestamps from session ${image.sessionId}`}><img src={url} alt={`${image.foodName}, session ${image.sessionId}`} onError={() => setFailed(true)} className="h-full w-full object-contain" /></button> : "Loading preview…"}
    </div>
    <dialog ref={dialogRef} aria-labelledby={`image-title-${image.id}`} className="fixed inset-0 m-auto max-h-[90vh] w-[calc(100%-2rem)] max-w-3xl overflow-y-auto rounded-2xl bg-white p-0 text-gray-900 shadow-xl backdrop:bg-black/60" onClick={event => { if (event.target === event.currentTarget) dialogRef.current?.close(); }}>
      <div className="p-5 sm:p-6">
        <div className="mb-4 flex items-start justify-between gap-4"><div><h2 id={`image-title-${image.id}`} className="text-lg font-bold">{image.foodName}</h2><p className="text-sm text-gray-600">Session {image.sessionId}</p></div><button type="button" autoFocus onClick={() => dialogRef.current?.close()} className={buttonClass}>Close</button></div>
        {url && <img src={url} alt={`${image.foodName}, session ${image.sessionId}`} className="max-h-[55vh] w-full rounded-lg bg-gray-100 object-contain" />}
        <dl className="mt-5 grid gap-4 text-sm sm:grid-cols-2">
          <div><dt className="font-semibold text-gray-600">Taken</dt><dd className="mt-1">{formatTimestamp(image.capturedAt)}</dd></div>
          <div><dt className="font-semibold text-gray-600">Deleted</dt><dd className="mt-1">{formatTimestamp(image.deletedAt)}</dd></div>
          <div><dt className="font-semibold text-gray-600">Time left in recycle bin</dt><dd className="mt-1">{image.daysLeft === 0 ? "Less than 1 day left" : `${image.daysLeft} day${image.daysLeft === 1 ? "" : "s"} left`}</dd></div>
        </dl>
        {!image.capturedAt && <p className="mt-3 text-sm text-gray-500">The original capture timestamp is no longer available.</p>}
      </div>
    </dialog>
  </>;
}

function FoodGroup({ images, busy, onAction }: { images: RecycleImage[]; busy: boolean; onAction: (action: Action) => void }) {
  const [expanded, setExpanded] = useState(false);
  const [page, setPage] = useState(0);
  const food = images[0];
  const sessions = new Set(images.map(image => image.sessionId)).size;
  const restorable = images.filter(image => image.canRestore);
  const lastPage = Math.max(0, Math.ceil(images.length / 24) - 1);
  const currentPage = Math.min(page, lastPage);
  const visible = images.slice(currentPage * 24, (currentPage + 1) * 24);
  return <section className="overflow-hidden rounded-xl border border-gray-200">
    <button type="button" aria-expanded={expanded} onClick={() => setExpanded(!expanded)} className="flex w-full items-center justify-between gap-4 bg-gray-50 p-4 text-left hover:bg-gray-100">
      <span><span className="block font-semibold text-gray-950">{food.foodName}</span><span className="mt-1 block text-sm text-gray-600">{sessions} session{sessions === 1 ? "" : "s"} · {images.length} image{images.length === 1 ? "" : "s"}</span></span><span aria-hidden="true">{expanded ? "▴" : "▾"}</span>
    </button>
    {expanded && <div className="space-y-4 p-4">
      <div className="flex flex-wrap gap-2">
        <button type="button" disabled={busy || !restorable.length} onClick={() => onAction({ kind: "restore", images: restorable, label: food.foodName })} className={`${buttonClass} text-gray-800 hover:bg-gray-50`}>Restore all for this food ({restorable.length})</button>
        <button type="button" disabled={busy} onClick={() => onAction({ kind: "delete", images, label: food.foodName })} className={`${buttonClass} text-red-700 hover:bg-red-50`}>Permanently delete this group</button>
      </div>
      {restorable.length < images.length && <p className="text-sm text-amber-800">{images.length - restorable.length} images cannot be restored because their original sessions no longer exist.</p>}
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">{visible.map(image => <article key={image.id} className="space-y-3 rounded-xl border border-gray-200 p-3">
        <ImagePreview image={image} />
        <div><p className="text-sm font-semibold">Session {image.sessionId}</p><p className="text-xs text-gray-600">Deleted {image.deletedAt ? new Date(image.deletedAt).toLocaleString() : "recently"} · {image.daysLeft} days left</p></div>
        <div className="flex flex-wrap gap-2"><button type="button" disabled={busy || !image.canRestore} onClick={() => onAction({ kind: "restore", images: [image], label: `Session ${image.sessionId}` })} className={buttonClass}>Restore</button><button type="button" disabled={busy} onClick={() => onAction({ kind: "delete", images: [image], label: `Session ${image.sessionId}` })} className={`${buttonClass} text-red-700`}>Delete now</button></div>
      </article>)}</div>
      {lastPage > 0 && <div className="flex items-center justify-between gap-3"><button type="button" disabled={currentPage === 0} onClick={() => setPage(currentPage - 1)} className={buttonClass}>Previous</button><span className="text-sm text-gray-600">Page {currentPage + 1} of {lastPage + 1}</span><button type="button" disabled={currentPage === lastPage} onClick={() => setPage(currentPage + 1)} className={buttonClass}>Next</button></div>}
    </div>}
  </section>;
}

export default function ManualFrameDeletion() {
  const navigate = useNavigate();
  const [images, setImages] = useState<RecycleImage[]>([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [pending, setPending] = useState<Action | null>(null);
  const [message, setMessage] = useState("");
  const [progress, setProgress] = useState({ done: 0, total: 0 });

  const loadRecycleBin = useCallback(async (signal?: AbortSignal) => {
    setLoading(true);
    try {
      const response = await apiFetch("/api/preferences/manual-delete/recycle-bin", { signal });
      const payload = await response.json();
      if (!response.ok || !payload?.ok) throw new Error(payload?.error || "Could not load the recycle bin.");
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

  const runAction = async () => {
    if (!pending || busy) return;
    const action = pending;
    setBusy(true);
    setMessage("");
    setProgress({ done: 0, total: action.images.length });
    let succeeded = 0;
    let failed = 0;
    let firstError = "";
    // Reuse the per-image transaction and rollback protections. Keep request
    // concurrency bounded, and leave failed images available for retry.
    let next = 0;
    await Promise.all(Array.from({ length: Math.min(4, action.images.length) }, async () => {
      while (next < action.images.length) {
        const image = action.images[next++];
        try {
          const response = await apiFetch(`/api/preferences/manual-delete/recycle-bin/${image.id}${action.kind === "restore" ? "/restore" : ""}`, { method: action.kind === "restore" ? "POST" : "DELETE" });
          const payload = await response.json();
          if (!response.ok || !payload?.ok) throw new Error(payload?.error || "The request failed.");
          succeeded++;
          setImages(current => current.filter(item => item.id !== image.id));
        } catch (error) {
          failed++;
          if (!firstError) firstError = error instanceof Error ? error.message : "The request failed.";
        } finally {
          setProgress(current => ({ ...current, done: current.done + 1 }));
        }
      }
    }));
    setPending(null);
    setBusy(false);
    setMessage(`${succeeded} image${succeeded === 1 ? "" : "s"} ${action.kind === "restore" ? "restored to their original sessions" : "permanently deleted"}.${failed ? ` ${failed} failed and remain listed for retry. ${firstError}` : ""}`);
  };

  const grouped = new Map<number, RecycleImage[]>();
  for (const image of images) {
    const group = grouped.get(image.foodId);
    if (group) group.push(image);
    else grouped.set(image.foodId, [image]);
  }
  const groups = [...grouped.values()].sort((a, b) => a[0].foodName.localeCompare(b[0].foodName));
  const restorable = images.filter(image => image.canRestore);

  return <PageHeader hideDashboardNav onLogoClick={() => { if (!busy) navigate("/admin/preferences"); }} logoAriaLabel="Back to Settings">
    <div className="mx-auto max-w-5xl px-4 pb-10 pt-6 sm:px-8 sm:pt-9">
      {!busy && <Link to="/admin/preferences" className="mb-5 inline-flex rounded-lg px-2 py-2 text-sm font-semibold text-gray-700 hover:bg-gray-100">← Back to Settings</Link>}
      <PageTitle title="Recycle bin" subtitle="Expand a food to review its deleted images. Restore images to their original sessions, or permanently delete them. Images stay here for 30 days." hideBack />
      <section className="mt-7 space-y-5 rounded-2xl border border-gray-200 bg-white p-5 shadow-sm sm:p-7">
        <div className="flex flex-wrap items-center justify-between gap-3"><h2 className="text-lg font-bold">Deleted frame images</h2><span className="text-sm text-gray-600">{groups.length} foods · {new Set(images.map(image => image.sessionId)).size} sessions · {images.length} images</span></div>
        {!loading && images.length > 0 && <div className="flex flex-wrap gap-2"><button type="button" disabled={busy || !restorable.length} onClick={() => setPending({ kind: "restore", images: restorable, label: "all foods" })} className={`${buttonClass} bg-gray-900 text-white`}>Restore everything ({restorable.length})</button><button type="button" disabled={busy} onClick={() => setPending({ kind: "delete", images, label: "all foods" })} className={`${buttonClass} text-red-700`}>Empty recycle bin</button></div>}
        {message && <p role="status" className="rounded-lg bg-gray-50 p-3 text-sm text-gray-700">{message}</p>}
        {busy && <p role="status" className="rounded-lg bg-blue-50 p-3 text-sm text-blue-900">{pending?.kind === "restore" ? "Restoring" : "Deleting"} images… {progress.done} of {progress.total}. Keep this page open until finished.</p>}
        {loading ? <p className="text-sm text-gray-500">Loading recycle bin…</p> : images.length === 0 ? <p className="rounded-xl bg-gray-50 p-4 text-sm text-gray-600">No deleted images in the recycle bin.</p> : groups.map(group => <FoodGroup key={group[0].foodId} images={group} busy={busy} onAction={setPending} />)}
      </section>
      {pending && !busy && <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4"><section role="dialog" aria-modal="true" aria-labelledby="recycle-confirm-title" className="w-full max-w-md rounded-2xl bg-white p-6 shadow-xl">
        <h2 id="recycle-confirm-title" className="text-lg font-bold">{pending.kind === "restore" ? "Restore" : "Permanently delete"} {pending.images.length} images?</h2>
        <p className="mt-3 text-sm text-gray-700">Selected: {pending.label}. {pending.kind === "restore" ? "These images will return to their original sessions. Images whose sessions no longer exist are excluded." : "This cannot be undone. Session records and taste-test results will be kept."}</p>
        <div className="mt-5 flex gap-3"><button type="button" autoFocus onClick={() => setPending(null)} className={buttonClass}>Cancel</button><button type="button" onClick={() => void runAction()} className={`${buttonClass} ${pending.kind === "delete" ? "bg-red-700" : "bg-gray-900"} text-white`}>{pending.kind === "restore" ? "Confirm restore" : "Permanently delete"}</button></div>
      </section></div>}
    </div>
  </PageHeader>;
}
