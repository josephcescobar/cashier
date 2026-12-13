import { useState } from "react";

import { networkName } from "../env";
import { English, useI18n } from "../i18n";
import type { Key } from "../i18n/en";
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
/** A section, with the names of its label and of the line under it (see ../i18n/en). */
const SECTIONS: [Section, Key, Key][] = [
  ["overview", "laOverview", "laOverviewNote"],
  ["otc", "deskOtc", "laOtcNote"],
  ["cash-out", "deskCashOut", "laCashOutNote"],
  ["delegation", "deskDelegation", "laDelegationNote"],
];

const OPEN: Record<Desk, Key> = { otc: "openOtc", "cash-out": "openCashOut", delegation: "openDelegation" };

export function LearnAboutView({ onOpen }: { onOpen: (desk: Desk) => void }) {
  const { t, rich } = useI18n();
  const [section, setSection] = useState<Section>("overview");
  const open = (next: Section) => {
    setSection(next);
    window.scrollTo(0, 0);
  };
  const openDesk = (desk: Desk) => (
    <div className="row">
      <button type="button" className="button primary" onClick={() => onOpen(desk)}>
        {t(OPEN[desk])}
      </button>
    </div>
  );
  /** A desk's line in the overview, with the link to its section after it. */
  const desk = (line: Key, how: Key, to: Section) => (
    <li>
      {rich(line)}{" "}
      <button type="button" className="link inline" onClick={() => open(to)}>
        {t(how)}
      </button>
    </li>
  );

  return (
    <>
      <nav className="subtabs plain" aria-label={t("learn")}>
        {SECTIONS.map(([id, label, note]) => (
          <button key={id} type="button" className={section === id ? "subtab on" : "subtab"} onClick={() => open(id)}>
            <span>{t(label)}</span>
            <small>{t(note)}</small>
          </button>
        ))}
      </nav>

      {section === "overview" && (
        <Card title={t("laTitle")}>
          <p>{t("laIntro")}</p>
          <ul className="plain learn-desks">
            {desk("laOtc", "laOtcHow", "otc")}
            {desk("laCashOut", "laCashOutHow", "cash-out")}
            {desk("laDelegation", "laDelegationHow", "delegation")}
          </ul>
          <h3>{t("laShare")}</h3>
          <ul className="plain">
            <li>{rich("laShare1")}</li>
            <li>{rich("laShare2")}</li>
            <li>{rich("laShare3", { network: networkName })}</li>
            <li>{rich("laShare4")}</li>
          </ul>
        </Card>
      )}

      {section === "otc" && (
        <Card title={t("deskOtc")}>
          <OtcGuide />
          {openDesk("otc")}
        </Card>
      )}

      {section === "cash-out" && (
        <>
          <Card title={t("deskCashOut")}>
            <p>{t("laCoIntro")}</p>
            <ol className="howto">
              <li>{rich("laCo1")}</li>
              <li>{rich("laCo2")}</li>
              <li>{rich("laCo3")}</li>
              <li>{rich("laCo4")}</li>
            </ol>
            <p className="fine">{t("laCoNote")}</p>
            {openDesk("cash-out")}
          </Card>
          {/* The Cash Out Desk's guides, demo and simulator are still in English. */}
          <English>
            <LearnView />
          </English>
        </>
      )}

      {section === "delegation" && (
        <Card title={t("deskDelegation")}>
          <DelegationGuide />
          {openDesk("delegation")}
        </Card>
      )}
    </>
  );
}
