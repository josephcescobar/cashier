import type { Messages } from "../en";
import { book } from "./book";
import { common } from "./common";
import { wallet } from "./wallet";

export const bn: Messages = { ...common, ...wallet, ...book };
