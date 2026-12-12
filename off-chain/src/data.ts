// Reading Plutus data that was decoded to JSON (`deserializeDatum`): the
// readers every datum decoder in this library is built from. Each takes the
// value and what it is, in words, so that a datum of the wrong shape fails
// with a message that names the field.
import { pubKeyAddress, serializeAddressObj } from "@meshsdk/core";

/** Plutus data as `deserializeDatum` returns it. */
export type Json = {
  constructor?: number | bigint;
  fields?: Json[];
  int?: number | bigint;
  bytes?: string;
  map?: { k: Json; v: Json }[];
  list?: Json[];
};

export function constr(value: Json | undefined, what: string): { index: number; fields: Json[] } {
  const index = value?.constructor;
  if ((typeof index !== "number" && typeof index !== "bigint") || !value?.fields) {
    throw new Error(`${what} is not a constructor`);
  }
  return { index: Number(index), fields: value.fields };
}

export function int(value: Json | undefined, what: string): bigint {
  if (value?.int === undefined) throw new Error(`${what} is not an integer`);
  return BigInt(value.int);
}

export function bytes(value: Json | undefined, what: string): string {
  if (typeof value?.bytes !== "string") throw new Error(`${what} is not a byte string`);
  return value.bytes;
}

/** Plutus `Option`: `Constr 0 [x]` is Some(x), `Constr 1 []` is None. */
export function decodeOption(value: Json | undefined, what = "option"): Json | null {
  const option = constr(value, what);
  return option.index === 0 ? (option.fields[0] ?? null) : null;
}

/** An address whose payment part is a key, as bech32. */
export function decodeKeyAddress(value: Json | undefined, networkId: number, what: string): string {
  const { fields } = constr(value, what);
  const payment = constr(fields[0], "payment credential");
  if (payment.index !== 0) throw new Error(`${what} is not a key address`);
  const stake = constr(fields[1], "stake credential");
  let stakeHash: string | undefined;
  let stakeIsScript = false;
  if (stake.index === 0) {
    const inline = constr(stake.fields[0], "stake reference");
    if (inline.index !== 0) throw new Error("pointer addresses are not supported");
    const credential = constr(inline.fields[0], "stake credential");
    stakeHash = bytes(credential.fields[0], "stake hash");
    stakeIsScript = credential.index === 1;
  }
  return serializeAddressObj(
    pubKeyAddress(bytes(payment.fields[0], "payment hash"), stakeHash, stakeIsScript),
    networkId,
  );
}
