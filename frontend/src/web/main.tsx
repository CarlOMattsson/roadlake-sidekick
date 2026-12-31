/**
 * The browser workspace's entry (frontend/web.html): the review and Work, as in the Claude app, on a page the owner's own
 * server gives out (ADR-019). Built to backend/src/sidekick/web/static/ by `npm run build:web`, separately from the MCP App bundle.
 */
import "@/standalone/page-reset.css";
import "@/features/mcp-apps/ui/tokens.css";
import "@/features/mcp-apps/ui/family.css";
import "./web.css";
import { createRoot } from "react-dom/client";

import { RenderErrorBoundary } from "@/features/mcp-apps/ui/error-boundary";
import { startAppLanguage } from "@/standalone/app-language";
import { WebApp } from "./web-app";
import { takeCodeFromAddress } from "./web-session";

// The class scopes web.css's changes of the shared tokens to this page.
document.documentElement.classList.add("sk-web");

const locale = startAppLanguage();
const given = takeCodeFromAddress();

createRoot(document.getElementById("root")!).render(
  <RenderErrorBoundary locale={locale} scope="app">
    <WebApp given={given} />
  </RenderErrorBoundary>,
);
