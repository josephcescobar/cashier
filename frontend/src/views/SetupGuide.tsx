import type { ReactNode } from "react";

import { useI18n } from "../i18n";
import type { Key } from "../i18n/en";
import { Reference } from "./guide";
import { Card } from "./parts";

// The vault setup guide on the Learn tab: from no wallet to a funded vault. It
// comes before the platform integration guide, which needs a funded vault.
//
// Its words are in `i18n/*/setup.ts`. A button, a tab or a field is named
// there with `{=name}`, or here with the line the page itself has for it, so
// the guide follows the interface's labels by itself. Its defaults, amounts
// and messages are written out: when any of those change (the terms form in
// BusinessView, the wallet card, the creation steps in creation.ts, Vault
// Funding in ManageVault), change them in the guide's words too.

const FAUCET = "https://docs.cardano.org/cardano-testnets/tools/faucet";

/** The stablecoin the guide's examples are in. */
const COIN = "tUSDCx";

const link = (href: string) => (words: ReactNode) => (
  <a href={href} target="_blank" rel="noreferrer">
    {words}
  </a>
);

/** `onOpenIntegration` opens the platform integration guide, the step after this one. */
export function SetupGuide({ onOpenIntegration }: { onOpenIntegration: () => void }) {
  const { t, rich } = useI18n();
  /** The steps of a how-to, one line each. */
  const steps = (...keys: Key[]) => (
    <ol className="howto">
      {keys.map((key) => (
        <li key={key}>{rich(key)}</li>
      ))}
    </ol>
  );
  const points = (...keys: Key[]) => (
    <ul className="plain">
      {keys.map((key) => (
        <li key={key}>{rich(key)}</li>
      ))}
    </ul>
  );
  const token = { token: COIN };
  return (
    <>
      <Card title={t("sgTitle")}>
        <p>{t("sgIntro")}</p>
        <h3>{t("sgHow")}</h3>
        <p className="muted">{t("sgHowText")}</p>
        <h3>{t("sgBefore")}</h3>
        {points("sgBefore1", "sgBefore2", "sgBefore3")}
        <h3>{t("sgCosts")}</h3>
        <Reference
          head={[t("sgColCost"), t("vtColAmount"), t("sgColDetails")]}
          rows={[
            [t("sgCost1"), t("sgCost1Amount"), t("sgCost1Details")],
            [t("sgCost2"), t("sgCost2Amount"), t("sgCost2Details")],
            [t("sgCost3"), t("sgCost3Amount"), t("sgCost3Details")],
          ]}
        />
        <p className="fine">{t("sgAvailability")}</p>
      </Card>

      <Card collapsible title={t("sg1Title")}>
        <p>{t("sg1Intro")}</p>
        <ol className="howto">
          <li>{rich("sg1a", { a: link("https://eternl.io") })}</li>
          <li>{t("sg1b")}</li>
          <li>{rich("sg1c")}</li>
          <li>{t("sg1d")}</li>
        </ol>
        <p className="warn">{t("sg1Warn")}</p>
      </Card>

      <Card collapsible title={t("sg2Title")}>
        <p>{t("sg2Intro")}</p>
        <ol className="howto">
          <li>{rich("sg2a")}</li>
          <li>{rich("sg2b", { a: link(FAUCET) })}</li>
          <li>{t("sg2c")}</li>
          <li>{t("sg2d")}</li>
        </ol>
        <p className="muted">{t("sg2Note")}</p>
      </Card>

      <Card collapsible title={t("sg3Title")}>
        {steps("sg3a", "sg3b", "sg3c", "sg3d")}
        <p className="muted">{rich("sg3Note")}</p>
      </Card>

      <Card collapsible title={t("sg4Title")}>
        <p>{rich("sg4Intro")}</p>
        <ol className="howto">
          <li>{rich("sg4a", { mintOne: t("walletMint", { coin: COIN }), mintOther: t("walletMint", { coin: "tUSDM" }) })}</li>
          <li>{t("sgApprove")}</li>
          <li>{t("sg4c")}</li>
        </ol>
        <p className="fine">{t("sg4Note")}</p>
      </Card>

      <Card collapsible title={t("sg5Title")}>
        <p>{rich("sg5Intro")}</p>
        <Reference
          head={[t("sgColField"), t("sgColSets"), t("sgColDefault")]}
          rows={[
            [t("cvName"), t("sg5Name"), t("cvDefaultName")],
            [t("cvPaidIn"), t("sg5PaidIn"), COIN],
            [t("vtColPoints"), t("sg5Points"), "10"],
            [t("tfWorth", token), t("sg5Worth"), "1"],
            [t("tfMax", token), t("sg5Max"), "25"],
            [t("tfBalance", token), t("sg5Balance"), "2500"],
            [t("tfPerMember"), t("sg5PerMember"), "1"],
            [t("tfCycle"), t("sg5Cycle"), "7"],
          ]}
        />
        <p className="muted">{t("sg5Restates")}</p>
        <h3>{t("sg5Scale")}</h3>
        <p className="muted">{t("sg5ScaleText")}</p>
        <Reference
          head={[t("sg5ColAvailable"), t("sg5ColLargest")]}
          rows={[
            [t("sg5OrLess", { amount: `2,500 ${COIN}` }), `25 ${COIN}`],
            [`10,000 ${COIN}`, `100 ${COIN}`],
            [`50,000 ${COIN}`, `500 ${COIN}`],
          ]}
        />
        <h3>{t("sgGoodToKnow")}</h3>
        {points("sg5Know1", "sg5Know2", "sg5Know3")}
      </Card>

      <Card collapsible title={t("sg6Title")}>
        <p>{rich("sg6Intro")}</p>
        <Reference
          head={[t("sgColSetting"), t("sg6ColPromises")]}
          rows={[
            [t("cvNotice"), t("sg6Notice")],
            [t("cvWait"), t("sg6Wait")],
          ]}
        />
        <p className="muted">{t("sg6Note")}</p>
        <p className="warn">{t("sg6Warn")}</p>
      </Card>

      <Card collapsible title={t("sg7Title")}>
        {steps("sg7a", "sg7b", "sg7c")}
        <Reference
          head={[t("sgColStep"), t("sgColDoes")]}
          rows={[
            [`1. ${t("cvStep1")}`, t("sg7Step1")],
            [`2. ${t("cvStep2")}`, t("sg7Step2")],
            [`3. ${t("cvStep3")}`, t("sg7Step3")],
          ]}
        />
        <p className="muted">{rich("sg7Note")}</p>
        <h3>{t("sg7Interrupted")}</h3>
        <p className="muted">{rich("sg7InterruptedText")}</p>
      </Card>

      <Card collapsible title={t("sg8Title")}>
        {steps("sg8a", "sg8b", "sg8c", "sgApprove")}
        <p className="warn">{t("sg8Warn")}</p>
        <p className="muted">{t("sg8Note")}</p>
      </Card>

      <Card collapsible title={t("sg9Title")}>
        <p>{t("sg9Intro")}</p>
        <Reference
          head={[t("sgColFigure"), t("sgColShows")]}
          rows={[
            [t("vtBalance"), t("sg9Balance")],
            [t("vtAvailable"), t("sg9Available")],
            [t("vtMaxPerClaim"), t("sg9Max")],
            [t("vtQueue"), t("sg9Queue")],
          ]}
        />
        <p className="muted">{t("sg9Ready")}</p>
        {points("sg9a", "sg9b", "sg9c")}
      </Card>

      <Card collapsible title={t("sgManageTitle")}>
        <p>{rich("sgManageIntro")}</p>
        <Reference
          head={[t("sgColSection"), t("sgColDoThere")]}
          rows={[
            [t("mvFunding"), t("sgM1")],
            [t("mvQueue"), t("sgM2")],
            [t("mvTerms"), t("sgM3")],
            [t("mvControls"), t("sgM4")],
            [t("mvKeys"), t("sgM5")],
          ]}
        />
        <h3>{t("sgChange")}</h3>
        <Reference
          head={[t("sgColSetting"), t("sgColCanChange"), t("sgColHow")]}
          rows={[
            [t("sgC1"), t("sgC1Can"), t("mvTerms")],
            [t("sgC2"), t("sgC2Can"), t("sgC2How")],
            [t("mvApiKey"), t("sgYes"), t("mvKeys")],
            [t("sgC4"), t("sgNo"), ""],
            [t("sgC5"), t("sgNo"), ""],
            [t("sgCost3"), t("sgNo"), ""],
            [t("sgC7"), t("sgNo"), ""],
            [t("cvName"), t("sgNo"), ""],
          ]}
        />
        <h3>{t("sgClosing")}</h3>
        <p className="muted">{rich("sgClosingText")}</p>
      </Card>

      <Card collapsible title={t("sgTroubleTitle")}>
        <Reference
          head={[t("sgColProblem"), t("sgColCause"), t("sgColSolution")]}
          rows={(["sgT1", "sgT2", "sgT3", "sgT4", "sgT5", "sgT6", "sgT7", "sgT8", "sgT9"] as const).map((problem) => [
            t(problem),
            t(`${problem}Cause`),
            t(`${problem}Fix`),
          ])}
        />
      </Card>

      <Card title={t("sgNextTitle")}>
        <p>{t("sgNextText")}</p>
        <div className="row">
          <button type="button" className="button primary" onClick={onOpenIntegration}>
            {t("sgNextButton")}
          </button>
        </div>
      </Card>
    </>
  );
}
