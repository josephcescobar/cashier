import { TxBuilder } from "@meshsdk/core";
import {
  findProxied,
  findReceived,
  hasForeignStake,
  MAX_PROXY_ASSETS,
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
import { useI18n } from "../i18n";
import type { Key } from "../i18n/en";
import { hotWalletsOf, rememberHotWallet } from "../storage";
import { DelegationGuide } from "./DelegationGuide";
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
function assetNameOr(unit: string, noName: string): { name: string; policy: string } {
  const policy = unit.slice(0, 56);
  const name = unit.length > 56 ? tokenLabel(unit.slice(56)) : noName;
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

/** A tab, with the names of its label and of the line under it (see ../i18n/en). */
const TABS: [Tab, Key, Key][] = [
  ["assets", "tabDelegated", "tabDelegatedNote"],
  ["how", "learn", "tabDelegationLearnNote"],
];

export function AssetProxyView() {
  const { chain, wallets, run, send } = useApp();
  const { t, rich, clock } = useI18n();
  const assetName = (unit: string) => assetNameOr(unit, t("dgNoName"));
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
    if (!/^\d+$/.test(text.trim()) || BigInt(text.trim()) === 0n) pickProblem = t("dgPickWhole");
    else if (BigInt(text.trim()) > have) pickProblem = t("dgPickHolds", { held: amount(have), name: assetName(unit).name });
    else picked[unit] = BigInt(text.trim());
  }
  const count = Object.keys(chosen).length;

  const why = !cold
    ? t("dgWhyCold")
    : hotText.trim() === ""
      ? t("dgWhyHot")
      : hotProblem
        ? hotProblem.charAt(0).toLowerCase() + hotProblem.slice(1)
        : count === 0
          ? t("dgWhyChoose")
          : count > MAX_PROXY_ASSETS
            ? t("dgWhyAtMost", { max: MAX_PROXY_ASSETS })
            : pickProblem;

  const proxy = () =>
    void run(t("dgDelegateTitle"), async (report) => {
      const built = await proxyAssets(chain!, cold!.wallet, target!, picked);
      // Remembered before it is sent, so the assets are found here whatever happens after.
      rememberHotWallet(cold!.keyHash, hot!.stakeAddress);
      await send(t(count === 1 ? "dgDoneOne" : "dgDoneMany", { count, to: short(hot!.stakeAddress, 8) }), built, [cold!], report);
      setChosen({});
      reloadSoon();
    });

  const bringBack = (p: Proxied) =>
    void run(t("dgBackBusy"), async (report) => {
      const built = await returnAssets(chain!, cold!.wallet, p.utxos);
      try {
        await send(t("dgBackDone", { from: short(p.holder.stakeAddress, 8) }), built, [cold!], report);
      } catch (e) {
        // The wallet was asked and gave no signature for the proxy address's key.
        if ((e as { code?: string }).code === "MISSING_SIGNATURES") {
          throw new Error(t("dgNotSigned"));
        }
        throw e;
      }
      reloadSoon();
    });

  return (
    <>
      <nav className="tabs two" aria-label={t("sections")}>
        {TABS.map(([id, label, note]) => (
          <button key={id} type="button" className={tab === id ? "tab on" : "tab"} onClick={() => setTab(id)}>
            <span>{t(label)}</span>
            <small>{t(note)}</small>
          </button>
        ))}
      </nav>
      <p className="fine center">{t("dgProto")}</p>

      {tab === "assets" && (
        <WalletCard role="business" onMinted={reloadSoon}>
          <Part
            title={t("tabDelegated")}
            aside={
              cold &&
              (refreshing ? (
                <span className="refreshing" role="status">
                  <span className="spinner" aria-hidden="true" /> {t("dgRefreshing")}
                </span>
              ) : (
                <span className="refreshing">
                  {readAt !== null && <span className="fine">{t("dgReadAt", { time: clock(readAt) })}</span>}
                  <button type="button" className="link" onClick={() => void refresh()}>
                    {t("dgRefresh")}
                  </button>
                </span>
              ))
            }
          />
          {!cold ? (
            <p className="muted">{t("dgConnect")}</p>
          ) : proxiedProblem ? (
            <p className="warn">
              {t("dgCantRead", { problem: proxiedProblem })}{" "}
              <button type="button" className="link" disabled={refreshing} onClick={() => void refresh()}>
                {refreshing ? t("dgTrying") : t("dgTryAgain")}
              </button>
            </p>
          ) : proxied === null ? (
            <p className="muted">{t("dgLooking")}</p>
          ) : proxied.length === 0 ? (
            <p className="muted">{t("dgNone")}</p>
          ) : (
            proxied.map((p) => {
              const shown = p.utxos.every((u) => holdings?.listed.has(`${u.input.txHash}#${u.input.outputIndex}`));
              return (
                <div className="proxy-group" key={p.address}>
                  <div className="row between">
                    <div>
                      <span className="chip chip-ok">{t("dgDelegatedTo")}</span> <strong>{t("dgHotWallet")}</strong>{" "}
                      <Ident value={p.holder.stakeAddress} keep={12} />
                    </div>
                    <Action kind="plain" onClick={() => bringBack(p)}>
                      {t("dgBringBack")}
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
                    {t("dgTravels", { amount: ada(p.lovelace) })} · {rich("dgAddress", { address: <Ident value={p.address} keep={10} /> })} ·{" "}
                    {shown ? t("dgListed") : t("dgNotListed")}
                  </p>
                </div>
              );
            })
          )}

          <Part
            title={t("dgToMe")}
            tip={t("dgToMeTip")}
            aside={cold && received !== null && !receivedProblem ? <span className="chip">{received.length}</span> : undefined}
          />
          {!cold ? (
            <p className="muted">{t("dgToMeConnect")}</p>
          ) : receivedProblem ? (
            <p className="warn">
              {t("dgToMeCantRead")}{" "}
              <button type="button" className="link" disabled={refreshing} onClick={() => void refresh()}>
                {refreshing ? t("dgTrying") : t("dgTryAgain")}
              </button>
            </p>
          ) : received === null ? (
            <p className="muted">{t("dgLooking")}</p>
          ) : received.length === 0 ? (
            <p className="muted">{t("dgToMeNone")}</p>
          ) : (
            received.map((r) => (
              <div className="proxy-group" key={r.address}>
                <div>
                  <span className="chip">{t("dgDelegatedFrom")}</span> <strong>{t("dgColdWallet")}</strong> <Ident value={r.fromAddress} keep={12} />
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
                <p className="fine">{rich("dgHeldUnder", { address: <Ident value={r.address} keep={10} /> })}</p>
              </div>
            ))
          )}
        </WalletCard>
      )}

      {tab === "assets" && problem && (
        <div className="banner error" role="alert">
          <span>{t("dgWalletCantRead", { problem })}</span>
          <button type="button" className="link" disabled={refreshing} onClick={() => void refresh()}>
            {refreshing ? t("dgTrying") : t("dgTryAgain")}
          </button>
        </div>
      )}

      {tab === "assets" && cold && (
        <Card title={t("dgDelegateTitle")}>
          <Field
            label={t("dgHotWallet")}
            hint={hotProblem ?? (hot ? t("dgStakeKey", { address: hot.stakeAddress }) : t("dgPasteHot"))}
          >
            <input
              spellCheck={false}
              autoComplete="off"
              placeholder={t("dgHotPlaceholder")}
              value={hotText}
              onChange={(e) => setHotText(e.target.value)}
            />
          </Field>

          <h3>{t("dgAssetsToDelegate")}</h3>
          {holdings === null ? (
            <p className="muted">{t("dgReadingWallet")}</p>
          ) : available.length === 0 ? (
            <p className="muted">{t("dgNoTokens")}</p>
          ) : (
            <table className="proxy-assets">
              <thead>
                <tr>
                  <th />
                  <th>{t("dgColAsset")}</th>
                  <th className="num">{t("dgColInWallet")}</th>
                  <th className="num">{t("dgColToDelegate")}</th>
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
                          aria-label={t("dgCheck", { name })}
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
                            aria-label={t("dgQty", { name })}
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
            <p className="fine">{rich("dgTargetNote", { address: <Ident value={target} keep={12} /> })}</p>
          )}
          <div className="row">
            <Action onClick={proxy} why={why}>
              {count === 0 ? t("dgDelegateTitle") : count === 1 ? t("dgButtonOne") : t("dgButtonMany", { count })}
            </Action>
          </div>
          <p className="fine">{t("dgNftNote")}</p>
          <p className="fine">{t("dgSigNote")}</p>
        </Card>
      )}

      {tab === "how" && (
        <Card title={t("learn")}>
          <DelegationGuide />
        </Card>
      )}
    </>
  );
}
