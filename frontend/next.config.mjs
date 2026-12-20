/** @type {import('next').NextConfig} */
const nextConfig = {
  // Entity definitions live in the entities/ workspace package as TypeScript source.
  transpilePackages: ["@adminx/entities"],
  // Keep bookmarks to the old, misspelled admin URLs working.
  redirects() {
    return [
      {
        source: "/admin/create-entity-defination",
        destination: "/admin/create-entity-definition",
        permanent: true,
      },
      {
        source: "/admin/entity/manage-entity-defination",
        destination: "/admin/entity/manage-entity-definition",
        permanent: true,
      },
    ];
  },
};

export default nextConfig;
