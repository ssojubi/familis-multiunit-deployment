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
  const [consentFields, setConsentFields] = useState<Record<string, { label: string; helper: string; required?: boolean }>>({});
  const [consentBody, setConsentBody] = useState("");
  const [imageRetention, setImageRetention] = useState({ years: 5, manual: false });
  const [consent, setConsent] = useState<Record<string, boolean>>({});
  const [consentVersion, setConsentVersion] = useState("");
  const [consentLoaded, setConsentLoaded] = useState(false);

  const [error, setError] = useState<string | null>(null);

  const allChecked = Object.keys(consentFields).length > 0 && Object.entries(consentFields).every(([key, field]) => field.required === false || consent[key] === true);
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
      const serverConsent = payload.consent as Record<string, { label?: unknown; helper?: unknown; required?: unknown }>;
      setConsentFields(Object.fromEntries(Object.entries(serverConsent).map(([key, field]) => [key, {
        label: String(field?.label || ""),
        helper: String(field?.helper || "").replace(/\{\{IMAGE_RETENTION\}\}/g, retentionTerm),
        required: field?.required !== false,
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
      answers: Object.fromEntries(Object.keys(consentFields).map(key => [key, consent[key] === true])),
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
                DATA PRIVACY NOTICE AND INFORMED CONSENT FORM
              </h1>
              <p className="mt-1 text-sm italic text-white">Food Taste Testing and Facial Expression Analysis</p>
            </div>

            <div className="p-6 space-y-6">
              <div className="flex items-center justify-between gap-4 bg-gray-50 border border-gray-200 rounded-md px-4 py-3 text-sm">
                <span className="text-gray-600">Testing room</span>
                <span className="font-bold text-gray-900">
                  {testerContext.roomId}
                </span>
              </div>
              <div className="space-y-4 text-gray-700 text-sm">
                <div className="bg-gray-50 p-4 rounded-lg text-gray-700 leading-relaxed">{renderNotice(displayedConsentBody)}</div>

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
                  {!consentLoaded ? <p className="text-xs text-gray-500">Loading current consent fields…</p> : null}
                  <div className="space-y-3">
                    {Object.entries(consentFields).map(([key, field]) => <ConsentRow
                      key={key}
                      checked={consent[key] === true}
                      onChange={(checked) => setConsent((p) => ({ ...p, [key]: checked }))}
                      label={field.label}
                      helper={field.helper}
                      required={field.required !== false}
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
  required,
}: {
  checked: boolean;
  onChange: (checked: boolean) => void;
  label: string;
  helper?: string;
  required: boolean;
}) {
  return (
    <label className="flex items-start gap-3 cursor-pointer">
      <input
        type="checkbox"
        checked={checked}
        onChange={(e) => onChange(e.target.checked)}
        className="mt-0.5 w-4 h-4 accent-[#e8174a]"
      />
      <span className="text-sm text-gray-600"><span className="mb-1 block font-semibold italic text-gray-800">{helper} {required ? "*" : ""}</span>{label}</span>
    </label>
  );
}

function renderNotice(markdown: string) {
  const blocks = markdown.split(/\n\s*\n/).map(block => block.trim()).filter(Boolean);
  return blocks.map((block, index) => {
    if (block === "---") return <hr key={index} className="my-3 border-gray-300" />;
    const heading = block.match(/^(?:(#{2,3})\s+)?(\d+\.\s+.+|ELECTRONIC DECLARATION OF CONSENT)$/);
    if (heading) return heading[1] === "##" || heading[2].startsWith("ELECTRONIC")
      ? <h2 key={index} className="my-3 text-base font-bold text-gray-900">{renderInline(heading[2])}</h2>
      : <h3 key={index} className="my-2 text-sm font-bold text-gray-900">{renderInline(heading[2])}</h3>;
    if (block.startsWith("- ")) return <ul key={index} className="list-disc space-y-1 pl-5">{block.split("\n").map((line, itemIndex) => <li key={itemIndex}>{renderInline(line.replace(/^-\s+/, ""))}</li>)}</ul>;
    return <p key={index}>{renderInline(block.replace(/\n/g, " "))}</p>;
  });
}

function renderInline(text: string) {
  const parts = text.split(/(\*\*[^*]+\*\*|\*[^*]+\*|\[[^\]]+\]\(https?:\/\/[^)]+\))/g).filter(Boolean);
  return parts.map((part, index) => {
    const link = part.match(/^\[([^\]]+)\]\((https?:\/\/[^)]+)\)$/);
    if (link) return <a key={index} href={link[2]} target="_blank" rel="noreferrer" className="text-[#c9143f] underline">{link[1]}</a>;
    if (part.startsWith("**")) return <strong key={index}>{part.slice(2, -2)}</strong>;
    if (part.startsWith("*")) return <em key={index}>{part.slice(1, -1)}</em>;
    return part;
  });
}
