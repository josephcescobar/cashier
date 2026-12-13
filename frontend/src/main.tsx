import "./styles.css";

import { StrictMode } from "react";
import { createRoot } from "react-dom/client";

import { AppProvider } from "./app";
import { LanguageProvider, openingLanguage } from "./i18n";
import { Shell } from "./Shell";

// The opening language's words are fetched before the page is drawn, so it never shows in one language and then another.
void openingLanguage().then((opening) => {
  createRoot(document.getElementById("root")!).render(
    <StrictMode>
      <LanguageProvider opening={opening}>
        <AppProvider>
          <Shell />
        </AppProvider>
      </LanguageProvider>
    </StrictMode>,
  );
});
