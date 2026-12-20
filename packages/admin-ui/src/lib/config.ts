import type { IEntity } from "adminxjs/entities";
import { createContext, useContext } from "react";

/** What the server tells the admin panel, from `<admin path>/config.json`. */
export type AdminConfig = {
  title: string;
  version: string;
  /** Absolute paths of each part AdminX serves, or null for a part that is turned off. */
  paths: {
    api: string;
    admin: string;
    docs: string | null;
    mcp: string | null;
    health: string | null;
    llmsTxt: string | null;
  };
  entities: IEntity[];
};

let loaded: AdminConfig | undefined;

/** Fetch the configuration once, relative to the page's `<base href>`. */
export const loadConfig = async (): Promise<AdminConfig> => {
  const response = await fetch(new URL("config.json", document.baseURI), { headers: { accept: "application/json" } });
  if (!response.ok) throw new Error(`config.json answered ${response.status} ${response.statusText}`);
  loaded = (await response.json()) as AdminConfig;
  return loaded;
};

/** The loaded configuration, for code outside React components. */
export const getConfig = (): AdminConfig => {
  if (!loaded) throw new Error("The admin configuration isn't loaded yet");
  return loaded;
};

export const ConfigContext = createContext<AdminConfig | undefined>(undefined);

export const useConfig = () => {
  const config = useContext(ConfigContext);
  if (!config) throw new Error("useConfig() needs a <ConfigContext.Provider>");
  return config;
};

/** The entity whose table is `table`, if there is one. */
export const useEntity = (table: string | undefined) =>
  useConfig().entities.find((entity) => entity.dbConfig.tableName === table);

/** An absolute URL for a path AdminX serves, such as the MCP endpoint. */
export const absoluteUrl = (path: string) => new URL(path, window.location.origin).toString();
