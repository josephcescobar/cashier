import { FEE_TIERS, MIN_NOTIONAL, PLATFORM_SHARE, REVIEW_WINDOW_MS, WITNESS_BPS, WITNESS_MINIMUM } from "cashier-off-chain";

import { dollars } from "./otc/shared";

/** A rate in hundredths of a percent, as a percentage: 25 is "0.25%". */
const rate = (bps: number) => `${(bps / 100).toFixed(2)}%`;

/** The desk's fee tiers in words, from the library's own table, so the page cannot say another fee than the contract takes. */
const tiers = FEE_TIERS.map(({ below, bps }, i) =>
  below === null ? `${rate(bps)} from there up` : `${rate(bps)} ${i === 0 ? "on trades" : ""} below ${dollars(below)}`.replace("  ", " "),
).join(", ");

/** What the OTC Desk is for and how it works, in words, for the platform's Learn About page. */
export function OtcGuide() {
  return (
    <>
      <p>
        Trade large amounts of tADA and stablecoins directly with another wallet, at a price the two of you agree, settled
        on chain in one transaction. Nobody holds your funds in between: what you sell sits in a contract until someone
        takes it or you take it back.
      </p>
      <ol className="howto">
        <li>
          <strong>Request a quote.</strong> Say what you want to sell and how much. Market makers answer with firm prices
          that are good for a few minutes. Accept the best one and the trade settles in that transaction. Asking locks
          nothing up.
        </li>
        <li>
          <strong>Or post an offer.</strong> Pick the pair, the amount and your price, typed in or as a percentage below or
          above the market. The offer holds what you sell until someone takes it, it expires, or you cancel it.
        </li>
        <li>
          <strong>Take an offer from the Global Orderbook.</strong> It lists every open order, the largest first. The
          “vs market” column shows what you would gain or lose against the market price, with the desk's fees counted.
        </li>
        <li>
          <strong>Keep track of your own.</strong> Each tab shows the wallet with what is yours there: your requests, your
          offers, and your orders history.
        </li>
      </ol>
      <h3>Good to know</h3>
      <ul className="plain">
        <li>
          <strong>What trades.</strong> tADA for a stablecoin, a stablecoin for tADA, and one stablecoin for the other.
          On the test network the stablecoins are the test tokens tUSDCx and tUSDM, which you can mint from the wallet
          section.
        </li>
        <li>
          <strong>The fee is paid by whoever takes the offer:</strong> {tiers}. Posting and cancelling cost only the
          network fee.
        </li>
        <li>
          <strong>Minimum size.</strong> {dollars(MIN_NOTIONAL)} on mainnet. On the test network smaller trades go through,
          so the desk can be tried.
        </li>
        <li>
          <strong>Private offers.</strong> An offer can name one wallet, and then only that wallet can take it. A quote is
          always private to the wallet that asked.
        </li>
        <li>
          <strong>A witness is optional.</strong> Maker and taker can have a third party review the trade and sign before
          it settles. It costs {rate(WITNESS_BPS)} of the trade, at least {dollars(WITNESS_MINIMUM)}, shared equally by the
          two sides; the platform keeps {PLATFORM_SHARE}% of it. The witness has {REVIEW_WINDOW_MS / 3_600_000} hours to decide.
          After that, anyone can send both sides their funds back.
        </li>
        <li>
          <strong>The market price is a guide.</strong> It comes from CoinMarketCap, a few minutes old at most, with a
          stablecoin counted as one dollar. The form warns before you post an offer far below the market, but the price
          is yours to set.
        </li>
        <li>
          <strong>Expired orders keep your funds until you take them back.</strong> They leave the orderbook, and show
          under My Orders History with a Take back button.
        </li>
      </ul>
    </>
  );
}
