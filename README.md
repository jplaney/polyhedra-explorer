# Polyhedra Explorer

**Try it: https://jplaney.github.io/polyhedra-explorer/**

Snap Platonic, Archimedean, Catalan and Johnson solids, prisms and antiprisms
together face to face in the browser, grow them into lattices, and measure the angles
around their edges. Inspired by George Hart's
[Virtual Polyhedra](https://www.georgehart.com/virtual-polyhedra/archimedean-index.html).

The site is served by GitHub Pages from the `main` branch, so every merge to
`main` updates it within a minute or two.

## Run it locally

It's a static page with no build step (three.js loads from a CDN), but ES
modules need to be served over HTTP:

```bash
npm start            # serves the folder on http://localhost:8080
```

or `python3 -m http.server` and open `index.html`.

## Using it

- **Pick a solid** in the side panel: all 5 Platonic and 13 Archimedean
  solids; the 13 Catalan solids, their duals; prisms and antiprisms on
  triangles through decagons (the square prism is the cube and the triangular
  antiprism the octahedron, so they're listed once); and all 92 Johnson
  solids, grouped the way Johnson grouped them. Type in the filter box to
  search by name or J-number. Each solid is listed with its vertex
  configuration (`5.6.6` for the truncated icosahedron), its face
  configuration for the Catalan solids (`V5.6.6` for the pentakis
  dodecahedron, whose faces each have corners where 5, 6 and 6 faces meet), or
  its J-number. The card at the top spins a preview of the selected solid;
  hover any entry to preview it without selecting it.
- **Hover a face** of any solid in the scene to preview the selected solid
  snapped onto it. Two faces mate only if they match corner for corner: any
  two regular faces with the same number of sides, or two congruent Catalan
  faces (a rhombus never fits a square). The preview turns red if it would
  overlap something already placed.
- **Click** to place it. `R` / `E` (or the ‹ › buttons) cycle through the
  distinct orientations for that face; symmetric duplicates are removed, and
  for chiral solids (the two snubs) both mirror images are offered.
- **Hold Shift** (or Alt) to switch to removing: the solid under the cursor
  turns red, and clicking removes it. `Z` undoes, `F` fits everything in view.
- **Honeycombs**, at the top of the panel, builds a round piece of a space-filling
  pattern in one click: 12 mixtures such as the octet truss (octahedra and
  tetrahedra), 4 stacked layers of prisms, and the 6 solids that fill space on
  their own. It says what goes into each, and can color the solids by kind
  rather than by face so you can tell them apart.
- **Fourth dimension**, below Honeycombs, shows where the gaps round an edge
  lead. Three dodecahedra leave 10.3°; fold them into the fourth dimension and
  it closes. Add layers of cells until all 120 join up into the 120-cell, or do
  the same with the tesseract and the other four regular 4D shapes. Laid flat,
  each is a net you could build in 3D; folded, you see its shadow, in which
  cells nearer to you along the fourth dimension look bigger. `Esc` returns to
  your scene, which is untouched.
- **Explode**, under the preview, draws the solids apart so you can see inside.
  Only the view changes; slide it back to carry on building.
- **Grow a lattice** copies every solid across each face of the chosen types,
  repeating for N generations and skipping copies that would overlap:
  - *Mirror across face* reflects the solid through the shared face.
  - *Slide opposite face over* translates the solid so its parallel opposite
    face lands on the shared face. Cubes, truncated octahedra, hexagonal
    prisms or rhombic dodecahedra across all faces tile space this way.
  - *Turn to fill space* works out how each neighbour must turn so that every
    edge closes at exactly 360°. Six of the solids here fill space on their
    own: the four above, the triangular prism and the gyrobifastigium (J26).
    For the rest it says so, and whether their angles rule it out.

### Edge angles

Solids that share an edge fan around it like pages around a book's spine, and
each fills a wedge equal to its **dihedral angle** there. Space closes up
around the edge only if the wedges add up to exactly 360°. Four cubes do
(4 × 90°); five tetrahedra leave a 7.36° gap; three dodecahedra leave 10.3°,
the gap that folds them up into the 4D 120-cell.

Press **Edge angles** (or `G`) and hover an edge to read its dihedral angle.
Click it to inspect it:

- The card lists every solid around the edge with the angle it takes, and the
  gap (or overlap) left over. A fan of wedges is drawn around the edge itself,
  with any gap in cyan.
- **Add** puts the selected solid into the gap (`R` / `E` cycle the ways it can
  go on, `Enter` adds it); **Fill** finds copies that close the gap, or leave
  the smallest one.
- Suggestions list combinations of solids from the whole library whose angles
  close the gap exactly, such as a tetrahedron and two octahedra for the gap
  next to one tetrahedron. They match by angle only: the faces must match
  too to snap them on. Click a name to select that solid.

`Esc` stops inspecting the edge; `G` turns the tool off.

### Build it: tiles to 3D-print

The **Build it** section lists the tiles the current scene needs (a face two
solids share is one tile) and exports them as STL files, one per tile shape,
or all at once as a .zip with a parts list.

Each tile is its face polygon with every edge and corner rounded, as if swept
by a ball, so tiles roll on each other's edges and swivel freely. The side on
the print bed has a 45° chamfer in place of the lowest part of the rounding,
so it prints without steep overhangs; face that side outward on the model.

A loose ball magnet sits in a well just inside the middle of each edge. It
turns to attract whatever magnet it meets, so any edge joins any edge. To load
them, have the slicer pause once the layer at the height shown is done, drop a
ball into every well, and resume: the balls sit below the nozzle, and the next
layer roofs them over.

Tile settings: edge length (measured between edge centre lines), thickness,
ball magnet size, pocket clearance, and one or two magnets per edge. The panel
gives the number of magnets to buy and the pause height, and warns if the
magnets don't fit. The defaults are 40 mm edges, 7 mm thick, for 5 mm
neodymium balls. The design has been checked in a slicer but not yet printed,
so print one or two tiles first to check the fit.

**Small, strong magnets cause serious internal injuries if swallowed.** Keep
loose magnets and cracked tiles away from children.

Faces are coloured by polygon type: triangles amber, squares red, pentagons
blue, hexagons green, octagons violet, decagons orange. The scene is saved in
the browser's local storage.

## Code

- `src/geometry.js`: vertex recipes for the uniform solids (the snubs are solved
  numerically), a hull pass that recovers the polygonal faces, and vertex
  configurations. No dependencies.
- `src/catalan.js`: the 13 Catalan solids, each built from its Archimedean
  dual by polar reciprocation in their shared midsphere.
- `src/johnson.js`: the 92 Johnson solids. 84 are built from pieces
  (pyramids, cupolae and rotundae stacked on prisms and antiprisms, or caps
  added to, removed from or turned on other solids), and every result is
  checked to be convex with unit-edge regular faces. The other eight (J84–J86,
  J88–J92) have no such construction and are given as coordinates, using the
  values tabulated by [David McCooey](https://dmccooey.com/polyhedra/Johnson.html)
  after A. Timofeenko's exact solutions.
- `src/edges.js`: dihedral angles, the fan of solids around an edge and its
  gaps, and the searches for angle combinations that close a gap and for the
  placements that fill one.
- `src/honeycombs.js`: the honeycomb recipes, each a repeating unit of cells.
  The tests check that every inner cell is matched face to face with no gaps
  or overlaps, and that the cells' volumes add up to the unit's.
- `src/polytopes.js`: the six regular 4D shapes, their nets, and the folding.
  The tests check their counts, that cells never stretch or come apart as they
  fold, that every net lies flat without overlapping, and that the flat gap
  matches the edge tool.
- `src/fourd.js`: draws them.
- `src/tiling.js`: finds the rule by which copies of a solid fill space face to
  face, or shows that its angles make that impossible.
- `src/parts.js`: the parts list, with shared faces counted once.
- `src/tiles.js`: the printable tile mesh with magnet wells, binary STL, and
  a small .zip writer.
- `src/snap.js`: face-to-face alignment transforms, orientation de-duplication,
  convex overlap testing (separating axis theorem) and lattice growth.
- `src/main.js`: three.js scene, picking, preview and UI.

```bash
npm test             # node --test, no install needed
```
