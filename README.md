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

## Cartographer — draw on the map

Open it from the feather button in the Token or Notes controls (GM), or press **Shift+M**. Works on any scene, with exploration on or off.

- **Places** — cities, towns, castles, ports, temples, ruins, dungeons, camps, dangers, landmarks and region names. Each one can be hidden from players until discovered, shown only from a certain zoom, and linked to a journal, a page or an actor (drop it in the field). Players click a revealed place to open what it is linked to.
- **Names on the map** — region, sea, mountain and small labels, each lettered in its own style, rotated and bent along a curve.
- **Building faster** — Shift-click to select several places, drag to move them together, Alt-drag to duplicate, Delete to remove. A place can create its own journal entry, which players can read once the place is revealed.
- **Gazetteer** — every place in a list: search, filter by type, click to fly there, reveal or hide in bulk.
- **As player** — preview the map exactly as players see it.
- **Rivers** — draw from the source to the mouth; they widen as they go, are painted into the map, and freeze in deep winter.
- **Roads** — painted dashed, like the map's own, and dusted with snow in winter.
- **Corruption / Heal** — a soft brush. It soaks into the map like the Blight on Final Fantasy XVI's world map: an ink stain with a near-black heart, darker pooled edges and smoky wisps, surrounded by a withered, bleached halo. An intensity slider per map lets it creep in over the campaign.
- **Spreading over time** — "spread X% over N days": the stain creeps outward over land a little every in-game day (follows Kronos), keeping the density you painted. Places it swallows turn to ash on the map.
- **Doom clock** — "consume all land in N days" (365 by default): it works out how far the stain must creep to reach every coast and gets there on the last day, unless you stop it. The GM is told in chat when the land is lost, and the hook `tarlanSandbox.landConsumed` fires.
- **Corruption lords** — each lord rules a domain: a Foundry Region (reshape the region and the domain follows; *Lords from regions* makes one lord per region) or a domain you paint. Drag an NPC from the sidebar into the domain and his portrait becomes his seat on the map. While he lives, corruption radiates out from him across his domain over the days you set; press *Defeated!* and cleansing radiates out from where he fell, the Blight is pushed back, and the table is told in chat.
- **Wards** — a place can hold a ward with a radius in km: the corruption flows around it and the land inside stays clean, until you mark the ward as fallen.
- **Victories** — "push back N days": the stain falls back to where it was N days ago and the doom day moves N days later.
- **The Blight on the road** (exploration on) — travel through corrupted land is 30% slower, encounters come more often and are drawn from the Blight's own table, and a night camped inside it asks everyone for a Fortitude save.
- **Smoke** — slow smoke drifts over corrupted land (client setting, can be turned off).
- **Area maps** — on the world map, drag a rectangle over the region a closer scene shows and pick that scene. World and areas are one land: corruption painted on either shows on both, and on every other area of that region.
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
