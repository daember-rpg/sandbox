# Tarlan Sandbox

Immersive exploration for the Tarlan campaign (Foundry VTT V14, PF2e). Personal module.

## Install

In Foundry: **Add-on Modules → Install Module**, paste this Manifest URL:

```
https://raw.githubusercontent.com/daember-rpg/sandbox/main/module.json
```

New versions show an **Update** button on the Setup screen.

**Releasing a version:** bump `version` in `module.json`, update the `download` URL to the same
version, run `./release.sh` (creates `dist/tarlan-sandbox-<version>.zip`), commit and push.

## Stage 1 — Wayfarer

- **World-anchored data.** Terrain, roads and fog are stored per world hex (12-mile PF2e hexes,
  measured in kilometres from the world map's top-left corner). Map images are only a view onto
  the world, so swapping or recalibrating a map never loses data.
- **Calibration.** Presets for Tarlan's world map and the four regional maps, or two-point
  calibration (pick two known places, click them on the map) for any new or changed map.
- **Terrain.** Defaults generated from the world map's colours. *Recalculate terrain from this map*
  re-reads the current image; hand-painted hexes always win and are kept.
- **Old-map fog.** Unknown = blank parchment, Known = sepia sketch, Explored = full colour.
  One fog for every map: exploring on a regional map reveals the same hexes on the world map.
- **Party token.** Players move it; the GM sets the mode (Locked / Limited / Free) and how far it
  may go. The token snaps to hex centres and reveals the fog around it.
- **Route planner.** Click a hex to see the fastest route, distance and PF2e travel time
  (Speed ÷ 10 mph × 8 h; difficult terrain ×2, greater difficult ×3, roads ignore terrain).

## Guide

Offered once, the first time someone opens a living map, and always there afterwards: **Shift+H**, *Show me how* in the Cartographer, or **?** in the Chronicle. Eight short lessons for the GM; a card says what to do, a ring shows where, and it moves on when you have done it (or press *Do it for me*). Lessons that draw work on a copy of the map: nothing is saved and players see nothing. Players get three short tips of their own.

## Painted maps (preview)

A map made of pieces instead of one picture. *Try the painted map* in the Cartographer makes a separate scene, the whole continent of Tarlan or the region of Icandores and Khaledin; the campaign's own map is not touched. On it, the **Atelier** (button at the top of the Cartographer) moves, sizes, copies and removes pieces, stamps new ones, raises a chain of mountains or a cliff along a line, grows and clears forests with a brush, and pushes land into the sea or the sea into the land, with beach and waves following by themselves. Towns, names, rivers and roads use the Cartographer's tools: a town is a place with a name, a kind (capital, city, town, village…) and a picture. Seasons, corruption, lords and circles work on it like on any map. *Copy or move* on the old map brings the campaign over: **Only copy** takes what is drawn, to look at; **Move the campaign** also takes the Chronicle, the links to region maps, map notes and the players' tokens, and puts the old map to rest (it keeps everything; its Map setup wakes it again). The continent keeps its own names, rivers and roads. Pieces order themselves by where they stand, with *Send behind* and *Bring in front* for exceptions: one click passes the town a piece touches, a second one everything there. Holding Shift while placing or dragging does the same, and clicking again on one spot reaches what lies beneath. Cliffs, rivers and roads can be chosen as well, those the map came with included: drag the line to move it, drag a handle to bend it, change a cliff's height or the side it drops to, or a river's width, or delete it. The picture survives a canvas redraw, so a change of weather or day does not show the bare map. The map is drawn into one texture; an edit redraws only the corner it touched. *Painted maps: detail* in the module settings (Full, Balanced, Light) is each player's own. The **Ground** brush paints what the land is made of (meadow, dry grass, desert, snow, swamp, bare rock, scorched, or as it was). Where the corruption lies, woods burn down to trunks and towns fall into ruin; when a lord falls they stand again one by one as the land heals. None of that is stored, it follows the corruption. At night the windows of the drawn towns light up. The sea moves (*Moving water*, each player's own setting): swell and gusts bend the picture under them, sunlight nets over the shallows, crests break along the shore, and it is rougher in autumn and winter. It parts around tokens and tiles, and lies dead where the corruption is. Data: `scripts/painted.js`, `scripts/tide.js`, `assets/painted/`.

## Cartographer — draw on the map

Open it from the feather button in the Token or Notes controls (GM), or press **Shift+M**. Works on any scene, with exploration on or off.

- **Places** — cities, towns, castles, ports, temples, ruins, dungeons, camps, dangers, landmarks and region names. Each one can be hidden from players until discovered, shown only from a certain zoom, and linked to a journal, a page or an actor (drop it in the field). Players click a revealed place to open what it is linked to. On a painted map a place also wears a picture (village, town, city, castle, harbour…): choose it and its size in the same window. A painted map made before 0.37.0 is brought over once, by itself: its loose towns and the names beside them become places.
- **Names on the map** — region, sea, mountain and small labels, each lettered in its own style, rotated and bent along a curve.
- **Building faster** — Shift-click to select several places, drag to move them together, Alt-drag to duplicate, Delete to remove. A place can create its own journal entry, which players can read once the place is revealed.
- **Ritual with the players** — in a circle's panel. Each player gets a rune on their own screen and must hold it (mouse, touch or space bar) together with all the others until the light has gone round; then the circle rises on the map. Choose who takes part, how long, and whether the runes wander. The GM can let it succeed or fail at any moment, and take somebody out by clicking their rune twice. Data: `scripts/ritual.js`.
- **Gazetteer** — every place in a list: search, filter by type, click to fly there, reveal or hide in bulk.
- **As player** — preview the map exactly as players see it.
- **Rivers** — draw from the source to the mouth; they widen as they go, are painted into the map, and freeze in deep winter.
- **Roads** — painted dashed, like the map's own, and dusted with snow in winter.
- **Corruption / Heal** — paint corrupted land. It soaks into the map like the Blight on Final Fantasy XVI's world map: an ink stain with a near-black heart, darker pooled edges and smoky wisps, surrounded by a withered, bleached halo. An intensity slider per map lets it creep in over the campaign.
- **Corrupted areas and lords** — paint corrupted areas (start inside one to grow it, Alt to rub out) or make them from Foundry Regions. Click inside an area to open its panel: name it, reveal it, and drag an NPC there to give it a lord — areas don't need one. When a lord is defeated, his area is cleansed. The progression is yours to paint.
- **Map setup** — any picture can become a living world map. Open the Cartographer on a new scene (or right-click a scene → *World map setup*): say whether it is a world map, an area of one, or neither; check what the module read (sea, plains, forest, mountains, desert, snow) laid over the map and correct it by *teaching* a colour, *filling* a shape or *painting*; type or measure its size; choose where the cold comes from and lands of endless winter or summer, trying each season on the spot. Ink maps without a blue sea are read by their coastline. A setup can be saved to a file. Scenes that are not maps are left alone. Area maps linked from a world map take size, colours and climate from it.
- **Sizes** — a picture can't tell its scale, so *Map setup → Size* asks: pick, slide, type or measure between two places; the map shows its width and the days on foot, and Foundry's ruler can follow. Change it whenever you like (*Change* in the Cartographer): circles keep their look or their numbers, linked area maps follow. A circle's radius can be slid, typed (km or miles) or dragged by its line on the map.
- **Many names at once** — *Cartographer → Places → Select every name*, or Shift-click some: resize them together, make them one size, or choose from which zoom they show.
- **Names where you want them** — in a place's window choose where its name goes (below, above, left, right, none) and how big it is, for that place or for all of them; or, with the Places tool on, drag the name itself.
- **Runes** — a circle of protection is written in one of eight scripts (Dwarven, Elven, Draconic, Celestial, Druidic, Arcane, Infernal, Tidal), each with its own alphabet, ring, light and tone. The runes really spell the inscription you type (or the circle's name). Players whose character knows the language (Arcana for the arcane signs) read it by resting the pointer on the circle's seal; the others only learn which tongue it is. *Alphabet* downloads the cipher as a picture to hand to the table.
- **The line under a name** — every scene shown to the players has one, and the GM writes it: in the circle's and the area's panel, in the stage's panel, or in the window that asks before a lord or a circle falls. Empty means none.
- **A circle waits for you** — a circle that was only laid out is faint, seen by the GM alone, and holds nothing back. It works from the moment it is raised, by the ritual or with the eye in its panel.
- **Entries on the map** — in the Chronicle, *Write* and then click the map where it happened. The entry's seal can be dragged, and every entry has a mark of its own on the line, which can be dragged to another day, past or to come. What is written on a day to come stays with the GM until that day. When it comes, everyone's view goes there and reads it (or, as the GM chose in the entry: players only find it in the Chronicle, the GM is asked first, or it is a reminder for the GM alone). *Show it to everyone* does the same at any time. The Chronicle stays open while days go by and when the canvas is redrawn. API for other modules: `story()` (what this user may read) and `showEntry(sceneId, id)`, with the hook `tarlanSandbox.storyChanged`; Persona 0.20 shows it as *The story so far*.
- **Everyone to the map** — when something is shown, players who are in another scene are taken to the map first. It begins only once the map is fully loaded and painted on every screen; the GM sees who is missing and can begin without them. Afterwards everyone goes back to where they were. A fight in progress is never interrupted. (World settings *Bring everyone to the map*, *And back again*.)
- **Session bar** — Shift+B, or the d20 in the Token controls (GM). A small strip to drag anywhere, with only what is needed while playing: pass days or go to the next planned one, show an entry, start a ritual, raise or break a circle, unleash an area, fell a lord, reveal a place, bring everyone to the map.
- **Previously in…** — *Session → Begin session* counts the session and offers a recap: tick the scenes, change any line, and the map flies through them for everyone.
- **The party's trail** — *Session bar → Party*: select the party's token and the trail follows it, on the world map and on its area maps, or draw the way by clicking. Every session has its own stretch, the current one in red. *Show the whole journey* replays it for everyone from the first step.
- **Rumours** — *Session bar → Rumours*: put one on the map. Only you see it until you let them hear it; then it wavers on the players' map as something uncertain. When the truth comes out it turns into a fact or a lie, and goes into the Chronicle.
- **Marks** — players leave their own on the map with Shift+N or the pin in the Token controls: a sign, a few words, in their own colour. The text shows under the pointer only. They can drag and remove theirs; the GM can hide or remove anyone's.
- **Clouds over the land** — clouds and their shadows cross the map with Kronos' weather of the day, the same for everyone and over the area maps as well, with lightning in a storm. The rain, snow and fog themselves are Foundry's own effects. The clouds thin out as you zoom in and step aside while you draw. Client setting *Clouds over the map*.
- **Kingdoms** — *Cartographer → Kingdoms → New kingdom*, then click its capital: the land grows by itself up to the coast, the mountains, the rivers and its neighbours, with a banner ready over it. A slider says how far it reaches, a brush adds or rubs out the rest (a stroke begun at sea takes water), and *Share out the free land* gives every empty corner to the nearest kingdom. To shape a kingdom, click it (or *Borders* on its card) and pull the points of its borders: a small point between two adds a corner, a double-click takes one away, and Ctrl+Z undoes it. A border between two kingdoms is one line, so what one wins there the other gives up. *Paint* and *Rub out* are still there for the rest. The *Kingdoms* button above the players' list, or Shift+K, hides all kingdoms on your own screen and brings them back; your players have it too. War, peace, a fall and a return are each told in their own way: blades meet and the map burns; still water and white petals; the colour leaves the land and ash comes down; the grey is pushed back by morning light. The banners of both sides stand over the name, and the Chronicle tells its entries the same way. On the map a front line is blood red, and the banner of a kingdom at war smoulders. Borders are straight lines with sharp corners; only the coast follows the map. No kingdom reaches into another, unless you let the brush take land. A click on a banner opens its card, for players too: capital, ruler, cities, deities, temples, a journal; cities are read from the map. Drop a deity, an actor or a journal on the card to add it. War has two sides: for every kingdom you say whether it stays out, is an ally or an enemy, and everyone on one side then fights everyone on the other. Cards list enemies and allies, and the borders between enemies burn. A kingdom can make peace alone or together with its allies. What is told to the players never names a kingdom they do not know yet. When a kingdom falls its land lies in ruins or goes to another. Everyone sets the strength of the colours on their own screen, on the card or in the settings. Data: `scripts/realms.js`, `scripts/realm-land.js`.
- **Ships and creatures** — *Cartographer → Sea*: choose a merchant ship or a warship and click its route, or choose a creature (sea serpent, whale, kraken, island turtle, sharks, dragon turtle) and click where it lives. While that tool is open everything at sea has a buoy: click it to rename, change the route or remove it, drag it to move it. In play, *Session bar → World* makes a creature come up at once.
- **Cleaning the Chronicle** — the broom in the Chronicle forgets, as you choose, what has happened, how the land looked on past days, and what is still to come. An entry deleted or changed is so on every copy of the map.
- **Regions** — *Cartographer → Kingdoms → New region*: choose one or more kingdoms and they are cut out into a larger map of their own, sea and all, with the neighbours' land in the shade. Mountains become ranges and woods become forests, so there is room for more towns, roads and secrets. It is not a copy: places, rivers, roads and cliffs are the main map's own, so whatever you change on one is changed on the other; corruption, wards, kingdoms, ships and marks show on both. Mountains and forests added there rise to the main map, small. A place can be kept off the main map with *Also on the main map*. Coast and ground painted in a region stay in that region. A bar at the foot of the screen lists the whole map and its regions: every player walks in and out by himself, and *See it up close* on a kingdom's card does the same. Needs a painted map. Data: `scripts/regions.js`, `scripts/region-base.js`.
- **Maps only you see** — *Cartographer → Another painted map* can make a second painted map, kept from the players: it is not in their navigation, nobody is called to it, and its regions are hidden too. *Open it to your players* in the Cartographer lifts that when the time comes.
- **Southern lands** — the Atelier has jungle, savanna and desert pieces (thickets and giant trees, acacias, baobabs, thorn, dunes, rock arches, oases, earth mounds), and the Forest brush grows *Jungle* and *Savanna*. Places have eleven more pictures: a city of tiered roofs, a river trade town, a caravanserai, a village on stilts, a cliff monastery, a jungle temple, an overgrown pyramid and four camps. The southern map itself is kept open, as printed fantasy maps are: ranges, one great jungle, a few rivers from the mountains to the sea, and nothing scattered between. Its deserts are plain sand, and the *Desert* brush of the Atelier paints more of it. A southern map made before this follows by itself; what you moved, added, removed or chose yourself stays as you left it.
- **Icons that stay put** — seals, marks, rumours, buoys and banners are drawn in the map's own picture (`scripts/apps/map-icons.js`), so they cannot drift while the camera moves. What the Chronicle tells of a kingdom is shown at its banner.
- **Clean the map** — *Session bar → Session → Take things off the map*: tick what goes (marks, rumours, the trail, kingdoms, ships and creatures). The Chronicle keeps its entries.
- **A report when something looks wrong** — *Session bar → Session → make a report* saves a small text file: versions, the state of the scene's light, what is drawn on the map and in which order, and the last errors. No names of players, no chat, no story.
- **Night** — with Kronos running, maps follow its clock by themselves. PF2e's and Kronos' own darkness would turn them black, so each map's darkness level is kept at zero and locked, which both respect. Turn off *Night on the map* to have Foundry's darkness back.
- **Moments** — when a lord falls or rises again, a circle of protection is raised or breaks, or a place is revealed ("Reveal to everyone" in the place's window, the wand in the Gazetteer), every player's view travels there and it happens on the map: light, darkness, the name in large letters, a chord. Then their view returns. Escape skips it; each player can turn the camera and the sound off in the module settings. Macros: `game.modules.get("tarlan-sandbox").api.moment({ kind: "place", u: 0.5, v: 0.5, name: "…", sub: "…" })`.
- **Lands and their lords** — a newly painted area is seen by the GM only. *Unleash it before everyone* makes the corruption well up on the map in exactly the painted shape. Land whose lord has fallen can be claimed by another NPC (drag him onto the area or its panel): the corruption comes back with him, and the panel remembers who ruled there before. Dropping an NPC on a living lord overthrows him.
- **Night on the map** — with Kronos running (or a dark scene), the land turns blue at night and the towns light their windows. Places swallowed by the corruption stay dark; one that is lost goes out window by window.
- **The land remembers** — rest the pointer inside the corruption and the ink draws back around it: the land that was shows through, warm and faded, until the dark closes again. Near the edge, ink smoke drifts towards the pointer. On that player's screen only. Circles of protection burn the smoke away.
- **Clash** — where the corruption presses against a circle, the circle fights back in the manner of its script: hammer blows, ribbons of light, dragon fire, rays, thorns, a hexagon shield, lightning, breaking waves.
- **One land** — corrupted areas and circles made on an area map belong to its world map; both always agree. In an area's panel, "Players see: The land / The lord" keeps either one secret.
- **Circles of protection** — the Wards tool raises a golden circle anywhere (a ritual, an artifact, a relic) with a radius in km; the corruption can't touch the land inside. Link the artifact's item and players click the circle to see it. Mark it fallen and the Blight returns.
- **Wards on places** — a place can hold a ward with a radius in km: the corruption flows around it and the land inside stays clean, until you mark the ward as fallen.
- **The corruption on the road** (exploration on) — travel through corrupted land is 30% slower, encounters come more often and are drawn from its own table, and a night camped inside it asks everyone for a Fortitude save.
- **Sound** — switched off for now, except for the fall of a lord (`SOUND` in `scripts/constants.js`), until recorded files take the place of the sounds made in code.
- **Smoke** — slow smoke drifts over corrupted land (client setting, can be turned off).
- **Area maps** — on the world map, drag a rectangle over the region a closer scene shows and pick that scene. World and areas are one land: corruption painted on either shows on both, and on every other area of that region.
- **Chronicle** — Shift+T, or the timeline button in the Token controls (everyone). A timeline along the bottom of the map: drag it, or press play, and the map goes back through the campaign, with its seasons, the corruption advancing and healing, and the marks of what happened (every Moment writes itself down; the GM can write more). *Play for everyone* shows it to the whole table. Each day the map changes is remembered from the first time this version runs; earlier days can't be recovered.
- **Stages of the plague** — in the Chronicle the GM also sees ahead. *Stage* pins a coming day to the line, *Paint this stage* paints the corruption as it will be then, while today's map stays untouched. When the calendar reaches the day the stage arrives: before everyone, quietly, or after asking you. Circles still protect, land the players healed since stays healed, and an area whose lord has fallen does not grow back. Drag a stage to another day; make one the end of the land for a countdown (shared with players if you like); let each fallen lord delay them all.
- **Circles on a date** — *Ward* in the Chronicle pins a circle of protection to a coming day: place a new one, or open an existing one to move it, resize it or let it fall. On that day the circle rises or breaks before everyone. A stage of the plague can change circles too.
- **Lords and combat** — when an NPC who rules an area dies in battle (0 HP or marked defeated), the GM is asked whether his land begins to heal: before everyone, quietly, or once the table is back on the map.
- **Map states** — save the whole drawing as "Act 1", "Act 2"… and switch between them.
- **Copy / Export** — copy the drawing to another scene; download the map as it looks now as a PNG.
- **Layers** — show or hide places, rivers, roads and corruption for everyone, set their opacity, or lock them against accidents. Ctrl+Z undoes.

Everything is saved with the scene in the map's own coordinates.

## Access

**Wayfarer** button in the Scenes sidebar (GM), the launcher in the player list (players),
the party token's HUD, or **Shift+W**. Macro: `game.modules.get("tarlan-sandbox").api.open()`.

## Scene setup

1. Create the scene from the map image (keep the image's native size).
2. Scene config: Grid type *Gridless*, Token Vision *off*, Fog Exploration *off* — the Sandbox fog replaces it.
3. Open Wayfarer → Map → pick the matching preset → Apply.
4. Place a token for the party, give players Owner on its actor, select it → *Use selected token as the party*.

## Stage 2 — The journey

- **One party route**, stored on the party token: click hexes to add stops (the way between stops is
  found for you), right-click removes the last stop. Locked for players while travelling.
- **Set out → Go**: each player picks a travel activity once (it sticks). The token then walks the
  route one hex at a time; each hex moves the clock by its real marching hours (Kronos follows).
- **Stops by itself** at nightfall (camp prompt per player), at an encounter (exactly where it
  happens) and on arrival. Fast travel camps on its own until something happens.
- Secret checks: navigation (best Survival, per march day), Search (Perception per hex),
  Avoid Notice (Stealth for initiative), Keep watch (Perception at night). Weather from Kronos 0.8.0.
