/**
 * Zapisuje ułożenie dłoni na broniach do src/weapons/models/HandPoses.ts.
 * Użycie: node tools/bake-hands.mjs — po każdej zmianie kształtu broni, dłoni albo chwytów.
 */
import { writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { createServer } from 'vite';

const root = fileURLToPath(new URL('..', import.meta.url));
const server = await createServer({ root, configFile: false, appType: 'custom', logLevel: 'error', server: { middlewareMode: true, hmr: false, ws: false }, optimizeDeps: { noDiscovery: true } });
try {
  const { ALL_MODELS } = await server.ssrLoadModule('/src/weapons/Skins.ts');
  const { packHands } = await server.ssrLoadModule('/src/weapons/models/Grips.ts');
  const { fitHands } = await server.ssrLoadModule('/src/weapons/WeaponModels.ts');
  const rows = ALL_MODELS.map((id) => `  ${id}: ${JSON.stringify(packHands(fitHands(id)))},`);
  const text = `/** Plik generowany: node tools/bake-hands.mjs. Nie poprawiać ręcznie — układ liczb opisuje \`packHands\` w Grips.ts. */
import type { ModelId } from '../Skins';
import type { PackedHands } from './Grips';

export const HAND_POSES: Partial<Record<ModelId, PackedHands>> = {
${rows.join('\n')}
};
`;
  writeFileSync(new URL('../src/weapons/models/HandPoses.ts', import.meta.url), text);
  console.log(`Zapisano dłonie dla ${rows.length} broni (${(text.length / 1024).toFixed(1)} kB).`);
} finally {
  await server.close();
}
