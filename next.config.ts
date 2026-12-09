import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  distDir: process.env.NEXT_DIST_DIR || ".next",
  experimental: {
    proxyClientMaxBodySize: "75mb",
    scrollRestoration: true,
  },
  // "Projekte" heißt jetzt "Hier entstanden". Alte Links – auch aus bereits
  // versendeten Newslettern – zeigen weiter auf /projects.
  async redirects() {
    return [
      {
        source: "/projects/:path*",
        destination: "/showcase/:path*",
        permanent: true,
      },
      {
        source: "/:lang(de|en)/projects/:path*",
        destination: "/:lang/showcase/:path*",
        permanent: true,
      },
      // Eigenbelege entstehen jetzt direkt beim Erfassen einer Ausgabe.
      {
        source: "/receipts/eigenbeleg",
        destination: "/receipts/expense",
        permanent: true,
      },
      {
        source: "/:lang(de|en)/receipts/eigenbeleg",
        destination: "/:lang/receipts/expense",
        permanent: true,
      },
      // Rückerstattung gibt es nur noch als ein Formular unter /account.
      ...["/receipts/reimbursement", "/account/rueckerstattung"].flatMap(
        (source) => [
          { source, destination: "/account/reimbursement", permanent: true },
          {
            source: `/:lang(de|en)${source}`,
            destination: "/:lang/account/reimbursement",
            permanent: true,
          },
        ],
      ),
    ];
  },
};

export default nextConfig;
