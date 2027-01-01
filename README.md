# 40C3 Map

An unofficial vector map of the 40C3 venue. It takes the data from the public [c3nav](https://40c3.c3nav.de/) API,
adds what people [correct and draw](map/README.md), packs everything into one small file and draws it with MapLibre. After the first visit, it also works offline.

**Open the map: <https://40c3.c3map.de/>**, or in short <https://c3map.de/>, which
[forwards](https://github.com/c3map/c3map.de) to the current map.

## What it adds to c3nav

- **Vector map instead of images.** It stays sharp at every zoom level, can be turned and tilted, and moves smoothly. The
  whole venue with all floors is one file of about 150 KB.
- **Works offline,** including search, directions and talks. On phones it can be added to the home screen like an app.
- **Directions without a server.** Routes are calculated in the browser and lead across the open floor of the halls. Tap a
  place or any spot on the map to start there.
- **Talks and sessions.** The cards of lecture halls, stages and many other places show what is on now and what comes next,
  with links to the schedule.
- **Search that sorts by distance.** "Toilet" lists the nearest ones first, from your pin, the selected place or the middle
  of the map. Words like "WC", "Klo" and "bathroom" all work, and accents are optional.
- **Pins.** Tap the pin button and then the map to mark a position, or press long on the map. You can share a link that
  opens the map with the pin, or use it as the start or the destination of a route. The position is only in the link.
- **Every place is visible.** The symbols of all assemblies are always shown and grow with the map. Only names make way for
  each other.
- **Seven themes,** each in light and dark: from high contrast to CGA, and one that looks like c3nav.

c3nav is still the better choice for routes without stairs, for changes of the last hour, and for
finding your own position. This map would not exist without its data.

## Something is missing or wrong?

Everybody can add places like sticker boxes or art projects with the [editor](https://40c3.c3map.de/edit/), and correct the
map: [how it works](map/README.md).

## Run it

```sh
npm install
npm run data   # download the newest map and talks, and pack them
npm run dev
```

The editor is at `/edit/`. On your computer, it saves new places directly in the files of `map/`.

Offline use needs the production version: `npm run build && npx vite preview`.

## How it works

| Step         | File                       | Result                                                                                                                                                    |
| ------------ | -------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Download     | `scripts/fetch.ts`         | `map/c3nav/`: c3nav's data, one object per line. `scripts/c3nav.ts` converts the answers of the API                                                       |
| Talks        | `scripts/talks.ts`         | `data/talks.json`: talks and sessions, from the [schedule](https://api.events.ccc.de/congress/2026/schedule.json)                                         |
| Halls        | `scripts/halls.ts`         | `map/walls/halls.geojsonl`: outer walls of the halls and four neighbouring buildings from OpenStreetMap, renewed by hand with `npm run halls`             |
| Additions    | `scripts/map.ts`           | c3nav's data together with the places, corrections and shapes from people in `map/`, by the rules in `scripts/edits.ts`                                   |
| Pack         | `scripts/pack.ts`          | `public/venue.json`: coordinates as centimetre differences; `public/status.json`: its version and the time of the last check                              |
| Paths        | `scripts/paths.ts`         | `map/routes/collected.geojsonl`: main paths for the directions, renewed by hand with `npm run paths`                                                      |
| Path check   | `scripts/check-paths.ts`   | A list of paths that do not fit the map, without the known ones in `map/routes/accepted.jsonl`                                                            |
| Edit check   | `scripts/check-edits.ts`   | A list of the lines in `map/corrections.geojsonl` whose objects c3nav has changed since                                                                   |
| Icons        | `scripts/icons.ts`         | `src/map/icons.json`: only the symbols of the map and of the categories in `map/categories.jsonl`                                                         |
| App icon     | `scripts/app-icon.ts`      | `public/icon-*.png`: from `public/icon.svg`, renewed by hand with `npm run app-icon`                                                                      |
| Link preview | `scripts/preview-image.ts` | `public/preview.png`: a picture of the map, renewed by hand with `npm run preview-image`                                                                  |
| Walls        | `scripts/walls.ts`         | `map/walls/traced.geojsonl`: walls, unused buildings, doors and the floors of rooms, traced from c3nav's map images, renewed by hand with `npm run walls` |
| Compare      | `tools/compare/`           | An internal page that shows differences to c3nav's images, see below                                                                                      |
| Draw         | `src/`                     | GeoJSON sources in MapLibre, one level at a time                                                                                                          |

- **Format:** described in `src/venue/format.ts`. Raise its number after an incompatible change.
- **Themes:** `src/map/themes.ts`. Every theme has a light and a dark scheme. A new entry in the list appears in the menu.
  The tests check that its labels are readable.
- **Places over an opening:** c3nav lists a few places on a floor that only has an opening there. `scripts/openings.ts`
  moves them to the floor below, and `npm run pack` lists them.
- **Place categories and label tiers:** `scripts/pack.ts` assigns every place to a category, which sets its colour,
  and to a tier, which sets how early its label appears. The zoom levels of the tiers are in the `LABELS` table in
  `src/map/style.ts`.

## Code

| Folder           | Content                                                                                            |
| ---------------- | -------------------------------------------------------------------------------------------------- |
| `src/main.ts`    | The page: connects everything below                                                                |
| `src/ui/`        | What visitors use: search, cards of places, directions, pins, talks, sharing, the menu for colours |
| `src/map/`       | How the map looks: style, themes, patterns, shapes and labels as GeoJSON, camera                   |
| `src/routing/`   | Routes: the network of paths, and the way across open floors                                       |
| `src/venue/`     | The data: its format, geometry, loading and updating, offline use                                  |
| `src/edit/`      | The editor, a page of its own in `edit/`, so that the map stays small                              |
| `map/`           | The data of the map, which everybody can correct and extend: [how it works](map/README.md)         |
| `scripts/`       | Everything that runs before publishing: download, tracing, checks, packing                         |
| `tools/compare/` | The internal page for comparing with c3nav and drawing                                             |
| `tools/editor/`  | Gives the editor the files of `map/`, and saves changes while developing                           |
| `test/`          | Tests of the code and the data, run with `npm test`                                                |
| `e2e/`           | Tests of the page in real browsers, see [below](#tests)                                            |

The folders depend on each other in one direction only: `ui` can use `map`, `routing` and `venue`, but not the other way
round. `edit` can use all of them, and the rules in `scripts/edits.ts`, so it explains mistakes like the checks on GitHub do.

### Tests

```sh
npm run check                              # the types
npm test                                   # the code and the data
npx playwright install chromium webkit     # once, downloads the browsers
npm run test:browser                       # the page as visitors use it
```

`e2e/` opens the finished page in Chromium with a large window, and in the engine of Safari as an iPhone. It searches, opens
places and links, asks for directions, sets pins, changes the colours, goes offline, adds places and changes paths in the
editor, and checks that nothing overlaps on small screens. After a first run, `npx playwright test pins` only runs the tests
in `e2e/pins.spec.ts`, and `--ui` shows what happens.

These tests always get the same data: the map in this repository, a few invented places and talks (`e2e/venue.ts`), and an
empty street map. A test fails if the page asks c3nav or any other server for something, or reports an error. They only use
the invented places, because c3nav can rename or remove the others at any time.

GitHub runs all tests for every pull request, and again before publishing. The hourly update skips those in the browser.

### Changes from the editor

The editor has no server. It opens a new issue on GitHub that already contains the lines for `map/`.
`.github/workflows/proposal.yml` reads them with `scripts/propose.ts`, runs all tests, opens a pull request and answers in the
issue. Whoever changes the issue gets a new result. After one pull request is merged, the workflow renews the others, because
they add lines at the same place.

The workflow needs permission to open pull requests: "Allow GitHub Actions to create and approve pull requests", in the
settings of the organization and then of the repository, in "Actions" > "General". Without it, the comment in the issue has a
link for opening the pull request by hand.

### Dependency graph

<!--- This chapter is generated automatically --->

[![Dependency graph](docs/dependency-graph.svg)](docs/dependency-graph.svg?raw=true)

## Directions

`src/routing/route.ts` calculates routes in the browser, so they also work offline:

- **Halls are open spaces.** `src/routing/floor.ts` puts a grid with half-metre cells on the floor and looks for the shortest way
  between the tables, with a preference for the aisles. `src/routing/plan.ts` collects what is in the way.
- **Doors, stairs and small rooms** come from a network of known paths. It is based on 160 requests to c3nav's public
  route search (`scripts/paths.ts`), whose answers `scripts/network.ts` joins.

The line is dotted where the exact way to a place is not known. Travel times assume 1 m/s, like c3nav.

## Comparing with c3nav

`npm run compare` opens a page that puts c3nav's map images next to our map, up to 3 cm per pixel. Only the visible ones
are loaded, and they stay in `data/c3nav-tiles/` for an hour before c3nav is asked for changes. There is a slider,
the differences in colour, and a list of the largest ones. It shows mistakes in our data and in the c3nav theme. The
page and the images are not published.

c3nav's API gives guests only a rectangle for every room, and no walls or doors. `npm run walls` traces them from the same
images: about 2,500 of them, with 6 cm per pixel. It asks for five per second, so it takes about nine minutes, or one
if it has asked within the last hour. Buildings that are not used on a floor are traced, too. Where the images do
not show them, their outlines from OpenStreetMap stay. Everything from this source is in `map/walls/traced.geojsonl` and
nowhere else. If that file is empty, the map falls back to the rectangles. c3nav has not been asked about this, see
[ROADMAP.md](ROADMAP.md).

The page can also draw what c3nav does not give to guests, after a look on site: closed rooms, walls and doors. While
drawing, it only shows our own map. Every shape is saved at once in `map/walls/drawn.geojsonl`, which has to be committed.
The map shows the shapes, and routes lead around them and through the doors.

## On the home screen

Safari on iPhones never hides its bars completely. Added to the home screen, the map opens like an app, without them.
`public/manifest.webmanifest` describes this app, and `src/ui/install.ts` explains the steps to visitors with an iPhone. The app
does not share its storage with Safari, so it needs a connection when it is opened for the first time.

## Updates

The browser stores the venue data. Once an hour while it is online, it loads the small `status.json`, and `venue.json` only
if its version is a different one. "Map updated" in the corner of the map is the time when c3nav was asked for a new map the
last time, not the time of its last change.

`.github/workflows/deploy.yml` publishes the site on GitHub Pages after every push to `main`, and once an hour during the
congress, with the newest map and talks. In the settings of the repository, the source of GitHub Pages has to be
"GitHub Actions", and the custom domain is `40c3.c3map.de`. If c3nav has changed its map, the hourly run commits the new
data in `map/c3nav/`, so its history shows what was changed and when. `npm run data` changes the same files on your
computer. If `git pull` complains about them, `git checkout map/c3nav` discards your copy.

The hourly updates are turned off since the end of the congress. GitHub's own schedule does not work reliably in new
repositories. So every run starts `.github/workflows/next-update.yml` if that is enabled, which waits for an hour and starts
the next one. The wait is the timer of the environment `hourly` in the settings of the repository. To turn the updates on
again, enable "Next update" under "Actions", and run it once.

Now and then, GitHub Pages reports success, but still serves the old page. So every run compares the live `status.json` with
the new one. If it is still the old one after three minutes, the update is repeated once. If that does not help either, the
run fails.

## Limits

- **Walls can be outdated.** The hourly update does not renew walls, doors and the shapes of rooms. This needs
  `npm run walls`. If c3nav has changed its map since the last time, the update opens
  an issue. New rooms are rectangles until then, and so are all rooms on level Z, which has no images.
- **Routes can be outdated or wrong.** If c3nav closes or opens a path, this map only knows it after `npm run paths`. A
  way through a hall can also lead past something that is not on the map. Every route therefore has a link to the same
  route in c3nav. The hourly update opens an issue if a room of a path is gone or has moved, or if there is something new
  in the way: furniture, a column or a wall. It cannot see new walls before they are traced, paths that c3nav closes
  without changing the map, and new shortcuts. `npm run check-paths` shows the same list, and with `-- --accept`, places
  that do no harm are not reported again.
- **Routes are not step-free.** They use stairs and escalators.
- **Talks can be outdated.** A change in the schedule takes an hour or more to appear. The card of a place shows
  how old the schedule is, and links to the official one.
- **Many sessions have no place.** Rooms of the schedule are only matched with places of the same name. `npm run pack` lists
  the others, and they can be linked by hand in `scripts/rooms.ts`.

## Licence and credits

The code is under the [MIT licence](LICENSE). It does not cover the map data in `map/` and the icons:

Venue data and paths: c3nav, with our own corrections. Schedule: Chaos Computer Club. Street map and hall outlines: © OpenStreetMap contributors (ODbL). Tiles, fonts and base style:
VersaTiles. Icons: Material Symbols by Google (Apache 2.0).

The c3nav maintainers do not accept contributions made with generative AI. This project was written with it, so do not
submit any of this code there.
