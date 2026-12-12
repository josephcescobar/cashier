/**
 * What the Delegation Desk is for and how it works, in words: on the desk's
 * own Learn About tab, and on the platform's Learn About page.
 */
export function DelegationGuide() {
  return (
    <>
      <p>
        Keep your assets in cold storage and let a hot wallet count as their holder. The asset itself never leaves your
        cold wallet's control, and it keeps its utility wherever holdings are checked by stake key: token-gated access,
        holder checks, snapshots and airdrops.
      </p>
      <ol className="howto">
        <li>
          <strong>Connect your cold wallet</strong>, the one that holds the assets, and enter your hot wallet's
          stake address.
        </li>
        <li>
          <strong>Delegate the assets.</strong> Your cold wallet sends them to a delegation address made of two parts: your
          cold wallet's spending key and your hot wallet's stake key.
        </li>
        <li>
          <strong>Use them from the hot wallet.</strong> Sites and tools that look up holdings by stake key now see the
          hot wallet as the holder, so you connect the hot wallet to them and leave the cold wallet offline.
        </li>
        <li>
          <strong>See both sides here.</strong> With the cold wallet connected, this desk lists what you delegated and to
          whom. With the hot wallet connected, it lists what was delegated to it and from whom.
        </li>
        <li>
          <strong>Bring them back at any time.</strong> One signature from the cold wallet returns them to its own
          address.
        </li>
      </ol>
      <h3>Good to know</h3>
      <ul className="plain">
        <li>
          <strong>Only the cold wallet can move the assets.</strong> The hot wallet cannot send, sell or list them,
          even if it is compromised.
        </li>
        <li>
          <strong>Your wallet apps will not show the delegation.</strong> The cold wallet's app still lists the asset, as if
          nothing had happened, and the hot wallet's app does not list it, because it cannot spend it. That is expected.
          This desk is where you see who holds what.
        </li>
        <li>
          <strong>It works where holdings are checked by stake key.</strong> An app that needs the asset inside the
          connected wallet, to list it, sell it or deposit it, will not see it in the hot wallet.
        </li>
        <li>
          <strong>tADA at the delegation address is staked by the hot wallet,</strong> which also receives its rewards. The
          desk sends only the small amount of tADA that must travel with the assets.
        </li>
        <li>
          <strong>The hot wallet is not asked.</strong> A delegation address can name any stake key, so check the stake
          address before you sign.
        </li>
      </ul>
    </>
  );
}
