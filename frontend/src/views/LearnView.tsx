import { useState } from "react";

import { English, useI18n } from "../i18n";
import type { Key } from "../i18n/en";
import { ClaimSimulator } from "./ClaimSimulator";
import { DemoRewards } from "./DemoRewards";
import { IntegrationGuide } from "./IntegrationGuide";
import { SetupGuide } from "./SetupGuide";

type Section = "setup" | "integration" | "demo" | "simulator";
const SECTIONS: [Section, Key, Key][] = [
  ["setup", "lvSetup", "lvSetupNote"],
  ["integration", "lvIntegration", "lvIntegrationNote"],
  ["demo", "lvDemo", "lvDemoNote"],
  ["simulator", "lvSimulator", "lvSimulatorNote"],
];

/** The Learn tab: the two guides, in the order a business follows them, the demo rewards site and the claim simulator. */
export function LearnView() {
  const { t } = useI18n();
  const [section, setSection] = useState<Section>("setup");
  const open = (next: Section) => {
    setSection(next);
    window.scrollTo(0, 0);
  };
  return (
    <>
      <nav className="subtabs" aria-label={t("lvLearn")}>
        {SECTIONS.map(([id, label, note]) => (
          <button key={id} type="button" className={section === id ? "subtab on" : "subtab"} onClick={() => open(id)}>
            <span>{t(label)}</span>
            <small>{t(note)}</small>
          </button>
        ))}
      </nav>
      {/* The guides themselves are still in English. */}
      <English>
        {section === "setup" && <SetupGuide onOpenIntegration={() => open("integration")} />}
        {section === "integration" && <IntegrationGuide onOpenSetup={() => open("setup")} />}
        {section === "demo" && <DemoRewards onOpenIntegration={() => open("integration")} />}
        {section === "simulator" && <ClaimSimulator onOpenIntegration={() => open("integration")} />}
      </English>
    </>
  );
}
