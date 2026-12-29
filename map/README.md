# The map data

Everything on the map comes from these files. In all of them, **every line is one object**, so that changes are easy to read
in git. Files with the ending `.geojsonl` contain GeoJSON features and open in QGIS and other programs, where the format is
called "GeoJSON, newline delimited" or "GeoJSONSeq".

| Folder       | Content                                                         | Files that scripts write                                                                     |
| ------------ | --------------------------------------------------------------- | -------------------------------------------------------------------------------------------- |
| `c3nav/`     | c3nav's data, renewed every hour. **Do not edit it**            | all                                                                                          |
| `places/`    | Points: assemblies, teams, helpdesks, gates and so on           |                                                                                              |
| `areas/`     | Areas in rooms, rooms, and openings in the floor                |                                                                                              |
| `walls/`     | Walls, doors and closed rooms                                   | `traced.geojsonl` (`npm run walls`), `halls.geojsonl` (`npm run halls`)                      |
| `furniture/` | Tables and other furniture, columns, ramps, and lines of stairs |                                                                                              |
| `routes/`    | Paths for the directions                                        | `collected.geojsonl` (`npm run paths`), `accepted.jsonl` (`npm run check-paths -- --accept`) |

`sources.json` says where the files of the scripts come from, and for which version of c3nav's map they were made.

**Your changes go into `edits.geojsonl`** in one of the folders. Other files with the ending `.geojsonl` work as well, for
example one for a hall. `npm run pack` applies all of them to c3nav's data, and says which line has a mistake. GitHub checks
the same for every pull request, and also tries the map with your changes in a browser. Nothing goes online before that.

## Correct something

Look for the object in `c3nav/`, and add a line with its `id` and only the properties that are different. The `id` of a
place is also at the end of its link, like `#951`. This changes a name, and the position stays as it is in c3nav:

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

## Add something

```json
{"type":"Feature","id":1000001,"properties":{"name":"Tea house","level":"0","groups":["Assembly"]},"geometry":{"type":"Point","coordinates":[9.97312,53.56103]}}
```

- New places, areas and rooms need an `id` from 1000000 on that nothing else has. It is part of links to them, so it should
  not change. All other objects can go without.
- `level` is the short name of the floor: `"0"`, `"Z"`, `"1"`, `"2"` or `"3"`.
- The room is found by the position.

## Properties

These work everywhere. `level` is only needed for new objects:

| Property | Meaning                                                                   |
| -------- | ------------------------------------------------------------------------- |
| `kind`   | What it is, see below. The first one in the list is used if it is missing |
| `level`  | Short name of the floor                                                   |
| `hidden` | `true` removes the object                                                 |
| `note`   | For other people who edit the data, for example how you know it           |

| Folder       | `kind`                                    | Shape                                                |
| ------------ | ----------------------------------------- | ---------------------------------------------------- |
| `places/`    | `place`                                   | Point                                                |
| `areas/`     | `area`, `room`, `opening`                 | Polygon                                              |
| `walls/`     | `closed`, `wall`, `door` (always needed)  | Polygon for `closed`, LineString for the others      |
| `furniture/` | `furniture`, `column`, `ramp`, `stairs`   | Polygon, but a LineString for every line of `stairs` |
| `routes/`    | `walk`, `stairs`, `escalator`, `elevator` | LineString                                           |

**Places, areas and rooms**

| Property          | Meaning                                                                                                   |
| ----------------- | --------------------------------------------------------------------------------------------------------- |
| `name`, `name_de` | English and German name. The search finds both, so change both                                            |
| `groups`          | What it is: a list of names from `c3nav/groups.jsonl`. They set the colour, the symbol and the label size |
| `label`           | Shorter text for the map                                                                                  |
| `label_style`     | Name from `c3nav/label-styles.jsonl`, if the label should be larger or smaller than usual in its group    |
| `label_at`        | Position of the label of an area or a room, like `[9.97312,53.56103]`                                     |
| `icon`            | Name of a [Material Symbol](https://fonts.google.com/icons)                                               |
| `subtitle`        | Text below the name. Without it, new objects get their group, room and floor                              |
| `keywords`        | More words for the search                                                                                 |
| `searchable`      | `false` hides it in the search, but not on the map                                                        |
| `room`            | `id` of the room that it is in, if the position is not enough                                             |
| `outside`         | `true` for rooms in the open air                                                                          |

**Paths** have to connect rooms: through doors, and on stairs. Inside of a hall, the directions find the way across the open
floor on their own.

| Property   | Meaning                                                                     |
| ---------- | --------------------------------------------------------------------------- |
| `to_level` | Floor at the end of the line, if it is another one, for example with stairs |
| `rooms`    | `id`s of the rooms at both ends, if the positions are not enough            |

Lines are joined where their ends are less than half a metre apart. An escalator goes in the direction of the line, everything
else both ways. The third coordinate is the altitude in metres. New lines do not need it.

The lines in `walls/traced.geojsonl` cannot be corrected one by one. Draw a `closed` part, a `wall` or a `door` instead. The drawing mode of `npm run compare` does that with the mouse.
