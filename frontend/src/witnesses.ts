// The witnesses the OTC Desk offers: security specialists who review a trade
// and sign it by hand before it settles. See spec/otc.md, "Witnessed trades".
//
// Each witness signs with the payment key of their address, and is paid at
// it. The platform lists only witnesses it has vetted. On a test network the
// desk also lets a trader name any address as the witness, so the flow can be
// tried with a second wallet.

export type Witness = {
  /** The witness's name, as the platform presents them. */
  name: string;
  /** Bech32 address. Its payment key signs approvals and rejections. */
  address: string;
  /** One line on who they are and what they check. */
  about: string;
};

/** The witnesses the platform lists. Empty until the first is signed on. */
export const WITNESSES: Witness[] = [];
