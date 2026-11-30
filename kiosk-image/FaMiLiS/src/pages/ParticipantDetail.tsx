import { useEffect, useMemo, useState } from "react";
import { useNavigate, useParams } from "react-router-dom";
import { PageHeader, PageTitle } from "../components/PageHeader";
import { ProfileCard } from "../components/analytics";
import {
  FoodsTastedChips,
  ParticipantSessionTable,
  type ParticipantSessionRow,
  type TastedFood,
} from "../components/participants";
import { apiFetch } from "../lib/api";

type Participant = {
  id: number;
  testerLabel: string | null;
  age: number | null;
  gender: string | null;
  dietaryRestrictions: string | null;
  createdAt: string | null;
  email?: string | null;
  userId?: number | null;
};

function formatGender(gender: string | null) {
  if (!gender) return "-";
  return gender.charAt(0).toUpperCase() + gender.slice(1);
}

function formatDate(iso: string | null) {
  if (!iso) return "-";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "-";
  return d.toLocaleDateString();
}

export default function ParticipantDetail() {
  const navigate = useNavigate();
  const { id } = useParams<{ id: string }>();
  const participantId = Number.parseInt(id ?? "", 10);

  const [participant, setParticipant] = useState<Participant | null>(null);
  const [sessionCount, setSessionCount] = useState(0);
  const [lastSessionAt, setLastSessionAt] = useState<string | null>(null);
  const [sessions, setSessions] = useState<ParticipantSessionRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!Number.isFinite(participantId)) {
      setLoading(false);
      setError("Invalid taster.");
      return;
    }

    const ac = new AbortController();

    async function load() {
      setLoading(true);
      setError(null);
      try {
        const [profileRes, sessionsRes] = await Promise.all([
          apiFetch(`/api/participants/${participantId}`, { signal: ac.signal }),
          apiFetch(`/api/participants/${participantId}/sessions`, { signal: ac.signal }),
        ]);
        const profileJson = await profileRes.json().catch(() => null);
        if (!profileRes.ok || !profileJson?.ok) {
          throw new Error(profileJson?.error || "Failed to load taster.");
        }
        const sessionsJson = await sessionsRes.json().catch(() => null);
        if (!sessionsRes.ok || !sessionsJson?.ok) {
          throw new Error(sessionsJson?.error || "Failed to load taster sessions.");
        }

        setParticipant(profileJson.participant as Participant);
        setSessionCount(Number(profileJson.sessionCount ?? 0));
        setLastSessionAt(profileJson.lastSessionAt ?? null);
        setSessions((sessionsJson.sessions ?? []) as ParticipantSessionRow[]);
      } catch (err: any) {
        if (err?.name === "AbortError") return;
        setError(err?.message || "Failed to load taster.");
        setParticipant(null);
        setSessions([]);
      } finally {
        setLoading(false);
      }
    }

    void load();
    return () => ac.abort();
  }, [participantId]);

  const foodsTasted = useMemo<TastedFood[]>(() => {
    const byFoodId = new Map<number, TastedFood>();
    for (const session of sessions) {
      if (session.foodId == null || byFoodId.has(session.foodId)) continue;
      byFoodId.set(session.foodId, {
        foodId: session.foodId,
        foodName: session.foodName ?? "Unknown food",
        foodCategory: session.foodCategory,
      });
    }
    return Array.from(byFoodId.values());
  }, [sessions]);

  const handleStartNewSession = () => {
    if (!participant) return;
    navigate("/setup", {
      state: {
        participantId: participant.id,
        testerLabel: participant.testerLabel,
        age: participant.age,
        gender: participant.gender,
      },
    });
  };

  return (
    <PageHeader
      variant="collapsed"
      backLabel="Back to taster profiles"
      backTo="/participants"
    >
      <main className="px-6 py-8">
        <div className="max-w-5xl mx-auto">
          <PageTitle
            title={participant?.testerLabel ?? (loading ? "Loading…" : `Taster P-${participantId}`)}
            subtitle="Taster profile and session history. Account changes are made in Account Management."
            hideBack
          />

          {loading ? (
            <div className="text-center text-gray-500 text-sm py-10">Loading taster…</div>
          ) : error || !participant ? (
            <div className="text-center text-red-600 text-sm py-10">{error ?? "Taster not found."}</div>
          ) : (
            <div className="space-y-6">
              <div className="flex flex-col sm:flex-row sm:items-end sm:justify-between gap-4">
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 flex-1">
                  <ProfileCard label="Name" value={participant.testerLabel ?? `P-${participant.id}`} />
                  <ProfileCard label="Email" value={participant.email || "-"} />
                  <ProfileCard label="User ID" value={participant.userId != null ? String(participant.userId) : "-"} />
                  <ProfileCard label="Age" value={participant.age != null ? String(participant.age) : "-"} />
                  <ProfileCard label="Gender" value={formatGender(participant.gender)} />
                  <ProfileCard label="Created" value={formatDate(participant.createdAt)} />
                  <ProfileCard label="Sessions" value={String(sessionCount)} />
                  <ProfileCard label="Last Session" value={formatDate(lastSessionAt)} />
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={handleStartNewSession}
                    className="bg-[#e8174a] hover:bg-[#c9143f] text-white text-sm font-semibold px-4 py-2 rounded-md shadow-sm transition-colors whitespace-nowrap"
                  >
                    Start new session
                  </button>
                </div>
              </div>

              <div className="bg-white rounded-xl border border-gray-100 shadow-sm p-5">
                <h2 className="text-sm font-bold text-gray-900 mb-1">Dietary information</h2>
                <p className="text-sm text-gray-700 whitespace-pre-wrap">
                  {participant.dietaryRestrictions?.trim()
                    ? participant.dietaryRestrictions
                    : "None recorded."}
                </p>
              </div>

              <div className="bg-white rounded-xl border border-gray-100 shadow-sm p-5">
                <h2 className="text-sm font-bold text-gray-900 mb-1">Foods Tasted</h2>
                <p className="text-xs text-gray-500 mb-4">
                  Distinct foods tried across all of this taster's sessions.
                </p>
                <FoodsTastedChips foods={foodsTasted} />
              </div>

              <div className="bg-white rounded-xl border border-gray-100 shadow-sm p-5">
                <h2 className="text-sm font-bold text-gray-900 mb-1">Session History</h2>
                <p className="text-xs text-gray-500 mb-4">Every tasting session for this taster. Open a session to view or export its report.</p>
                <ParticipantSessionTable
                  sessions={sessions}
                  onOpenSession={(sessionId) => navigate(`/session-detail?sessionId=${sessionId}`)}
                />
              </div>
            </div>
          )}
        </div>
      </main>

    </PageHeader>
  );
}
