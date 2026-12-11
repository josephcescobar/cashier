import { useEffect, useState } from "react";

import { useApp } from "./app";
import { config, hasChain, isDevnet, networkName } from "./env";
import { errorText } from "./format";
import { parseVaultCode, savedVaults, vaultCode } from "./storage";
import { Landing, type Desk } from "./Landing";
import { BusinessView } from "./views/BusinessView";
import { MemberView } from "./views/MemberView";
import { Card, Copy, TxLink } from "./views/parts";
import { VaultView } from "./views/VaultView";

const REPO = "https://github.com/josephcescobar/cashier";

type Tab = "vault" | "business" | "member";
const TABS: [Tab, string, string][] = [
  ["vault", "My Vaults", "Active and vault history"],
  ["business", "Create Vaults", "Create a new vault"],
  ["member", "Learn", "all information about our services"],
];

/** Choose among the vaults this browser knows, share the open one, or view one from its code. */
function VaultPicker() {
  const { saved, openVault, closeVault, wallets } = useApp();
  const [code, setCode] = useState("");
  const [problem, setProblem] = useState<string | null>(null);
  const [open, setOpen] = useState(false);
  const idOf = (v: { deployment: { seedUtxo: { txHash: string; outputIndex: number } } }) =>
    `${v.deployment.seedUtxo.txHash}#${v.deployment.seedUtxo.outputIndex}`;
  // The business wallet's own vaults, and a vault shared with it while it is open.
  const mine = savedVaults(wallets.business?.keyHash ?? null);
  const shared = saved && !mine.some((v) => idOf(v) === idOf(saved)) ? saved : null;
  const vaults = shared ? [...mine, shared] : mine;

  return (
    <div className="picker">
      {vaults.length > 0 && (
        <select
          aria-label="Vault"
          value={saved ? idOf(saved) : ""}
          onChange={(e) => {
            const next = vaults.find((v) => idOf(v) === e.target.value);
            if (next) openVault(next);
          }}
        >
          {vaults.map((v) => (
            <option key={idOf(v)} value={idOf(v)}>{v === shared ? `${v.name} (shared)` : v.name}</option>
          ))}
        </select>
      )}
      <button type="button" className="link" onClick={() => setOpen(!open)}>
        {open ? "Close" : "Share / View a vault"}
      </button>
      {saved && (
        <button
          type="button"
          className="link"
          onClick={() => {
            if (window.confirm(`Forget “${saved.name}” in this browser? The vault itself stays on chain.`)) closeVault(true);
          }}
        >
          Forget
        </button>
      )}
      {open && (
        <div className="picker-form">
          <span className="muted">Share:</span>
          {saved ? (
            <Copy text={vaultCode(saved)} label={`Copy the code of “${saved.name}”`} />
          ) : (
            <span className="why">open a vault first, then copy its code here</span>
          )}
        </div>
      )}
      {open && (
        <form
          className="picker-form"
          onSubmit={(e) => {
            e.preventDefault();
            try {
              openVault(parseVaultCode(code));
              setCode("");
              setProblem(null);
              setOpen(false);
            } catch (err) {
              setProblem(errorText(err));
            }
          }}
        >
          <span className="muted">View:</span>
          <input placeholder="Paste a vault's code" aria-label="The code of the vault to view" value={code} onChange={(e) => setCode(e.target.value)} />
          <button type="submit" className="button plain">View</button>
          {problem && <span className="why">{problem}</span>}
        </form>
      )}
    </div>
  );
}

/** The desk the address names (#cash-out), or none for the front page. */
function deskFromHash(): Desk | null {
  return window.location.hash === "#cash-out" ? "cash-out" : null;
}

export function Shell() {
  const { chain, chainError, busy, error, clearError, activity } = useApp();
  const [tab, setTab] = useState<Tab>("vault");
  const [desk, setDeskState] = useState<Desk | null>(deskFromHash);

  useEffect(() => {
    const onHash = () => setDeskState(deskFromHash());
    window.addEventListener("hashchange", onHash);
    return () => window.removeEventListener("hashchange", onHash);
  }, []);

  const setDesk = (next: Desk | null) => {
    window.location.hash = next ?? "";
    if (!next) history.replaceState(null, "", window.location.pathname + window.location.search);
    setDeskState(next);
    window.scrollTo(0, 0);
  };

  return (
    <div className="page">
      <header className="top">
        <div className="brand">
          <span className="brand-mark" aria-hidden="true" />
          <div>
            <h1>
              <button type="button" className="brand-home" onClick={() => setDesk(null)} title="Back to all desks">
                Over the Counter
              </button>
            </h1>
            <p>{desk === "cash-out" ? "Cash Out Desk · your dollar backed points cash out solution" : "Trade and cash out, over the counter"}</p>
          </div>
        </div>
        <div className="top-right">
          <span className={`chip ${isDevnet ? "" : "chip-ok"}`}>{networkName}</span>
          {desk === "cash-out" && hasChain && <VaultPicker />}
        </div>
      </header>

      {desk === null ? (
        <Landing onOpen={setDesk} />
      ) : !hasChain ? (
        <Card title="Connect to a chain">
          <p>
            This interface needs a way to read {config.network} and submit transactions. Copy{" "}
            <code>frontend/.env.example</code> to <code>frontend/.env.local</code>, set{" "}
            <code>DEMETER_API_KEY</code> (a {config.network} key from demeter.run) or{" "}
            <code>BLOCKFROST_PROJECT_ID</code>, and start the interface again.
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
          <button type="button" className="link back" onClick={() => setDesk(null)}>← All desks</button>
          <nav className="tabs" aria-label="Sections">
            {TABS.map(([id, label, note]) => (
              <button key={id} type="button" className={tab === id ? "tab on" : "tab"} onClick={() => setTab(id)}>
                <span>{label}</span>
                <small>{note}</small>
              </button>
            ))}
          </nav>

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

          <main>
            {tab === "vault" && <VaultView />}
            {tab === "business" && <BusinessView onCreated={() => setTab("vault")} />}
            {tab === "member" && <MemberView />}
          </main>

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
          <a href={`${REPO}/blob/master/spec/cashier.md`} target="_blank" rel="noreferrer">How it works</a>
          {" · "}
          <a href={`${REPO}/blob/master/docs/terms-of-service.md`} target="_blank" rel="noreferrer">Terms</a>
          {" · "}
          <a href={`${REPO}/blob/master/docs/privacy-policy.md`} target="_blank" rel="noreferrer">Privacy</a>
        </p>
      </footer>
    </div>
  );
}
