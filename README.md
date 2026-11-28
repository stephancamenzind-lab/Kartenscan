# Kartenscan

Visitenkarten-Scanner als Web-App fürs Handy.

- Live-Kamera mit Kartenrahmen, Vorder- und Rückseite (Querformat oder Hochformat), Licht ein/aus
- Texterkennung direkt auf dem Gerät (Tesseract.js, Deutsch, Französisch, Italienisch, Englisch), funktioniert nach dem ersten Laden auch offline
- Felder werden automatisch erkannt und sind editierbar
- Kartei mit Suche, Bilder beider Seiten bleiben gespeichert (nur auf dem Gerät, IndexedDB)
- Export: vCard (einzeln oder alle), Excel (.xlsx), Sicherung als JSON
- Installierbar: in Chrome «Zum Startbildschirm hinzufügen»

Läuft ohne Server-Code, direkt auf GitHub Pages. Fremdbibliotheken liegen in `vendor/` (Tesseract.js, Apache-2.0; SheetJS, Apache-2.0).
