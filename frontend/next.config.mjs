/** @type {import('next').NextConfig} */
const nextConfig = {
  // Entity definitions live in the entities/ workspace package as TypeScript source.
  transpilePackages: ["@adminx/entities"],
};

export default nextConfig;
