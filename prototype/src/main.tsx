import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { BrowserRouter } from "react-router-dom";
import "../../frontend/src/styles/themes.css";
import "../../frontend/src/styles/tokens.css";
import "./styles/base.css";
import "./styles/ui.css";
import "./styles/pages.css";
import "./styles/m3.css";
import App from "./app/App";
import { AppStateProvider } from "./state/AppState";
import { DialogsProvider } from "./state/dialogs";

// Isolation guard: the prototype never talks to a backend. Any /api request is a bug.
function isApi(url: string): boolean {
  try { return new URL(url, window.location.href).pathname.startsWith("/api"); } catch { return false; }
}
const realFetch = window.fetch.bind(window);
window.fetch = (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
  const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
  if (isApi(url)) throw new Error(`Prototype is isolated: blocked request to ${url}`);
  return realFetch(input, init);
};
const realOpen = XMLHttpRequest.prototype.open;
XMLHttpRequest.prototype.open = function patchedOpen(this: XMLHttpRequest, method: string, url: string | URL, ...rest: unknown[]): void {
  if (isApi(String(url))) throw new Error(`Prototype is isolated: blocked request to ${String(url)}`);
  (realOpen as (...args: unknown[]) => void).call(this, method, url, ...rest);
};

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <BrowserRouter>
      <AppStateProvider>
        <DialogsProvider>
          <App />
        </DialogsProvider>
      </AppStateProvider>
    </BrowserRouter>
  </StrictMode>,
);
