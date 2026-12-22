import { defineConfig } from 'vite';

// Link previews need full addresses. Vercel tells the build which address the site lives at.
const host = process.env.VERCEL_PROJECT_PRODUCTION_URL;

export default defineConfig({
  build: { chunkSizeWarningLimit: 700 },
  plugins: [
    {
      name: 'share-picture',
      transformIndexHtml(html) {
        const site = host ? `https://${host}` : '';
        const link = site ? `<link rel="canonical" href="${site}/" />` : '';
        return html.replaceAll('%SITE%', site).replace('<!-- canonical -->', link);
      },
    },
  ],
});
