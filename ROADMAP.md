# Later versions

## Viewer and editor

A page of its own for looking at the data in `map/` and changing it: points, areas and the paths for the directions. It
stays separate, so that the map does not get larger for visitors.

## An easy way for contributions

From a change to a tested pull request, whether someone edits a line on GitHub, uses the editor, or works with QGIS.

## Smaller downloads

- **Own background map:** extract the tiles around the venue with VersaTiles, keep only what our `style.json` uses, and
  serve them with the page. Now they come from `tiles.versatiles.org`: about 1 MB, of which the map does not use at least 23 %.
- **Talks in a file of their own:** now, a single changed talk loads the whole map again.

## Step-free routes

Routes avoid elevators, like c3nav's default. A switch for step-free routes needs the paths to all elevators and ramps,
which `scripts/paths.ts` could collect with c3nav's route options.

## Inner walls and doors

They are traced from c3nav's public map images (`npm run walls`), because its API does not give their shapes to guests.
**c3nav has not agreed to this yet**, and also not to the copy of its public data in `map/c3nav/`. If they do not want the
walls, emptying `map/walls/traced.geojsonl` is enough to remove everything. With a key for the base map data in
`C3NAV_API_KEY`, `npm run data` would use the real outlines of the rooms instead. Such data stays in `data/c3nav/`, which is
not part of the repository.

What someone has seen on site can be drawn with `npm run compare`.

When zoomed out, the outlines of the halls also cross the entrance hall, where there is no wall. The c3nav theme does not
have this problem, because it does not need these outlines.

The following source may not be used without permission:

- **Hamburg Messe** publishes a ground plan of every hall and floor as a vector PDF
  (<https://www.hamburg-messe.de/locations/downloads>). Every plan says that it may not be copied or passed on without
  approval by Hamburg Messe und Congress GmbH.
