import { TxBuilder } from "@meshsdk/core";
import {
  findProxied,
  findReceived,
  hasForeignStake,
  MAX_PROXY_ASSETS,
  mintTestNfts,
  type Proxied,
  type Received,
  proxyAddress,
  proxyAssets,
  returnAssets,
  stakeHolder,
  type StakeHolder,
} from "cashier-off-chain";
import { useCallback, useEffect, useRef, useState } from "react";

import { useApp } from "../app";
import { isDevnet, networkId } from "../env";
import { ada, amount, errorText, short, tokenLabel } from "../format";
import { hotWalletsOf, rememberHotWallet } from "../storage";
import { Action, Card, Field, Ident, Part } from "./parts";
import { WalletCard } from "./WalletCard";

// The Delegation Desk (first named Asset Proxy, which the names in the
// code keep): a cold wallet keeps its assets and lends their use to a hot
// wallet, by holding them at an address with its own payment key and the hot
// wallet's stake key (see proxy.ts in the off-chain library).
//
// What the connected wallet has delegated is read from the chain. The desk
// looks for it where the wallet lists its outputs, under the wallet's payment
// key at the indexer, and at the hot wallets this browser remembers it
// delegated to (their stake addresses, kept in local storage).

/** An asset's name as people write it, and its policy. */
function assetName(unit: string): { name: string; policy: string } {
  const policy = unit.slice(0, 56);
  const name = unit.length > 56 ? tokenLabel(unit.slice(56)) : "(no name)";
  return { name, policy };
}

/** What the connected wallet holds that could be delegated, and what the wallet itself reports. */
type Holdings = {
  /** Tokens at the wallet's own addresses, by unit. */
  assets: Record<string, bigint>;
  /** The wallet's addresses that hold something. */
  addresses: string[];
  /** The outputs the wallet lists as its own, as `txHash#index`. */
  listed: Set<string>;
};

/** The desk's two sections, chosen with the same buttons as the Cash Out Desk's. */
type Tab = "assets" | "how";

const TABS: [Tab, string, string][] = [
  ["assets", "My Delegated Assets", "See and manage the assets you have delegated."],
  ["how", "Learn About", "Learn how it works and the benefits of delegating assets from cold to hot wallets."],
];

export function AssetProxyView() {
  const { chain, wallets, balances, run, send } = useApp();
  const cold = wallets.business;
  const [tab, setTab] = useState<Tab>("assets");
  const [hotText, setHotText] = useState("");
  const [chosen, setChosen] = useState<Record<string, string>>({});
  const [holdings, setHoldings] = useState<Holdings | null>(null);
  const [proxied, setProxied] = useState<Proxied[] | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  // What went wrong reading the delegated assets, apart from the wallet's own.
  const [proxiedProblem, setProxiedProblem] = useState<string | null>(null);
  // The other side: what other wallets have delegated to this one. Null until read.
  const [received, setReceived] = useState<Received[] | null>(null);
  const [receivedProblem, setReceivedProblem] = useState<string | null>(null);

  // A reading the user asked for is shown while it runs, and so is when the chain was last read.
  const [refreshing, setRefreshing] = useState(false);
  const [readAt, setReadAt] = useState<number | null>(null);

  const coldAddress = cold?.address ?? null;
  const coldKey = cold?.keyHash ?? null;
  const coldWallet = cold?.wallet ?? null;

  // What the wallet holds is asked of the wallet; what it has proxied is read
  // from the chain, since a wallet may not list outputs at a proxy address.
  const turn = useRef(0);
  const load = useCallback(async () => {
    if (chain === null || coldAddress === null || coldWallet === null) return;
    // Only the latest read is shown: an earlier one may finish after it.
    const mine = ++turn.current;
    let listed: string[];
    try {
      const { utxos } = await new TxBuilder(chain).readPayer(coldWallet);
      listed = [...new Set(utxos.map((u) => u.address))];
      // What the wallet lists at a delegation address is delegated already: it is not there to delegate again.
      const assets: Record<string, bigint> = {};
      for (const u of utxos) {
        if (hasForeignStake(coldAddress, u.address)) continue;
        for (const [unit, quantity] of Object.entries(u.value)) {
          if (unit !== "lovelace") assets[unit] = (assets[unit] ?? 0n) + quantity;
        }
      }
      if (mine !== turn.current) return;
      setHoldings({ assets, addresses: listed, listed: new Set(utxos.map((u) => `${u.txHash}#${u.outputIndex}`)) });
      setProblem(null);
    } catch (e) {
      if (mine === turn.current) setProblem(errorText(e));
      return;
    }
    // The delegated assets are read apart: a failure there does not hide what the wallet holds.
    try {
      const remembered = (coldKey === null ? [] : hotWalletsOf(coldKey)).flatMap((stake) => {
        try {
          return [stakeHolder(stake, networkId)];
        } catch {
          return [];
        }
      });
      const found = await findProxied(chain, coldAddress, listed.slice(0, 50), networkId, remembered);
      if (mine !== turn.current) return;
      setProxied(found);
      setProxiedProblem(null);
      setReadAt(Date.now());
    } catch (e) {
      if (mine === turn.current) setProxiedProblem(errorText(e));
    }
    // And what has been delegated to this wallet, which the wallet itself does not list.
    try {
      const found = await findReceived(chain, coldAddress, listed, networkId);
      if (mine !== turn.current) return;
      setReceived(found);
      setReceivedProblem(null);
    } catch (e) {
      if (mine === turn.current) setReceivedProblem(errorText(e));
    }
  }, [chain, coldAddress, coldKey, coldWallet]);

  useEffect(() => {
    setHoldings(null);
    setProxied(null);
    setProxiedProblem(null);
    setReceived(null);
    setReceivedProblem(null);
    setReadAt(null);
    setChosen({});
    void load();
  }, [load]);

  /** Read again because the user asked: the page says so while it does, long enough to be seen. */
  const refresh = useCallback(async () => {
    setRefreshing(true);
    try {
      await Promise.all([load(), new Promise((done) => setTimeout(done, 700))]);
    } finally {
      setRefreshing(false);
    }
  }, [load]);

  // After a transaction the indexer takes a few seconds to show the new outputs.
  const reloadSoon = () => {
    void load();
    if (!isDevnet) setTimeout(() => void load(), 8_000);
  };

  let hot: StakeHolder | null = null;
  let target: string | null = null;
  let hotProblem: string | null = null;
  if (hotText.trim() !== "") {
    try {
      hot = stakeHolder(hotText, networkId);
      if (coldAddress !== null) target = proxyAddress(coldAddress, hot, networkId);
    } catch (e) {
      hotProblem = errorText(e);
    }
  }

  const available = holdings ? Object.entries(holdings.assets).sort(([a], [b]) => a.localeCompare(b)) : [];
  const picked: Record<string, bigint> = {};
  let pickProblem: string | null = null;
  for (const [unit, text] of Object.entries(chosen)) {
    const have = holdings?.assets[unit] ?? 0n;
    if (!/^\d+$/.test(text.trim()) || BigInt(text.trim()) === 0n) pickProblem = "enter a whole quantity above zero for each chosen asset";
    else if (BigInt(text.trim()) > have) pickProblem = `the wallet holds ${amount(have)} of ${assetName(unit).name}`;
    else picked[unit] = BigInt(text.trim());
  }
  const count = Object.keys(chosen).length;

  const why = !cold
    ? "connect the cold wallet first"
    : hotText.trim() === ""
      ? "enter the hot wallet's stake address"
      : hotProblem
        ? hotProblem.charAt(0).toLowerCase() + hotProblem.slice(1)
        : count === 0
          ? "choose at least one asset"
          : count > MAX_PROXY_ASSETS
            ? `choose at most ${MAX_PROXY_ASSETS} assets at a time`
            : pickProblem;

  const proxy = () =>
    void run("Delegate assets", async (report) => {
      const built = await proxyAssets(chain!, cold!.wallet, target!, picked);
      // Remembered before it is sent, so the assets are found here whatever happens after.
      rememberHotWallet(cold!.keyHash, hot!.stakeAddress);
      await send(`${count} asset${count === 1 ? "" : "s"} delegated to ${short(hot!.stakeAddress, 8)}`, built, [cold!], report);
      setChosen({});
      reloadSoon();
    });

  // Something to delegate, for trying the desk: test NFTs anyone can mint.
  const TEST_NFTS = 3;
  const mintNfts = () =>
    void run("Mint test NFTs", async (report) => {
      const { built } = await mintTestNfts(chain!, cold!.wallet, TEST_NFTS);
      await send(`${TEST_NFTS} test NFTs minted`, built, [cold!], report);
      reloadSoon();
    });

  const bringBack = (p: Proxied) =>
    void run("Bring assets back", async (report) => {
      const built = await returnAssets(chain!, cold!.wallet, p.utxos);
      try {
        await send(`Assets brought back from ${short(p.holder.stakeAddress, 8)}`, built, [cold!], report);
      } catch (e) {
        // The wallet was asked and gave no signature for the proxy address's key.
        if ((e as { code?: string }).code === "MISSING_SIGNATURES") {
          throw new Error(
            "your wallet did not sign for the delegation address. The assets are safe and still yours: only this wallet's key can move them. Tell us which wallet you use so we can add support for it",
          );
        }
        throw e;
      }
      reloadSoon();
    });

  return (
    <>
      <nav className="tabs two" aria-label="Sections">
        {TABS.map(([id, label, note]) => (
          <button key={id} type="button" className={tab === id ? "tab on" : "tab"} onClick={() => setTab(id)}>
            <span>{label}</span>
            <small>{note}</small>
          </button>
        ))}
      </nav>
      <p className="fine center">
        The Delegation Desk is a prototype on the Cardano preprod test network. It has not been audited. Do not use it with
        assets that have real value.
      </p>

      {tab === "assets" && (
        <WalletCard
          role="business"
          minting={
            <Action
              kind="plain"
              onClick={mintNfts}
              why={(balances.business?.lovelace ?? 0n) < 5_000_000n ? "needs tADA first" : null}
            >
              Mint {TEST_NFTS} test NFTs
            </Action>
          }
        >
          <Part
            title="My Delegated Assets"
            aside={
              cold &&
              (refreshing ? (
                <span className="refreshing" role="status">
                  <span className="spinner" aria-hidden="true" /> Refreshing…
                </span>
              ) : (
                <span className="refreshing">
                  {readAt !== null && <span className="fine">Read at {new Date(readAt).toLocaleTimeString()}</span>}
                  <button type="button" className="link" onClick={() => void refresh()}>
                    Refresh
                  </button>
                </span>
              ))
            }
          />
          {!cold ? (
            <p className="muted">
              Connect your cold wallet, the one that holds the assets, to see what you have delegated. Connect a hot wallet
              to see what has been delegated to it.
            </p>
          ) : proxiedProblem ? (
            <p className="warn">
              Your delegated assets could not be read: {proxiedProblem}.{" "}
              <button type="button" className="link" disabled={refreshing} onClick={() => void refresh()}>
                {refreshing ? "Trying…" : "Try again"}
              </button>
            </p>
          ) : proxied === null ? (
            <p className="muted">Looking on chain…</p>
          ) : proxied.length === 0 ? (
            <p className="muted">
              Assets you have delegated to other wallets are listed here.
            </p>
          ) : (
            proxied.map((p) => {
              const shown = p.utxos.every((u) => holdings?.listed.has(`${u.input.txHash}#${u.input.outputIndex}`));
              return (
                <div className="proxy-group" key={p.address}>
                  <div className="row between">
                    <div>
                      <span className="chip chip-ok">Delegated to</span> <strong>Hot wallet</strong>{" "}
                      <Ident value={p.holder.stakeAddress} keep={12} />
                    </div>
                    <Action kind="plain" onClick={() => bringBack(p)}>
                      Bring back
                    </Action>
                  </div>
                  <table>
                    <tbody>
                      {Object.entries(p.assets).map(([unit, quantity]) => {
                        const { name, policy } = assetName(unit);
                        return (
                          <tr key={unit}>
                            <td>
                              <strong>{name}</strong>{" "}
                              <code className="fine" title={policy}>
                                {short(policy, 6)}
                              </code>
                            </td>
                            <td className="num">{amount(quantity)}</td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                  <p className="fine">
                    {ada(p.lovelace)} tADA travels with them · delegation address <Ident value={p.address} keep={10} /> ·{" "}
                    {shown ? "your wallet lists these assets" : "your wallet does not list these assets. They are still yours: only this wallet's key can move them"}
                  </p>
                </div>
              );
            })
          )}

          <Part
            title="Delegated to Me"
            tip="Assets other wallets have delegated to this one. This wallet counts as their holder wherever holdings are read by stake key. It cannot move them, and your wallet app does not list them: only the wallet that delegated them can move them or take them back."
            aside={cold && received !== null && !receivedProblem ? <span className="chip">{received.length}</span> : undefined}
          />
          {!cold ? (
            <p className="muted">Connect a hot wallet to see the assets delegated to it.</p>
          ) : receivedProblem ? (
            <p className="warn">
              The assets delegated to this wallet could not be read from the chain just now.{" "}
              <button type="button" className="link" disabled={refreshing} onClick={() => void refresh()}>
                {refreshing ? "Trying…" : "Try again"}
              </button>
            </p>
          ) : received === null ? (
            <p className="muted">Looking on chain…</p>
          ) : received.length === 0 ? (
            <p className="muted">Nothing is delegated to this wallet.</p>
          ) : (
            received.map((r) => (
              <div className="proxy-group" key={r.address}>
                <div>
                  <span className="chip">Delegated from</span> <strong>Cold wallet</strong> <Ident value={r.fromAddress} keep={12} />
                </div>
                <table>
                  <tbody>
                    {Object.entries(r.assets).map(([unit, quantity]) => {
                      const { name, policy } = assetName(unit);
                      return (
                        <tr key={unit}>
                          <td>
                            <strong>{name}</strong>{" "}
                            <code className="fine" title={policy}>
                              {short(policy, 6)}
                            </code>
                          </td>
                          <td className="num">{amount(quantity)}</td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
                <p className="fine">
                  Held under your stake key at delegation address <Ident value={r.address} keep={10} />. Only the cold wallet can
                  move these assets or take them back.
                </p>
              </div>
            ))
          )}
        </WalletCard>
      )}

      {tab === "assets" && problem && (
        <div className="banner error" role="alert">
          <span>Your wallet's assets could not be read: {problem}</span>
          <button type="button" className="link" disabled={refreshing} onClick={() => void refresh()}>
            {refreshing ? "Trying…" : "Try again"}
          </button>
        </div>
      )}

      {tab === "assets" && cold && (
        <Card title="Delegate assets">
          <Field
            label="Hot wallet"
            hint={
              hotProblem ??
              (hot ? `Stake key: ${hot.stakeAddress}` : "Paste the hot wallet's stake address, or any of its addresses")
            }
          >
            <input
              spellCheck={false}
              autoComplete="off"
              placeholder="stake_test1… or addr_test1…"
              value={hotText}
              onChange={(e) => setHotText(e.target.value)}
            />
          </Field>

          <h3>Assets to delegate</h3>
          {holdings === null ? (
            <p className="muted">Reading your wallet…</p>
          ) : available.length === 0 ? (
            <p className="muted">This wallet holds no tokens or NFTs to delegate. Mint some test NFTs, in My Wallet above, to try it.</p>
          ) : (
            <table className="proxy-assets">
              <thead>
                <tr>
                  <th />
                  <th>Asset</th>
                  <th className="num">In wallet</th>
                  <th className="num">To delegate</th>
                </tr>
              </thead>
              <tbody>
                {available.map(([unit, have]) => {
                  const { name, policy } = assetName(unit);
                  const on = unit in chosen;
                  return (
                    <tr key={unit}>
                      <td>
                        <input
                          type="checkbox"
                          aria-label={`Delegate ${name}`}
                          checked={on}
                          onChange={() =>
                            setChosen((c) => {
                              const next = { ...c };
                              if (on) delete next[unit];
                              else next[unit] = have.toString();
                              return next;
                            })
                          }
                        />
                      </td>
                      <td>
                        <strong>{name}</strong>
                        <br />
                        <code className="fine" title={policy}>
                          {short(policy, 6)}
                        </code>
                      </td>
                      <td className="num">{amount(have)}</td>
                      <td className="num">
                        {on && (
                          <input
                            className="qty"
                            inputMode="numeric"
                            aria-label={`Quantity of ${name}`}
                            value={chosen[unit]}
                            onChange={(e) => setChosen((c) => ({ ...c, [unit]: e.target.value }))}
                          />
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          )}

          {target && (
            <p className="fine">
              Delegation address: <Ident value={target} keep={12} /> · spent only by this wallet, counted under the hot
              wallet's stake key.
            </p>
          )}
          <div className="row">
            <Action onClick={proxy} why={why}>
              {count > 0 ? `Delegate ${count} asset${count === 1 ? "" : "s"}` : "Delegate assets"}
            </Action>
          </div>
          <p className="fine">
            Test NFTs are for trying the desk: anyone can mint them on the test network, and they have no value.
          </p>
          <p className="fine">
            One signature from your cold wallet. Quantities are in the asset's smallest unit. A little tADA travels with
            the assets, as every Cardano output needs, and comes back with them.
          </p>
        </Card>
      )}

      {tab === "how" && (
        <Card title="Learn About">
          <p>
            Keep your assets in cold storage and let a hot wallet count as their holder. The asset itself never leaves your
            cold wallet's control, and it keeps its utility wherever holdings are checked by stake key: token-gated access,
            holder checks, snapshots and airdrops.
          </p>
          <ol className="howto">
            <li>
              <strong>Connect your cold wallet</strong>, the one that holds the assets, and enter your hot wallet's
              stake address.
            </li>
            <li>
              <strong>Delegate the assets.</strong> Your cold wallet sends them to a delegation address made of two parts: your
              cold wallet's spending key and your hot wallet's stake key.
            </li>
            <li>
              <strong>Use them from the hot wallet.</strong> Sites and tools that look up holdings by stake key now see the
              hot wallet as the holder, so you connect the hot wallet to them and leave the cold wallet offline.
            </li>
            <li>
              <strong>See both sides here.</strong> With the cold wallet connected, this desk lists what you delegated and to
              whom. With the hot wallet connected, it lists what was delegated to it and from whom.
            </li>
            <li>
              <strong>Bring them back at any time.</strong> One signature from the cold wallet returns them to its own
              address.
            </li>
          </ol>
          <h3>Good to know</h3>
          <ul className="plain">
            <li>
              <strong>Only the cold wallet can move the assets.</strong> The hot wallet cannot send, sell or list them,
              even if it is compromised.
            </li>
            <li>
              <strong>Your wallet apps will not show the delegation.</strong> The cold wallet's app still lists the asset, as if
              nothing had happened, and the hot wallet's app does not list it, because it cannot spend it. That is expected.
              This desk is where you see who holds what.
            </li>
            <li>
              <strong>It works where holdings are checked by stake key.</strong> An app that needs the asset inside the
              connected wallet, to list it, sell it or deposit it, will not see it in the hot wallet.
            </li>
            <li>
              <strong>tADA at the delegation address is staked by the hot wallet,</strong> which also receives its rewards. The
              desk sends only the small amount of tADA that must travel with the assets.
            </li>
            <li>
              <strong>The hot wallet is not asked.</strong> A delegation address can name any stake key, so check the stake
              address before you sign.
            </li>
          </ul>
        </Card>
      )}
    </>
  );
}
