import { defineConfig } from 'vite';

if (process[Symbol.for('api-scenario-studio:lightning-css-guard')] !== true) {
  throw new Error('Start Vite with npm run studio:dev or npm run build to enable the loader guard.');
}

export default defineConfig({
  publicDir: false,
  css: { transformer: 'postcss' },
  server: { host: '127.0.0.1' },
  build: {
    cssMinify: false,
    license: { fileName: 'third-party-licenses.txt' },
    rolldownOptions: {
      output: {
        entryFileNames: 'assets/studio.js',
        assetFileNames: 'assets/studio[extname]',
        codeSplitting: false,
      },
    },
  },
});
