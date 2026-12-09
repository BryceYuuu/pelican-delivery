import { defineConfig } from 'vite';

export default defineConfig({
  base: './',
  // artifacts/ 里是截图与联络表临时 HTML，不参与热更新（否则会打断正在进行的截图）
  server: { host: '127.0.0.1', port: 5188, strictPort: true, watch: { ignored: ['**/artifacts/**'] } },
  preview: { host: '127.0.0.1', port: 5188, strictPort: true },
  build: { target: 'es2022', chunkSizeWarningLimit: 2000 },
});
