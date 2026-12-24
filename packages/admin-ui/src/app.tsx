import { Route, Router, Switch } from "wouter";

import Layout from "@/components/layout";
import { type AdminConfig, ConfigContext } from "@/lib/config";
import ConnectPage from "@/pages/connect-page";
import CreatePage from "@/pages/create-page";
import AdminDashboard from "@/pages/dashboard-page";
import DesignerPage from "@/pages/designer-page";
import ManageEntitiesPage from "@/pages/entities-page";
import ListPage from "@/pages/list-page";
import RecordPage from "@/pages/record-page";
import { Toaster } from "sonner";

/** The admin panel's own path, such as "/admin": the server puts it in the page's `<base href>`. */
const basePath = () => new URL(document.baseURI).pathname.replace(/\/+$/, "");

const NotFound = () => <div className="p-10 text-slate-600">There's no page here.</div>;

export function App({ config }: { config: AdminConfig }) {
  return (
    <ConfigContext.Provider value={config}>
      <Router base={basePath()}>
        <Layout>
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
        </Layout>
      </Router>
      <Toaster />
    </ConfigContext.Provider>
  );
}
