# PIASKOWIEC

Taktyczny FPS w przeglądarce w stylu Counter-Strike 2: dziewięć trybów, trzy mapy, 35 broni palnych, 18 noży, pięć rodzajów granatów, skiny, boty na czterech poziomach i gra przez sieć. TypeScript, Vite, Three.js. Modele, tekstury i dźwięki powstają w kodzie — w repo nie ma żadnych plików graficznych ani audio.

## Uruchomienie

Wymagany Node.js 22.12 lub nowszy.

```powershell
npm install
```

```powershell
npm run dev
```

Gra otwiera się pod adresem http://localhost:5173. Najlepiej działa w Chrome lub Edge.

Wersja produkcyjna z serwerem gry sieciowej, pod adresem http://localhost:8080:

```powershell
npm run build
```

```powershell
npm start
```

Port i adres nasłuchu zmieniają zmienne `PORT` i `HOST`. Sam katalog `dist` to statyczne pliki: na zwykłym serwerze WWW działa gra z botami, a multiplayer wymaga `npm start`.

## Tryby

| Tryb | Zasady |
| --- | --- |
| Klasyczny 5 na 5 | Bomba, ekonomia, pierwsi do 13 rund, dogrywka |
| Odbijanie 4 na 4 | Bomba tyka od początku: CT odbijają bombsite, T go bronią. Broń z jednej z trzech kart (klawisze 1–3), do 7 rund |
| Przetrwanie do 4 osób | Fale botów, co fala to więcej i lepsi; co piąta przychodzi z szefem. Między falami jest przerwa na zakupy w dowolnym miejscu, polegli wracają, a poza walką zdrowie samo się odnawia. Liczy się rekord odpartych fal |
| Atuty 5 na 5 | Klasyczne rundy z bombą, do 7 wygranych. Co drugą rundę wybierasz jeden z trzech atutów (klawisze 1–3), który zostaje do końca meczu. Opisy swoich atutów masz pod TAB |
| Skrzydłowi 2 na 2 | Arena z jednym bombsite'em, do 9 rund |
| Pojedynek 1 na 1 | Ty przeciw jednemu botowi na arenie, do 9 rund |
| Deathmatch | 10 minut, odradzanie, każda broń za darmo |
| Wyścig zbrojeń | Każdy frag daje następną broń, wygrywa zabójstwo nożem |
| Strzelnica | Nieskończona amunicja, ślady serii, tor lotu granatów, gotowe rzuty |

**Mapy:** Medyna (trzy linie: rampa i pałac na A, mid z oknem, apartamenty na B), Piaskowiec (long, mid, tunele) i mała Arena z jednym bombsite'em.

**Przejmowanie botów:** po śmierci oglądasz kolegów. Klawisz kucania przełącza widok zza pleców, a E przejmuje oglądanego bota do końca rundy; zabójstwa idą na Twoje konto.

**Rozkazy:** klawisz Z otwiera listę (za mną, atak na A lub B, trzymać pozycję, rozejść się, rzuć broń), a środkowy przycisk myszy pokazuje drużynie miejsce.

**Profil i ekwipunek:** poziom, statystyki, osiągnięcia, celownik, noże, rękawice i skiny (ze stanem, ułożeniem wzoru i licznikiem zabójstw, w trzech zestawach) zapisują się w przeglądarce. Są tylko ozdobą, nie dają przewagi. Nowe odblokowujesz skrzynkami za wygrane mecze, szefów w Przetrwaniu, awanse, osiągnięcia, komplety wyzwań i nowe rangi albo za części z duplikatów.

**Boty z pamięcią:** w trybach z bombą boty zapamiętują, skąd zabijasz i gdzie giniesz, osobno dla każdej mapy i strony. W następnych rundach i meczach zaglądają w te miejsca, wrzucają tam granaty i ustawiają pod to plan. Nie wiedzą, gdzie stoisz teraz, a miejsca, z których przestaniesz korzystać, zapominają. Co o Tobie wiedzą, widać w profilu; można to tam wymazać, a całość wyłączyć w ustawieniach gry.

**Rywal:** bot, który najbardziej da Ci się we znaki, wraca w następnych meczach. Ma charakter (łowca, snajper, lis albo taran), zaczepia Cię na czacie i trenuje po porażkach. Pojedynek wygrywa ten, kto w meczu częściej zabije drugiego. Seria trwa do trzech wygranych, a za pokonanie rywala dostajesz lepszą skrzynkę.

**Powtórka najlepszej akcji:** po meczu, jeszcze przed tabelą, oglądasz najlepszą akcję oczami tego, kto ją zrobił, także w grze przez sieć. Gra ocenia serie zabójstw, wygrane „sam na kilku”, rozbrojenia w ostatniej chwili i trafienia przez dym, ścianę albo na oślep. Przestoje przewija, a ostatnie zabójstwo zwalnia. Spacja pomija powtórkę, kafelek „Najlepsza akcja” w tabeli odtwarza ją jeszcze raz, a w ustawieniach gry można ją wyłączyć.

**Medale:** drugie i każde następne zabójstwo w serii daje medal, aż do asa za całą drużynę rywali. W trybach z odradzaniem liczą się zabójstwa co najwyżej 5 sekund po sobie oraz 5, 10 i 20 bez śmierci.

**Ogień do swoich:** w trybie klasycznym i w Skrzydłowych kule i granaty ranią też kolegów, choć słabiej niż wrogów, a zabicie kolegi kosztuje 300 $. W grze solo można to wyłączyć w ustawieniach.

**Zestaw broni i agent:** w menu na stronie **ZESTAW** wybierasz po pięć pistoletów, broni średnich i karabinów dla każdej strony. Tylko one są potem w sklepie. Tam też wybierasz agenta, czyli strój postaci.

**Muzyka i lektor:** muzyka rund, muzyka w menu i lektor mają osobne ustawienia w **USTAWIENIA → Dźwięk**. Lektor czyta przez polski głos zainstalowany w Windows.

**Więcej FPS:** w **USTAWIENIA → Obraz** jest „Skalowanie obrazu”, odpowiednik FSR z CS2: gra rysuje mniejszy obraz i powiększa go z wyostrzeniem. Przy 77% różnicy prawie nie widać, a klatka jest tańsza o ok. 20%; przy 67% o ok. 35%.

**Wyzwania:** trzy na dzień i trzy na tydzień, widoczne w menu. Za każde jest doświadczenie, za komplet skrzynka. Dzień bez gry niczego nie zabiera.

**Ranga:** wybierz boty **Dobrane**, a ich poziom będzie rósł i malał razem z Twoimi punktami: 10 000 to Weteran, 20 000 Elita, 30 000 Global. Po trzech meczach wstępnych poznasz rangę od Brązu do Legendy. Punkty zależą od wyniku, a w mniejszym stopniu od rund i zadanych obrażeń. Wyjście w trakcie meczu liczy się jak przegrana. Przetrwanie, Strzelnica i gra przez sieć rangi nie zmieniają.

## Multiplayer

1. Jedna osoba uruchamia `npm start` (albo `npm run dev -- --host`).
2. W menu wybiera **MULTIPLAYER**, zakłada pokój i wysyła link znajomym.
3. Link prowadzi prosto do pokoju. Można też wpisać kod albo wybrać pokój z listy. Dołączyć da się w trakcie meczu.

Pokój ma wybór trybu i mapy (wszystkie poza strzelnicą). Do 10 graczy i kilku obserwatorów, wolne miejsca zajmują boty. Po odświeżeniu strony gracz wraca na swoje miejsce.

- **Sieć lokalna:** zapora Windows pyta przy pierwszym uruchomieniu, czy przepuścić Node.js. Trzeba się zgodzić dla sieci prywatnej.
- **Internet:** patrz [Gra przez internet](#gra-przez-internet).
- **Oszukiwanie:** o ruchu, trafieniach i pieniądzach decyduje serwer, ale pozycje wszystkich graczy trafiają do każdej przeglądarki. Zmodyfikowany klient mógłby więc pokazać wrogów za ścianą.

## Gra przez internet

GitHub tylko przechowuje kod. Żeby znajomi mogli wejść z dowolnego miejsca, gra musi gdzieś działać. Są dwie drogi.

### Na jeden wieczór, bez serwera

Gra działa na Twoim komputerze, a tunel Cloudflare daje jej tymczasowy adres HTTPS. Potrzebny jest program `cloudflared` (`winget install Cloudflare.cloudflared`).

1. W pierwszym oknie: `npm run build`, potem `npm start`.
2. W drugim: `cloudflared tunnel --url http://localhost:8080`.
3. Otwórz adres `https://….trycloudflare.com`, który się wypisze, załóż pokój i wyślij link. Adres wygasa po zamknięciu tunelu.

### Na stałe: Coolify albo Docker

**Coolify:** nowy zasób z tego repozytorium, *Build Pack* `Dockerfile`, port `8080`, własna domena z HTTPS, *Health Check* na `/health`. WebSocket nie wymaga dodatkowych ustawień.

**Sam Docker:** `docker compose up -d --build` uruchamia grę na porcie 8080 (inny: zmienna `PORT`). HTTPS dokłada serwer proxy, który musi przepuszczać WebSocket pod `/mp` i przekazywać nagłówek `Host` albo `X-Forwarded-Host`.

### Co warto wiedzieć

- **HTTPS jest potrzebny** do kopiowania linku jednym kliknięciem i blokady klawiszy w pełnym ekranie. Bez niego gra też działa.
- **Jedna kopia serwera:** pokoje żyją w pamięci procesu, więc nie uruchamiaj kilku kopii naraz. Restart lub wdrożenie nowej wersji kończy trwające mecze.
- **Bez kont i haseł:** kto zna adres, ten może zagrać. Pokój „Tylko z kodem” nie pokazuje się na liście.
- **Postępy** (poziom, skrzynki, skiny) zapisują się w przeglądarce, osobno dla każdego adresu gry.
- **Limity:** 40 pokoi, 200 połączeń, 24 z jednego adresu.
- `npm run check:server -- https://adres-gry` sprawdza działający serwer. `node tools/lag-proxy.mjs` udaje wolne łącze do testów.

## Sterowanie

Domyślne klawisze. Każdy można zmienić w menu na stronie „Sterowanie”, także na boczne przyciski myszy i kółko.

| Klawisz | Akcja |
| --- | --- |
| W A S D, mysz | Ruch i rozglądanie |
| Shift | Cichy chód |
| C lub Ctrl | Kucanie |
| Spacja | Skok |
| LPM | Strzał, cięcie nożem, daleki rzut granatem |
| PPM | Luneta, tryb serii (Glock, FAMAS), pchnięcie nożem, krótki rzut granatem (oba przyciski naraz: średni) |
| 1 2 3 4 5 | Broń główna, pistolet, nóż i Zeus, granaty, bomba |
| 6 7 8 9 0 | Granat HE, flash, dymny, zapalający, pozorujący |
| Q, kółko | Poprzednia broń, przewijanie |
| R, G, F | Przeładowanie (przytrzymane R: ciche, ale prawie dwa razy wolniejsze), wyrzucenie broni, obejrzenie broni |
| E | Podłożenie lub rozbrojenie bomby, podniesienie broni, po śmierci przejęcie bota |
| Z, środkowy przycisk | Rozkazy dla botów, wskazanie miejsca drużynie |
| B | Sklep: cyfry wybierają kolumnę i przedmiot, F lub F3 kupuje zestaw, R lub F4 powtarza zakup (F3 i F4 także bez otwierania sklepu), PPM zwraca, Backspace oddaje wszystko, Ctrl i kliknięcie kupuje dla kolegi |
| Y, U | Czat do wszystkich, czat do drużyny (gra sieciowa) |
| Tab, Esc | Tabela wyników, pauza |
| H | Broń w drugiej ręce |
| N, J, X | Strzelnica: następny rzut, czyszczenie śladów, cele stoją lub chodzą |

Ctrl+W zamyka kartę przeglądarki. W trybie pełnoekranowym gra blokuje ten skrót, a poza nim kucaj klawiszem C. Kucanie i cichy chód można też przestawić na przełącznik.

## Testy i narzędzia

```powershell
npm test
```

```powershell
npm run e2e
```

`npm test` sprawdza ruch, broń, granaty, rundy, ekonomię, mapę, dźwięk, postacie, mecze botów i sieć. `npm run e2e` wymaga działającego `npm run dev` i przechodzi grę w Chrome lub Edge bez okna: menu, sklep, strzał, pauza, pomiar FPS.

| Polecenie | Do czego służy |
| --- | --- |
| `npm run sim -- hard 1,2,3 24 wingman arena` | Całe mecze botów bez grafiki i statystyki balansu: poziom, ziarna, a opcjonalnie rundy (albo sekundy), tryb i mapa |
| `npx tsx tools/lineups.ts medyna` | Dobiera kąty rzutów do nauki i sprawdza granaty botów po zmianach mapy |
| `node tools/bake-visible.mjs` | Lista widoczności map: gra nie rysuje tego, czego z danego miejsca nie widać. Uruchom po każdej zmianie brył; `CHECK=1` tylko sprawdza |
| `node tools/e2e-modes.mjs` | Każdy tryb uruchomiony w przeglądarce, przejęcie bota, strzał z każdej broni, profil |
| `node tools/e2e-net.mjs` | Dwóch graczy w dwóch kartach: pokój, link, ruch, strzały, czat, powrót po odświeżeniu |
| `node tools/e2e-net-modes.mjs` | Dwóch graczy w każdym trybie sieciowym i na wszystkich mapach |
| `npx tsx tools/net-load.ts 10` | Obciążenie serwera przez podaną liczbę pokoi |
| `node tools/shots.mjs katalog` | Seria zrzutów z ustalonych miejsc do porównywania wyglądu |
| `node tools/bake-hands.mjs` | Ponowne ułożenie dłoni po zmianie kształtu broni |
