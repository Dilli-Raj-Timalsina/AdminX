import { StrictMode } from "react";
import { createRoot } from "react-dom/client";

import { App } from "@/app";
import { loadConfig } from "@/lib/config";
import "@/globals.css";

const root = createRoot(document.getElementById("root") as HTMLElement);

loadConfig().then(
  (config) => {
    document.title = config.title;
    root.render(
      <StrictMode>
        <App config={config} />
      </StrictMode>,
    );
  },
  (error: unknown) => {
    root.render(
      <div className="mx-auto max-w-xl p-10 text-slate-700">
        <h1 className="mb-2 text-2xl font-semibold">The admin panel couldn't start</h1>
        <p>
          It loads its settings from <code>config.json</code> next to this page, and that failed:{" "}
          {error instanceof Error ? error.message : String(error)}.
        </p>
        <p className="mt-2">Check that the AdminX server is running, then reload.</p>
      </div>,
    );
  },
);
