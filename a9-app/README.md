# A9 Road Collisions

A standalone web app: the A9 from Polmont to Scrabster on a map, with a bar
histogram beside the road (one bar per stretch, height = number of collisions),
filters for severity and year, and collision dots you can click.

Built with the [VisQuill GDK](https://visquill.com/products/gdk) (SVG chart
overlay) and MapLibre (basemap and dots). Modelled on
[visquill.com/gallery/uk-a1](https://visquill.com/gallery/uk-a1).

## Run it

```bash
cd a9-app
npm install      # first time only
npm run dev      # opens http://localhost:5173
```

## Publish it

```bash
npm run build    # writes a static site to a9-app/dist/
```

Upload the contents of `dist/` to any static host (GitHub Pages, Netlify,
your own server). It uses relative paths, so it works from any folder.

## Update the data

The app reads `src/data/route.json` and `src/data/collisions.json`. They are
made from the shapefiles in `../data/GIS` by:

```bash
pip install pyshp pyproj
python scripts/prepare_data.py     # run from the A9_RoadTraffic folder
```

Re-run it after changing the shapefiles (e.g. a new year of STATS19 data).
Setting at the top of the script: `MAX_OFFSET` (how far a collision may be
from the road to count). The road's speed limits come from the DfT data: each part of the road
takes the limit recorded at the nearest collision.

### Traffic data (for collision rates)

`data/traffic/aadf-A9-YYYY.json` hold DfT annual average daily flows for the
A9's count points, downloaded from the DfT road traffic API:

```bash
curl -o data/traffic/aadf-A9-2025.json "https://roadtraffic.dft.gov.uk/api/average-annual-daily-flow?filter%5Broad_name%5D=A9&filter%5Byear%5D=2025&page%5Bsize%5D=250"
```

Add a file for a new year and re-run `prepare_data.py`. Rates are collisions
per 100 million vehicle-km: collisions ÷ (mean daily flow × 365 × km × years),
with the provisional year counted only up to its latest collision.

## Road changes (safety schemes)

`src/data/schemes.json` lists the safety schemes shown in the "Road changes"
layer. Each has a `status` (`done`, `construction` or `proposed`), either `at`
(a junction, `[lon, lat]`) or `from` and `to` (a stretch), a summary, facts
and source links. Add `changeDate` (`yyyy-mm-dd`) and `changeLabel` to get a
before-and-after comparison of collisions. Edit the file to add a scheme or
update its status; no code changes are needed. A link ending
`?scheme=<id>` opens that scheme's details.

## Where to change things

| What | Where |
|---|---|
| Bar size, side of the road, gap, how closely bars follow road bends (`ROAD_TOLERANCE`, `GUIDE_SMOOTHING`) | constants under "Chart layout" in `src/main.ts` |
| Collision zones (`ZONE_RADIUS_M`, `ZONE_MIN`), speed-limit colours (`SPEED_COLORS`) | `src/main.ts` |
| Severity colours, place names for tooltips | `SEVERITY`, `PLACES` in `src/main.ts` |
| Colours of route and bars, panel look | `src/styles.css` |
| Data lens: size (`LENS_RIM_PX`), bar length (`LENS_BAR_PX`), start position (`lensStart`) | `src/main.ts` |
| Hotspot outline margin (`ZONE_PAD_PX`, `ZONE_MIN_PAD_PX`) | `src/main.ts` |
| Title, text, sources | `index.html` |
| Basemap style | `style` option in `src/map-adapter.ts` |

## Licences

- This project's own code is under the MIT licence (see `LICENSE` in the
  repository root). That covers only the code written for this app.
- The app depends on the [VisQuill GDK](https://visquill.com/products/gdk)
  (`@visquill/visquill-gdk`, installed from npm), which has its own licence:
  **free for non-commercial use only**. It is not covered by the MIT licence.
  Any commercial use of this app needs a commercial VisQuill licence; see the
  GDK's LICENSE file (`node_modules/@visquill/visquill-gdk/LICENSE` after
  `npm install`) and [visquill.com](https://visquill.com).
- `src/map-adapter.ts` and the data lens in `src/lens/` are copied from
  visquill-lab (MIT).
- Data: DfT STATS19 (OGL v3.0); OS Open Roads (OGL, © Crown copyright);
  map tiles OpenFreeMap / OpenMapTiles / OpenStreetMap (ODbL).
