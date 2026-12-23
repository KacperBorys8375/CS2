import './ui/base.css';
import { Game, loadingScreen } from './engine/Game';

const canvas = document.getElementById('game') as HTMLCanvasElement;
const ui = document.getElementById('ui') as HTMLElement;
const screen = loadingScreen(ui);

try {
  const game = new Game(canvas, ui);
  if (import.meta.env.DEV) Object.assign(window, { game });
  await game.load(screen.set);
  game.run();
  screen.done();
} catch (e) {
  console.error(e);
  screen.fail('Gra potrzebuje WebGL 2. Włącz akcelerację sprzętową w ustawieniach przeglądarki i odśwież stronę.');
}
