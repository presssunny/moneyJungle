import axios from "axios";
import { toast } from "./toast";
import { clearSession, sessionCsrf } from "./sessionState";

declare module "axios" {
  interface AxiosRequestConfig {
    /** Background polling: a dropped tick retries on its own and is not worth a toast every second. */
    quiet?: boolean;
  }
}

export const api = axios.create({
  baseURL: "/api",
  withCredentials: true,
});

api.interceptors.request.use((config) => {
  const token = sessionCsrf();
  if (token) config.headers["X-CSRF-Token"] = token;
  return config;
});

api.interceptors.response.use(
  (response) => {
    if (["post", "patch", "put", "delete"].includes(response.config.method ?? "") && !response.config.url?.includes("/gate/") && !["/household-assistant/plan", "/household-assistant/ask", "/categories/assign/preview", "/budgets/plan/preview", "/credit/settlements/preview"].includes(response.config.url ?? "")) {
      let domain=response.config.url?.split("/").filter(Boolean)[0]??"financial";
      if (domain === "household-assistant" && ["expenses", "incomes"].includes(response.data?.financialDomain)) domain = response.data.financialDomain;
      if(domain==="settings") {
        try {
          const body=typeof response.config.data==="string"?JSON.parse(response.config.data):response.config.data;
          if(body&&Object.keys(body).every(key=>["theme","currency","dateFormat"].includes(key)))domain="appearance";
        } catch { /* Unrecognized payload conservatively invalidates settings. */ }
      }
      window.dispatchEvent(new CustomEvent("money-jungle:changed",{detail:{domain}}));
    }
    return response;
  },
  (error) => {
    const status = error.response?.status;
    const url: string = error.config?.url ?? "";
    if (status === 401 && !url.includes("/gate/login")) {
      clearSession();
      if (!url.includes("/gate/session") && window.location.pathname !== "/login") {
        window.location.href = "/login";
      }
    }
    // Surface the failures pages otherwise swallow (a page shows an empty list on
    // load error; a delete rejects with no UI). Validation (4xx) is left to the
    // inline form messages, and gate screens handle their own errors, to avoid
    // double-reporting. Network drops and server (5xx) faults get a global toast.
    const isGate = url.includes("/gate/");
    const isServerFault = !error.response || (typeof status === "number" && status >= 500);
    if (isServerFault && !isGate && !error.config?.quiet) {
      toast.error(error.response ? "שגיאת שרת — חלק מהנתונים אולי לא נטענו" : "אין חיבור לשרת");
      if (typeof error === "object" && error !== null) reported.add(error);
    }
    return Promise.reject(error);
  }
);

/** Errors the interceptor above already put on screen. */
const reported = new WeakSet<object>();

/** Extract a display message from an API error response. */
export function apiErrorMessage(error: unknown, fallback = "אירעה שגיאה, נסה שוב"): string {
  if (axios.isAxiosError(error)) {
    const message = error.response?.data?.error?.message;
    if (typeof message === "string") return message;
    if (!error.response) return "אין חיבור לשרת";
  }
  return fallback;
}

/**
 * Report a failed action to the user — the one way pages should do it.
 *
 * Stays quiet when the interceptor already toasted this error, so a 5xx shows
 * one message instead of two.
 */
export function toastApiError(error: unknown, fallback?: string): void {
  if (typeof error === "object" && error !== null && reported.has(error)) return;
  toast.error(apiErrorMessage(error, fallback));
}
