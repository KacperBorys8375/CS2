import type { Server } from 'node:http';
import { normalizePath, type Plugin } from 'vite';
import { defineConfig } from 'vitest/config';

/**
 * Mecze sieciowe działają też pod `npm run dev`: serwer gry siedzi na tym samym porcie co strona. Po zmianie jego kodu startuje
 * od nowa, bo przeglądarka dostaje świeże pliki od razu i inaczej obie strony mówiłyby innym formatem.
 */
function multiplayer(): Plugin {
  return {
    name: 'piaskowiec-multiplayer',
    apply: 'serve',
    configureServer(vite) {
      const http = vite.httpServer as Server | null;
      if (!http || process.env.VITEST) return;
      let game: import('./server/attach').Attached | null = null;
      let timer: NodeJS.Timeout | undefined;
      const start = async (): Promise<void> => {
        try {
          const { attach } = (await vite.ssrLoadModule('/server/attach.ts')) as typeof import('./server/attach');
          game?.close();
          game = http.listening ? attach(http) : null;
        } catch (e) {
          vite.config.logger.error(`Serwer multiplayer nie wystartował: ${String(e)}`);
        }
      };
      http.once('listening', () => void start());
      http.once('close', () => {
        clearTimeout(timer);
        game?.close();
      });
      vite.watcher.on('change', (file) => {
        if (!vite.environments.ssr.moduleGraph.getModulesByFile(normalizePath(file))?.size) return;
        clearTimeout(timer);
        timer = setTimeout(() => {
          vite.config.logger.info('Kod gry się zmienił, serwer multiplayer startuje od nowa.', { timestamp: true });
          void start();
        }, 400);
      });
    },
  };
}

export default defineConfig(({ isSsrBuild }) => ({
  base: './',
  plugins: [multiplayer()],
  server: { port: 5173, watch: { ignored: [`${import.meta.dirname.replace(/\\/g, '/')}/.claude/**`] } },
  build: isSsrBuild ? { target: 'node22', outDir: 'dist-server' } : {
    target: 'es2022', chunkSizeWarningLimit: 1200,
    // three.js osobno: zmienia się rzadko, więc po aktualizacji gry zostaje w pamięci przeglądarki.
    rolldownOptions: { output: { codeSplitting: { groups: [{ name: 'three', test: /node_modules[\\/]three/ }] } } },
  },
  test: {
    include: ['tests/**/*.test.ts'],
    environment: 'node',
    testTimeout: 60000,
  },
}));
