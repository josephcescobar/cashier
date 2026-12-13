import { networkName } from "./env";
import { useI18n } from "./i18n";

/** The Over the Counter front page: the platform's desks, one card each. */

export type Desk = "cash-out" | "otc" | "delegation";

type Props = { onOpen: (desk: Desk) => void };

/** Who the platform works with: their logos, as files in public/partners, and where each leads. */
const PARTNERS = [
  { name: "BETTER", logo: "/partners/better.svg", href: "https://betterweb3.io/", width: 104 },
  { name: "Draper Dragon", logo: "/partners/draperdragon.png", href: "https://www.draperdragon.com/", width: 175 },
];

/** Enough of them, alternating, to be wider than the page, so the row can run without a gap. */
const ROW = Array.from({ length: 4 }, () => PARTNERS).flat();

/**
 * The partners' logos in one row that runs from right to left without end.
 * The row is there twice, side by side, and slides by exactly one row's
 * width, so the end of the run is the same picture as its start. With motion
 * turned down in the system's settings it stands still, centred.
 */
function WorkingWith() {
  const { t } = useI18n();
  return (
    <section className="working-with" aria-label={t("workingWith").replace(/\s*[:：]$/, "")}>
      <p className="working-with-label">{t("workingWith")}</p>
      <div className="marquee">
        <div className="marquee-track">
          {[0, 1].map((copy) => (
            <ul className="marquee-row" key={copy} aria-hidden={copy === 1 || undefined}>
              {ROW.map((partner, i) => (
                <li key={i}>
                  <a href={partner.href} target="_blank" rel="noreferrer" tabIndex={copy === 1 || i >= PARTNERS.length ? -1 : undefined}>
                    <img src={partner.logo} alt={partner.name} width={partner.width} height={28} />
                  </a>
                </li>
              ))}
            </ul>
          ))}
        </div>
      </div>
    </section>
  );
}

export function Landing({ onOpen }: Props) {
  const { t } = useI18n();
  const live = t("liveOn", { network: networkName });
  return (
    <main className="landing">
      <div className="desks">
        <article className="desk">
          <div className="desk-head">
            <span className="desk-mark" aria-hidden="true" />
            <span className="chip chip-ok">{live}</span>
          </div>
          <h3>{t("deskOtc")}</h3>
          <p className="muted">{t("otcBlurb")}</p>
          <button type="button" className="button primary" onClick={() => onOpen("otc")}>
            {t("openOtc")}
          </button>
        </article>

        <article className="desk">
          <div className="desk-head">
            <span className="desk-mark" aria-hidden="true" />
            <span className="chip chip-ok">{live}</span>
          </div>
          <h3>{t("deskCashOut")}</h3>
          <p className="muted">{t("cashOutBlurb")}</p>
          <button type="button" className="button primary" onClick={() => onOpen("cash-out")}>
            {t("openCashOut")}
          </button>
        </article>

        <article className="desk">
          <div className="desk-head">
            <span className="desk-mark desk-mark-proxy" aria-hidden="true" />
            <span className="chip chip-ok">{live}</span>
          </div>
          <h3>{t("deskDelegation")}</h3>
          <p className="muted">{t("delegationBlurb")}</p>
          <button type="button" className="button primary" onClick={() => onOpen("delegation")}>
            {t("openDelegation")}
          </button>
        </article>
      </div>

      <WorkingWith />
    </main>
  );
}
