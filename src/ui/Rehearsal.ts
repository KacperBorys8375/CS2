/**
 * Próba generalna interfejsu. Przeglądarka kompiluje swoje shadery (zaokrąglenia, gradienty, maski, filtry)
 * dopiero przy pierwszym narysowaniu, więc pierwsza śmierć albo pierwsze otwarcie sklepu zacinały obraz na ponad 100 ms.
 * Pod ekranem wczytywania rysujemy wszystkie panele raz, prawie przezroczyste.
 */
const PANELS = '.hud, .hud *, .board, .buy, .buy *, .end, .replay, .replay *, .ceremony, .ceremony *';
const FRAMES = 3;

/** Karta w tle nie dostaje klatek, a wczytywanie nie może przez to stanąć. */
const frame = (): Promise<void> =>
  new Promise((done) => {
    const late = window.setTimeout(done, 100);
    requestAnimationFrame(() => {
      window.clearTimeout(late);
      done();
    });
  });

export async function rehearse(ui: HTMLElement): Promise<void> {
  const off = [...ui.querySelectorAll(PANELS)].filter((e) => !e.classList.contains('on'));
  for (const e of off) e.classList.add('on');
  ui.classList.add('rehearsal');
  for (let i = 0; i < FRAMES; i++) await frame();
  ui.classList.add('alone');
  for (let i = 0; i < FRAMES; i++) await frame();
  ui.classList.remove('rehearsal', 'alone');
  for (const e of off) e.classList.remove('on');
}
