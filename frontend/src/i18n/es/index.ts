import type { Messages } from "../en";
import { book } from "./book";
import { common } from "./common";
import { delegation } from "./delegation";
import { learn } from "./learn";
import { quote } from "./quote";
import { trade } from "./trade";
import { vault } from "./vault";
import { wallet } from "./wallet";

export const es: Messages = { ...common, ...wallet, ...book, ...trade, ...quote, ...delegation, ...learn, ...vault };
