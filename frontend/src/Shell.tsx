import { useEffect, useState } from "react";

import { useApp } from "./app";
import { config, hasChain, networkName } from "./env";
import { Landing, type Desk } from "./Landing";
import { REPO } from "./links";
import { Rosette } from "./Rosette";
import { AssetProxyView } from "./views/AssetProxyView";
import { BusinessView } from "./views/BusinessView";
import { LearnAboutView } from "./views/LearnAboutView";
import { LearnView } from "./views/LearnView";
import { OtcDeskView } from "./views/OtcDeskView";
import { Card, TxLink } from "./views/parts";
import { VaultView } from "./views/VaultView";

type Tab = "vault" | "business" | "member";
const TABS: [Tab, string, string][] = [
  ["vault", "My Vaults", "Active and vault history"],
  ["business", "Create Vaults", "Create a new vault"],
  ["member", "Learn About", "all information about our services"],
];

/** A page of the site under the front page: a desk, or Learn About, which explains them all. */
type Page = Desk | "learn";
const PAGES: Page[] = ["cash-out", "otc", "delegation", "learn"];

/**
 * The page the address names (#cash-out, #otc, #delegation, #learn), or none
 * for the front page. The Delegation Desk was first Asset Proxy and then the
 * Delegate Desk, and a link saved under either name still opens it.
 */
function deskFromHash(): Page | null {
  const hash = window.location.hash.slice(1);
  const named = (hash === "asset-proxy" || hash === "delegate" ? "delegation" : hash) as Page;
  return PAGES.includes(named) ? named : null;
}

const SUBTITLES: Record<Page, string> = {
  learn: "Learn About · how the platform and each of its desks work",
  "cash-out": "Cash Out Desk · your dollar backed points cash out solution",
  otc: "OTC Desk · block trades of tADA and stablecoins, settled on chain",
  delegation: "Delegation Desk · cold storage assets, hot wallet utility",
};

export function Shell() {
  const { chain, chainError, busy, error, clearError, activity } = useApp();
  const [tab, setTab] = useState<Tab>("vault");
  const [desk, setDeskState] = useState<Page | null>(deskFromHash);

  useEffect(() => {
    const onHash = () => setDeskState(deskFromHash());
    window.addEventListener("hashchange", onHash);
    return () => window.removeEventListener("hashchange", onHash);
  }, []);

  const setDesk = (next: Page | null) => {
    window.location.hash = next ?? "";
    if (!next) history.replaceState(null, "", window.location.pathname + window.location.search);
    setDeskState(next);
    window.scrollTo(0, 0);
  };

  return (
    <div className="page">
      {/* The masthead: a band across the page. On the front page it is taller and says what the platform is for. */}
      <header className={desk ? "top" : "top top-front"}>
        <div className="brand">
          <span className="brand-mark" aria-hidden="true" />
          <div>
            <h1>
              <button type="button" className="brand-home" onClick={() => setDesk(null)} title="Back to all desks">
                Over the Counter
              </button>
            </h1>
            {desk && <p>{SUBTITLES[desk]}</p>}
          </div>
        </div>
        {!desk && (
          <div className="hero">
            <div className="hero-words">
              <h2 className="hero-line">Trade, Cash Out or Delegate</h2>
              <p className="hero-sub">
                Three desks on Cardano: block trades of ADA and stablecoins, points cashed out from a funded vault, and
                cold-wallet assets put to work without moving them.
              </p>
              <div className="hero-actions">
                <button type="button" className="pill pill-solid" onClick={() => setDesk("otc")}>
                  Open OTC Desk
                </button>
                <button type="button" className="pill pill-line" onClick={() => setDesk("learn")}>
                  Learn About
                </button>
              </div>
            </div>
            <Rosette />
          </div>
        )}
      </header>

      {desk === null ? (
        <Landing onOpen={setDesk} />
      ) : !hasChain ? (
        <Card title="Connect to a chain">
          <p>
            This interface needs a way to read {config.network} and submit transactions. Copy{" "}
            <code>frontend/.env.example</code> to <code>frontend/.env.local</code>, set{" "}
            <code>DEMETER_API_KEY</code> (a {config.network} key from demeter.run), and start the interface again.
          </p>
          <p className="fine">The key stays on this machine: the page reaches the provider through the local server.</p>
        </Card>
      ) : chainError ? (
        <Card title="The chain could not be reached">
          <p className="warn">{chainError}</p>
          <p className="fine">Check the provider key in <code>frontend/.env.local</code>, or that the local devnet is running.</p>
        </Card>
      ) : !chain ? (
        <Card>
          <p className="muted">Connecting to {networkName}…</p>
        </Card>
      ) : (
        <>
          <button type="button" className="button back" onClick={() => setDesk(null)}>
            <span aria-hidden="true">←</span> All desks
          </button>
          {desk === "cash-out" && (
            <nav className="tabs" aria-label="Sections">
              {TABS.map(([id, label, note]) => (
                <button key={id} type="button" className={tab === id ? "tab on" : "tab"} onClick={() => setTab(id)}>
                  <span>{label}</span>
                  <small>{note}</small>
                </button>
              ))}
            </nav>
          )}

          {error && (
            <div className="banner error" role="alert">
              <span>{error}</span>
              <button type="button" className="link" onClick={clearError}>Dismiss</button>
            </div>
          )}
          {busy && (
            <div className="banner busy" role="status">
              <span className="spinner" aria-hidden="true" />
              <span>{busy.step || busy.title}…</span>
            </div>
          )}

          {desk === "learn" ? (
            <main>
              <LearnAboutView onOpen={setDesk} />
            </main>
          ) : desk === "otc" ? (
            <main>
              <OtcDeskView />
            </main>
          ) : desk === "delegation" ? (
            <main>
              <AssetProxyView />
            </main>
          ) : (
            <main>
              {tab === "vault" && <VaultView />}
              {tab === "business" && <BusinessView onCreated={() => setTab("vault")} />}
              {tab === "member" && <LearnView />}
            </main>
          )}

          {activity.length > 0 && (
            <Card title="Done in this session">
              <ul className="activity">
                {activity.map((a) => (
                  <li key={`${a.at}${a.txHash}`}>
                    <time>{new Date(a.at).toLocaleTimeString()}</time>
                    <span>{a.text}</span>
                    {a.txHash && <TxLink hash={a.txHash} />}
                  </li>
                ))}
              </ul>
            </Card>
          )}
        </>
      )}

      <footer className="foot">
        <p>
          A prototype for test networks. It has not been audited: do not use it with anything of value.{" "}
          <button
            type="button"
            className="link inline"
            onClick={() => setDesk("learn")}
          >
            Learn About
          </button>
          {" · "}
          <a href={`${REPO}/blob/master/docs/terms-of-service.md`} target="_blank" rel="noreferrer">Terms</a>
          {" · "}
          <a href={`${REPO}/blob/master/docs/privacy-policy.md`} target="_blank" rel="noreferrer">Privacy</a>
        </p>
      </footer>
    </div>
  );
}
