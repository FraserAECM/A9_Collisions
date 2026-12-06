# A9 Collisions

An interactive map of road collisions along the A9 over the last 6 years (2021 - 2026 latest data).
A bar chart stands along the road, showing collisions per
stretch or collisions per traffic. It also shows hotspot zones, a year slider
and details of each collision. Modelled on the VisQuill
[UK A1 gallery example](https://visquill.com/gallery/uk-a1).

**Live site: [fraseraecm.github.io/A9_Collisions](https://fraseraecm.github.io/A9_Collisions/)**

# Visquill

Inspiration for this development is taken from the Visquill application here: [UK A1 gallery example](https://visquill.com/gallery/uk-a1).

## Run it

You need [Node.js](https://nodejs.org/) 20 or later.

```bash
cd a9-app
npm install
npm run dev      # then open http://localhost:5173
```

`npm run build` writes a static site to `a9-app/dist/` that can go on any web
host. See [a9-app/README.md](a9-app/README.md) for settings and where to
change things.

## What's in the repository

| Folder | Contents |
|---|---|
| `a9-app/` | The web app (TypeScript, Vite, MapLibre, VisQuill GDK) and its prepared data (`src/data/*.json`) |
| `scripts/prepare_data.py` | Builds the app's data from the shapefiles and traffic counts |
| `data/GIS/` | A9 road (OS Open Roads) and A9 collision shapefiles |
| `data/traffic/` | DfT annual average daily traffic counts for the A9, 2021–2025 |

The national collision files (DfT CSVs and the GB-wide collision shapefile)
are not included because they are too large for GitHub. The app does not need
them: the prepared data is already in `a9-app/src/data/`.

## Update the data

```bash
pip install pyshp pyproj
python scripts/prepare_data.py
```

Run it from the repository root after changing the shapefiles or adding a new
year of traffic counts.

## Data sources

- Collisions: [DfT STATS19 road safety data](https://www.gov.uk/government/statistical-data-sets/road-safety-open-data)
  (Open Government Licence v3.0). 2026 data are provisional.
- Traffic: [DfT road traffic statistics](https://roadtraffic.dft.gov.uk/) (OGL v3.0).
- Road: OS Open Roads. Contains OS data © Crown copyright and database right.
- Basemap: [OpenFreeMap](https://openfreemap.org/), © OpenMapTiles, © OpenStreetMap contributors.

## Licence

This project's own code is under the [MIT licence](LICENSE).

The app depends on the [VisQuill GDK](https://visquill.com/products/gdk),
installed from npm, which has its own licence: **free for non-commercial use
only**. The MIT licence does not cover it. Any commercial use of this app
needs a commercial VisQuill licence.
