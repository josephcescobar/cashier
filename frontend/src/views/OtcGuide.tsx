import { FEE_TIERS, MIN_NOTIONAL, PLATFORM_SHARE, REVIEW_WINDOW_MS, WITNESS_BPS, WITNESS_MINIMUM } from "cashier-off-chain";

import { useI18n } from "../i18n";
import type { Key } from "../i18n/en";
import { dollars } from "./otc/shared";

/** A rate in hundredths of a percent, as a percentage: 25 is "0.25%". */
const rate = (bps: number) => `${(bps / 100).toFixed(2)}%`;

const STEPS: Key[] = ["ogStep1", "ogStep2", "ogStep3", "ogStep4"];

/**
 * What the OTC Desk is for and how it works, in words, for the platform's
 * Learn About page. The words are in ../i18n, under each language's
 * `learn.ts`; the figures come from the off-chain library.
 */
export function OtcGuide() {
  const { t, rich, list } = useI18n();
  // The desk's fee tiers in words, from the library's own table, so the page cannot say another fee than the contract takes.
  const tiers = list(
    FEE_TIERS.map(({ below, bps }, i) =>
      below === null
        ? t("ogTierLast", { rate: rate(bps) })
        : t(i === 0 ? "ogTierFirst" : "ogTierNext", { rate: rate(bps), amount: dollars(below) }),
    ),
  );
  return (
    <>
      <p>{t("ogIntro")}</p>
      <ol className="howto">
        {STEPS.map((key) => (
          <li key={key}>{rich(key)}</li>
        ))}
      </ol>
      <h3>{t("goodToKnow")}</h3>
      <ul className="plain">
        <li>{rich("ogKnow1")}</li>
        <li>{rich("ogKnow2", { tiers })}</li>
        <li>{rich("ogKnow3", { amount: dollars(MIN_NOTIONAL) })}</li>
        <li>{rich("ogKnow4")}</li>
        <li>
          {rich("ogKnow5", {
            rate: rate(WITNESS_BPS),
            minimum: dollars(WITNESS_MINIMUM),
            share: String(PLATFORM_SHARE),
            hours: String(REVIEW_WINDOW_MS / 3_600_000),
          })}
        </li>
        <li>{rich("ogKnow6")}</li>
        <li>{rich("ogKnow7")}</li>
      </ul>
    </>
  );
}
