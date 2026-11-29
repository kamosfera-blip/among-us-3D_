Converted from SketchUp COLLADA export.

Files:
- model.obj  - geometry (Wavefront OBJ, plain text)
- model.mtl  - materials (references texture files below)
- textures/  - texture images referenced by model.mtl

Materials include diffuse color (Kd), opacity (d/Tr) and, for any
texture with a real alpha/cutout channel, an opacity map (map_d)
pointing at the same image -- there are no vertex colors in this
source file, only per-material colors/textures, and all of them
are carried over.

Vertices: 77580, Texcoords: 2454, Normals: 77580, Faces: 91635, Materials: 81, Textures: 42
Units: converted to meters (source unit-to-meter factor: 0.0254).
Up axis: source was Z_UP (SketchUp's native convention); this file has been
rotated to the standard Y-up convention used by three.js/Unity/Godot/most viewers,
so it should load right-side-up without any extra rotation code.
Geometry instances skipped (no matching mesh data): 38
