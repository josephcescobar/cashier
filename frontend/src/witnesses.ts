// The witnesses the OTC Desk offers: security specialists who review a trade
// and sign it by hand before it settles. See spec/otc.md, "Witnessed trades".
//
// Each witness signs with the payment key of their address, and is paid at
// it. The platform lists only witnesses it has vetted, and the list is this
// file: a change to it is a change anyone can read in the repository.
//
// A witness decides whether a trade settles, up to 96 hours after it was
// accepted. One who worked with either party could wait to see where the
// price went. So the list is what a taker relies on: with real funds the page
// offers and accepts only listed witnesses. On a test network it also lets a
// trader name any address, so the flow can be tried with a second wallet, and
// marks such a trade as having an unlisted witness.

import { config } from "./env";
import type { Key } from "./i18n/en";

export type Witness = {
  /** The witness's name, as the platform presents them. */
  name: string;
  /** Bech32 address. Its payment key signs approvals and rejections. */
  address: string;
  /** One line on who they are and what they check. */
  about: string;
  /** The same line as a name of a line of the page (see ./i18n/en), when it is one the page has in every language. */
  aboutKey?: Key;
};

/** Every witness the platform has vetted, on any network. */
export const VETTED: Witness[] = [
  {
    name: "Joe",
    address:
      "addr_test1qztmnt4t39fuy8rdy8qvn3dymp44hg27jjw8rk0l8ye4wavamn3vs6uy7ycydwsqkq7r42q6kfclegxplqqkzpqx0fmsd6tghe",
    about: "Test witness on preprod",
    aboutKey: "witnessTest",
  },
  {
    name: "Larry",
    address:
      "addr_test1qpcrq9lzumkzvur6e5f80r0e799lhwrwkdh5c0ujxfmve7gaunwmvk88vl86dtfdqctutus2k37sjtrjkfh2k69fgwsq5tq74u",
    about: "Test witness on preprod",
    aboutKey: "witnessTest",
  },
];

/** A witness's address is of one network: the prefix its addresses start with. */
const prefixOf = (network: string) => (network === "mainnet" ? "addr1" : "addr_test1");

/** The listed witnesses of `network`. */
export function listedOn(network: string, vetted: readonly Witness[] = VETTED): Witness[] {
  return vetted.filter((w) => w.address.startsWith(prefixOf(network)));
}

/** The witnesses the platform lists on this network. */
export const WITNESSES: Witness[] = listedOn(config.network);

/** On a test network a trader may name any address as the witness, to try the flow. */
export const ANY_WITNESS = config.network !== "mainnet";

/** The listed witness at exactly `address`, if the platform lists one there. */
export function listedWitness(address: string, listed: readonly Witness[] = WITNESSES): Witness | undefined {
  return listed.find((w) => w.address === address);
}

/**
 * Why a trade with this witness cannot be accepted here, or null when it can.
 * With real funds, only a listed witness will do.
 */
export function witnessRefusal(address: string, anyWitness = ANY_WITNESS, listed: readonly Witness[] = WITNESSES): string | null {
  return listedWitness(address, listed) || anyWitness ? null : "its witness is not on the platform's list";
}
