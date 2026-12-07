/**
 * A9 road collisions: a map of the A9 from Polmont to Scrabster with a
 * histogram beside the road. The route is cut into stretches of equal length
 * (shorter as you zoom in); each stretch with collisions gets a bar whose
 * height is its number of collisions.
 *
 * MapLibre draws the basemap. VisQuill draws, in SVG and re-projected on every
 * map frame: the route, the bars beside it, and the collision dots on top.
 *
 * Data comes from scripts/prepare_data.py (run it after changing the GIS data).
 */

import { Polylines, Bars, Circles, Offsets, Rectangles, Segments, Svg, Vectors,
         type RvgRectangle, type RvgCircle } from "@visquill/visquill-gdk"
import * as maplibregl from "maplibre-gl"
import { MapAdapter } from "./map-adapter"
import routeData from "./data/route.json"
import collisionData from "./data/collisions.json"
import schemeData from "./data/schemes.json"
import { createInteractiveLens, createProximityGroup, createSnapGroup,
         type ArcAssignment, type ArcLayoutFunction, type InteractiveLens } from "./lens/data-lens"
import type { BarPlotScheme, DataLensScheme } from "./lens/schemes"
import type { Lens } from "./lens/lens-kit"
import "./styles.css"

// ─── Data ──────────────────────────────────────────────────────────────────

interface Collision {
    id: string
    pos: number        // along the road: 0 = Polmont (south end), 1 = Scrabster (north end)
    lon: number
    lat: number
    year: number
    date: string
    severity: number   // 1 fatal, 2 serious, 3 slight
    vehicles: number
    casualties: number
    speedLimit: number
    // STATS19 codes (-1 = not recorded), decoded by CODES below
    time: string       // fraction of the day
    day: number
    roadType: number
    junction: number
    light: number
    weather: number
    surface: number
    special: number
    hazards: number
    urban: number
    police: number
}

const ROUTE      = routeData.coords as [number, number][]
// Traffic: DfT annual average daily flow (all motor vehicles) at each route
// point, from the nearest count point (mean of the years downloaded).
const AADF       = routeData.aadf as number[]
// Share of each year the collision data covers (the provisional year is partial).
const COVERAGE   = routeData.yearCoverage as Record<string, number>
// Label for the provisional year (all of its data is used).
const PROVISIONAL_YEAR = 2026, PROVISIONAL_LABEL = "January to November (provisional)"
const COLLISIONS = collisionData as Collision[]
const YEARS      = [...new Set(COLLISIONS.map(c => c.year))].sort()

const SEVERITY = [
    // Colour-blind-safe (ColorBrewer RdBu / BrBG): red, beige, blue. `edge` is a
    // darker shade for outlines; `ink` a shade with at least 4.5:1 contrast on white for text.
    { code: 1, name: "Fatal",   color: "#b2182b", edge: "#67001f", text: "#ffffff", ink: "#b2182b" },
    { code: 2, name: "Serious", color: "#dfc27d", edge: "#8c510a", text: "#3b2a06", ink: "#8c510a" },
    { code: 3, name: "Slight",  color: "#4393c3", edge: "#053061", text: "#ffffff", ink: "#2166ac" },
]

// STATS19 code lists (DfT road safety data guide).
const CODES: Record<string, Record<number, string>> = {
    day: { 1: "Sunday", 2: "Monday", 3: "Tuesday", 4: "Wednesday", 5: "Thursday", 6: "Friday", 7: "Saturday" },
    roadType: { 1: "Roundabout", 2: "One way street", 3: "Dual carriageway", 6: "Single carriageway", 7: "Slip road", 12: "One way street / slip road" },
    junction: { 0: "Not at or within 20 m of a junction", 1: "Roundabout", 2: "Mini-roundabout", 3: "T or staggered junction",
        5: "Slip road", 6: "Crossroads", 7: "More than 4 arms", 8: "Private drive or entrance", 9: "Other junction" },
    light: { 1: "Daylight", 4: "Darkness, lights lit", 5: "Darkness, lights unlit", 6: "Darkness, no lighting", 7: "Darkness, lighting unknown" },
    weather: { 1: "Fine", 2: "Raining", 3: "Snowing", 4: "Fine, high winds", 5: "Raining, high winds", 6: "Snowing, high winds", 7: "Fog or mist", 8: "Other" },
    surface: { 1: "Dry", 2: "Wet or damp", 3: "Snow", 4: "Frost or ice", 5: "Flood over 3 cm", 6: "Oil or diesel", 7: "Mud" },
    special: { 1: "Traffic signal out", 2: "Traffic signal defective", 3: "Sign or marking defective", 4: "Roadworks",
        5: "Road surface defective", 6: "Oil or diesel", 7: "Mud" },
    hazards: { 1: "Vehicle load on road", 2: "Other object on road", 3: "Previous accident", 4: "Dog on road",
        5: "Other animal on road", 6: "Pedestrian in carriageway (not injured)", 7: "Animal in carriageway" },
    urban: { 1: "Urban", 2: "Rural" },
    police: { 1: "Yes", 2: "No", 3: "No, reported by self-completion form" },
}

// Places along the A9, for "near …" in the tooltip.
const PLACES: [string, number, number][] = [
    ["Polmont", -3.715, 55.990], ["Stirling", -3.940, 56.120], ["Dunblane", -3.965, 56.186],
    ["Auchterarder", -3.700, 56.300], ["Perth", -3.437, 56.396], ["Dunkeld", -3.586, 56.565],
    ["Pitlochry", -3.735, 56.703], ["Blair Atholl", -3.850, 56.765], ["Drumochter", -4.230, 56.850],
    ["Dalwhinnie", -4.243, 56.935], ["Newtonmore", -4.125, 57.063], ["Kingussie", -4.052, 57.081],
    ["Aviemore", -3.829, 57.195], ["Carrbridge", -3.830, 57.282], ["Tomatin", -4.000, 57.330],
    ["Inverness", -4.224, 57.478], ["Alness", -4.259, 57.694], ["Tain", -4.053, 57.811],
    ["Dornoch", -4.030, 57.880], ["Golspie", -3.976, 57.972], ["Brora", -3.853, 58.009],
    ["Helmsdale", -3.656, 58.117], ["Dunbeath", -3.426, 58.250], ["Latheron", -3.370, 58.280],
    ["Thurso", -3.522, 58.593], ["Scrabster", -3.548, 58.611],
]

// Towns along the A9; sort = population, so larger towns win when labels overlap.
const TOWNS: { name: string, lon: number, lat: number, sort?: number }[] = [
    { name: "Polmont",      sort: 5040 },
    { name: "Stirling",     sort: 37910 },
    { name: "Dunblane",     sort: 8798 },
    { name: "Auchterarder", sort: 6061 },
    { name: "Perth",        sort: 47350 },
    { name: "Dunkeld",      sort: 1194 },
    { name: "Pitlochry",    sort: 2694 },
    { name: "Blair Atholl", sort: 650 },
    { name: "Dalwhinnie",   sort: 80 },
    { name: "Newtonmore",   sort: 1120 },
    { name: "Kingussie",    sort: 1470 },
    { name: "Aviemore",     sort: 3230 },
    { name: "Carrbridge",   sort: 708 },
    { name: "Tomatin",      sort: 183 },
    { name: "Inverness",    sort: 47790 },
    { name: "Alness",       sort: 5943 },
    { name: "Tain",         sort: 3548 },
    { name: "Dornoch",      sort: 1415 },
    { name: "Golspie",      sort: 1290 },
    { name: "Brora",        sort: 1210 },
    { name: "Helmsdale",    sort: 764 },
    { name: "Dunbeath" },
    { name: "Latheron" },
    { name: "Thurso",       sort: 7426 },
    { name: "Scrabster" },
].map(t => {
    const p = PLACES.find(q => q[0] === t.name)!
    return { ...t, lon: p[1], lat: p[2] }
})

// ─── Chart layout ──────────────────────────────────────────────────────────

const ROAD_TOLERANCE  = 6     // px: the direction guide stays this close to the road
const GUIDE_SMOOTHING = 3     // smoothing passes for the direction guide
// Zones: places with 5 or more collisions within ZONE_RADIUS_M.
const ZONE_RADIUS_M   = 500
const ZONE_MIN        = 5
const ZONE_PAD_PX     = 3     // hotspot outline: ZONE_PAD_PX × √collisions px around its collisions (5 → 7 px, 20 → 13 px)
const ZONE_MIN_PAD_PX = 8
const BAR_GAP         = 1     // px between neighbouring bars
const LEFT            = true  // bars on the left of the direction of travel (west)
// Stretch length follows the zoom: bars about BAR_TARGET_PX wide, rounded to
// one of STRETCHES_KM (100 m to 20 km).
const BAR_TARGET_PX   = 9
const STRETCHES_KM    = [0.1, 0.2, 0.5, 1, 2, 5, 10, 20]
// Gap between road and bars: OFFSET_M on the ground, kept within these px.
const OFFSET_M = 800, OFFSET_MIN_PX = 16, OFFSET_MAX_PX = 45
// Zoom from which the sidebar shows the "in view" graphic.
const IN_VIEW_ZOOM    = 8.5
// Collision points are shown only once the scale bar reads POINTS_SCALE_M or less.
const SCALE_PX = 120, POINTS_SCALE_M = 500
// In "rate" mode stretches are at least this long: over shorter ones a single
// collision gives a meaningless rate.
const RATE_MIN_KM     = 2

// ─── State ─────────────────────────────────────────────────────────────────

// Layers the "Layers" switches turn on and off.
const layers = { points: true, bars: true, zones: true, schemes: true, lens: true }

const state = {
    severities: new Set(SEVERITY.map(s => s.code)),
    years:      new Set(YEARS),
    binKm:      5,
    metric:     "count" as "count" | "rate",   // what bar height shows
}

interface Bin {
    from: number            // ratio along the road
    to: number
    counts: [number, number, number]  // fatal, serious, slight
    total: number
    rate: number            // collisions per 100 million vehicle-km
}
let bins: Bin[] = []        // only stretches with at least one collision
let maxValue = 1
const barValue = (b: Bin) => state.metric === "count" ? b.total : b.rate
const formatValue = (v: number) => state.metric === "count" ? String(v) : v < 10 ? v.toFixed(1) : String(Math.round(v))

// ─── Geography along the route ─────────────────────────────────────────────

const haversine = (a: [number, number], b: [number, number]) => {
    const R = 6371, rad = Math.PI / 180
    const dLat = (b[1] - a[1]) * rad, dLon = (b[0] - a[0]) * rad
    const h = Math.sin(dLat / 2) ** 2 + Math.cos(a[1] * rad) * Math.cos(b[1] * rad) * Math.sin(dLon / 2) ** 2
    return 2 * R * Math.asin(Math.sqrt(h))
}
const cumulative = [0]
for (let i = 1; i < ROUTE.length; i++) cumulative.push(cumulative[i - 1] + haversine(ROUTE[i - 1], ROUTE[i]))
const LENGTH_KM = cumulative[cumulative.length - 1]

/** The lon/lat at a ratio along the route. */
function routeAt(ratio: number): [number, number] {
    const d = ratio * LENGTH_KM
    let lo = 0, hi = cumulative.length - 1
    while (hi - lo > 1) {
        const mid = (lo + hi) >> 1
        if (cumulative[mid] <= d) lo = mid; else hi = mid
    }
    const t = (d - cumulative[lo]) / ((cumulative[hi] - cumulative[lo]) || 1)
    return [ROUTE[lo][0] + t * (ROUTE[hi][0] - ROUTE[lo][0]), ROUTE[lo][1] + t * (ROUTE[hi][1] - ROUTE[lo][1])]
}

/** Index of the route point at or before a ratio along the road. */
function routeIndex(ratio: number): number {
    const d = ratio * LENGTH_KM
    let lo = 0, hi = cumulative.length - 1
    while (hi - lo > 1) {
        const mid = (lo + hi) >> 1
        if (cumulative[mid] <= d) lo = mid; else hi = mid
    }
    return lo
}

/** Vehicle-km driven on the road between two ratios, per year of data. */
function vehicleKm(from: number, to: number): number {
    let sum = 0
    for (let i = routeIndex(from); i < cumulative.length - 1 && cumulative[i] < to * LENGTH_KM; i++) {
        const a = Math.max(cumulative[i], from * LENGTH_KM), b = Math.min(cumulative[i + 1], to * LENGTH_KM)
        if (b > a) sum += AADF[i] * (b - a)
    }
    return sum * 365
}

/** Years of data selected, counting the partial provisional year as a fraction. */
/** True once SCALE_PX on screen is under 2 × POINTS_SCALE_M, i.e. the scale bar reads POINTS_SCALE_M or less. */
function pointsVisible() {
    const lat = m.getCenter().lat * Math.PI / 180
    const metresPerPx = 40075016.686 * Math.cos(lat) / (512 * 2 ** m.getZoom())
    return metresPerPx * SCALE_PX < 2 * POINTS_SCALE_M
}
const yearsSelected = () => [...state.years].reduce((n, y) => n + (COVERAGE[y] ?? 1), 0)

/** Collisions per 100 million vehicle-km between two ratios along the road. */
function rateFor(count: number, from: number, to: number): number {
    const exposure = vehicleKm(from, to) * yearsSelected()
    return exposure > 0 ? count / exposure * 1e8 : 0
}

/** Mean daily traffic between two ratios along the road. */
const trafficFor = (from: number, to: number) =>
    Math.round(vehicleKm(from, to) / 365 / ((to - from) * LENGTH_KM || 1))

function nearestPlace(p: [number, number]): string {
    let best = PLACES[0][0], bestD = Infinity
    for (const [name, lon, lat] of PLACES) {
        const d = haversine(p, [lon, lat])
        if (d < bestD) { bestD = d; best = name }
    }
    return best
}

const isShown = (c: Collision) => state.severities.has(c.severity) && state.years.has(c.year)

const formatKm = (km: number) => km < 1 ? `${Math.round(km * 1000)} m` : `${km} km`

// ─── Road changes (safety schemes, from src/data/schemes.json) ─────────────

interface Scheme {
    id: string
    name: string
    place: string
    status: "done" | "construction" | "proposed"
    at?: [number, number]          // a junction or spot…
    from?: [number, number]        // …or a stretch of road
    to?: [number, number]
    changeDate?: string            // yyyy-mm-dd: when the change took effect, for before / after
    changeLabel?: string
    summary: string
    facts: [string, string][]
    sources: [string, string][]
}
const STATUS = {
    // All drawn as the same dashed band; the shade of purple shows the status (styles.css).
    done:         { name: "In place" },
    construction: { name: "Under construction" },
    proposed:     { name: "Proposed" },
}
const SCHEME_COLOR   = "#542788"   // dock header purple: apart from the teal road and red / beige / blue points
const SCHEME_POINT_M = 500         // collisions within this distance along the road count for a junction

/** Ratio along the route of the point on the road nearest a lon/lat. */
function posOf(p: [number, number]): number {
    const k = Math.cos(p[1] * Math.PI / 180)
    let best = 0, bestD = Infinity
    for (let i = 0; i < ROUTE.length - 1; i++) {
        const a = ROUTE[i], b = ROUTE[i + 1]
        const ax = (a[0] - p[0]) * k, ay = a[1] - p[1]
        const dx = (b[0] - a[0]) * k, dy = b[1] - a[1]
        const len = dx * dx + dy * dy
        const t = len ? Math.max(0, Math.min(1, -(ax * dx + ay * dy) / len)) : 0
        const d = (ax + t * dx) ** 2 + (ay + t * dy) ** 2
        if (d < bestD) { bestD = d; best = (cumulative[i] + t * (cumulative[i + 1] - cumulative[i])) / LENGTH_KM }
    }
    return best
}

const SCHEMES = (schemeData as Scheme[]).map(s => {
    const isPoint = !!s.at
    const a = posOf(s.at ?? s.from!), b = s.at ? a : posOf(s.to!)
    const pos0 = Math.min(a, b), pos1 = Math.max(a, b)
    // Range of road whose collisions belong to the scheme.
    const half = SCHEME_POINT_M / 1000 / LENGTH_KM
    const range: [number, number] = isPoint ? [Math.max(0, pos0 - half), Math.min(1, pos0 + half)] : [pos0, pos1]
    // The scheme's road on the map: a stretch follows the route.
    const path: [number, number][] = isPoint ? [routeAt(pos0)]
        : [routeAt(pos0), ...ROUTE.slice(routeIndex(pos0) + 1, routeIndex(pos1) + 1), routeAt(pos1)]
    return { ...s, isPoint, range, path }
})

const isoDate = (d: string) => d.split("/").reverse().join("-")    // dd/mm/yyyy → yyyy-mm-dd
const DATA_START = COLLISIONS.map(c => isoDate(c.date)).reduce((a, b) => a < b ? a : b)
const DATA_END   = COLLISIONS.map(c => isoDate(c.date)).reduce((a, b) => a > b ? a : b)
const yearsBetween = (a: string, b: string) => (Date.parse(b) - Date.parse(a)) / (365.25 * 864e5)
const formatDate = (iso: string) => new Date(iso).toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric" })

// ─── Mount ─────────────────────────────────────────────────────────────────

const container = document.getElementById("map") as HTMLDivElement
const { map, rvg } = MapAdapter.create(container, "a9-", { center: [-3.9, 57.3], zoom: 6, minZoom: 5 })
const m = map.map!

/** Metres per screen pixel at the map's current zoom (at latitude 57°). */
const metresPerPx = () => 40075016 * Math.cos(57 * Math.PI / 180) / (512 * 2 ** m.getZoom())

const lons = ROUTE.map(p => p[0]), lats = ROUTE.map(p => p[1])
const bounds: [[number, number], [number, number]] =
    [[Math.min(...lons), Math.min(...lats)], [Math.max(...lons), Math.max(...lats)]]
const panelWidth = () => window.innerWidth > 800 ? 380 : 0
const startPadding = () => ({ top: 40, bottom: 120, left: panelWidth() + 140, right: 60 })

// The map stays within Scotland and can't zoom out beyond the starting view
// (the whole A9). Both are worked out again when the window is resized.
const SCOTLAND: [[number, number], [number, number]] = [[-9.5, 54.3], [1.0, 61.2]]
function limitView() {
    const start = m.cameraForBounds(bounds, { padding: startPadding() })
    if (start?.zoom !== undefined) m.setMinZoom(start.zoom)
}
m.setMaxBounds(SCOTLAND)
limitView()
window.addEventListener("resize", limitView)
if (!location.hash) m.fitBounds(bounds, { padding: startPadding(), duration: 0 })

// ─── SVG layers: route, bars, labels, dots (last = on top) ─────────────────

const canvas    = rvg.canvas
// Road changes: a wide band along the scheme's stretch, under the road line.
const schemeLayer = canvas.layer("schemes-")
const schemeLines = SCHEMES.map(s => {
    if (s.isPoint) return null
    const line = schemeLayer.visuals.polyline(`line-${s.status}`)
    const el = Svg.get(line)
    el.style.pointerEvents = "visibleStroke"
    return line
})
const routeLayer = canvas.layer("route-")
const routeLine = routeLayer.visuals.polyline("line")

// Zones: a circle and a count per place where collisions gather.
interface Zone { lon: number, lat: number, radiusM: number, count: number, members: Collision[] }
let zones: Zone[] = []
const zoneLayer   = canvas.layer("zones-")
// Each hotspot is an outline around its collisions (GDK convex contour), so
// it shows the hotspot's shape along the road.
const zoneCircles = COLLISIONS.map((_, i) => {
    const circle = zoneLayer.visuals.polygon("zone")
    const el = Svg.get(circle)
    el.style.pointerEvents = "all"
    // Hover shows the zone in the dock; click keeps it there.
    el.addEventListener("mouseenter", () => { if (!dockPinned) showZoneDock(i, false) })
    el.addEventListener("mouseleave", () => { if (!dockPinned && dockZone === i) closeDock() })
    el.addEventListener("click", () => showZoneDock(i, true))
    return circle
})
const zoneLabels  = COLLISIONS.map(() => zoneLayer.text.label("", "zone-count"))

const barLayer  = canvas.layer("bars-")
const baseline  = barLayer.visuals.polyline("baseline")
// Never more stretches with collisions than collisions: one bar each at most.
const bars: RvgRectangle[] = COLLISIONS.map(() => barLayer.visuals.rectangle("bar"))
const labelLayer  = canvas.layer("labels-")
// A count label for every bar; those that would overlap a larger one are hidden.
const valueLabels = COLLISIONS.map(() => labelLayer.text.label("", "value"))

// Dots: slight first, fatal last, so the most severe are drawn on top.
// Towns along the A9 (TOWNS), right of the road
// (the bars are on the left), largest first so they win when labels overlap.
const townLayer  = canvas.layer("towns-")
const townOrder  = TOWNS.map((_, i) => i).sort((a, b) => (TOWNS[b].sort ?? 0) - (TOWNS[a].sort ?? 0))
const townDots   = TOWNS.map(() => townLayer.visuals.circle("town-dot"))
const townLabels = TOWNS.map(t => townLayer.text.label(t.name, "town"))

// Road changes: junction markers and names, above towns, below the points.
const markLayer    = canvas.layer("marks-")
const schemeMarks  = SCHEMES.map(s => s.isPoint ? markLayer.visuals.circle(`marker-${s.status}`) : null)
const schemeLabels = SCHEMES.map(s => markLayer.text.label(s.name, "label"))
SCHEMES.forEach((s, i) => {
    for (const v of [schemeLines[i], schemeMarks[i]]) {
        if (!v) continue
        const el = Svg.get(v)
        if (v === schemeMarks[i]) el.style.pointerEvents = "all"
        el.addEventListener("mouseenter", () => {
            tooltip.innerHTML = `<strong>${s.name}</strong><br>${STATUS[s.status].name} · click for details`
            tooltip.hidden = false
        })
        el.addEventListener("mousemove", e => {
            tooltip.style.left = `${e.clientX + 14}px`
            tooltip.style.top  = `${e.clientY + 14}px`
        })
        el.addEventListener("mouseleave", () => { tooltip.hidden = true })
        el.addEventListener("click", () => showSchemeDock(i))
    }
})

const dotLayer = canvas.layer("dots-")
const dotOrder = COLLISIONS.map((_, i) => i).sort((a, b) => COLLISIONS[b].severity - COLLISIONS[a].severity)
const dots: RvgCircle[] = []
for (const i of dotOrder) {
    const c = COLLISIONS[i]
    const dot = dotLayer.visuals.circle("dot")
    const el = Svg.get(dot)
    el.style.fill   = SEVERITY[c.severity - 1].color
    el.style.stroke = SEVERITY[c.severity - 1].edge
    el.style.pointerEvents = "all"
    el.addEventListener("click", () => showDock(c))
    dots[i] = dot
}

// ─── Data lens (VisQuill blueprint, src/lens) ──────────────────────────────
// Two lenses that share one circle: severity and year of the collisions
// under it. Drag the handle in the middle to move it over the map; pull the
// two apart and each becomes its own lens.

const LENS_RIM_PX = 70        // collisions within this many px of the centre count
const LENS_BAR_PX = 60        // tallest bar
const LENS_PLOT_GAP = 30      // px from the rim (title) out to the category names, so they never overlap

const lensPlot = (aspect: string, categories: { style: string, name: string }[]): BarPlotScheme => ({
    type: "bar-plot",
    aspect,
    offset: LENS_PLOT_GAP,
    barWidth: 16,
    barOffset: 6,
    baselineStyle: "baseline",
    categories,
    barCaptions: { style: "caption", autoFlip: true },
    valueLabels: { style: "value", autoFlip: true, distance: 9 },
})
const lensBase = (variable: string, title: string, plot: BarPlotScheme, x: number, y: number): DataLensScheme => ({
    variable,
    rimRadius: LENS_RIM_PX,
    radialSpan: Math.PI,
    rimStyle: "rim",
    innerRadius: 8,
    outerRadius: 110,
    initialAspect: plot.aspect,
    location: { x, y },
    // Title on the rim; the plot (category names and bars) sits LENS_PLOT_GAP px further out.
    title: { text: title, style: "title", minLength: 40, minRadius: 40 },
    plots: [plot],
    onCollapse: { rimRadius: 20, innerRadius: 10, outerRadius: 10 },
})

/** Splits the circle equally between the lenses of a group (a lone lens gets the top half). */
const equalArcs: ArcLayoutFunction = (component: Lens[], arcGap = 0.05): ArcAssignment[] => {
    if (component.length === 1) return [{ lens: component[0], radialSpan: Math.PI, anchorAngle: -Math.PI / 2 }]
    const gapTotal = Math.PI * 2 * arcGap
    const span = (Math.PI * 2 - gapTotal) / component.length
    let cursor = Math.PI / 2 - span / 2 + Math.PI      // first lens centred at the top
    return component.map(lens => {
        const a = { lens, radialSpan: span, anchorAngle: -cursor }
        cursor -= span + gapTotal / component.length
        return a
    })
}

const lensLayer = canvas.layer("lens-")
const lensStart = () => ({ x: container.clientWidth - 260, y: container.clientHeight - 230 })
const lenses: InteractiveLens[] = [
    createInteractiveLens(lensLayer, lensBase("severity", "Severity",
        lensPlot("severity", SEVERITY.map(sv => ({ style: `sev-${sv.code}`, name: sv.name }))), lensStart().x, lensStart().y), "handle"),
    createInteractiveLens(lensLayer, lensBase("year", "Year",
        lensPlot("year", YEARS.map(y => ({ style: "year", name: `'${String(y).slice(2)}` }))), lensStart().x, lensStart().y), "handle"),
]
createProximityGroup(lensLayer, lenses, { threshold: 100, arcGap: 0.05, animationDuration: 600, arcLayout: equalArcs })
createSnapGroup(lensLayer, lenses, { snapDistance: 50, unsnapDistance: 75 })
for (const lens of lenses) {
    Svg.get(lens.handle).style.pointerEvents = "all"
    map.trackHandle(lens.handle)
}
// Total in the middle of each lens.
const lensTotals = lenses.map(() => lensLayer.text.label("", "total"))

/** Fills the lens bars from the collisions under each lens. */
function updateLenses() {
    lenses.forEach((lens, k) => {
        const visible = layers.lens
        Svg.get(lens.handle).style.display = visible ? "" : "none"
        lens.plots.forEach(plot => { plot.layer.mounted.value = visible })
        lensTotals[k].mounted.value = visible
        if (!visible) return
        const centre = { x: lens.location.x, y: lens.location.y }
        const under = COLLISIONS.filter(c => {
            if (!isShown(c)) return false
            const p = m.project([c.lon, c.lat])
            return Math.hypot(p.x - centre.x, p.y - centre.y) <= LENS_RIM_PX
        })
        const counts = k === 0
            ? SEVERITY.map(sv => under.filter(c => c.severity === sv.code).length)
            : YEARS.map(y => under.filter(c => c.year === y).length)
        const max = Math.max(1, ...counts)
        lens.plots[0].bars.forEach((bar, i) => {
            const h = counts[i] / max * LENS_BAR_PX
            if (bar.height.value !== h) bar.height.value = h
            if (bar.valueLabel) bar.valueLabel.value = counts[i] ? String(counts[i]) : ""
        })
        lensTotals[k].value = k === 0 ? `${under.length}` : ""
        Vectors.copy(centre, lensTotals[k])
    })
}

// ─── Hover on bars ─────────────────────────────────────────────────────────

const tooltip = document.getElementById("tooltip") as HTMLDivElement
let hovered = -1

bars.forEach((bar, i) => {
    const el = Svg.get(bar)
    el.style.pointerEvents = "all"
    el.addEventListener("mouseenter", () => setHovered(i))
    el.addEventListener("mousemove", e => {
        tooltip.style.left = `${e.clientX + 14}px`
        tooltip.style.top  = `${e.clientY + 14}px`
    })
    el.addEventListener("mouseleave", () => setHovered(-1))
})

let highlighted: number[] = []
function setHovered(i: number) {
    if (hovered >= 0) bars[hovered].applyStyleDirective("@class-remove hover")
    for (const k of highlighted) dots[k].applyStyleDirective("@class-remove hl")
    highlighted = []
    hovered = i
    if (i < 0 || i >= bins.length) { tooltip.hidden = true; return }

    bars[i].applyStyleDirective("@class hover")
    const b = bins[i]
    tooltip.innerHTML =
        `<strong>${b.total} collision${b.total === 1 ? "" : "s"}</strong> in ${formatKm(state.binKm)} ` +
        `near ${nearestPlace(routeAt((b.from + b.to) / 2))}<br>` +
        SEVERITY.map((s, k) => `<span class="swatch" style="background:${s.color}"></span>${b.counts[k]} ${s.name.toLowerCase()}`).join(" · ") +
        `<br>${b.rate.toFixed(1)} per 100M vehicle-km · ${trafficFor(b.from, b.to).toLocaleString()} vehicles/day`
    tooltip.hidden = false
    COLLISIONS.forEach((c, k) => {
        if (isShown(c) && c.pos >= b.from && c.pos < b.to) { dots[k].applyStyleDirective("@class hl"); highlighted.push(k) }
    })
}

// ─── Draw on every map frame ───────────────────────────────────────────────

/**
 * Removes the loops a parallel line makes on the inside of tight bends (e.g.
 * the roundabout at Nigg): where the line crosses itself, the part between
 * the two crossing segments is cut out and the line continues from the
 * crossing point. Looks WINDOW segments ahead.
 */
function untangle(pts: { x: number, y: number }[], window = 200): { x: number, y: number }[] {
    if (pts.length < 4) return pts
    const out = [pts[0]]
    let i = 0
    while (i < pts.length - 1) {
        const a = out[out.length - 1], b = pts[i + 1]
        let found = false
        // Furthest crossing first, so nested loops are cut in one go.
        for (let j = Math.min(pts.length - 2, i + window); j >= i + 2; j--) {
            const c = pts[j], d = pts[j + 1]
            const den = (b.x - a.x) * (d.y - c.y) - (b.y - a.y) * (d.x - c.x)
            if (den === 0) continue
            const t = ((c.x - a.x) * (d.y - c.y) - (c.y - a.y) * (d.x - c.x)) / den
            const u = ((c.x - a.x) * (b.y - a.y) - (c.y - a.y) * (b.x - a.x)) / den
            if (t > 0 && t < 1 && u > 0 && u < 1) {
                out.push({ x: a.x + t * (b.x - a.x), y: a.y + t * (b.y - a.y) })
                i = j          // continue along segment j from the crossing
                found = true
                break
            }
        }
        if (!found) { out.push(b); i++ }
    }
    return out
}

/** Stretch length for the current zoom and bar measure. */
function pickStretchKm(): number {
    const target = BAR_TARGET_PX * metresPerPx() / 1000
    const km = STRETCHES_KM.reduce((best, s) =>
        Math.abs(Math.log(s / target)) < Math.abs(Math.log(best / target)) ? s : best)
    return state.metric === "rate" ? Math.max(km, RATE_MIN_KM) : km
}

map.onRender(() => {
    // Stretch length for this zoom: rebin when it changes.
    const wanted = pickStretchKm()
    if (wanted !== state.binKm) { state.binKm = wanted; rebin() }

    const mpp   = metresPerPx()
    const frame = container.getBoundingClientRect()
    const near  = (p: { x: number, y: number }, margin: number) =>
        p.x > -margin && p.y > -margin && p.x < frame.width + margin && p.y < frame.height + margin

    const screen = ROUTE.map(p => m.project(p))
    Polylines.copy(screen, routeLine)

    // Road changes: bands along stretches, markers at junctions.
    const schemeAnchors: ({ x: number, y: number } | null)[] = SCHEMES.map((s, i) => {
        const pts = s.path.map(p => m.project(p))
        const mid = pts[Math.floor(pts.length / 2)]
        const show = layers.schemes && pts.some(p => near(p, 20))
        const line = schemeLines[i], mark = schemeMarks[i]
        if (line) { line.mounted.value = show; if (show) Polylines.copy(pts, line) }
        if (mark) { mark.mounted.value = show; if (show) Circles.circleAt(pts[0], 7, mark) }
        return show ? mid : null
    })

    // Hotspots: a smooth outline around their collisions; more collisions, wider margin.
    const zoneTops: { x: number, y: number }[] = []
    zoneCircles.forEach((outline, i) => {
        const z = zones[i]
        const pad = z ? Math.max(ZONE_MIN_PAD_PX, ZONE_PAD_PX * Math.sqrt(z.count)) : 0
        const pts = z ? z.members.map(c => m.project([c.lon, c.lat])) : []
        const show = layers.zones && !!z && pts.some(p => near(p, pad + 40))
        outline.mounted.value = show
        if (!show) return
        Offsets.convexContour(pts.map(p => ({ x: p.x, y: p.y })), pad, 4, outline)
        let top = { x: 0, y: Infinity }
        for (const v of outline) if (v.y < top.y) top = { x: v.x, y: v.y }
        zoneTops[i] = { x: top.x, y: top.y - 9 }
    })
    // Direction guide: the road on screen, simplified and smoothed but never
    // more than ROAD_TOLERANCE px from it, so small wiggles don't scatter the bars.
    const guide  = Polylines.smooth(Polylines.simplify(screen, ROAD_TOLERANCE), GUIDE_SMOOTHING)
    const offset = Math.min(OFFSET_MAX_PX, Math.max(OFFSET_MIN_PX, OFFSET_M / mpp))
    // The line the bars stand on: parallel to the guide, without self-crossings.
    const line = untangle([...Polylines.parallel(guide, offset, LEFT)].map(v => ({ x: v.x, y: v.y })))
    Polylines.copy(line, baseline)
    baseline.mounted.value = layers.bars

    const width  = Math.max(1.5, state.binKm * 1000 / mpp - BAR_GAP)
    const maxBar = Math.min(170, Math.max(70, 70 + 15 * (m.getZoom() - 6)))   // grows with zoom

    const tops: { x: number, y: number }[] = []
    bars.forEach((bar, i) => {
        const b = bins[i]
        const road = b && m.project(routeAt((b.from + b.to) / 2))
        const show = layers.bars && !!b && near(road, maxBar + offset)
        bar.mounted.value = show
        if (!show) return
        // Beside the road on the guide, then onto the untangled line.
        const beside = Polylines.pointBeside(guide, Polylines.closestPosition(guide, road), offset, LEFT)
        const r    = Polylines.closestPosition(line, beside)
        const foot = Polylines.pointAt(line, r)
        const dir  = Polylines.directionAt(line, r)
        Bars.fromPin({ x: foot.x, y: foot.y, dx: dir.x, dy: dir.y }, width, (barValue(b) / maxValue) * maxBar, LEFT, bar)
        // 12 px beyond the middle of the bar's top side, for the value labels.
        const top = Segments.midPoint(Rectangles.topSide(bar))
        const bottom = Segments.midPoint(Rectangles.bottomSide(bar))
        const k = 12 / (Math.hypot(top.x - bottom.x, top.y - bottom.y) || 1)
        tops[i] = { x: top.x + (top.x - bottom.x) * k, y: top.y + (top.y - bottom.y) * k }
    })

    // Count labels, largest bars first; skip a label that would overlap one
    // already placed (boxes of about 7 px per digit by 14 px).
    const placed: { x: number, y: number, w: number }[] = []
    const free = (t: { x: number, y: number }, w: number) =>
        !placed.some(q => Math.abs(q.x - t.x) < (q.w + w) / 2 && Math.abs(q.y - t.y) < 14)
    // Zone counts first (largest zones first: zones are found in that order).
    zoneLabels.forEach((label, i) => {
        const t = zoneTops[i], w = 7 * label.value.length + 6
        label.mounted.value = !!t && free(t, w)
        if (!label.mounted.value) return
        placed.push({ ...t, w })
        Vectors.copy(t, label)
    })
    // Road-change names next, 12 px right of the scheme.
    schemeLabels.forEach((label, i) => {
        const p = schemeAnchors[i]
        const w = 6.4 * label.value.length
        const at = p && { x: p.x + 12, y: p.y }
        label.mounted.value = !!at && free({ x: at.x + w / 2, y: at.y }, w)
        if (!label.mounted.value || !at) return
        placed.push({ x: at.x + w / 2, y: at.y, w })
        Vectors.copy(at, label)
    })
    // Towns next, largest first: label starts 8 px right of the town.
    for (const i of townOrder) {
        const t = TOWNS[i]
        const p = m.project([t.lon, t.lat])
        const label = townLabels[i]
        const w = 6.2 * label.value.length
        const at = { x: p.x + 8, y: p.y }
        const show = near(p, 0) && free({ x: at.x + w / 2, y: at.y }, w)
        townDots[i].mounted.value = near(p, 5)
        label.mounted.value = show
        if (townDots[i].mounted.value) Circles.circleAt(p, 3, townDots[i])
        if (!show) continue
        placed.push({ x: at.x + w / 2, y: at.y, w })
        Vectors.copy(at, label)
    }
    const order = bins.map((_, i) => i).sort((a, b) => barValue(bins[b]) - barValue(bins[a]))
    valueLabels.forEach(label => { label.mounted.value = false })
    for (const i of order) {
        const t = tops[i]
        if (!t) continue
        const text = formatValue(barValue(bins[i]))
        const w = 7 * text.length + 6
        if (!free(t, w)) continue
        placed.push({ ...t, w })
        valueLabels[i].value = text
        valueLabels[i].mounted.value = true
        Vectors.copy(t, valueLabels[i])
    }

    // Dots on top, a little larger as you zoom in.
    const pointsOn = pointsVisible()
    const radius = Math.min(7, Math.max(2.5, 2 + (m.getZoom() - 6) * 0.8))
    COLLISIONS.forEach((c, i) => {
        const p = m.project([c.lon, c.lat])
        const show = layers.points && pointsOn && isShown(c) && near(p, 10)
        dots[i].mounted.value = show
        if (show) Circles.circleAt(p, radius, dots[i])
    })
    updateLenses()
})

// ─── Binning ───────────────────────────────────────────────────────────────

function rebin() {
    const n = Math.max(1, Math.round(LENGTH_KM / state.binKm))
    const byIndex = new Map<number, Bin>()
    for (const c of COLLISIONS) {
        if (!isShown(c)) continue
        const k = Math.min(n - 1, Math.floor(c.pos * n))
        let b = byIndex.get(k)
        if (!b) { b = { from: k / n, to: (k + 1) / n, counts: [0, 0, 0], total: 0, rate: 0 }; byIndex.set(k, b) }
        b.counts[c.severity - 1]++
        b.total++
    }
    bins = [...byIndex.values()]
    for (const b of bins) b.rate = rateFor(b.total, b.from, b.to)
    maxValue = Math.max(state.metric === "count" ? 1 : 0.1, ...bins.map(barValue))

    document.getElementById("scale-note")!.textContent =
        `Stretch length ${formatKm(state.binKm)} (changes with zoom). Tallest bar: ` +
        (state.metric === "count"
            ? `${maxValue} collision${maxValue === 1 ? "" : "s"}.`
            : `${formatValue(maxValue)} collisions per 100 million vehicle-km.`) +
        (pointsVisible() ? "" : ` Collision points appear when the scale bar reads ${POINTS_SCALE_M} m.`)
    setHovered(-1)
}

/**
 * Zones: repeatedly take the collision with the most others within
 * ZONE_RADIUS_M; if that is at least ZONE_MIN, they form a zone (circle around
 * their mean position) and are set aside.
 */
function findZones(): Zone[] {
    const kx = 111320 * Math.cos(57 * Math.PI / 180), ky = 110540   // metres per degree
    let left = COLLISIONS.filter(isShown).map(c => ({ c, x: c.lon * kx, y: c.lat * ky }))
    const result: Zone[] = []
    for (;;) {
        let best: typeof left = []
        for (const a of left) {
            const around = left.filter(b => Math.hypot(a.x - b.x, a.y - b.y) <= ZONE_RADIUS_M)
            if (around.length > best.length) best = around
        }
        if (best.length < ZONE_MIN) return result
        const x = best.reduce((s, p) => s + p.x, 0) / best.length
        const y = best.reduce((s, p) => s + p.y, 0) / best.length
        const radiusM = Math.max(250, ...best.map(p => Math.hypot(p.x - x, p.y - y))) + 120
        result.push({ lon: x / kx, lat: y / ky, radiusM, count: best.length, members: best.map(p => p.c) })
        left = left.filter(p => !best.includes(p))
    }
}

/** Share (0–1) of collisions matching `test` among those where the field is recorded. */
function share(list: Collision[], known: (c: Collision) => boolean, test: (c: Collision) => boolean) {
    const k = list.filter(known)
    return { n: k.length, p: k.length ? k.filter(test).length / k.length : 0 }
}

/** Factors compared between a zone and the whole A9 ("what stands out"). */
const FACTORS: { name: string, known: (c: Collision) => boolean, test: (c: Collision) => boolean }[] = [
    { name: "In darkness",          known: c => c.light > 0,                    test: c => c.light >= 4 },
    { name: "Wet, icy or snowy road", known: c => c.surface > 0,               test: c => c.surface >= 2 },
    { name: "Rain, snow, fog or wind", known: c => c.weather >= 1 && c.weather <= 8, test: c => c.weather >= 2 && c.weather <= 7 },
    { name: "At or near a junction", known: c => c.junction >= 0,               test: c => c.junction > 0 },
    { name: "70 mph limit",         known: c => c.speedLimit > 0,               test: c => c.speedLimit === 70 },
    { name: "Single carriageway",   known: c => c.roadType > 0 && c.roadType !== 9, test: c => c.roadType === 6 },
    { name: "At the weekend",       known: c => c.day > 0,                      test: c => c.day === 1 || c.day === 7 },
    { name: "Two or more vehicles", known: c => c.vehicles > 0,                 test: c => c.vehicles >= 2 },
    { name: "Fatal or serious",     known: () => true,                          test: c => c.severity <= 2 },
]

function refresh() {
    rebin()
    const a9Rate = rateFor(COLLISIONS.filter(isShown).length, 0, 1)
    document.getElementById("metric-note")!.textContent = state.metric === "rate"
        ? `Rate = collisions ÷ traffic (DfT average daily flow) × length × years. A9 average: ${a9Rate.toFixed(1)} per 100 million vehicle-km.`
        : `A9 average: ${a9Rate.toFixed(1)} collisions per 100 million vehicle-km.`
    if (dockZone >= 0) closeDock()
    zones = findZones()
    zoneLabels.forEach((label, i) => { label.value = zones[i] ? String(zones[i].count) : "" })
    document.getElementById("zone-note")!.textContent = zones.length
        ? `${zones.length} zone${zones.length === 1 ? "" : "s"} with ${ZONE_MIN} or more collisions within ${ZONE_RADIUS_M} m.`
        : `No place has ${ZONE_MIN} or more collisions within ${ZONE_RADIUS_M} m.`
    const shown = COLLISIONS.filter(isShown)
    const bySeverity = SEVERITY.map(s => shown.filter(c => c.severity === s.code).length)
    document.getElementById("stats")!.innerHTML =
        `<div><b>${shown.length}</b> collisions</div>` +
        SEVERITY.map((s, k) => `<div><b style="color:${s.ink}">${bySeverity[k]}</b> ${s.name.toLowerCase()}</div>`).join("")
    updateInView()
    m.triggerRepaint()
}

// ─── Sidebar: collisions in the current view ───────────────────────────────

const inView = document.getElementById("in-view")!
function updateInView() {
    if (m.getZoom() < IN_VIEW_ZOOM) {
        inView.innerHTML = `<p class="note">Zoom in to see the collisions in view.</p>`
        return
    }
    const b = m.getBounds()
    const list = COLLISIONS.filter(c => isShown(c) && b.contains([c.lon, c.lat]))
    const n = list.length
    const sev = SEVERITY.map(s => ({ ...s, count: list.filter(c => c.severity === s.code).length }))
    const perYear = YEARS.map(y => ({ y, count: list.filter(c => c.year === y).length }))
    const maxYear = Math.max(1, ...perYear.map(p => p.count))
    inView.innerHTML =
        `<div class="in-view-total"><b>${n}</b> collision${n === 1 ? "" : "s"} in view</div>` +
        `<div class="stack">` +
        sev.map(s => s.count ? `<span style="flex:${s.count};background:${s.color}" title="${s.count} ${s.name.toLowerCase()}"></span>` : "").join("") +
        `</div>` +
        `<div class="stack-legend">` + sev.map(s => `<span><span class="swatch" style="background:${s.color}"></span>${s.count} ${s.name.toLowerCase()}</span>`).join("") + `</div>` +
        `<div class="years">` +
        perYear.map(p => `<div class="year"><span class="count">${p.count || ""}</span>` +
            `<span class="col" style="height:${(p.count / maxYear) * 48}px"></span><span class="label">${String(p.y).slice(2)}</span></div>`).join("") +
        `</div>`
}
m.on("moveend", updateInView)

// ─── Docked collision details ──────────────────────────────────────────────

const dock = document.getElementById("dock")!
let docked: number = -1       // collision shown in the dock
let dockZone: number = -1     // zone shown in the dock
let dockPinned = false        // false while only hovering a zone
let dockScheme = -1           // road change shown in the dock

function closeDock() {
    dock.hidden = true
    if (docked >= 0) dots[docked].applyStyleDirective("@class-remove selected")
    if (dockZone >= 0) zoneCircles[dockZone].applyStyleDirective("@class-remove zone-hot")
    if (dockScheme >= 0) {
        schemeLines[dockScheme]?.applyStyleDirective("@class-remove hot")
        schemeMarks[dockScheme]?.applyStyleDirective("@class-remove hot")
    }
    docked = dockZone = dockScheme = -1
    dockPinned = false
}

function openDock(html: string, fg: string) {
    dock.innerHTML = `<button class="close" aria-label="Close" style="color:${fg}">×</button>` + html
    dock.hidden = false
    dock.querySelector(".close")!.addEventListener("click", closeDock)
}

function showDock(c: Collision) {
    closeDock()
    dockPinned = true
    docked = COLLISIONS.indexOf(c)
    dots[docked].applyStyleDirective("@class selected")

    const sev  = SEVERITY[c.severity - 1]
    const code = (field: keyof typeof CODES, v: number) => CODES[field][v]
    const time = (() => {
        const f = Number(c.time)
        if (!isFinite(f)) return c.time
        const mins = Math.round(f * 24 * 60)
        return `${String(Math.floor(mins / 60) % 24).padStart(2, "0")}:${String(mins % 60).padStart(2, "0")}`
    })()
    const rows: [string, string | undefined][] = [
        ["Date", `${code("day", c.day) ?? ""} ${c.date}`],
        ["Time", time],
        ["Vehicles", String(c.vehicles)],
        ["Casualties", String(c.casualties)],
        ["Speed limit", c.speedLimit > 0 ? `${c.speedLimit} mph` : undefined],
        ["Road type", code("roadType", c.roadType)],
        ["Junction", code("junction", c.junction)],
        ["Light", code("light", c.light)],
        ["Weather", code("weather", c.weather)],
        ["Road surface", code("surface", c.surface)],
        ["Special conditions", code("special", c.special)],
        ["Hazards", code("hazards", c.hazards)],
        ["Area", code("urban", c.urban)],
        ["Police attended", code("police", c.police)],
        ["Near", nearestPlace([c.lon, c.lat])],
        ["Reference", c.id],
    ]
    openDock(
        `<div class="dock-severity" style="background:${sev.color};color:${sev.text}">${sev.name} collision</div>` +
        `<table>${rows.filter(([, v]) => v).map(([k, v]) => `<tr><th>${k}</th><td>${v}</td></tr>`).join("")}</table>` +
        `<p class="note">Source: DfT STATS19.</p>`, sev.text)
}

/** The dock for a zone: severity of each incident and the casualties. */
function showZoneDock(i: number, pin: boolean) {
    const z = zones[i]
    if (!z) return
    closeDock()
    dockZone = i
    dockPinned = pin
    zoneCircles[i].applyStyleDirective("@class zone-hot")

    const list = [...z.members].sort((a, b) => a.severity - b.severity || b.date.split("/").reverse().join("").localeCompare(a.date.split("/").reverse().join("")))
    const per = SEVERITY.map(s => {
        const of = list.filter(c => c.severity === s.code)
        return { ...s, count: of.length, casualties: of.reduce((n, c) => n + c.casualties, 0) }
    })
    const casualties = list.reduce((n, c) => n + c.casualties, 0)
    const vehicles   = list.reduce((n, c) => n + c.vehicles, 0)
    const worst = SEVERITY[list[0].severity - 1]
    // Rate over the road length the zone covers (spread of its members, at least 1 km).
    const ps = list.map(c => c.pos).sort((a, b) => a - b)
    const half = Math.max(0.5 / LENGTH_KM, (ps[ps.length - 1] - ps[0]) / 2 + 0.1 / LENGTH_KM)
    const mid = (ps[0] + ps[ps.length - 1]) / 2
    const zRate  = rateFor(list.length, Math.max(0, mid - half), Math.min(1, mid + half))
    const a9Rate = rateFor(COLLISIONS.filter(isShown).length, 0, 1)
    const all = COLLISIONS.filter(isShown)
    const factors = FACTORS.map(f => ({ name: f.name, zone: share(list, f.known, f.test), a9: share(all, f.known, f.test) }))
        .filter(f => f.zone.n >= 3)
        .map(f => ({ ...f, diff: f.zone.p - f.a9.p }))
        .sort((a, b) => b.diff - a.diff)
    const pct = (p: number) => `${Math.round(p * 100)}%`

    openDock(
        `<div class="dock-severity" style="background:${worst.color};color:${worst.text}">Hotspot near ${nearestPlace([z.lon, z.lat])}</div>` +
        `<div class="zone-summary">` +
        `<div class="zone-figures"><div><b>${z.count}</b>collisions</div><div><b>${casualties}</b>casualties</div><div><b>${vehicles}</b>vehicles</div></div>` +
        `<div class="zone-rate"><b>${zRate.toFixed(1)}</b> collisions per 100M vehicle-km ` +
        `<span class="${zRate > a9Rate * 1.5 ? "hi" : ""}">(${(zRate / a9Rate).toFixed(1)}× the A9 average of ${a9Rate.toFixed(1)})</span><br>` +
        `<span class="note">Traffic ${trafficFor(Math.max(0, mid - half), Math.min(1, mid + half)).toLocaleString()} vehicles/day</span></div>` +
        `<h3>What stands out</h3>` +
        `<div class="factors">` + factors.map(f =>
            `<div class="factor${f.diff >= 0.15 ? " out" : ""}"><span class="f-name">${f.name}</span>` +
            `<span class="f-bars"><span class="f-zone" style="width:${f.zone.p * 100}%"></span><span class="f-a9" style="width:${f.a9.p * 100}%"></span></span>` +
            `<span class="f-val">${pct(f.zone.p)} <small>vs ${pct(f.a9.p)}</small></span></div>`).join("") +
        `</div><p class="note">Dark bar: this zone. Light bar: whole A9. Highlighted: 15 points or more above the A9.</p>` +
        `<h3>Severity</h3>` +
        per.map(s => `<div class="sev-row"><span class="swatch" style="background:${s.color}"></span>` +
            `<span class="sev-name">${s.name}</span><b>${s.count}</b>` +
            `<span class="sev-cas">${s.casualties} casualt${s.casualties === 1 ? "y" : "ies"}</span></div>`).join("") +
        `<h3>Casualties by severity</h3>` +
        `<div class="stack">` + per.map(s => s.casualties ? `<span style="flex:${s.casualties};background:${s.color}" title="${s.casualties}"></span>` : "").join("") + `</div>` +
        `<h3>Incidents</h3>` +
        `<table class="incidents">` +
        list.map(c => `<tr data-id="${c.id}"><td><span class="swatch" style="background:${SEVERITY[c.severity - 1].color}"></span>${SEVERITY[c.severity - 1].name}</td>` +
            `<td>${c.date}</td><td>${c.casualties} cas.</td></tr>`).join("") +
        `</table>` +
        `<p class="note">Within about ${Math.round(z.radiusM / 10) * 10} m. ${pin ? "Click an incident for details." : "Click the zone to keep this open."}</p>` +
        `</div>`, worst.text)
    dock.querySelectorAll<HTMLTableRowElement>(".incidents tr").forEach(row =>
        row.addEventListener("click", () => {
            const c = COLLISIONS.find(c => c.id === row.dataset.id)
            if (c) showDock(c)
        }))
}

/** Collisions per 100 million vehicle-km over a stretch and a number of years. */
function rateOver(count: number, from: number, to: number, years: number): number {
    const exposure = vehicleKm(from, to) * years
    return exposure > 0 ? count / exposure * 1e8 : 0
}

/** The dock for a road change: what it is, the collisions there, and before / after. */
function showSchemeDock(i: number) {
    const s = SCHEMES[i]
    closeDock()
    dockPinned = true
    dockScheme = i
    schemeLines[i]?.applyStyleDirective("@class hot")
    schemeMarks[i]?.applyStyleDirective("@class hot")

    // All years (so before / after can be compared); the severity filter applies.
    const [from, to] = s.range
    const bySeverity = (c: Collision) => state.severities.has(c.severity)
    const list = COLLISIONS.filter(c => bySeverity(c) && c.pos >= from && c.pos <= to)
    const per = SEVERITY.map(sv => ({ ...sv, count: list.filter(c => c.severity === sv.code).length }))
    const casualties = list.reduce((n, c) => n + c.casualties, 0)
    const allYears = YEARS.reduce((n, y) => n + (COVERAGE[y] ?? 1), 0)
    const rate = rateOver(list.length, from, to, allYears)
    const a9   = rateOver(COLLISIONS.filter(bySeverity).length, 0, 1, allYears)
    const perYear = YEARS.map(y => ({ y, count: list.filter(c => c.year === y).length }))
    const maxYear = Math.max(1, ...perYear.map(p => p.count))
    const where = s.isPoint ? `within ${SCHEME_POINT_M} m along the road` : `on this ${((to - from) * LENGTH_KM).toFixed(1)} km stretch`

    let change = ""
    if (s.changeDate && s.changeDate <= DATA_START) {
        change = `<h3>Before and after</h3><p class="note">The change (${s.changeLabel ?? "change"}, ${formatDate(s.changeDate)}) ` +
            `came before this data starts, so all collisions shown are after it.</p>`
    } else if (s.changeDate && s.changeDate < DATA_END) {
        const before = list.filter(c => isoDate(c.date) < s.changeDate!).length
        const after  = list.length - before
        const yB = yearsBetween(DATA_START, s.changeDate), yA = yearsBetween(s.changeDate, DATA_END)
        const rows = [
            { name: "Before", n: before, years: yB, span: `${formatDate(DATA_START)} to ${formatDate(s.changeDate)}` },
            { name: "After",  n: after,  years: yA, span: `${formatDate(s.changeDate)} to ${formatDate(DATA_END)}` },
        ]
        const maxPa = Math.max(0.1, ...rows.map(r => r.n / r.years))
        change = `<h3>Before and after: ${s.changeLabel ?? "change"}</h3>` +
            rows.map(r => `<div class="ba-row"><span class="ba-name">${r.name}</span>` +
                `<span class="ba-bar"><span style="width:${(r.n / r.years) / maxPa * 100}%"></span></span>` +
                `<span class="ba-val"><b>${(r.n / r.years).toFixed(1)}</b> a year</span></div>` +
                `<div class="ba-span">${r.n} collision${r.n === 1 ? "" : "s"} in ${r.years.toFixed(1)} years: ${r.span}</div>`).join("") +
            `<p class="note">Small numbers: a difference of a few collisions a year can be chance. ` +
            (yA < 2 ? "Less than two years of data after the change. " : "") +
            `Collisions also tend to fall after a bad spell even without a change.</p>`
    }

    openDock(
        `<div class="dock-severity" style="background:${SCHEME_COLOR};color:#fff">${s.name}</div>` +
        `<div class="zone-summary">` +
        `<div class="scheme-status status-${s.status}">${STATUS[s.status].name} · ${s.place}</div>` +
        `<p>${s.summary}</p>` +
        `<table>${s.facts.map(([k, v]) => `<tr><th>${k}</th><td>${v}</td></tr>`).join("")}</table>` +
        `<h3>Collisions here, ${YEARS[0]}–${YEARS[YEARS.length - 1]}</h3>` +
        `<div class="zone-figures"><div><b>${list.length}</b>collisions</div><div><b>${casualties}</b>casualties</div></div>` +
        `<div class="stack-legend">` + per.map(sv => `<span><span class="swatch" style="background:${sv.color}"></span>${sv.count} ${sv.name.toLowerCase()}</span>`).join("") + `</div>` +
        (list.length === 0 ? `<p class="note">No collisions recorded here in this data.</p>` :
        `<div class="zone-rate"><b>${rate.toFixed(1)}</b> per 100M vehicle-km ` +
        `<span class="${rate > a9 * 1.5 && list.length >= 5 ? "hi" : ""}">(${(rate / a9).toFixed(1)}× the A9 average of ${a9.toFixed(1)})</span>` +
        (list.length < 5 ? `<br><span class="note">Only ${list.length} collision${list.length === 1 ? "" : "s"}: too few for a reliable rate.</span>` : "") + `</div>`) +
        `<div class="years">` + perYear.map(p => `<div class="year"><span class="count">${p.count || ""}</span>` +
            `<span class="col" style="height:${(p.count / maxYear) * 48}px"></span><span class="label">${String(p.y).slice(2)}</span></div>`).join("") + `</div>` +
        `<p class="note">Collisions ${where}. All years; the severity filter applies. ${YEARS[YEARS.length - 1]} is provisional.</p>` +
        change +
        `<h3>Sources</h3><ul class="sources">` +
        s.sources.map(([t, u]) => `<li><a href="${u}" target="_blank" rel="noopener">${t}</a></li>`).join("") + `</ul>` +
        `<p class="note">Status as reported in these sources; check them for the latest. Locations are approximate.</p>` +
        `</div>`, "#fff")
}

// Sidebar list: click to go to the scheme and open its details.
const schemeList = document.getElementById("scheme-list")!
SCHEMES.forEach((s, i) => {
    const b = document.createElement("button")
    b.type = "button"
    b.className = "scheme-item"
    b.innerHTML = `<span class="scheme-key key-${s.status}" aria-hidden="true"></span><span><b>${s.place}</b><br><small>${s.name} · ${STATUS[s.status].name.toLowerCase()}</small></span>`
    b.addEventListener("click", () => {
        if (s.isPoint) m.flyTo({ center: s.path[0], zoom: 13 })
        else {
            const lo = s.path.map(p => p[0]), la = s.path.map(p => p[1])
            m.fitBounds([[Math.min(...lo), Math.min(...la)], [Math.max(...lo), Math.max(...la)]],
                { padding: { top: 60, bottom: 60, left: panelWidth() + 60, right: 360 }, maxZoom: 13 })
        }
        showSchemeDock(i)
    })
    schemeList.appendChild(b)
})
// A link with ?scheme=<id> (ids in schemes.json) opens that scheme.
const linked = SCHEMES.findIndex(s => s.id === new URLSearchParams(location.search).get("scheme"))

// ─── Panel controls ────────────────────────────────────────────────────────

/** A slider switch with an optional colour swatch. */
function checkbox(parent: HTMLElement, label: string, color: string | null, onChange: (on: boolean) => void, rebinAfter = true) {
    const el = document.createElement("label")
    el.className = "switch"
    el.innerHTML = `<input type="checkbox" role="switch" checked><span class="track" aria-hidden="true"></span>` +
        (color ? `<span class="swatch" style="background:${color}"></span>` : "") + label
    el.querySelector("input")!.addEventListener("change", e => {
        onChange((e.target as HTMLInputElement).checked)
        if (rebinAfter) refresh(); else m.triggerRepaint()
    })
    parent.appendChild(el)
    return el.querySelector("input")!
}

const layerSwitches = document.getElementById("layer-switches")!
checkbox(layerSwitches, "Collision points", null, on => { layers.points = on }, false)
checkbox(layerSwitches, "Histogram",        null, on => { layers.bars = on }, false)
checkbox(layerSwitches, "Hotspot zones",    null, on => { layers.zones = on; if (!on && dockZone >= 0) closeDock() }, false)
checkbox(layerSwitches, "Data lens",        null, on => { layers.lens = on }, false)
checkbox(layerSwitches, "Road changes",     null, on => { layers.schemes = on; if (!on && dockScheme >= 0) closeDock() }, false)

const severityFilters = document.getElementById("severity-filters")!
for (const s of SEVERITY)
    checkbox(severityFilters, s.name, s.color, on => { on ? state.severities.add(s.code) : state.severities.delete(s.code) })

const yearFilters = document.getElementById("year-filters")!
const yearInputs = YEARS.map(y =>
    checkbox(yearFilters, y === PROVISIONAL_YEAR ? `${y} (Jan–Nov)` : String(y), null, on => { on ? state.years.add(y) : state.years.delete(y); syncSlider() }))

// ─── Year slider and play ──────────────────────────────────────────────────
// Slider position 0 = all years, 1… = one year at a time.

const yearSlider = document.getElementById("year-slider") as HTMLInputElement
const yearValue  = document.getElementById("year-value")!
const playButton = document.getElementById("year-play") as HTMLButtonElement
yearSlider.max = String(YEARS.length)

function setYears(years: number[]) {
    state.years = new Set(years)
    yearInputs.forEach((input, k) => { input.checked = state.years.has(YEARS[k]) })
    syncSlider()
    refresh()
}
function syncSlider() {
    const one = state.years.size === 1 ? YEARS.indexOf([...state.years][0]) + 1 : 0
    yearSlider.value = String(one)
    yearValue.textContent = one ? String(YEARS[one - 1]) + (YEARS[one - 1] === PROVISIONAL_YEAR ? ` ${PROVISIONAL_LABEL}` : "")
        : state.years.size === YEARS.length ? "All years" : `${state.years.size} years`
}
yearSlider.addEventListener("input", () => {
    stopPlay()
    const k = Number(yearSlider.value)
    setYears(k ? [YEARS[k - 1]] : YEARS)
})

let playTimer = 0
function stopPlay() {
    if (playTimer) clearInterval(playTimer)
    playTimer = 0
    playButton.textContent = "▶ Play"
}
playButton.addEventListener("click", () => {
    if (playTimer) { stopPlay(); return }
    let k = 0
    playButton.textContent = "■ Stop"
    const step = () => {
        if (k >= YEARS.length) { stopPlay(); setYears(YEARS); return }
        setYears([YEARS[k++]])
    }
    step()
    playTimer = setInterval(step, 1600)
})
syncSlider()

// ─── Bar height: collisions or rate ────────────────────────────────────────

document.querySelectorAll<HTMLButtonElement>("#metric button").forEach(button =>
    button.addEventListener("click", () => {
        state.metric = button.dataset.metric as "count" | "rate"
        document.querySelectorAll("#metric button").forEach(b => b.setAttribute("aria-pressed", String(b === button)))
        state.binKm = pickStretchKm()
        refresh()
    }))

// ─── Scale bar (km) ──────────────────────────────────────────────────────

/** North arrow: turns with the map if it is rotated; click to face north again. */
class NorthArrow implements maplibregl.IControl {
    private el = document.createElement("div")
    onAdd(map: maplibregl.Map) {
        this.el.className = "maplibregl-ctrl"
        this.el.innerHTML =
            `<button type="button" class="north-arrow" title="North (click to reset)" aria-label="North arrow: click to face north">` +
            `<svg width="26" height="40" viewBox="0 0 26 40" aria-hidden="true">` +
            `<text x="13" y="10" text-anchor="middle" font-size="11" font-weight="700" fill="#111827">N</text>` +
            `<path d="M13 13 L21 36 L13 31 Z" fill="#111827"/><path d="M13 13 L5 36 L13 31 Z" fill="#ffffff" stroke="#111827" stroke-width="1.2"/>` +
            `</svg></button>`
        const svg = this.el.querySelector("svg")!
        const turn = () => { svg.style.transform = `rotate(${-map.getBearing()}deg)` }
        map.on("rotate", turn)
        this.el.querySelector("button")!.addEventListener("click", () => map.resetNorth())
        turn()
        return this.el
    }
    onRemove() { this.el.remove() }
}
m.addControl(new NorthArrow(), "bottom-right")
m.addControl(new maplibregl.ScaleControl({ maxWidth: SCALE_PX, unit: "metric" }), "bottom-right")
m.on("zoomend", () => rebin())

refresh()
if (linked >= 0) showSchemeDock(linked)
