# 🍽️ Nomads Scraper – Pipeline Ristoranti

> Pipeline per raccogliere dati su ristoranti da OSM, arricchirli con Gemini + Google Places e salvarli in file locale.

---

## Flusso

1. **Scegli città** – Mappa o ricerca (Mapbox)
2. **Anteprima OSM** – Carica e visualizza i dati OSM
3. **Scrape** – Due modalità:
   - **Solo OSM** – Dati grezzi da OpenStreetMap → file locale
   - **Scrape + Arricchisci** – OSM + Gemini + Google Places + AI → file locale completo

---

## Dashboard

```bash
cd dashboard
npm install
cp .env.local.example .env.local   # configura MAPBOX, GOOGLE_MAPS_API_KEY, GEMINI_API_KEY
npm run dev
```

1. Seleziona una città sulla mappa
2. Clicca **Carica dati OSM** per l’anteprima
3. **Scrape OSM** → salva in `pipeline/output/output_*_osm_*.json`
4. **Scrape + Arricchisci** → salva in `pipeline/output/output_*_enriched_*.json`

---

## CLI

```bash
cd pipeline
cp .env.example .env   # GOOGLE_MAPS_API_KEY, GEMINI_API_KEY (per arricchimento)

# Solo OSM (nessuna API key richiesta)
node cli.js --city="Las Palmas de Gran Canaria" --max=10 --save-local --osm-only

# Con arricchimento (Gemini + Google Places)
node cli.js --city="Las Palmas de Gran Canaria" --max=50 --save-local
```

---

## Variabili d'ambiente

| Variabile | Uso |
|-----------|-----|
| `GOOGLE_MAPS_API_KEY` | Google Places (indirizzi, foto) – per arricchimento |
| `GEMINI_API_KEY` | Gemini (categorie, descrizione) – per arricchimento |
| `NEXT_PUBLIC_MAPBOX_TOKEN` | Mappa dashboard |

Per **solo OSM** non servono API key.
