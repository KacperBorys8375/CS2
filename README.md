# PIASKOWIEC

Taktyczny FPS 5 na 5 w przeglądarce w stylu Counter-Strike: Bomb Defusal, pierwsi do 13 rund, ekonomia, 8 broni palnych, nóż, granaty i boty na czterech poziomach. TypeScript, Vite, Three.js. Modele, tekstury i dźwięki powstają w kodzie — w repo nie ma żadnych plików graficznych ani audio.

## Uruchomienie

Wymagany Node.js 20 lub nowszy.

```powershell
npm install
npm run dev
```

Gra otwiera się pod adresem http://localhost:5173. Najlepiej działa w Chrome lub Edge.

Wersja produkcyjna:

```powershell
npm run build
npm run preview
```

Katalog `dist` to statyczne pliki — można je wystawić na dowolnym serwerze, także w podkatalogu.

## Sterowanie

| Klawisz | Akcja |
| --- | --- |
| W A S D, mysz | Ruch i rozglądanie |
| Shift | Cichy chód |
| Ctrl lub C | Kucanie |
| Spacja | Skok |
| LPM | Strzał, cięcie nożem, rzut granatem |
| PPM | Luneta AWP, pchnięcie nożem, podrzut granatu |
| 1 2 3 4 5 | Broń główna, pistolet, nóż, granaty, bomba |
| Q, kółko | Poprzednia broń, przewijanie |
| R, G | Przeładowanie, wyrzucenie broni |
| E | Podłożenie lub rozbrojenie bomby, podniesienie broni |
| B | Sklep (cyfry wybierają kategorię i przedmiot, F kupuje zestaw) |
| Tab, Esc | Tabela wyników, pauza |

Ctrl+W zamyka kartę przeglądarki. W trybie pełnoekranowym gra blokuje ten skrót, a poza nim kucaj klawiszem C.

## Testy i narzędzia

```powershell
npm test
```

```powershell
npm run e2e
```

`npm test` sprawdza ruch, broń, granaty, rundy, ekonomię, mapę, dźwięk i mecze botów. `npm run e2e` wymaga działającego `npm run dev` i przechodzi grę w Chrome lub Edge bez okna: menu, sklep, strzał, pauza, pomiar FPS.

`npm run sim -- hard 1,2,3` rozgrywa całe mecze botów bez grafiki i drukuje statystyki balansu.
