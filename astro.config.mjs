import process from 'node:process';
import { defineConfig } from 'astro/config';
import cloudflare from '@astrojs/cloudflare';
import react from '@astrojs/react';

export default defineConfig({
  site: 'https://hsrcng.app',
  adapter: cloudflare({
    imageService: 'compile',
    platformProxy: {
      enabled: true,
    },
  }),
  session: false,
  output: 'server',
  integrations: [react()],
  devToolbar: {
    enabled: process.env.E2E_TEST_MODE !== '1',
  },
  vite: {
    define: {
      __HSR_E2E_TEST_MODE__: JSON.stringify(process.env.E2E_TEST_MODE === '1' ? '1' : ''),
    },
  },
  i18n: {
    defaultLocale: 'en',
    locales: ['en', 'hi'],
    routing: {
      prefixDefaultLocale: false,
    },
  },
  trailingSlash: 'always',
  redirects: {
    '/Searchcng': { status: 301, destination: '/stations/' },
    '/search-cng': { status: 301, destination: '/stations/' },
    '/searchCNG': { status: 301, destination: '/stations/' },
    '/HSR/CNG/CylinderTest': { status: 301, destination: '/cng/cylinder-test/' },
    '/hsr/cng/cylinder-test': { status: 301, destination: '/cng/cylinder-test/' },
    '/HSR/CNG/Cylinder-Test': { status: 301, destination: '/cng/cylinder-test/' },
    '/admin/login': { status: 301, destination: '/login/?role=staff' },
    '/customer': { status: 301, destination: '/user/' },
    '/portal': { status: 301, destination: '/login/' },
  },
});
