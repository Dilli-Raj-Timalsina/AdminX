import { Suspense, lazy } from "react";
import { Route, Router, Switch } from "wouter";

import Layout from "@/components/layout";
import { Skeleton } from "@/components/ui/skeleton";
import { type AdminConfig, ConfigContext } from "@/lib/config";
import { aroundNav } from "@/lib/leave-guard";
import { useTheme } from "@/lib/theme";
import { Toaster } from "sonner";

// Each page is its own chunk, so opening a list page doesn't download the designer or the Connect page.
const AdminDashboard = lazy(() => import("@/pages/dashboard-page"));
const ManageEntitiesPage = lazy(() => import("@/pages/entities-page"));
const DesignerPage = lazy(() => import("@/pages/designer-page"));
const ConnectPage = lazy(() => import("@/pages/connect-page"));
const ListPage = lazy(() => import("@/pages/list-page"));
const CreatePage = lazy(() => import("@/pages/create-page"));
const RecordPage = lazy(() => import("@/pages/record-page"));

/** The admin panel's own path, such as "/admin": the server puts it in the page's `<base href>`. */
const basePath = () => new URL(document.baseURI).pathname.replace(/\/+$/, "");

const NotFound = () => <div className="p-10 text-slate-600 dark:text-slate-400">There's no page here.</div>;

const PageLoading = () => (
  <div className="mx-10 my-6 space-y-3" aria-busy="true">
    <output className="sr-only">Loading…</output>
    <Skeleton className="h-9 w-72" />
    <Skeleton className="h-40 w-full" />
  </div>
);

export function App({ config }: { config: AdminConfig }) {
  const { isDark } = useTheme();
  return (
    <ConfigContext.Provider value={config}>
      <Router base={basePath()} aroundNav={aroundNav}>
        <Layout>
          <Suspense fallback={<PageLoading />}>
            <Switch>
              <Route path="/" component={AdminDashboard} />
              <Route path="/entities" component={ManageEntitiesPage} />
              <Route path="/designer" component={DesignerPage} />
              <Route path="/connect" component={ConnectPage} />
              <Route path="/:table/list" component={ListPage} />
              <Route path="/:table/create" component={CreatePage} />
              <Route path="/:table/:id" component={RecordPage} />
              <Route component={NotFound} />
            </Switch>
          </Suspense>
        </Layout>
      </Router>
      <Toaster theme={isDark ? "dark" : "light"} />
    </ConfigContext.Provider>
  );
}
