/**
 * Próba generalna interfejsu. Przeglądarka kompiluje swoje shadery (zaokrąglenia, gradienty, maski, filtry)
 * dopiero przy pierwszym narysowaniu, więc pierwsza śmierć albo pierwsze otwarcie sklepu zacinały obraz na ponad 100 ms.
 * Pod ekranem wczytywania rysujemy wszystkie panele raz, prawie przezroczyste. W tym czasie `play` prowadzi próbny mecz,
 * więc rozgrzewa się też to, co zależy od jego przebiegu: radar, broń, portrety poległych.
 */
const PANELS = '.hud, .hud *, .board, .buy, .buy *, .end, .replay, .replay *, .ceremony, .ceremony *';
const FRAMES = 4;

/** Karta w tle nie dostaje klatek, a wczytywanie nie może przez to stanąć. */
const frame = (): Promise<void> =>
  new Promise((done) => {
    const late = window.setTimeout(done, 100);
    requestAnimationFrame(() => {
      window.clearTimeout(late);
      done();
    });
  });

export async function rehearse(ui: HTMLElement, play: () => void): Promise<void> {
  const run = async (): Promise<void> => {
    for (let i = 0; i < FRAMES; i++) {
      play();
      await frame();
    }
  };
  // Najpierw sam mecz, tak jak zobaczy go gracz, a potem wszystko naraz.
  ui.classList.add('rehearsal');
  await run();
  const off = [...ui.querySelectorAll(PANELS)].filter((e) => !e.classList.contains('on'));
  for (const e of off) e.classList.add('on');
  await run();
  ui.classList.add('alone');
  await run();
  ui.classList.remove('rehearsal', 'alone');
  for (const e of off) e.classList.remove('on');
}
