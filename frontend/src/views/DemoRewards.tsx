import { c, Reference } from "./guide";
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
  return (
    <>
      <Card title="Demo rewards site">
        <p>
          This is an example of what your members could see on your own rewards site once it is connected to your
          vault. It shows the member's side of a cash out, from their points to their payout.
        </p>
        <p className="muted">
          The page below is an illustration. Its figures are samples, and it is not connected to a wallet or a vault.
          The table that follows it explains how to build each part on your platform.
        </p>
      </Card>

      <section className="demo-site" aria-label="Demo Rewards, an example rewards site">
        <header className="demo-top">
          <div className="demo-brand">
            <span className="demo-mark" aria-hidden="true" />
            Demo Rewards
          </div>
          <div className="demo-member">
            <span className="demo-avatar" aria-hidden="true">DM</span>
            Demo Member
          </div>
        </header>

        <div className="demo-body">
          <div className="demo-hero">
            <div>
              <p className="demo-eyebrow">Your points</p>
              <p className="demo-points">5,000</p>
              <p className="muted">Worth 500 {TOKEN} at today's vault claim value</p>
            </div>
          </div>

          <Card
            title="Funds behind your points"
            aside={
              <span className="status status-on">
                <span className="status-dot" aria-hidden="true" />
                Accepting cash outs
              </span>
            }
          >
            <p className="muted">
              Your points are backed by funds held in a vault on the Cardano blockchain. These figures are read live
              from the vault, and anyone can verify them.
            </p>
            <div className="stats">
              <Stat label="Vault Balance" value="10,000" note={TOKEN} />
              <Stat label="Available" value="9,850" note="not yet promised to a claim" />
              <Stat label="Max USD per claim" value="98.5" note={TOKEN} />
              <Stat label="Claims on Queue" value="2" note={`150 ${TOKEN} in total`} />
            </div>
          </Card>

          <Card title="Cash out">
            <div className="grid">
              <Shown label="Points to cash out" value="500" hint={`You receive 50 ${TOKEN}`} />
              <Shown label="Pay to (Cardano address)" value={ADDRESS} hint="The address of your Cardano wallet" />
            </div>
            <div className="row">
              <span className="button primary demo-button">Cash out</span>
            </div>
            <p className="fine">
              You can cash out up to 98.5 {TOKEN} at a time, once every 7 days. Cash outs are paid in the order they
              are received, each one in full.
            </p>
          </Card>

          <Card title="Your claims" aside={<span className="chip">1</span>}>
            <table>
              <thead>
                <tr>
                  <th>Claim</th>
                  <th className="num">Amount</th>
                  <th>Pays to</th>
                  <th>Status</th>
                </tr>
              </thead>
              <tbody>
                <tr>
                  <td>#12</td>
                  <td className="num">50 {TOKEN}</td>
                  <td>
                    <code>{ADDRESS}</code>
                  </td>
                  <td>In line, 2 ahead of you</td>
                </tr>
              </tbody>
            </table>
          </Card>

          <Card title="Activity">
            <ul className="demo-activity">
              <li>
                <time>Today</time>
                <span>Cashed out 50 {TOKEN} (claim #12)</span>
                <span className="demo-minus">−500 pts</span>
              </li>
              <li>
                <time>3 days ago</time>
                <span>Points earned</span>
                <span className="demo-plus">+1,000 pts</span>
              </li>
              <li>
                <time>Last week</time>
                <span>
                  Claim #7 paid: 25 {TOKEN} sent to {ADDRESS}
                </span>
                <span />
              </li>
              <li>
                <time>Last week</time>
                <span>Cashed out 25 {TOKEN} (claim #7)</span>
                <span className="demo-minus">−250 pts</span>
              </li>
            </ul>
          </Card>

          <Card title="How cashing out works">
            <ol className="howto">
              <li>
                <strong>Your points are backed.</strong> Demo Rewards holds funds for its members in a vault. The vault's
                balance is public, so you can see the money is there before you cash out.
              </li>
              <li>
                <strong>You cash out.</strong> Choose how many points to redeem and where to be paid. This places a
                claim for you in the vault's queue.
              </li>
              <li>
                <strong>Claims are paid in order.</strong> Every claim is paid in full, in the order it was received.
                Nobody can skip the line, including Demo Rewards.
              </li>
              <li>
                <strong>You are paid.</strong> The {TOKEN} arrives at your Cardano address.
              </li>
            </ol>
            <p className="fine">To be paid you need a Cardano wallet address.</p>
          </Card>
        </div>
      </section>

      <Card title="How to build this on your platform">
        <p>
          Each part of the example comes from your own platform or from your vault. The platform integration guide
          shows the code for the parts that involve the vault.
        </p>
        <Reference
          head={["Part of the page", "Where it comes from", "Guide step"]}
          rows={[
            ["Your points", "Your platform. You keep your members' points, and Over the Counter never sees them.", ""],
            [
              "Funds behind your points",
              <>
                Your vault. {c("vaultInfo")} returns Vault Balance, Available, Max USD per claim and Claims on Queue.
              </>,
              "Step 6",
            ],
            [
              "Cash out",
              "Your server submits the member's claim to the vault with your API key. The member only provides a Cardano address.",
              "Step 7",
            ],
            [
              "Your claims",
              "The claim number is returned when your server submits a claim. Its place in line is public and can be read from the vault.",
              "Step 7",
            ],
            [
              "Paying claims",
              "Your server pays the queue in order, or Auto fill pays it for you. The payout goes straight to the member's address.",
              "Step 8",
            ],
            ["Activity", "Your platform's own record of points earned and redeemed.", ""],
          ]}
        />
        <div className="row">
          <button type="button" className="button primary" onClick={onOpenIntegration}>
            Open the platform integration guide
          </button>
        </div>
      </Card>
    </>
  );
}
