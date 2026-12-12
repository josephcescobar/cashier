import { networkName } from "./env";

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
  return (
    <section className="working-with" aria-label="Working with">
      <p className="working-with-label">Working with:</p>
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
  return (
    <main className="landing">
      <section className="landing-hero">
        <h2>Choose a desk</h2>
      </section>

      <div className="desks">
        <article className="desk desk-live">
          <div className="desk-head">
            <span className="desk-mark" aria-hidden="true" />
            <span className="chip chip-ok">Live on {networkName}</span>
          </div>
          <h3>OTC Desk</h3>
          <p className="muted">
            Trade tADA for stables, Stables for tADA, or stable for Stable with minimum fees and maximum security.
          </p>
          <button type="button" className="button primary" onClick={() => onOpen("otc")}>
            Open OTC Desk
          </button>
        </article>

        <article className="desk desk-live">
          <div className="desk-head">
            <span className="desk-mark" aria-hidden="true" />
            <span className="chip chip-ok">Live on {networkName}</span>
          </div>
          <h3>Cash Out Desk</h3>
          <p className="muted">
            Collateralize your platform's XP points with stable coins. A business funds a vault, and members cash out
            their points from it. Secured by Cardano.
          </p>
          <button type="button" className="button primary" onClick={() => onOpen("cash-out")}>
            Open Cash Out Desk
          </button>
        </article>

        <article className="desk desk-live">
          <div className="desk-head">
            <span className="desk-mark desk-mark-proxy" aria-hidden="true" />
            <span className="chip chip-ok">Live on {networkName}</span>
          </div>
          <h3>Delegation Desk</h3>
          <p className="muted">
            Keep your assets in cold storage while a hot wallet counts as their holder for token-gated access,
            snapshots and airdrops. The assets never leave your cold wallet's control.
          </p>
          <button type="button" className="button primary" onClick={() => onOpen("delegation")}>
            Open Delegation Desk
          </button>
        </article>
      </div>

      <WorkingWith />
    </main>
  );
}
