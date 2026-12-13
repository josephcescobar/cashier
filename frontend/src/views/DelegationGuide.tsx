import { useI18n } from "../i18n";
import type { Key } from "../i18n/en";

const STEPS: Key[] = ["dgStep1", "dgStep2", "dgStep3", "dgStep4", "dgStep5"];
const GOOD_TO_KNOW: Key[] = ["dgKnow1", "dgKnow2", "dgKnow3", "dgKnow4", "dgKnow5"];

/**
 * What the Delegation Desk is for and how it works, in words: on the desk's
 * own Learn About tab, and on the platform's Learn About page. The words are
 * in ../i18n, under each language's `delegation.ts`.
 */
export function DelegationGuide() {
  const { t, rich } = useI18n();
  return (
    <>
      <p>{t("dgIntro")}</p>
      <ol className="howto">
        {STEPS.map((key) => (
          <li key={key}>{rich(key)}</li>
        ))}
      </ol>
      <h3>{t("goodToKnow")}</h3>
      <ul className="plain">
        {GOOD_TO_KNOW.map((key) => (
          <li key={key}>{rich(key)}</li>
        ))}
      </ul>
    </>
  );
}
