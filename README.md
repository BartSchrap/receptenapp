# Receptenapp

Eigen receptenverzameling als web-app (PWA). Werkt op iPad, iPhone en computer, ook offline.

## Wat zit erin (versie 0.1)
- Recepten toevoegen, wijzigen en verwijderen, met foto, ingrediënten (met kopjes), genummerde stappen, porties, actieve en wachttijd, categorie, keuken, tags, moeilijkheid, oventemperatuur, dieet/allergenen, benodigdheden, variaties, notities, bron, beoordeling en favoriet.
- Zoeken op naam, ingrediënt, tags, categorie en tekst, plus filters op categorie, keuken, totale tijd, dieet, moeilijkheid, favorieten en tags.
- Kookmodus: scherm blijft aan, grote letters (instelbaar), overzicht of stap voor stap (vegen of pijltjestoetsen), ingrediënten afvinken, porties omrekenen, timers die automatisch uit de stappen worden herkend plus eigen timers met geluid.
- Back-up downloaden en terugzetten (JSON).

## Techniek
- Geen build-stap, geen afhankelijkheden: gewone HTML, CSS en JavaScript-modules.
- Data staat lokaal in IndexedDB (`js/db.js`). Alle opslag loopt via dat bestand, zodat later een overstap naar Supabase (sync en meerdere gebruikers) eenvoudig is.
- `sw.js` maakt de app offline bruikbaar. Verhoog `CACHE` (en `APP_VERSION` in `index.html`) bij elke nieuwe versie.

## Lokaal proberen
Start een eenvoudige webserver in deze map, bijvoorbeeld `python3 -m http.server 8000`, en open http://localhost:8000.

## Op de iPad
Open de gehoste versie in Safari, tik op het deel-icoon en kies "Zet op beginscherm".
