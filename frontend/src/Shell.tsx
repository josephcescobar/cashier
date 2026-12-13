import { useEffect, useState } from "react";

import { useApp } from "./app";
import { config, hasChain, networkName } from "./env";
import { English, useI18n } from "./i18n";
import type { Key } from "./i18n/en";
import { Landing, type Desk } from "./Landing";
import { LanguageButton } from "./LanguageButton";
import { REPO } from "./links";
import { AssetProxyView } from "./views/AssetProxyView";
import { BusinessView } from "./views/BusinessView";
import { LearnAboutView } from "./views/LearnAboutView";
import { LearnView } from "./views/LearnView";
import { OtcDeskView } from "./views/OtcDeskView";
import { Card, TxLink } from "./views/parts";
import { VaultView } from "./views/VaultView";

type Tab = "vault" | "business" | "member";
/** A tab, with the names of its label and of the line under it (see ./i18n/en). */
const TABS: [Tab, Key, Key][] = [
  ["vault", "tabVaults", "tabVaultsNote"],
  ["business", "tabCreate", "tabCreateNote"],
  ["member", "learn", "tabLearnNote"],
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

/** What the header says under the platform's name on each page: the page's name, and a line about it. */
const SUBTITLES: Record<Page, [Key, Key]> = {
  learn: ["learn", "taglineLearn"],
  "cash-out": ["deskCashOut", "taglineCashOut"],
  otc: ["deskOtc", "taglineOtc"],
  delegation: ["deskDelegation", "taglineDelegation"],
};

export function Shell() {
  const { chain, chainError, busy, error, clearError, activity } = useApp();
  const { lang, t } = useI18n();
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
        <div className="top-bar">
          <div className="brand">
            <span className="brand-mark" aria-hidden="true" />
            <div>
              <h1>
                <button type="button" className="brand-home" onClick={() => setDesk(null)} title={t("home")}>
                  Over the Counter
                </button>
              </h1>
              {desk && <p>{`${t(SUBTITLES[desk][0])} · ${t(SUBTITLES[desk][1])}`}</p>}
            </div>
          </div>
          <LanguageButton />
        </div>
        {!desk && <h2 className="hero-line">{t("hero")}</h2>}
      </header>

      {desk === null ? (
        <Landing onOpen={setDesk} />
      ) : !hasChain ? (
        <main>
          <English>
          <Card title="Connect to a chain">
            <p>
              This interface needs a way to read {config.network} and submit transactions. Copy{" "}
              <code>frontend/.env.example</code> to <code>frontend/.env.local</code>, set{" "}
              <code>DEMETER_API_KEY</code> (a {config.network} key from demeter.run), and start the interface again.
            </p>
            <p className="fine">The key stays on this machine: the page reaches the provider through the local server.</p>
          </Card>
          </English>
        </main>
      ) : chainError ? (
        <main>
          <English>
          <Card title="The chain could not be reached">
            <p className="warn">{chainError}</p>
            <p className="fine">Check the provider key in <code>frontend/.env.local</code>, or that the local devnet is running.</p>
          </Card>
          </English>
        </main>
      ) : !chain ? (
        <Card>
          <p className="muted">{t("connecting", { network: networkName })}</p>
        </Card>
      ) : (
        <>
          <button type="button" className="button back" onClick={() => setDesk(null)}>
            <span className="back-arrow" aria-hidden="true">←</span> {t("allDesks")}
          </button>
          {lang !== "en" && <p className="fine">{t("englishOnly")}</p>}
          {desk === "cash-out" && (
            <nav className="tabs" aria-label={t("sections")}>
              {TABS.map(([id, label, note]) => (
                <button key={id} type="button" className={tab === id ? "tab on" : "tab"} onClick={() => setTab(id)}>
                  <span>{t(label)}</span>
                  <small>{t(note)}</small>
                </button>
              ))}
            </nav>
          )}

          {error && (
            <div className="banner error" role="alert">
              <span dir="auto">{error}</span>
              <button type="button" className="link" onClick={clearError}>{t("dismiss")}</button>
            </div>
          )}
          {busy && (
            <div className="banner busy" role="status">
              <span className="spinner" aria-hidden="true" />
              <span dir="auto">{busy.step || busy.title}…</span>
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
              {/* Creating a vault and the desk's guides are still in English. */}
              {tab !== "vault" && (
                <English>
                  {tab === "business" && <BusinessView onCreated={() => setTab("vault")} />}
                  {tab === "member" && <LearnView />}
                </English>
              )}
            </main>
          )}

          {activity.length > 0 && (
            <Card title={t("doneSession")}>
              <ul className="activity">
                {activity.map((a) => (
                  <li key={`${a.at}${a.txHash}`}>
                    <time>{new Date(a.at).toLocaleTimeString()}</time>
                    <span dir="auto">{a.text}</span>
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
          {t("prototype")}{" "}
          <button
            type="button"
            className="link inline"
            onClick={() => setDesk("learn")}
          >
            {t("learn")}
          </button>
          {" · "}
          <a href={`${REPO}/blob/master/docs/terms-of-service.md`} target="_blank" rel="noreferrer">{t("terms")}</a>
          {" · "}
          <a href={`${REPO}/blob/master/docs/privacy-policy.md`} target="_blank" rel="noreferrer">{t("privacy")}</a>
        </p>
      </footer>
    </div>
  );
}
