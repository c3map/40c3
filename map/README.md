# The map data

Everything on the map comes from these files. In all of them, **every line is one object**, so that changes are easy to read
in git. The [editor](https://40c3.c3map.de/edit/) shows the line of everything that you tap on the map.

| You want to                                                                 | File                                     |
| --------------------------------------------------------------------------- | ---------------------------------------- |
| [add a place](#add-a-place), for example a sticker box                      | the one of its category in `places/`     |
| [add a category](#add-a-category)                                           | `categories.jsonl`, and one in `places/` |
| [correct something of c3nav](#correct-something), or remove it              | `corrections.geojsonl`                   |
| [add areas, walls, furniture or paths](#add-areas-walls-furniture-or-paths) | any `.geojsonl` file in the folder       |

Files with the ending `.geojsonl` contain GeoJSON features and open in QGIS and other programs, where the format is called
"GeoJSON, newline delimited" or "GeoJSONSeq". `npm run pack` puts everything together, and says which line has a mistake.
GitHub checks the same for every pull request, and also tries the map with your changes in a browser. Nothing goes online
before that.

## Add a place

The easiest way is the [editor](https://40c3.c3map.de/edit/): choose a category, tap the position, and send it. GitHub opens
with an issue that is filled in already, so you only have to confirm it. A comment there says if everything is fine, and a pull
request is opened for you. New places stay in your browser until you send them.

Every file in `places/` is a category. To do it by hand, add a line with the floor and the position, longitude first:

```json
{"type":"Feature","properties":{"level":"0"},"geometry":{"type":"Point","coordinates":[9.97312,53.56103]}}
```

`level` is the short name of the floor: `"0"`, `"Z"`, `"1"`, `"2"` or `"3"`. The name, the symbol and the colour come from
the category, and the room from the position. Everything else is optional:

```json
{"type":"Feature","id":1000001,"properties":{"level":"0","name":"Rainbow box","description":"Next to the stairs. Please leave some stickers for others."},"geometry":{"type":"Point","coordinates":[9.97315,53.56105]}}
```

- `name` and `name_de` if the place has a name of its own.
- `description` is shown when somebody selects the place.
- `id` is part of links to the place: any number from 1000000 on that nothing else has. Without it, the link changes when the
  place moves.
- All other [properties](#properties) of places except `groups` and `label_style`.

## Add a category

Add a line to `categories.jsonl`, and a file in `places/` that has its `id` as its name, for example
`places/sticker-boxes.geojsonl`:

```json
{"id":"sticker-boxes","name":"Sticker box","name_de":"Stickerbox","icon":"new_label","color":"project","size":"small","keywords":"stickers Aufkleber"}
```

| Property          | Meaning                                                                                                                                                                                            |
| ----------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `id`              | Small letters, digits and `-`. The search also finds the places by these words                                                                                                                     |
| `name`, `name_de` | English and German name of one place, so not in the plural. `name_de` is optional                                                                                                                  |
| `icon`            | Name of a [Material Symbol](https://fonts.google.com/icons), in small letters and with `_` instead of spaces                                                                                       |
| `color`           | The same as `help`, `medical`, `stage`, `sessions`, `social`, `food`, `service`, `toilet`, `project`, `assembly`, `team`, `transit` or `quiet`. Every theme has a light and a dark colour for each |
| `size`            | How early the symbol appears when zooming in: `large`, `medium` or `small`                                                                                                                         |
| `keywords`        | More words for the search, optional                                                                                                                                                                |

## Correct something

`c3nav/` contains c3nav's data. It is renewed every hour, so **do not edit it**. Tap the object in the
[editor](https://40c3.c3map.de/edit/) to see its `id`, and add a line to `corrections.geojsonl` with this `id` and only the
properties that are different. This changes a name, and the position stays as it is in c3nav:

```json
{"type":"Feature","id":951,"properties":{"name":"Hall manager"},"geometry":null}
```

With a geometry, it moves or gets another shape. `null` never deletes anything. Use an empty text or an empty list for that.
`"hidden":true` removes an object:

```json
{"type":"Feature","id":951,"properties":{},"geometry":{"type":"Point","coordinates":[9.97995,53.56008]}}
{"type":"Feature","id":"obstacle-1","properties":{"hidden":true,"note":"was removed on day 2"},"geometry":null}
```

If c3nav later changes the same thing, the hourly update opens an issue, and the correction still applies.

The paths in `routes/` can be corrected in the same way, most easily in the editor. The lines in `walls/traced.geojsonl` have
no `id`. Draw a `closed` part, a `wall` or a `door` over them instead.

## Add areas, walls, furniture or paths

Add lines to any file with the ending `.geojsonl` in one of these folders, or make a new file, except for the ones that
scripts write:

| Folder       | `kind`, the first one is used if it is missing | Shape                                                | Files that scripts write                                                                     |
| ------------ | ---------------------------------------------- | ---------------------------------------------------- | -------------------------------------------------------------------------------------------- |
| `areas/`     | `area`, `room`, `opening` in the floor         | Polygon                                              |                                                                                              |
| `walls/`     | `closed`, `wall`, `door` (always needed)       | Polygon for `closed`, LineString for the others      | `traced.geojsonl` (`npm run walls`), `halls.geojsonl` (`npm run halls`)                      |
| `furniture/` | `furniture`, `column`, `ramp`, `stairs`        | Polygon, but a LineString for every line of `stairs` |                                                                                              |
| `routes/`    | `walk`, `stairs`, `escalator`, `elevator`      | LineString                                           | `collected.geojsonl` (`npm run paths`), `accepted.jsonl` (`npm run check-paths -- --accept`) |

New areas and rooms need a `name` and an `id` from 1000000 on:

```json
{"type":"Feature","id":1000002,"properties":{"name":"Tea house","level":"0","groups":["Assembly"]},"geometry":{"type":"Polygon","coordinates":[[[9.97312,53.56103],[9.9732,53.56103],[9.9732,53.56108],[9.97312,53.56103]]]}}
```

Walls and doors are easier to draw with the mouse, in the drawing mode of `npm run compare`. It saves them in
`walls/drawn.geojsonl`.

**Paths** are easier to change in the [editor](https://40c3.c3map.de/edit/): "Paths" shows them on every floor, where one can
draw, move, join and remove them, and try a route with the changes. It also marks what looks connected, but is not. New paths
go to `routes/drawn.geojsonl`, with an `id` like `path-1a2b3c`, and changes of all others to `corrections.geojsonl`.

Paths have to connect rooms: through doors, and on stairs. Inside of a hall, the directions find the way across the open floor
on their own. Lines are joined where their points are less than half a metre apart. The third coordinate of a point is its
altitude in metres. Points without it join everything on their floor, and with it only what is less than a metre higher or
lower. An escalator goes in the direction of the line, everything else both ways.

`sources.json` says where the files of the scripts come from, and for which version of c3nav's map they were made.

## Properties

These work everywhere. `level` is only needed for new objects:

| Property | Meaning                                                         |
| -------- | --------------------------------------------------------------- |
| `kind`   | What it is, see the table above. A place is always a `place`    |
| `level`  | Short name of the floor                                         |
| `hidden` | `true` removes the object                                       |
| `note`   | For other people who edit the data, for example how you know it |

**Places, areas and rooms**

| Property          | Meaning                                                                                                   |
| ----------------- | --------------------------------------------------------------------------------------------------------- |
| `name`, `name_de` | English and German name. The search finds both, so change both                                            |
| `description`     | One or two sentences for visitors                                                                         |
| `groups`          | What it is: a list of names from `c3nav/groups.jsonl`. They set the colour, the symbol and the label size |
| `label`           | Shorter text for the map                                                                                  |
| `label_style`     | Name from `c3nav/label-styles.jsonl`, if the label should be larger or smaller than usual in its group    |
| `label_at`        | Position of the label of an area or a room, like `[9.97312,53.56103]`                                     |
| `icon`            | Name of a [Material Symbol](https://fonts.google.com/icons)                                               |
| `subtitle`        | Text below the name. Without it, new objects get their category or group, room and floor                  |
| `keywords`        | More words for the search                                                                                 |
| `searchable`      | `false` hides it in the search, but not on the map                                                        |
| `room`            | `id` of the room that it is in, if the position is not enough                                             |
| `outside`         | `true` for rooms in the open air                                                                          |

**Paths**

| Property   | Meaning                                                                     |
| ---------- | --------------------------------------------------------------------------- |
| `to_level` | Floor at the end of the line, if it is another one, for example with stairs |
| `rooms`    | `id`s of the rooms at both ends, if the positions are not enough            |
