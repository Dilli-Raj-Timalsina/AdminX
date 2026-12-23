import type { ReactNode } from "react";

import { AppSidebar } from "@/components/app-sidebar";
import { SidebarProvider, SidebarTrigger } from "@/components/ui/sidebar";

export default function Layout({ children }: { children: ReactNode }) {
  return (
    <SidebarProvider defaultOpen={true}>
      <AppSidebar />
      {/* min-w-0: as a flex item, main would otherwise grow to fit a wide table, pushing buttons off the screen. */}
      <main className="w-full h-full min-w-0">
        <div className="w-full h-fit px-2 shadow-lg bg-white rounded-md sticky top-0 z-10">
          <SidebarTrigger />
        </div>
        {children}
      </main>
    </SidebarProvider>
  );
}
