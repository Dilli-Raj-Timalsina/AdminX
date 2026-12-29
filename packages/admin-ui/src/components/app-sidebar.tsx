import { BookOpen, Bot, Edit, LayoutDashboard, PenTool, Plus, Table2 } from "lucide-react";
import { Link, useLocation } from "wouter";

import {
  Sidebar,
  SidebarContent,
  SidebarFooter,
  SidebarGroup,
  SidebarGroupContent,
  SidebarGroupLabel,
  SidebarHeader,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarSeparator,
} from "@/components/ui/sidebar";
import { useConfig } from "@/lib/config";

/** A link to a page of the admin panel, highlighted while that page is open. */
function NavItem({ href, icon: Icon, children }: { href: string; icon: typeof Plus; children: string }) {
  const [location] = useLocation();
  return (
    <SidebarMenuItem>
      <SidebarMenuButton asChild isActive={location === href} className="hover:bg-slate-200 dark:hover:bg-slate-800">
        <Link href={href}>
          <Icon />
          <span>{children}</span>
        </Link>
      </SidebarMenuButton>
    </SidebarMenuItem>
  );
}

export function AppSidebar() {
  const { title, version, entities, paths } = useConfig();
  return (
    <Sidebar variant="sidebar">
      <SidebarHeader className="pl-8 py-4">
        <Link href="/" className="cursor-pointer">
          {title === "AdminX" ? (
            <h1 className="text-4xl font-bold">
              Admin<span className="text-blue-400">X</span>
            </h1>
          ) : (
            <h1 className="text-2xl font-bold">{title}</h1>
          )}
        </Link>
      </SidebarHeader>
      <SidebarSeparator />

      <SidebarContent className="pl-4">
        <SidebarGroup>
          <SidebarGroupContent className="pl-2">
            <SidebarMenu>
              <NavItem href="/" icon={LayoutDashboard}>
                Dashboard
              </NavItem>
            </SidebarMenu>
          </SidebarGroupContent>
        </SidebarGroup>

        {entities.map((entity) => (
          <SidebarGroup key={entity.key}>
            <SidebarGroupLabel className="font-semibold text-base">{entity.display.pluralName}</SidebarGroupLabel>
            <SidebarGroupContent className="pl-2 text-slate-700 dark:text-slate-300">
              <SidebarMenu>
                <NavItem href={`/${entity.dbConfig.tableName}/list`} icon={Edit}>
                  {`Browse ${entity.display.pluralName.toLowerCase()}`}
                </NavItem>
                <NavItem href={`/${entity.dbConfig.tableName}/create`} icon={Plus}>
                  {`New ${entity.display.singularName.toLowerCase()}`}
                </NavItem>
              </SidebarMenu>
            </SidebarGroupContent>
          </SidebarGroup>
        ))}

        <SidebarGroup>
          <SidebarGroupLabel className="font-semibold text-base">Developers</SidebarGroupLabel>
          <SidebarGroupContent className="pl-2 text-slate-700 dark:text-slate-300">
            <SidebarMenu>
              <NavItem href="/entities" icon={Table2}>
                Entity definitions
              </NavItem>
              <NavItem href="/designer" icon={PenTool}>
                Entity designer
              </NavItem>
              {paths.mcp && (
                <NavItem href="/connect" icon={Bot}>
                  Connect an AI client
                </NavItem>
              )}
              {paths.docs && (
                <SidebarMenuItem>
                  <SidebarMenuButton asChild className="hover:bg-slate-200 dark:hover:bg-slate-800">
                    <a href={`${paths.docs}/`} target="_blank" rel="noreferrer">
                      <BookOpen />
                      <span>API docs</span>
                    </a>
                  </SidebarMenuButton>
                </SidebarMenuItem>
              )}
            </SidebarMenu>
          </SidebarGroupContent>
        </SidebarGroup>
      </SidebarContent>
      <SidebarSeparator />
      <SidebarFooter>
        <p className="px-4 py-2 text-xs text-slate-500 dark:text-slate-400">
          <a
            href="https://github.com/Dilli-Raj-Timalsina/AdminX"
            target="_blank"
            rel="noreferrer"
            className="underline"
          >
            AdminX
          </a>{" "}
          {version}
        </p>
      </SidebarFooter>
    </Sidebar>
  );
}
