# Postęp prac: jak najbliżej CS2

Dziennik bieżącej rundy zmian. Najnowsze na górze każdej listy.

## Zrobione

- **HUD w układzie CS2.** Zdrowie i amunicja przy środku, wachlarz kart zabójstw, raport obrażeń pod przeciwnikami, podgląd wybuchu na pasku zdrowia, cztery łuki trafień i pierścień hałasu na radarze.

- **Przebieg meczu jak w CS2.** Rozgrzewka z darmową bronią, prezentacja drużyny przed każdą połową, 15 s na zakupy, przerwa w połowie, nowy ekran wyniku rundy z MVP i ciekawostką, podium po meczu.
- **Rzeczy po poległych.** Na ziemi zostają wszystkie granaty i zestaw do rozbrajania, a `G` rzuca też granat.
- **Granaty, ogień, bomba i pieniądze** według zasad CS2, z falą uderzeniową bomby.
- **Odrzut i celność jak w CS2.** Wszystkie 35 broni ma prawdziwe parametry: rozrzut na stojąco, w kucki, w biegu, w skoku i po lądowaniu, czas uspokajania lufy, tempo ognia, przebijalność i spowolnienie trafionego. Wzory serii liczą się z ziarna, tak jak w Source, a nie z ręcznie rysowanych tabel. Kamera pokazuje 45% odrzutu.
- **Przeładowanie wyrzuca resztę magazynka** (zasada z CS2 od marca 2026), a zapas liczy się w magazynkach.
- **Śrut ma stały układ**, a przebijanie ścian zależy od grubości, materiału i broni.

## Audyt: co odbiega od CS2

Rozgrywka:

- [x] Ruch: porównany z cvarami CS2, poprawiony skok z kucnięciem (66 jednostek) i tempo kucania.
- [x] Mecz zaczyna się od razu zakupami: brakuje rozgrzewki, prezentacji drużyny i przerwy w połowie.
- [x] Ekonomia: sprawdzić każdą kwotę, osobno w Skrzydłowych 2 na 2.
- [ ] Boty T podkładają bombę tylko w co trzeciej rundzie; w CS-ie mniej więcej w co drugiej.

Obraz i dźwięk:

- [ ] Menu główne, sklep, tabela i koniec rundy: porównać ze zdjęciami.
- [ ] Dźwięki strzałów, kroków i komunikatów: zmierzyć i poprawić.

Płynność i sieć:

- [ ] Koszt klatki bez limitu odświeżania oraz pamięć przydzielana w trakcie gry.
- [ ] Trafienia i ruch przy opóźnieniu 50–120 ms.
