# Postęp prac: jak najbliżej CS2

Dziennik bieżącej rundy zmian. Najnowsze na górze każdej listy.

## Zrobione

- **Pięć sposobów oglądania broni.** Karabin, pistolet maszynowy, strzelba, snajperka i karabin maszynowy mają własny układ ruchu; dotąd cała broń długa miała jeden.
- **Widok zza pleców.** Oglądając kolegę po śmierci, klawisz kucania przełącza kamerę za jego plecy, a mysz obraca widok.
- **Przeciwnik jest jak ściana.** Nie da się go już przepychać ani przez niego przejść. Koledzy dalej ustępują z drogi.
- **Drużynę widać i słychać.** Znacznik kolegi za ścianą ma stałą wielkość na ekranie, a przy rzucie granatem kolega woła „Flash!” albo „Rzucam dym!”.
- **Szybki zakup.** F3 i F4 działają bez otwierania sklepu, a Backspace oddaje wszystko, co kupione w tej rundzie.
- **Dźwięk omija przeszkody.** Zza rogu i zza skrzyni słychać wyraźniej niż przez gruby mur, a pogłos na progu budynku zmienia się płynnie.
- **Reakcja na trafienie.** Bez kamizelki albo hełmu trafienie podrywa celownik, a postać ugina się zależnie od tego, skąd i w co dostała.
- **Boty wychodzą z ognia** także za róg i nie podskakują już w miejscu przy ścianie.
- **Równy balans.** Doświadczeni obrońcy nie oddają bombsite'u bez potrzeby. Na Piaskowcu i Medynie T wygrywają 44–57% rund na każdym z czterech poziomów (wcześniej do 65%), a w 96 meczach próbnych boty zacięły się dwa razy.
- **Własne klawisze.** Każda czynność ma klawisz główny i zapasowy, także na bocznych przyciskach myszy i kółku. Kucanie i chód mogą działać na przełącznik, a podpowiedzi w grze pokazują aktualny klawisz.
- **Hitboxy zgodne z sylwetką.** Kule trafiają w ręce, rozstawione nogi i krok w biegu, bo model i hitboxy liczą się z tego samego chodu (`state/Gait.ts`). Z boku poza hitboxem zostaje 7–12% sylwetki zamiast 42–50%.
- **Pewny strzał.** Klik tuż przed gotowością broni nie przepada, naboje wpadają w chwili wpięcia magazynka, pusta broń ładuje się sama po puszczeniu spustu, a kula leci dokładnie tam, gdzie celownik.
- **Boty rzucają granaty z głową**: nie oślepiają swoich, nie przerywają podkładania, mierzą na stojąco i zużywają to, co kupiły. Uciekają przed bombą na czas i wracają do rozbrajania po odwołanym „save”.
- **Granaty jak w CS2.** Dym wypełnia miejsce i gasi ogień, flash zależy od kąta i odległości, HE od pancerza i ścian, a mołotow rozlewa się po ziemi. Rzut LPM, PPM i oba naraz, z pędem gracza i powtarzalnym rzutem z wyskoku.
- **Nowa mapa Medyna.** Trzy linie w układzie klasycznych map: na A prowadzą rampa pod górę, pałac z balkonem i łącznik z mida, na B ciasne apartamenty i kładka. CT mają okno na mid i skrót przez kuchnię na B. Skrzynie mają jedną miarę (połówka, niska, wysoka), a boty grają na niej równo (52% rund dla T).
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

## Audyt drugi: oczami gracza z rangą Global Elite

Trzy niezależne audyty (strzelanie i ruch, boty i rundy, odczucia i interfejs). Odhaczone jest zrobione, reszta czeka.

Strzelanie i ruch:

- [x] Kula leci 4 cm pod celownikiem, bo kamera stoi wyżej niż oko w symulacji. Co czwarty strzał w głowę nad osłoną grzęźnie w osłonie.
- [x] Klik oddany ułamek sekundy przed gotowością broni przepada, nawet gdy przycisk jest nadal wciśnięty (pistolety, snajperki, granaty, luneta).
- [x] Z boku 42% sylwetki nie ma hitboxa: brakuje rąk, a nogi nie idą za krokiem.
- [x] Kula po przebiciu skrzyni przechodzi za darmo przez mur, który się z nią styka.
- [x] Sieć: druga i trzecia kula serii Glocka i FAMAS-a leci bez cofania przeciwników.
- [x] Solo po stronie CT strzał liczy się wobec wroga przesuniętego o tick dalej, niż widać.
- [x] Naboje wpadają dopiero na końcu animacji, a w CS2 w chwili wpięcia magazynka.
- [x] Pusty magazynek nie przeładowuje się sam po puszczeniu spustu.
- [x] Szybkie Q-Q skraca czas zamka snajperek.
- [x] Przeciwnika można przepychać jak wózek.
- [ ] Nie da się stanąć na głowie kolegi (podsadzanie).

Boty i rundy:

- [x] Po odwołanym „save” rozbrajający stoi na spawnie, aż bomba wybuchnie.
- [x] Flash botów częściej oślepia swoich niż wrogów.
- [x] Bot biega z drugim granatem w ręku po rzuceniu pierwszego.
- [x] Bot przerywa podkładanie własnym rzutem.
- [x] Dymy liczone z kucki, a rzucane na stojąco, spadają za krótko.
- [x] CT uciekają przed wybuchem za późno i za blisko.
- [x] Na zbiórce boty patrzą w ścianę zamiast tam, skąd może wyjść wróg.
- [x] Boty zostawiają granaty w kieszeni.
- [x] Przejęcie bota z odbezpieczonym granatem od razu go wyrzuca.
- [x] Postój z granatem na oczach wroga.

Odczucia i interfejs:

- [x] Nie da się zmienić klawiszy; boczne przyciski myszy i kółko nic nie robią.
- [x] Trafiony wróg zawsze reaguje tak samo, bez względu na miejsce i kierunek trafienia.
- [x] Kolegów przez ścianę prawie nie widać: znacznik ma 2–3 piksele.
- [x] Oberwanie nie rusza celownikiem.
- [x] Ściana tłumi dźwięk zero-jedynkowo, a pogłos przełącza się skokiem.
- [x] Rzut granatem z wyskoku jest niepowtarzalny.
- [x] Brak okrzyku przy rzucie granatem.
- [x] F3 i F4 działają tylko przy otwartym sklepie, brak „oddaj wszystko”.
- [x] Po śmierci nie ma widoku zza pleców kolegi.
- [ ] Przeładowujący przeciwnik ma w broni magazynek, który już leży na ziemi.
- [x] Jedno oglądanie broni dla prawie całego arsenału.

Pomysły na później: celownik obserwowanego gracza, statystyki granatów w tabeli, powidok po flashu, ping i czas klatki obok FPS, zapis całego meczu do obejrzenia, wyciszanie i wyrzucanie z pokoju, krótsze cofanie w sieci (dziś 0,4 s, więc przy wysokim pingu można zginąć za ścianą).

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
