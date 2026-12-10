import { defineConfig } from 'vite';

// Cross-origin isolation (SharedArrayBuffer, so the threaded "deluxe" build) needs these two headers
// on the page. The dev server and `vite preview` send them. For static hosts that cannot set headers,
// public/coi-serviceworker.js re-serves the responses with them (see README.md).
const isolationHeaders = {
  'Cross-Origin-Opener-Policy': 'same-origin',
  'Cross-Origin-Embedder-Policy': 'require-corp',
};

export default defineConfig({
  // relative asset paths: the build can be deployed to any sub-directory of a static host
  base: './',
  server: { headers: isolationHeaders },
  preview: { headers: isolationHeaders },
  build: {
    target: 'es2022',
    assetsInlineLimit: 0,
  },
});
