import { defineConfig } from 'vite';

// 并行开发用：每个 agent 用自己的依赖缓存目录（AGENT 环境变量）与端口，避免多个开发服务器互相踩缓存。
// 用法：AGENT=p1 npx vite --config vite.agent.config.js --port 5191 --strictPort
export default defineConfig({
  base: './',
  cacheDir: 'node_modules/.vite-' + (process.env.AGENT || 'agent'),
  server: { host: '127.0.0.1', strictPort: true, watch: { ignored: ['**/artifacts/**'] } },
  build: { target: 'es2022', chunkSizeWarningLimit: 2000 },
});
