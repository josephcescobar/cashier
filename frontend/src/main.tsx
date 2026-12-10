import "./styles.css";

import { StrictMode } from "react";
import { createRoot } from "react-dom/client";

import { AppProvider } from "./app";
import { Shell } from "./Shell";

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <AppProvider>
      <Shell />
    </AppProvider>
  </StrictMode>,
);
