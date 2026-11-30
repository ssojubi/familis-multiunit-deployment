import { useCallback, useEffect, useMemo, useState } from "react";
import { useNavigate } from "react-router-dom";
import { PageHeader, PageTitle } from "../components/PageHeader";
import { ParticipantRow, type ParticipantListItem } from "../components/participants";
import { apiFetch } from "../lib/api";

/** Search by name, email, or user ID. A purely numeric query also matches the user ID exactly. */
function matchesSearch(p: ParticipantListItem, query: string) {
  const q = query.trim().toLowerCase();
  if (!q) return true;
  const name = (p.testerLabel ?? `P-${p.id}`).toLowerCase();
  const email = (p.email ?? "").toLowerCase();
  const userId = p.userId != null ? String(p.userId) : "";
  if (/^\d+$/.test(q)) return userId === q || name.includes(q) || email.includes(q);
  return name.includes(q) || email.includes(q);
}

// View Taster Profile: read-only profiles and session history for admins and operators.
// Account changes (create, edit, delete) are handled in Account Management.
export default function Participants() {
  const navigate = useNavigate();
  const [participants, setParticipants] = useState<ParticipantListItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [search, setSearch] = useState("");

  const loadParticipants = useCallback(async (signal?: AbortSignal) => {
    setLoading(true);
    setError(null);
    try {
      const res = await apiFetch(`/api/participants`, { signal });
      const json = await res.json().catch(() => null);
      if (!res.ok || !json?.ok) {
        throw new Error(json?.error || "Failed to load taster profiles.");
      }
      setParticipants((json.participants ?? []) as ParticipantListItem[]);
    } catch (err: any) {
      if (err?.name === "AbortError") return;
      setError(err?.message || "Failed to load taster profiles.");
      setParticipants([]);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    const ac = new AbortController();
    void loadParticipants(ac.signal);
    return () => ac.abort();
  }, [loadParticipants]);

  // A stable alphabetical order by name (no column sorting on this screen).
  const filtered = useMemo(
    () =>
      participants
        .filter((p) => matchesSearch(p, search))
        .sort((a, b) =>
          (a.testerLabel ?? `P-${a.id}`).localeCompare(b.testerLabel ?? `P-${b.id}`, undefined, { numeric: true, sensitivity: "base" }),
        ),
    [participants, search],
  );

  return (
    <PageHeader variant="expanded">
      <main className="px-6 py-8">
        <div className="max-w-6xl mx-auto">
          <PageTitle
            title="View Taster Profile"
            subtitle="Look up a taster's profile and session history, and open a session to view or export its report. Account changes are made in Account Management."
            hideBack
          />

          <div className="bg-white rounded-xl border border-gray-200 shadow-sm">
            <div className="p-4 border-b border-gray-100">
              <input
                type="search"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search by name, email, or user ID…"
                aria-label="Search taster profiles by name, email, or user ID"
                className="w-full max-w-md border border-gray-200 rounded-md px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-[#e8174a]/30 bg-white"
              />
            </div>

            {loading ? (
              <div className="text-center text-gray-500 text-sm py-10">Loading taster profiles…</div>
            ) : error ? (
              <div className="text-center text-red-600 text-sm py-10">{error}</div>
            ) : filtered.length === 0 ? (
              <div className="text-center text-gray-500 text-sm py-10">
                {participants.length === 0
                  ? "No taster profiles yet. Taster accounts are created in Account Management or by registering."
                  : "No taster profiles match your search."}
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="min-w-[1040px] w-full text-left">
                  <thead>
                    <tr className="text-xs text-gray-500 bg-gray-50">
                      <th className="px-4 py-3 font-semibold">Name</th>
                      <th className="px-4 py-3 font-semibold">Email</th>
                      <th className="px-4 py-3 font-semibold w-20">User ID</th>
                      <th className="px-4 py-3 font-semibold w-16">Age</th>
                      <th className="px-4 py-3 font-semibold w-24">Gender</th>
                      <th className="px-4 py-3 font-semibold w-20">Sessions</th>
                      <th className="px-4 py-3 font-semibold w-28">Last Session</th>
                      <th className="px-4 py-3 font-semibold">Last Tasted Food</th>
                      <th className="px-4 py-3 font-semibold w-[1%]"><span className="sr-only">Actions</span></th>
                    </tr>
                  </thead>
                  <tbody>
                    {filtered.map((p) => (
                      <ParticipantRow key={p.id} participant={p} onOpen={() => navigate(`/participants/${p.id}`)} />
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      </main>
    </PageHeader>
  );
}
