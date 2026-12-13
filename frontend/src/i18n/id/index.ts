import type { Messages } from "../en";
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

export const id: Messages = { ...common, ...wallet, ...book, ...trade, ...quote, ...delegation, ...learn, ...vault, ...fills, ...controls, ...create, ...setup, ...integration, ...demo, ...errors };
