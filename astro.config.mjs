// @ts-check
import { defineConfig } from 'astro/config';
import sitemap from '@astrojs/sitemap';
import tailwindcss from '@tailwindcss/vite';

import react from '@astrojs/react';

import { lastmod } from './src/data/lastmod.mjs';

// https://astro.build/config
//
// NOTE redirects : les redirections 301 sont gérées par Vercel (vercel.json)
// pour produire de vrais 301 HTTP côté serveur, et non des meta-refresh
// HTML client-side comme le ferait `redirects:` ici. Cf. SEO_AUDIT.md.
export default defineConfig({
  site: 'https://www.noctaparis.fr',
  trailingSlash: 'never',
  integrations: [sitemap({
    filter: (page) =>
      !page.includes('/merci') &&
      !page.includes('/mentions-legales') &&
      !page.includes('/commande/') &&
      !page.includes('/apercu/'),
    // Dates réelles, page par page : jamais la date du build (cf. src/data/lastmod.mjs).
    serialize(item) {
      const chemin = new URL(item.url).pathname.replace(/\/+$/, '') || '/';
      const date = lastmod[chemin];
      if (!date) {
        console.warn(`[sitemap] pas de date dans src/data/lastmod.mjs pour ${chemin}`);
        return item;
      }
      return { ...item, lastmod: date };
    },
  }), react()],
  vite: {
    plugins: [tailwindcss()],
    build: {
      // Pas d'inlining data-URI : levis.svg (2,9 Ko < seuil 4096 par défaut)
      // finissait dupliqué 2× dans le HTML de la home via le LogoSlider.
      assetsInlineLimit: 0,
    },
  }
});