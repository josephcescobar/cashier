import { useI18n } from "../i18n";
import { Reference } from "./guide";
import { Card, Stat } from "./parts";

// Demo Rewards: an illustration of what a member of a business's rewards
// programme could see, with sample figures. Nothing here is connected to a
// wallet or a vault, and nothing on it can be pressed: it is information, laid
// out as a page, with a table below it that says which part of the platform
// integration guide builds each piece.

// The stablecoin a live vault pays claims in. The page is an illustration, so it names that one.
const TOKEN = "USDCx";
const ADDRESS = "addr_test1qz…7k4x9";

/** A value shown where a member would type one. */
function Shown({ label, value, hint }: { label: string; value: string; hint: string }) {
  return (
    <div className="field">
      <span className="field-label">{label}</span>
      <span className="demo-input">{value}</span>
      <span className="field-hint">{hint}</span>
    </div>
  );
}

/** `onOpenIntegration` opens the platform integration guide, which builds what this page shows. */
export function DemoRewards({ onOpenIntegration }: { onOpenIntegration: () => void }) {
  const { t, rich, span } = useI18n();
  const step = (number: number) => t("drStepN", { number });
  return (
    <>
      <Card title={t("lvDemo")}>
        <p>{t("drIntro")}</p>
        <p className="muted">{t("drNote")}</p>
      </Card>

      <section className="demo-site" aria-label={t("drAria")}>
        <header className="demo-top">
          <div className="demo-brand">
            <span className="demo-mark" aria-hidden="true" />
            Demo Rewards
          </div>
          <div className="demo-member">
            <span className="demo-avatar" aria-hidden="true">DM</span>
            {t("drMember")}
          </div>
        </header>

        <div className="demo-body">
          <div className="demo-hero">
            <div>
              <p className="demo-eyebrow">{t("drYourPoints")}</p>
              <p className="demo-points">5,000</p>
              <p className="muted">{t("drWorth", { amount: "500", token: TOKEN })}</p>
            </div>
          </div>

          <Card
            title={t("drFunds")}
            aside={
              <span className="status status-on">
                <span className="status-dot" aria-hidden="true" />
                {t("drAccepting")}
              </span>
            }
          >
            <p className="muted">{t("drFundsText")}</p>
            <div className="stats">
              <Stat label={t("vtBalance")} value="10,000" note={TOKEN} />
              <Stat label={t("vtAvailable")} value="9,850" note={t("drNotPromised")} />
              <Stat label={t("vtMaxPerClaim")} value="98.5" note={TOKEN} />
              <Stat label={t("vtQueue")} value="2" note={t("vtQueueNote", { amount: "150", token: TOKEN })} />
            </div>
          </Card>

          <Card title={t("drCashOut")}>
            <div className="grid">
              <Shown label={t("drPointsToCash")} value="500" hint={t("drYouReceive", { amount: "50", token: TOKEN })} />
              <Shown label={t("drPayTo")} value={ADDRESS} hint={t("drPayToHint")} />
            </div>
            <div className="row">
              <span className="button primary demo-button">{t("drCashOut")}</span>
            </div>
            <p className="fine">{t("drLimitNote", { max: "98.5", token: TOKEN, days: span(7, "day") })}</p>
          </Card>

          <Card title={t("drYourClaims")} aside={<span className="chip">1</span>}>
            <table>
              <thead>
                <tr>
                  <th>{t("vtColClaim")}</th>
                  <th className="num">{t("vtColAmount")}</th>
                  <th>{t("drPaysTo")}</th>
                  <th>{t("vtColStatus")}</th>
                </tr>
              </thead>
              <tbody>
                <tr>
                  <td>#12</td>
                  <td className="num">50 {TOKEN}</td>
                  <td>
                    <code>{ADDRESS}</code>
                  </td>
                  <td>{t("drInLine", { count: 2 })}</td>
                </tr>
              </tbody>
            </table>
          </Card>

          <Card title={t("drActivity")}>
            <ul className="demo-activity">
              <li>
                <time>{t("drToday")}</time>
                <span>{t("drCashedOut", { amount: "50", token: TOKEN, number: "12" })}</span>
                <span className="demo-minus">−{t("drPts", { count: "500" })}</span>
              </li>
              <li>
                <time>{t("dr3Days")}</time>
                <span>{t("drEarned")}</span>
                <span className="demo-plus">+{t("drPts", { count: "1,000" })}</span>
              </li>
              <li>
                <time>{t("drLastWeek")}</time>
                <span>{t("drClaimPaid", { number: "7", amount: "25", token: TOKEN, address: ADDRESS })}</span>
                <span />
              </li>
              <li>
                <time>{t("drLastWeek")}</time>
                <span>{t("drCashedOut", { amount: "25", token: TOKEN, number: "7" })}</span>
                <span className="demo-minus">−{t("drPts", { count: "250" })}</span>
              </li>
            </ul>
          </Card>

          <Card title={t("drHowTitle")}>
            <ol className="howto">
              <li>{rich("drHow1")}</li>
              <li>{rich("drHow2")}</li>
              <li>{rich("drHow3")}</li>
              <li>{rich("drHow4", { token: TOKEN })}</li>
            </ol>
            <p className="fine">{t("drNeedWallet")}</p>
          </Card>
        </div>
      </section>

      <Card title={t("drBuildTitle")}>
        <p>{t("drBuildIntro")}</p>
        <Reference
          head={[t("drColPart"), t("drColFrom"), t("drColStep")]}
          rows={[
            [t("drYourPoints"), t("drB1"), ""],
            [t("drFunds"), rich("drB2"), step(6)],
            [t("drCashOut"), t("drB3"), step(7)],
            [t("drYourClaims"), t("drB4"), step(7)],
            [t("drPaying"), t("drB5"), step(8)],
            [t("drActivity"), t("drB6"), ""],
          ]}
        />
        <div className="row">
          <button type="button" className="button primary" onClick={onOpenIntegration}>
            {t("drOpenGuide")}
          </button>
        </div>
      </Card>
    </>
  );
}
