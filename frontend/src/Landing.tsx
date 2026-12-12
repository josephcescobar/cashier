import { networkName } from "./env";

/** The Over the Counter front page: the platform's desks, one card each. */

export type Desk = "cash-out" | "otc" | "delegation";

type Props = { onOpen: (desk: Desk) => void };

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
    </main>
  );
}
