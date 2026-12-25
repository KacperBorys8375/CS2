# PIASKOWIEC — notatki o projekcie

stan: 2026-12-25

Taktyczny FPS w przeglądarce, dziewięć trybów i trzy mapy (TypeScript, Vite, Three.js) z botami i grą przez sieć (Node, `ws`). Uruchamianie, sterowanie i lista narzędzi: `README.md`.

## Architektura

- **Symulacja nie zna grafiki, dźwięku ani UI.** `state/Match` trzyma cały stan i emituje typowane zdarzenia na `EventBus`. Warstwy widoku tylko nasłuchują. Dzięki temu mecz działa w Node (testy, `tools/sim.ts`, serwer).
- `match.dispose()` czyści szynę zdarzeń, więc restart meczu nie dubluje słuchaczy. Nowe nasłuchy rób przez `match.bus`, a nie na `window`.
- Boty wysyłają tę samą komendę `UserCmd` co gracz; nie mają skrótów do ruchu ani strzelania. `BotDirector` = taktyka drużyny, `Bot` = pojedynczy zawodnik, `Perception` = wspólna macierz widoczności (FOV, raycast, dym, oślepienie).
- Bot składa się z części w `src/ai`: `Aim` (ręka: rzut celownikiem, pudło, poprawka), `Trigger` (długość serii, tryby ognia), `Cover`, `NadeAim`, `Comms` (meldunki), `Orders` (rozkazy gracza przez radio). Poziomy trudności to wyłącznie liczby w `Difficulty.ts`.
- Trasy liczy `PathFinder`: kolejka i ograniczona liczba pól na tick, a do czasu wyniku bot idzie po starej drodze. Bez tego cała drużyna szukała trasy naraz i tick skakał.
- Klient liczy stały krok 128 Hz z interpolacją pozycji; kąty kamery stosowane są natychmiast. Sieć, testy i symulacje używają 64 Hz.
- Menu główne to prawdziwy mecz botów w tle.
- Tryby opisuje tabela `state/Modes.ts`; reszta kodu pyta o jej pola (`bomb`, `respawn`, `freeBuy`), a nie o nazwę trybu.
- Przetrwanie: skład i siła fal siedzą w `state/Waves.ts`, strony mają różną liczbę miejsc (`seatsOf`). Atuty: `state/Perks.ts`, kolejność `PERKS` jest częścią protokołu (najwyżej 16). Kafelki do wyboru po obu stronach obsługuje ten sam mechanizm co zestawy w Odbijaniu.
- Skrzynki: czysta logika w `state/Crates.ts`, stan w profilu (`loot`). Wynik losowania zapisuje się przed animacją. Kolekcja trzyma pola `id` z `Skins.ts`, więc nie wolno ich zmieniać. Skrzynki daje skończony mecz, a od razu tylko komplet wyzwań (raz na dzień lub tydzień, więc nie da się go nabijać).
- Medale (`state/Medals.ts`), wyzwania (`state/Challenges.ts`) i ranga (`state/Rating.ts`) to czysta logika bez DOM; łączy je `Profile`, który słucha szyny meczu i woła `onMedal`, `onChallenge`. Nie ruszają protokołu sieciowego.
- Zestaw wyzwań wynika z numeru doby. Długości grup w `Challenges.ts` nie mają wspólnych dzielników (dzięki temu zestawy się nie powtarzają), więc nowe wyzwanie dopisuj tak, żeby to zachować. Zmiana kolejności podmienia wyzwania w trakcie dnia.
- Ranga: 10 000 punktów to jeden poziom botów. `MatchConfig.skill` (0–3) zastępuje `difficulty` w zachowaniu botów, a `difficulty` jest wtedy zaokrąglone w dół i służy nagrodom oraz falom. Ranga liczy się tylko w meczu z ustawionym `skill`, czyli nigdy w sieci.
- Pamięć botów: nawyki gracza (`state/Habits.ts`) i rywal (`state/Rival.ts`) siedzą w profilu, a boty korzystają z nich przez `ai/Study`, tylko gdy mecz dostał `config.memory`. Bez niej symulacja działa dokładnie jak dawniej, więc punkty odniesienia balansu mierz bez pamięci. Boty znają zwyczaje, nigdy bieżące miejsce gracza. W sieci pamięci nie ma.
- Powtórka najlepszej akcji (`src/replay`): `Tape` zapisuje te same migawki, które serwer wysyła graczom (`net/snapshot.ts`), `Highlights` ocenia akcje, a `Replay` to `NetMatch` bez gracza karmiony z nagrania. Nowe pole postaci dopisane do `PUBLIC` trafia więc do powtórki samo. Zdarzenia rundy, sklepu i radia są celowo pomijane (`SKIP`).
- W czasie powtórki `Game.match` to nagranie, a prawdziwy mecz czeka w `Game.real`. Tabela, profil i sieć mają korzystać z prawdziwego; `online` już to robi.
- Przejęcie bota: `Combatant.pilot` wskazuje człowieka prowadzącego cudze ciało. Zabójstwa i pieniądze idą na konto człowieka, a ciało wraca do bota w nowej rundzie.
- Mapy budują pliki w `map/maps` narzędziami z `MapKit`. `Game.map` to stały obiekt, którego zawartość podmienia `stage()`, więc nikt nie może trzymać kopii jego pól.
- `Skins.ts` to sam wygląd (noże, malowania, rękawice) bez wpływu na symulację. Kolejność `SKINS` i `GLOVES` jest częścią protokołu i zapisu ustawień: nowe pozycje dopisuj na końcu.
- Odrzut (`weapons/Recoil.ts`) to model CS2: ziarno broni daje stałą tablicę kopnięć, a strzał nadaje lufie prędkość, nie położenie. Wzór serii wynika więc z parametrów, nie z listy punktów. Rozrzut na stojąco, w biegu, w skoku i po lądowaniu siedzi w `WeaponDefs` w jednostkach CS.
- Przeładowanie wyrzuca resztę naboi (zasada CS2 z marca 2026), a zapas liczy się w magazynkach. Przytrzymane R to ciche przeładowanie: tempo wynika z zapisanej długości przeładowania, nie z osobnej flagi.
- Naboje wpadają w chwili wpięcia magazynka (`seatedAt`), a nie na końcu animacji. Zmiana broni po tej chwili nie cofa przeładowania.
- `arms.triggerHeld` znaczy „ten klik już oddał strzał”, a nie „przycisk jest wciśnięty”. Dzięki temu klik tuż przed gotowością broni nie przepada.
- Hitboxy liczą się z tego samego rytmu kroku (`state/Gait`) co rysowane nogi. Zmiana animacji biegu bez zmiany w `Gait` rozjeżdża kule z obrazem; pilnuje tego `tests/hitboxes.test.ts`.
- Kula leci z oka symulacji, dokładnie tam, gdzie stoi kamera. Każde przesunięcie kamery trzeba powtórzyć w `eyePos`, inaczej strzały nad osłoną grzęzną w osłonie.
- Klawisze opisuje tabela `ACTIONS` w `engine/Keys`. Kod gry pyta o czynność (`input.held('use')`), nigdy o kod klawisza, a podpowiedzi na ekranie robi `keycap()`.
- Koledzy rozsuwają się miękko, a przeciwnik jest jak ściana (`pushApart`). Ta sama funkcja działa w przewidywaniu u klienta.
- Ruch przy oglądaniu broni długiej to lista klatek w `weapons/InspectMoves`, a pistoletów i noży w ich własnych plikach.
- Lądowanie nie zwalnia biegu, tylko obniża następny skok.
- `Match.rules` to zasady trybu, a `Match.mode` w rozgrzewce zwraca zasady rozgrzewki (darmowa broń, odradzanie). O to, w co gramy, pytaj `rules`; o to, co wolno teraz, `mode`.
- Przebieg meczu: rozgrzewka → prezentacja drużyny (`introLeft`, `engine/Parade`) → rundy → podium → powtórka → tabela. Rozgrzewkę i prezentację włączają `MatchConfig.warmup` i `ceremony`; bez nich (testy, symulacje) mecz zaczyna się od pierwszej rundy.
- Ogień do swoich włącza `ModeDef.friendly` (klasyczny, Skrzydłowi) i ustawienie gracza w grze solo; pyta się o `Match.teamFire`. Boty puszczają spust, gdy kolega wejdzie na linię (`mateAhead`).
- Wybuch bomby to fala po korytarzach (`state/Blast`): obrażenia, zmiatanie broni i pył na ekranie biorą tę samą drogę od bomby.
- Boty CT oddają bombsite, na który wchodzi większość T, i odbijają go razem (`shouldCede`). Oddana runda jest zwykle przegrana, więc częstość tej decyzji mocno przesuwa balans: gdy oddawali zbyt chętnie, T wygrywali do 65% rund.
- Siatka mapy ma odstęp od ścian, więc zawodnik przyciśnięty do muru stoi na polu „zajętym”. Szukanie drogi z takiego miejsca musi pominąć pierwsze pole (`lineWalkable`, `wayOut`), inaczej bot nie widzi żadnego wyjścia i np. płonie w miejscu.
- Zestaw broni gracza (`state/Arsenal`) decyduje, które 5 pozycji na kolumnę stoi w sklepie; boty kupują ze wszystkich.
- Kolejność `SHOP` w `Economy.ts` jest częścią protokołu. Układ kart w sklepie ustala osobna lista `ORDER` w `BuyMenu`.
- Barwa interfejsu w grze to zmienna CSS `--hc` na korzeniu dokumentu; ustawia ją HUD według drużyny albo ustawień. Nowe elementy HUD-u i sklepu mają z niej korzystać.
- Profil gracza (`state/Profile.ts`) słucha szyny meczu i zapisuje się w `localStorage`, tak jak ustawienia.

### Sieć (`src/net`, `server`)

- Serwer jest autorytatywny: `ServerMatch` to ten sam `Match`, tylko z komendami wielu graczy. Migawki różnicowe idą co tick (64 na sekundę, ok. 150 kb/s na gracza) przez WebSocket pod `…/mp`. `server/attach.ts` podłącza grę i do serwera Vite, i do `npm start`.
- `NetMatch` dziedziczy po `Match`, więc renderer, HUD i dźwięk nie wiedzą, że gra jest sieciowa. Własna postać jest przewidywana i korygowana, pozostali odtwarzani z opóźnieniem. Trafienia serwer liczy po cofnięciu przeciwników do chwili strzału.
- Rozrzut strzału pochodzi z `cmdSeed`, żeby klient i serwer wylosowały to samo. Nie używaj `Math.random()` w symulacji.
- Broń liczy czas zegarem gracza (`ServerMatch`), a nie serwera. Bez tego spóźniona komenda zmieniała rozrzut i kula leciała gdzie indziej, niż pokazał ekran. Nagłówek migawki z tym zegarem zapisuje też `replay/Tape`.
- `PROTOCOL` sam się zmienia, gdy przybywa zdarzeń, broni lub przedmiotów. Po zmianie zapisu istniejącego pola podbij `FORMAT` w `net/wire.ts`.
- Pod `npm run dev` kod serwera gry przeładowuje wtyczka w `vite.config.ts`. Bez niej przeglądarka dostawała nowy format, a serwer mówił starym („Offset is outside the bounds”).
- Gdy komendy gracza milkną, serwer hamuje jego postać dopiero po czasie, który i tak pozwala odrobić (`STARVE_IDLE = CREDIT_MAX`). Wcześniejsze hamowanie szarpało kamerą nawet o 30 cm po każdym zgubionym pakiecie.
- Numer komendy liczy `NetClient` przez cały czas życia strony, a nie mecz, i razem z identyfikatorem strony z `hello` pozwala wrócić po zerwaniu łącza do własnej postaci. Licznik zerowany z meczem blokował ruch, bo serwer odrzucał „stare” numery.
- Własną postać odpychamy od **przewidywanego** miejsca innych (`foresee`), a nie od tego, które widać. Odpychanie od pozycji z ekranu dawało przy łączu 100 ms przeskoki kamery nawet o 0,8 m.
- Serwer porównuje `Origin` z `Host` albo `X-Forwarded-Host`; proxy bez żadnego z nich da graczom błąd 403. Pokoje żyją w pamięci jednego procesu, więc nie wolno uruchamiać kilku kopii.
- Pozycje wszystkich graczy trafiają do każdego klienta, więc wallhack jest technicznie możliwy.

### Grafika

- Scena rysuje się do bufora HDR z MSAA (`PostFx`), a krzywa filmowa jest nasza (`Atmosphere.ts`), nie z three.js.
- Mapa: materiały maluje `SurfaceBaker`, światło pośrednie wypieka `LightBaker` — oba na karcie graficznej przy wczytywaniu. Cień budynków liczony jest raz (`bakeSun`), postacie mają osobną małą mapę cieni i warstwę `CASTER_LAYER`.
- Mapa rysuje tylko to, co widać z pola, w którym stoi kamera. Listy (`map/views`) są policzone wcześniej: po każdej zmianie brył uruchom `node tools/bake-visible.mjs`, a `CHECK=1` sprawdza je losowymi spojrzeniami. Lista ma odcisk mapy i przy niezgodności gra rysuje wszystko.
- Dym to objętość z wokseli (`SmokeVolume`). Ta sama siatka decyduje o widoczności botów i o obrazie, a kule i HE robią w niej dziury.
- Życie sceny: `Ambience` (pył, ptaki), `Dressing` (chwasty, kamyki, zacieki), `ContactShadows` (cień pod stopami i rzeczami), `Litter` (łuski i magazynki). Wiatr liczy `WIND_GLSL`; przebieg głębi i koloru muszą używać tego samego kodu. Wszystko to tylko widok, bez wpływu na symulację.
- Sama głębia (cienie, przebieg wstępny) idzie przez `DepthOnly`: osobny materiał na każdy rodzaj siatki. Jeden wspólny `overrideMaterial` przełączał warianty shadera co klatkę i śmiecił w pamięci.
- `FrameQueue` nie zaczyna klatki, gdy dwie poprzednie czekają na kartę; stąd małe opóźnienie myszy.
- Lewa ręka to lustrzane odbicie całego viewmodelu (`scale.x = −1`). Ruch w bok mnoży się przez `hand`, a napisy i cyfry trzeba odwrócić z powrotem (`mirror`).
- Broń w rękach rysuje się najpierw jako sama głębia, dzięki czemu karta nie cieniuje świata za nią, potem `ViewmodelAo` liczy cień styku dłoni z bronią. Obie rzeczy biorą bryły z warstwy `CASTER_LAYER`, więc nowa część broni musi na niej być, a szkło i błysk nie.
- Ślady obróbki, napisy i słoje na broni maluje `Detail.ts` w wątku roboczym; `loadDetail()` musi się skończyć przed utworzeniem `Viewmodel`.
- Malowania broni to wzory liczone na karcie i nakładane jednym shaderem na wszystkie modele; które powierzchnie je przyjmują, wynika z opisu materiału (`paintBits`). Podgląd w ekwipunku używa celowo tych samych świateł i odbić co broń w rękach, bo inne wymuszają nowe shadery i zacięcie.
- Każda bryła broni należy do strefy malowania (`ZONE` w `Paints.ts`). Korpus to `M.frame`, a dodatki, które mają zostać fabryczne, `M.park` albo `bare()`. Stan, ułożenie wzoru i licznik siedzą w jednej liczbie `tune` (`packTune`), która idzie przez sieć razem ze skinem. Miejsce licznika na każdej broni podaje `COUNTER_AT`.
- Postać w sklepie i portrety w górnym pasku rysuje `Mannequin`: stoi wysoko nad mapą na warstwie `FRONT_LAYER` i używa tych samych materiałów, buforów i świateł co mecz. Osobna scena albo inna liczba świateł wymusiłaby nowe shadery i zacięcie przy pierwszym otwarciu.
- Dłonie, ubrania i postacie powstają z funkcji odległości (`SdfMesh`). Ułożenie dłoni na broniach jest zapisane w `HandPoses.ts`: po zmianie kształtu broni, dłoni albo chwytów uruchom `node tools/bake-hands.mjs`. Postacie liczą te same bryły szybszym kodem z `character/sdf.ts`; w `SdfMesh` niczego nie przyspieszaj, bo z niego wypieczono dłonie.
- Stroje opisuje `character/outfit.ts`: po trzy na drużynę, wariant wynika z numeru zawodnika. Tkaniny i nadruki to warstwy jednej tablicy tekstur, a jej kanał `ink` oznacza farbę, która ma własny kolor zamiast koloru części. Napis na fałdach robi `MeshBuilder.stamp()`. Kolory dobieraj przygaszone, bo słońce mocno je nasyca.
- Wąski ciemny pasek położony na ubraniu chowa się w fałdach i wygląda na poszarpany. Listwy rób w barwie tkaniny, a części całkiem zakrytych strojem nie dodawaj, bo przebijają.

## Konwencje

- Jednostki: metry. Dane mapy są we współrzędnych autorskich 0–96; świat = autorskie − 48.
- Yaw 0 patrzy w −Z, dodatni w lewo; pitch dodatni w górę.
- Prędkości broni w jednostkach CS (`U` przelicza na metry), celność w miliradianach, odrzut w stopniach.
- Kule lecą w punkt widoku + `arms.punch`; kamera pokazuje tylko połowę odrzutu.
- Kolizje: brusze i śledzenie AABB w stylu Quake'a. Każdy brusz ma osobne flagi dla gracza, pocisku i wzroku.
- UI: wymiary w `em` (1em = 16 px przy 1080p). Klasy CSS są globalne, więc nowe nazwy sprawdzaj w całym `src/ui`.

## Pułapki

### Renderer

- **three 0.188 nie ma już `PCFSoftShadowMap`.** `PCFShadowMap` jest w tej wersji miękki i to jego używamy.
- **`renderer.compile()` buduje shadery dla aktualnie ustawionego celu.** Bez `setRenderTarget(post.target)` powstają bezużyteczne wersje dla ekranu, a właściwe kompilują się w grze. Rozgrzewkę robi `Renderer.warmUp()`: rysuje też obiekty ukryte i puste pule, bo sterownik kończy pracę dopiero przy pierwszym rysowaniu.
- Scena używa `FogExp2`, które nie ma `near`/`far`. Odczyt tych pól daje w shaderze NaN bez żadnego błędu. Własne shadery biorą mgłę z `FOG_GLSL`.
- Rozwiązanie głębi MSAA kosztuje na Iris Xe ok. 3 ms. Dlatego dym i ogień w połowie rozdzielczości nic nie dały i zostały wycofane.
- `AdaptiveScale` obniża rozdzielczość tylko wtedy, gdy to pomaga, i czeka kilka sekund po wczytaniu. Bez tego chwilowe zadyszki przeglądarki rozmywały obraz na starcie.
- **Chrome kompiluje własne shadery interfejsu dopiero, gdy pierwszy raz rysuje dany rodzaj elementu** (zaokrąglenie, gradient, obrót, przezroczystość). Pierwsza śmierć i pierwsze otwarcie sklepu zacinały przez to obraz na ponad 100 ms. Dlatego pod ekranem wczytywania gra rozgrywa krótki próbny mecz (`Game.rehearse`) z podłożoną bombą, śmiercią, sklepem i tabelą, a `ui/Rehearsal.ts` pokazuje przy tym panele prawie niewidocznie. Mecz próbny jest tylko podpięty, więc nie rusza profilu. Nowy panel, który pojawia się w trakcie gry, dopisz do próby.
- Cząsteczki zasłaniające tło muszą stygnąć w ciemną sadzę. Sama czerwień na tle nieba robi się różowa.
- **`texture()` w środku `if` nie oszczędza nic**: kompilator HLSL liczy wtedy obie gałęzie. W gałęziach używaj `textureLod` albo `textureGrad`, także dla map cieni.
- Tablica `const` indeksowana w shaderze wierzchołków jest w Direct3D wolna. Dawaj ją jako uniform.
- Shader z dwoma wyjściami (MRT) kompiluje się dopiero przy pierwszym rysowaniu i blokuje kartę na sekundy, a `compileAsync` nie pomaga. Dlatego `SurfaceBaker` maluje w dwóch przebiegach.
- three rozwiązuje MSAA po każdym `render()`. Przebiegi pośrednie rysuj z `target.samples = 0`.
- `shadowSide` mapy musi być `DoubleSide`, inaczej słońce przecieka przy krawędziach budynków. Szerszy filtr cienia wymaga zapasu głębi zależnego od nachylenia (`slope` w `softShadow`).
- Wszystkie shadery, także wzory malowań, muszą być gotowe przed końcem wczytywania. Dorabianie ich w tle zatrzymywało obraz graczowi, który od razu kliknął „Graj”. Wersja dev tego nie pokazuje, bo test zaczyna pomiar później, więc sprawdzaj też `npm start`.
- Światło pośrednie ma dwa odbicia: słońca (lampy z `sunBounces`) i nieba od ziemi (`FILL` w `LightBaker`). Rekwizyty mają światło w wierzchołkach, ściany w atlasie, więc zmianę w wypiekaniu sprawdzaj na obu.
- Powtarzalne rekwizyty licz w trójkątach: same worki z piaskiem były trzecią częścią mapy, choć większość ścianek leżała schowana w stosie.

### Dźwięk

- Zasięgi i spadek głośności każdego dźwięku są w `audio/range.ts` według CS2; za zasięgiem jest cisza. Słuch botów to osobna liczba w `Difficulty.ts`.
- Muzykę wybiera `audio/Score` z samego stanu meczu; utwory zakupów i odliczania są zgrane z zegarem rundy. Lektor (`Announcer`) używa polskiego głosu systemu i milczy, gdy go nie ma.
- `ConvolverNode` wymaga bufora o próbkowaniu kontekstu, dlatego `AudioContext` ma narzucone 44,1 kHz.
- Dźwięki liczą się w wątkach roboczych (`audio/bank.ts`), a `AudioBuffer` i pogłosy powstają przy wczytywaniu. Tworzone przy kliknięciu „Graj” zatrzymywały obraz. Z tego samego powodu `AudioContext` powstaje uśpiony przy wczytywaniu, a kliknięcie tylko go budzi.
- Nasycenie (`drive`) w syntezie spłaszcza obwiednię do ściany szumu. Po nim trzeba przywrócić uderzenie, inaczej strzał brzmi jak szum. Pilnuje tego `tests/audio.test.ts`.

### Pozostałe

- Po ESC Chrome przez ok. 1,25 s odmawia ponownego Pointer Lock, dlatego `Input.lock()` ponawia próby.
- Gra po adresie w sieci lokalnej działa bez HTTPS, więc API wymagające bezpiecznego połączenia (schowek, blokada klawiszy) musi mieć zapas.
- Ręka jest na sztywno z bronią w viewmodelu, więc duże obroty wyrzucają ją z kadru. Ruch rób pozycją, a obrotem tylko go podkreślaj.
- Po zmianie brył mapy uruchom `npx tsx tools/lineups.ts <mapa>`: rzuty do nauki i granaty botów mają zapisane kąty. Punkty odrodzenia nie mogą stać w bryle ani tuż obok siebie, czego pilnuje `tests/map.test.ts`.
- Okno przeglądarki na laptopie ze skalowaniem 150% ma ok. 1280×600. Nowe strony menu i sklep sprawdzaj w tym rozmiarze.
- Ragdoll po śmierci w kucki potrafi usiąść. Siedzące ciało trzeba pchać do tyłu, od kolan; pchanie w bok kończyło się staniem na rękach. Pilnuje tego `tests/ragdoll.test.ts`.
- `setClass`, `setStyle` i `setText` pamiętają ostatnią wartość na elemencie. Zmiana tej samej klasy lub tekstu inną drogą (`className`, `classList`, `textContent`) rozjeżdża pamięć i element przestaje reagować.
- Rozmiar płótna zmieniaj tuż przed rysowaniem. Zmiana w `ResizeObserver` czyści obraz już po narysowaniu klatki i daje mignięcie.
- W produkcji `window.game` to element `<canvas id="game">`; obiekt gry jest tam wystawiany tylko w trybie dev.

## Testowanie

- W karcie w tle przeglądarka daje ok. 1–2 klatki na sekundę, więc FPS mierz przez `npm run e2e`. Prawdziwy koszt klatki pokazuje `E2E_UNCAPPED=1`.
- `node tools/e2e-modes.mjs` przechodzi wszystkie tryby, przejęcie bota i strzał z każdej broni; `tools/e2e-net.mjs` grę dwóch osób, a `tools/e2e-net-modes.mjs` pozostałe tryby sieciowe. Wszystkie potrzebują działającego `npm run dev`. Przed odczytem stanu drugiej karty wyciągnij ją na wierzch, bo w tle pokazuje stary obraz.
- `tools/e2e-net-modes.mjs` puszczaj osobno, nie razem z innym testem w przeglądarce. Test, który działa zaraz po starcie meczu sieciowego, musi poczekać na dane z serwera (np. karty atutów), bo inaczej przechodzi raz na dwa razy.
- Nie zmieniaj plików w `src`, gdy trwa test na serwerze dev: przeładowanie strony psuje test.
- Skąd zacięcie, pokazuje ślad przeglądarki: `b.on('Tracing.dataCollected')` w `tools/cdp.mjs`. Sam czas klatki nie odróżnia shadera interfejsu od pracy gry.
- W kodzie botów licz czas z przekazanego `dt`, nie z `match.step`: symulacje i testy tykają co 1/64 s, a `Match.step` lokalnie to 1/128 s. Taki błąd po cichu wyłączył wykrywanie zacięć, a statystyki pokazały „zero”.
- Wyniki FPS skaczą między uruchomieniami o kilkanaście procent (temperatura, inne programy). Wersje porównuj naprzemiennie, a nie z liczbą sprzed godziny.
- Czekanie na kartę (`readPixels`) po każdej klatce zawyża koszt 2–3 razy, bo karta zwalnia zegar. `meas()` w `tools/browser-debug.js` czeka co 10 klatek.
- Zmiany w sieci sprawdzaj też z opóźnieniem: `node tools/lag-proxy.mjs 8934 5173`, a potem `tools/e2e-net.mjs http://localhost:8934`. Na samym localhost błędy przewidywania się nie pokazują.
- Obraz Dockera buduje i uruchamia GitHub po każdej zmianie na `main` (`.github/workflows`). Lokalnie serwer sprawdza `npm run check:server` po `npm run build`. Dwóch budowań tego projektu nie da się puścić naraz: vite przerywa drugie.
- Test solo na innej mapie: `E2E_MAP=medyna node tools/e2e.mjs http://localhost:5173/`. Sam dopisek `?mapa=` zmienia tylko mapę w menu, a mecz bierze mapę z ustawień.
- `tools/browser-debug.js` daje w konsoli pomocniki do ręcznego krokowania klatek, ustawiania postaci i broni.
- Główny `tsconfig` nie ma typów Node, więc testy nie mogą importować `node:*`. Kod serwera sprawdza `tsconfig.server.json`; `npm run typecheck` robi oba.
- Po zmianach mapy, broni albo AI uruchom `npm run sim` na kilku ziarnach. Punkt odniesienia dla trybu klasycznego (udział rund wygranych przez T, 12 ziaren): Piaskowiec: Rekrut 44%, Weteran 49%, Elita 52%, Global 47%; Medyna: 49%, 55%, 57%, 53%; bomba leży w 39–61% rund. Im lepsze boty, tym mniej daje obrona kąta. Przewagę wyrównuje zmiana stron. Cztery ziarna to za mało: wynik waha się wtedy o ±10 punktów.
- Punkty odniesienia nowych trybów: Odbijanie ok. 50% dla każdej strony, Atuty 56% dla T (zabójstwa do śmierci na atut 0,88–1,22), Przetrwanie bez człowieka zwykle 5–6 fal.
- Porównując dwie wersje, rób przerwy na ostygnięcie i mierz na zmianę. Rozgrzany laptop dał kolejno 90, 83 i 70 FPS tej samej wersji. Ile kosztuje sama geometria, widać w malutkim oknie (np. 400×300).
- `node tools/shots.mjs katalog n_site high 1600 900 "http://localhost:5173/?mapa=arena"` robi zrzuty Areny; bez tego dopisku widoki `n_*` pokazują Piaskowiec.
