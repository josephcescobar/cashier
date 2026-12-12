/** The Over the Counter front page: the platform's desks, one card each. */

export type Desk = "cash-out" | "otc" | "asset-proxy";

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
            <span className="chip chip-ok">Testnet preview</span>
          </div>
          <h3>OTC Desk</h3>
          <p className="muted">
            Trade tADA against a stablecoin, or one stablecoin for the other, in blocks from $25,000. Both sides swap
            in one transaction on Cardano, so nobody holds your funds in between. Add a security specialist as witness for an independent review.
          </p>
          <button type="button" className="button primary" onClick={() => onOpen("otc")}>
            Open OTC Desk
          </button>
        </article>

        <article className="desk desk-live">
          <div className="desk-head">
            <span className="desk-mark" aria-hidden="true" />
            <span className="chip chip-ok">Live on testnet</span>
          </div>
          <h3>Cash Out Desk</h3>
          <p className="muted">
            Back your rewards points with dollars. A business funds a vault, and members cash their points out from it,
            paid in order and in full.
          </p>
          <button type="button" className="button primary" onClick={() => onOpen("cash-out")}>
            Open Cash Out Desk
          </button>
        </article>

        <article className="desk desk-live">
          <div className="desk-head">
            <span className="desk-mark desk-mark-proxy" aria-hidden="true" />
            <span className="chip chip-ok">Prototype on testnet</span>
          </div>
          <h3>Asset Proxy</h3>
          <p className="muted">
            Keep assets in cold storage and use them from a hot wallet. The hot wallet counts as the holder, and only
            the cold wallet can move them.
          </p>
          <button type="button" className="button primary" onClick={() => onOpen("asset-proxy")}>
            Open Asset Proxy
          </button>
        </article>
      </div>
    </main>
  );
}
