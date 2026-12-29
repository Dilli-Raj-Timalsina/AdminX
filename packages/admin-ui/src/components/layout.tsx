import { type ReactNode, Suspense, lazy } from "react";

import { AppSidebar } from "@/components/app-sidebar";
import { SidebarProvider, SidebarTrigger } from "@/components/ui/sidebar";

// Loaded on its own, so that a menu doesn't make the first script any larger.
const ThemeMenu = lazy(() => import("@/components/theme-menu"));

export default function Layout({ children }: { children: ReactNode }) {
  return (
    <SidebarProvider defaultOpen={true}>
      <AppSidebar />
      {/* min-w-0: as a flex item, main would otherwise grow to fit a wide table, pushing buttons off the screen. */}
      <main className="w-full h-full min-w-0">
        <div className="w-full h-fit px-2 shadow-lg bg-background dark:border-b rounded-md sticky top-0 z-10 flex items-center justify-between">
          <SidebarTrigger />
          <Suspense>
            <ThemeMenu />
          </Suspense>
        </div>
        {children}
      </main>
    </SidebarProvider>
  );
}
