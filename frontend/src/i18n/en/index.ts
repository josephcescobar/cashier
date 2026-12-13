import { book } from "./book";
import { common } from "./common";
import { controls } from "./controls";
import { create } from "./create";
import { delegation } from "./delegation";
import { demo } from "./demo";
import { errors } from "./errors";
import { fills } from "./fills";
import { integration } from "./integration";
import { learn } from "./learn";
import { quote } from "./quote";
import { setup } from "./setup";
import { trade } from "./trade";
import { vault } from "./vault";
import { wallet } from "./wallet";

// The page's words in English: every part's, together. This is the list the
// other languages are translated from, and what a name falls back to.

export const en = { ...common, ...wallet, ...book, ...trade, ...quote, ...delegation, ...learn, ...vault, ...fills, ...controls, ...create, ...setup, ...integration, ...demo, ...errors } as const;

export type Key = keyof typeof en;

/** A language's words: every name the English list has, and no other. */
export type Messages = Record<Key, string>;
