import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { BrowserRouter } from "react-router-dom";
import App from "./app/App";
import "./styles/globals.css";
import "./styles/design-system.css";
// UX2 design proposals, scoped to html[data-design]; imported last so their scoped rules win without !important.
import "./styles/design-a.css";
import "./styles/design-b.css";
import "./styles/design-p.css";

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <BrowserRouter>
      <App />
    </BrowserRouter>
  </StrictMode>
);
