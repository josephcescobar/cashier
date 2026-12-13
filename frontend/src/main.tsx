import "./styles.css";

import { StrictMode } from "react";
import { createRoot } from "react-dom/client";

import { AppProvider } from "./app";
import { LanguageProvider } from "./i18n";
import { Shell } from "./Shell";

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <LanguageProvider>
      <AppProvider>
        <Shell />
      </AppProvider>
    </LanguageProvider>
  </StrictMode>,
);
