import { useState } from "react";

import { DemoRewards } from "./DemoRewards";
import { IntegrationGuide } from "./IntegrationGuide";
import { SetupGuide } from "./SetupGuide";

type Section = "setup" | "integration" | "demo";
const SECTIONS: [Section, string, string][] = [
  ["setup", "1. Vault setup", "Create and fund a vault"],
  ["integration", "2. Platform integration", "Connect your platform with the API key"],
  ["demo", "Demo rewards site", "An example of what members see"],
];

/** The Learn tab: the two guides, in the order a business follows them, and the demo rewards site. */
export function LearnView() {
  const [section, setSection] = useState<Section>("setup");
  const open = (next: Section) => {
    setSection(next);
    window.scrollTo(0, 0);
  };
  return (
    <>
      <nav className="subtabs" aria-label="Learn">
        {SECTIONS.map(([id, label, note]) => (
          <button key={id} type="button" className={section === id ? "subtab on" : "subtab"} onClick={() => open(id)}>
            <span>{label}</span>
            <small>{note}</small>
          </button>
        ))}
      </nav>
      {section === "setup" && <SetupGuide onOpenIntegration={() => open("integration")} />}
      {section === "integration" && <IntegrationGuide onOpenSetup={() => open("setup")} />}
      {section === "demo" && <DemoRewards onOpenIntegration={() => open("integration")} />}
    </>
  );
}
