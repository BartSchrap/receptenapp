# Receptenapp

Eigen receptenverzameling als web-app (PWA). Werkt op iPad, iPhone en computer, ook offline.

## Wat zit erin (versie 0.2)
- Recepten toevoegen, wijzigen en verwijderen, met foto, ingrediënten (met kopjes), genummerde stappen, porties, actieve en wachttijd, categorie, keuken, tags, moeilijkheid, oventemperatuur, dieet/allergenen, benodigdheden, variaties, notities, bron, beoordeling en favoriet.
- Een nieuw recept voer je in vier stappen in: basis, ingrediënten, bereiding en extra. Bij wijzigen en na een import staat alles onder elkaar.
- Zoeken op naam, ingrediënt, tags, categorie en tekst, plus filters op categorie, keuken, totale tijd, dieet, moeilijkheid, favorieten en tags.
- Kookmodus: scherm blijft aan, grote letters (instelbaar), overzicht of stap voor stap (vegen of pijltjestoetsen), ingrediënten afvinken, porties omrekenen, timers die automatisch uit de stappen worden herkend plus eigen timers met geluid.
- Back-up downloaden en terugzetten (JSON).
- Recepten importeren (nieuw in 0.2):
  - **Link**: leest het recept van receptensites (schema.org/JSON-LD). Ophalen gaat via gratis doorgeefdiensten (r.jina.ai, allorigins, codetabs) omdat browsers andere sites niet direct mogen uitlezen; een eigen dienst kan in Instellingen. Sommige sites (zoals Albert Heijn) blokkeren dit; dan tekst plakken of screenshots gebruiken.
  - **Kookboek of papier (foto of scan)**: tekstherkenning in de browser met Tesseract (Nederlands), ook meerdere pagina's.
  - **Handgeschreven recepten** (nieuw in 0.9): vink "Handgeschreven recept" aan bij een foto. Een groter leesmodel, een woordenlijst en `js/handwriting.js` verbeteren leesfouten en scheiden ingrediënten en bereiding. Altijd nakijken; de foto staat naast de tekst.
  - **Mail of notitie (tekst plakken)** en **bestanden**: Word (.docx), OpenOffice/LibreOffice (.odt), Apple Pages (.pages, nieuw in 0.4), PDF (ook gescand), .txt, .rtf, .md en .html.
  - Optioneel **Claude** met een eigen API-sleutel (Instellingen) voor betere herkenning van kookboekfoto's en rommelige tekst.
  - Foto's bijsnijden, een kwartslag draaien en rechtzetten (ook bij de receptfoto, nieuw in 0.3).
  - Alles komt eerst als concept in het receptformulier, zodat je het kunt controleren voor je opslaat.

## Techniek
- `js/import.js` (scherm), `js/importers.js` (ophalen, OCR, Word/PDF), `js/parse.js` (tekst en webpagina's naar recept), `js/ai.js` (Claude). Bibliotheken voor OCR en PDF staan in `vendor/` en worden pas geladen als je ze gebruikt.
- Geen build-stap, geen afhankelijkheden: gewone HTML, CSS en JavaScript-modules.
- Data staat lokaal in IndexedDB (`js/db.js`). Alle opslag loopt via dat bestand, zodat later een overstap naar Supabase (sync en meerdere gebruikers) eenvoudig is.
- `sw.js` maakt de app offline bruikbaar. Verhoog `CACHE` (en `APP_VERSION` in `index.html`) bij elke nieuwe versie.

## Lokaal proberen
Start een eenvoudige webserver in deze map, bijvoorbeeld `python3 -m http.server 8000`, en open http://localhost:8000.

## Op de iPad
Open de gehoste versie in Safari, tik op het deel-icoon en kies "Zet op beginscherm".
