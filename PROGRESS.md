# Postęp prac: jak najbliżej CS2

Dziennik bieżącej rundy zmian. Najnowsze na górze każdej listy.

## Zrobione

- **Boty nie drżą i nie gubią się po strzelaninie.** Oślepiony bot przy ścianie zmieniał kierunek co klatkę, a postój na strzelanie liczył się jako zacięcie. Mecze są przy tym bardziej wyrównane: T wygrywa 43–56% rund.
- **Sieć bez szarpnięć po krótkiej przerwie.** Serwer za wcześnie hamował postać gracza, którego komendy się spóźniły; skok kamery sięgał 30 cm.
- **Przegląd kodu.** Trzy niezależne przeglądy (zasady, sieć, interfejs) i poprawki wszystkiego, co udało się odtworzyć: m.in. zerwane połączenie wyłączało serwer, powrót po zerwaniu łącza sadzał gracza w cudzym ciele, kursor sklepu znikał za drugim razem, a karty atutów mieszały się z zestawami broni.
- **Bomba w rękach** pokazuje wpisywany kod, a dłoń i dźwięk klawiszy idą razem.
- **Asysta błyskiem** w kartach zabójstw i tabeli.
- **Zakup dla kolegi.** Ctrl i kliknięcie w sklepie rzucają rzecz pod nogi temu, na kogo patrzysz.
- **Wybuch bomby.** Widać falę uderzeniową idącą po korytarzach, która zmiata broń z ziemi, a kula ognia ma rozmiar C4.
- **Linie do rzutu** przy dłużej trzymanym granacie.
- **Płynny start meczu.** Pod ekranem wczytywania gra rozgrywa krótki próbny mecz, więc pierwsze sekundy nie zacinają się na dorabianiu shaderów i paneli.
- **Ogień do swoich** w trybie klasycznym i Skrzydłowych; boty puszczają spust, gdy kolega wejdzie im przed lufę.
- **Broń w lewej ręce** (klawisz H) i rozmycie lunety w ruchu.
- **Sieć: 64 migawki na sekundę.** Przeciwników widać z opóźnieniem ok. 35 ms zamiast 66 ms.
- **Płynność.** Gra nie rysuje tego, co zasłaniają mury (klatka tańsza o ok. 20%), w kolejce do karty czekają najwyżej dwie klatki (mniejsze opóźnienie myszy), jest skalowanie obrazu jak FSR, a w trakcie gry nie przełącza się już żaden shader.
- **Sieć: zegar gracza.** Serwer liczy tempo ognia czasem gracza, więc spóźniona komenda nie zmienia rozrzutu kuli.
- **Ciche przeładowanie** (przytrzymane `R`) i **lądowanie**, które nie zwalnia biegu, tylko obniża następny skok.
- **Boty CT oddają zalany bombsite** i odbijają go razem, więc bomba leży w ponad połowie rund.
- **Dźwięk jak w CS2.** Zasięgi i spadek głośności według CS2 (kroki słychać do 28 m, chód z Shiftem wcale), po trzy wersje każdego strzału, metaliczny stuk przy końcówce magazynka, osobne odgłosy granatów i wyciągania broni, szybszy sygnał bomby w ostatnich 10 s.
- **Muzyka i lektor.** Dwanaście własnych utworów zgranych z zegarem rundy: menu, prezentacja, zakupy, start, bomba, odliczanie, wygrana, przegrana, MVP, śmierć i finał. Lektor korzysta z polskiego głosu Windows.
- **Menu główne jak w CS2.** Na środku stoi Twój agent na tle mapy, pod nim karta gracza, po lewej skróty, po prawej ranga i wyzwania. Każda strona ma po trzech agentów do wyboru.
- **Sklep 5 na 5 i zestaw broni.** Sklep pokazuje po pięć pozycji w kolumnie, tak jak na zdjęciach. Co w nim stoi, wybierasz w menu na stronie „Zestaw”: klikając albo przeciągając. Dostępne są wszystkie 35 broni, a CT może zacząć z P2000.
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
- [x] Boty T podkładały bombę tylko w co trzeciej rundzie; teraz w 44–70% rund, zależnie od poziomu.

Obraz i dźwięk:

- [x] Menu główne, sklep, HUD i koniec rundy: porównane ze zdjęciami.
- [x] Dźwięki strzałów, kroków i komunikatów: zmierzone i poprawione. Nikt ich jeszcze nie odsłuchał.

Płynność i sieć:

- [x] Koszt klatki bez limitu odświeżania (ok. 13,4 → 11 ms w 1080p na wysokiej jakości) oraz pamięć przydzielana w trakcie gry.
- [x] Trafienia i ruch przy opóźnieniu 50–120 ms: serwer potwierdza 95–100% trafień widzianych przez gracza.
- [x] Pamięć po wielu meczach z rzędu: stała, bez wycieków.
