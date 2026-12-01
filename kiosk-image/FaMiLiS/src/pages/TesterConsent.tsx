import { useEffect, useState } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import { apiFetch } from "../lib/api";
import { performLogout } from "../auth";
import logo from "../assets/logo.png";
import {
  captureTesterContext,
  testerContextSearch,
} from "../testerContext";

export default function TesterConsent() {
  const navigate = useNavigate();
  const location = useLocation();
  const [testerContext] = useState(() =>
    captureTesterContext(location.search),
  );
  const [consentFields, setConsentFields] = useState<Record<string, { label: string; helper: string }>>({
    facialRecording: { label: "I understand what this taste test collects", helper: "FaMiLiS collects camera frames during tasting, facial-expression analysis results, your survey answers, and the tester/session details entered for this test. The system does not save a continuous video recording." },
    dataUsage: { label: "I agree to the stated use of my taste-test data", helper: "The company will use taste-test data to evaluate food products and improve its facial-expression analysis model. Authorized taste-test staff may review individual results and generate reports." },
    dataStorage: { label: "I understand how long data is kept and who may access it", helper: "Frame images are retained for up to five years from capture and are not automatically deleted when that period ends. Other session records may be retained separately." },
    participant: { label: "I understand my choices and privacy rights", helper: "Participation is voluntary. You may stop at any time without penalty. Ask the study organizer for the company’s Data Protection Officer or privacy contact to request access or correction, raise a concern, or withdraw consent." },
  });
  const [consentBody, setConsentBody] = useState("");
  const [imageRetention, setImageRetention] = useState({ years: 5, manual: false });
  const [consent, setConsent] = useState<Record<string, boolean>>({});
  const [consentVersion, setConsentVersion] = useState("");
  const [consentLoaded, setConsentLoaded] = useState(false);

  const [error, setError] = useState<string | null>(null);

  const allChecked = Object.keys(consentFields).length > 0 && Object.keys(consentFields).every(key => consent[key] === true);
  const retentionText = imageRetention.manual ? "until an operator manually deletes them" : `for up to ${imageRetention.years} years from capture; they are not automatically deleted at expiry`;
  const displayedConsentBody = consentBody.replace(/\{\{IMAGE_RETENTION\}\}/g, retentionText);

  useEffect(() => {
    const controller = new AbortController();
    void apiFetch("/api/consent-form", { signal: controller.signal }).then(r => r.json()).then(payload => {
      if (!payload?.ok || !payload.consent || !payload.consentVersion) {
        setError(payload?.error || "Could not load the current consent form. Refresh this page to try again.");
        return;
      }
      const retention = payload.retention || { years: 5, manual: false };
      const retentionTerm = retention.manual ? "until an operator manually deletes them" : `for up to ${retention.years} years from capture; they are not automatically deleted at expiry`;
      const serverConsent = payload.consent as Record<string, { label?: unknown; helper?: unknown }>;
      setConsentFields(Object.fromEntries(Object.entries(serverConsent).map(([key, field]) => [key, {
        label: String(field?.label || ""),
        helper: String(field?.helper || "").replace(/\{\{IMAGE_RETENTION\}\}/g, retentionTerm),
      }])));
      if (payload.consentPage?.body) setConsentBody(payload.consentPage.body);
      setImageRetention(retention);
      setConsent(Object.fromEntries(Object.keys(payload.consent).map(key => [key, false])));
      setConsentVersion(payload.consentVersion);
      setConsentLoaded(true);
    }).catch(() => {
      // React runs this effect twice in development; the first request is aborted on purpose.
      if (controller.signal.aborted) return;
      setError("Could not load the current consent form. Refresh this page to try again.");
    });
    return () => controller.abort();
  }, []);

  useEffect(() => {
    if (!testerContext.roomId || !testerContext.foodId) {
      navigate("/tester-join", { replace: true });
    }
  }, [navigate, testerContext.foodId, testerContext.roomId]);

  const handleAccept = () => {
    if (!allChecked) {
      setError("Complete the consent checklist to continue.");
      return;
    }
    localStorage.setItem("familis.consent", JSON.stringify({
      answers: Object.fromEntries(Object.keys(consentFields).map(key => [key, true])),
      copy: consentFields,
      version: consentVersion,
    }));

    const query = testerContextSearch(testerContext);
    navigate(query ? `/tester-session?${query}` : "/tester-session");
  };

  const handleDecline = () => {
    localStorage.removeItem("familis.user");
    localStorage.removeItem("familis.consent");
    performLogout(navigate);
  };

  return (
    <div
      className="min-h-screen bg-[#f6f7fb]"
      style={{ fontFamily: "'Montserrat', sans-serif" }}
    >
      <header className="bg-[#e8174a] text-white">
        <div className="h-[72px] px-6 flex items-center">
          <img
            src={logo}
            alt="FaMiLis logo"
            className="w-[44px] h-[44px] object-contain"
          />
          <span className="text-white text-[22px] font-bold tracking-wide ml-3">
            FaMiLis
          </span>
        </div>
      </header>

      <main className="px-6 py-10">
        <div className="max-w-2xl mx-auto">
          <div className="bg-white rounded-xl shadow-sm border border-gray-200 overflow-hidden">
            <div className="bg-[#e8174a] px-6 py-4">
              <h1 className="text-white text-xl font-bold">
                Informed Consent Form
              </h1>
            </div>

            <div className="p-6 space-y-6">
              <div className="flex items-center justify-between gap-4 bg-gray-50 border border-gray-200 rounded-md px-4 py-3 text-sm">
                <span className="text-gray-600">Testing room</span>
                <span className="font-bold text-gray-900">
                  {testerContext.roomId}
                </span>
              </div>
              <div className="space-y-4 text-gray-700 text-sm">
                <div className="bg-gray-50 p-4 rounded-lg whitespace-pre-line text-gray-600">{displayedConsentBody}</div>

                {/* <div className="flex items-start gap-3 mt-4">
                  <input
                    type="checkbox"
                    id="consent"
                    checked={consent}
                    onChange={(e) => setConsent(e.target.checked)}
                    className="mt-1 w-4 h-4 accent-[#e8174a]"
                  />
                  <label htmlFor="consent" className="text-sm text-gray-700">
                    I have read and understood the information above. I
                    voluntarily agree to participate in this study and consent
                    to the collection and use of my data for research purposes.
                  </label>
                </div> */}

                <div className="flex flex-col gap-2 mt-4">
                  <h3 className="text-sm text-gray-700 font-semibold">Your consent (read each item) *</h3>
                  {!consentLoaded ? <p className="text-xs text-gray-500">Loading current consent fields…</p> : null}
                  <div className="space-y-3">
                    {Object.entries(consentFields).map(([key, field]) => <ConsentRow
                      key={key}
                      checked={consent[key] === true}
                      onChange={(checked) => setConsent((p) => ({ ...p, [key]: checked }))}
                      label={field.label}
                      helper={field.helper}
                    />)}
                  </div>
                </div>

                {error && <p className="text-red-600 text-sm mt-2">{error}</p>}
              </div>

              <div className="flex gap-4 pt-4">
                <button
                  type="button"
                  onClick={handleAccept}
                  disabled={!allChecked || !consentLoaded || !consentVersion}
                  className={`flex-1 py-3 rounded-lg text-sm font-semibold transition-colors ${
                    allChecked
                      ? "bg-[#e8174a] hover:bg-[#c9143f] text-white"
                      : "bg-gray-200 text-gray-400 cursor-not-allowed"
                  }`}
                >
                  Start the Session
                </button>
                <button
                  type="button"
                  onClick={handleDecline}
                  className="flex-1 border border-gray-300 hover:bg-gray-50 text-gray-700 py-3 rounded-lg font-semibold transition-colors"
                >
                  Decline & Logout
                </button>
              </div>
            </div>
          </div>
        </div>
      </main>
    </div>
  );
}

function ConsentRow({
  checked,
  onChange,
  label,
  helper,
}: {
  checked: boolean;
  onChange: (checked: boolean) => void;
  label: string;
  helper?: string;
}) {
  return (
    <label className="flex items-start gap-3 cursor-pointer">
      <input
        type="checkbox"
        checked={checked}
        onChange={(e) => onChange(e.target.checked)}
        className="mt-0.5 w-4 h-4 accent-[#e8174a]"
      />
      <span className="text-sm text-gray-600">{label}{helper ? <span className="block pt-1 text-xs text-gray-500">{helper}</span> : null}</span>
    </label>
  );
}
