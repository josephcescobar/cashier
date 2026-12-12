import { useState } from "react";

import { networkName } from "../env";
import type { Desk } from "../Landing";
import { DelegationGuide } from "./DelegationGuide";
import { LearnView } from "./LearnView";
import { OtcGuide } from "./OtcGuide";
import { Card } from "./parts";

// Learn About Over the Counter: everything the platform explains about
// itself, in one place. What each desk is for and how it works, with the Cash
// Out Desk's guides, demo and claim simulator. The desks keep their own Learn
// About tabs, which show the same words.

type Section = "overview" | Desk;
const SECTIONS: [Section, string, string][] = [
  ["overview", "Overview", "The platform and its three desks"],
  ["otc", "OTC Desk", "Trade tADA and stablecoins"],
  ["cash-out", "Cash Out Desk", "Vaults, claims and the guides"],
  ["delegation", "Delegation Desk", "Cold storage, hot wallet utility"],
];

const DESK_NAMES: Record<Desk, string> = { otc: "OTC Desk", "cash-out": "Cash Out Desk", delegation: "Delegation Desk" };

export function LearnAboutView({ onOpen }: { onOpen: (desk: Desk) => void }) {
  const [section, setSection] = useState<Section>("overview");
  const open = (next: Section) => {
    setSection(next);
    window.scrollTo(0, 0);
  };
  const openDesk = (desk: Desk) => (
    <div className="row">
      <button type="button" className="button primary" onClick={() => onOpen(desk)}>
        Open {DESK_NAMES[desk]}
      </button>
    </div>
  );

  return (
    <>
      <nav className="subtabs plain" aria-label="Learn About">
        {SECTIONS.map(([id, label, note]) => (
          <button key={id} type="button" className={section === id ? "subtab on" : "subtab"} onClick={() => open(id)}>
            <span>{label}</span>
            <small>{note}</small>
          </button>
        ))}
      </nav>

      {section === "overview" && (
        <Card title="Learn About Over the Counter">
          <p>
            Over the Counter is three desks on Cardano. Each does one job, to trade, to cash out or to delegate, and none
            of them takes custody of your funds: your wallet signs every step, and everything settles on chain.
          </p>
          <ul className="plain learn-desks">
            <li>
              <strong>OTC Desk.</strong> Trade large amounts of tADA and stablecoins directly with another wallet. Ask
              market makers for a quote, or post an offer at your own price.{" "}
              <button type="button" className="link inline" onClick={() => open("otc")}>
                How the OTC Desk works
              </button>
            </li>
            <li>
              <strong>Cash Out Desk.</strong> A business backs its points with a stablecoin in a vault, and its members
              cash their points out from it, in the order they asked.{" "}
              <button type="button" className="link inline" onClick={() => open("cash-out")}>
                How the Cash Out Desk works
              </button>
            </li>
            <li>
              <strong>Delegation Desk.</strong> Keep assets in cold storage while a hot wallet counts as their holder for
              token-gated access, snapshots and airdrops.{" "}
              <button type="button" className="link inline" onClick={() => open("delegation")}>
                How the Delegation Desk works
              </button>
            </li>
          </ul>
          <h3>What the desks share</h3>
          <ul className="plain">
            <li>
              <strong>Your wallet stays yours.</strong> You connect a Cardano wallet installed in your browser. The page
              builds each transaction and your wallet signs it; the page never holds a key or a recovery phrase.
            </li>
            <li>
              <strong>The chain is the record.</strong> Orders, vaults and delegations are read from the blockchain, and
              anyone can check them there.
            </li>
            <li>
              <strong>It runs on a test network, {networkName}.</strong> tADA and the test stablecoins have no value: get tADA
              from the Cardano testnet faucet, and mint the test stablecoins and test NFTs from the wallet section.
            </li>
            <li>
              <strong>It is a prototype.</strong> It has not been audited. Do not use it with anything of value.
            </li>
          </ul>
        </Card>
      )}

      {section === "otc" && (
        <Card title="OTC Desk">
          <OtcGuide />
          {openDesk("otc")}
        </Card>
      )}

      {section === "cash-out" && (
        <>
          <Card title="Cash Out Desk">
            <p>
              A business backs its platform's points with a stablecoin. It funds a vault, and its members cash their
              points out from that vault. Claims are paid strictly in the order they were made, so nobody can be paid
              ahead of someone who asked first.
            </p>
            <ol className="howto">
              <li>
                <strong>Create and fund a vault.</strong> The business sets the vault's terms, creates it from its own
                wallet and puts the stablecoin in.
              </li>
              <li>
                <strong>Connect the platform.</strong> The vault's API key lets the business's own site place a claim
                when a member cashes out points.
              </li>
              <li>
                <strong>Members are paid in order.</strong> Each claim gets a ticket. The business pays the next ticket
                itself, or turns on Auto fill and has claims paid as they come.
              </li>
              <li>
                <strong>Run the vault.</strong> Add funds, pause new claims, or close the vault. What the vault holds
                and what it has paid is public, and anyone can look a vault up.
              </li>
            </ol>
            <p className="fine">
              The guides below go through each step, with a demo of what members see and a simulator that places a real
              test claim.
            </p>
            {openDesk("cash-out")}
          </Card>
          <LearnView />
        </>
      )}

      {section === "delegation" && (
        <Card title="Delegation Desk">
          <DelegationGuide />
          {openDesk("delegation")}
        </Card>
      )}
    </>
  );
}
