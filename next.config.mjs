/** @type {import('next').NextConfig} */
const nextConfig = {
  reactStrictMode: true,
  poweredByHeader: false,
  images: { unoptimized: true },
  // `next dev` would otherwise write an AGENTS.md file into the project.
  agentRules: false,
  // `npm run build` checks the types. The launcher's first-start build skips that one step, because
  // the person waiting can't fix a type error and it takes about a third of the time.
  typescript: { ignoreBuildErrors: process.env.SIREN_SKIP_TYPE_CHECK === "1" },
  // Playbooks are read from disk at runtime; ship them with any traced server output.
  outputFileTracingIncludes: {
    "/api/playbooks": ["./playbooks/**/*.json"],
    "/api/audit": ["./playbooks/**/*.json"],
  },
};

export default nextConfig;
