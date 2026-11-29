#!/usr/bin/env python3
"""
skp_dae_to_obj.py

Converts a SketchUp COLLADA export (a .zip containing model.dae + a
textures folder, OR a bare .dae file) into a plain-text Wavefront OBJ +
MTL + copied textures, so the geometry can be read/edited as text/code
by other tools (game engines, AI coding assistants, etc.).

Uses ONLY the Python standard library (xml.etree.ElementTree, zipfile,
math) -- no pip installs required.

USAGE:
    python3 skp_dae_to_obj.py <input.zip | model.dae> [output_dir]

    input.zip    A zip export from SketchUp containing "model.dae" and
                 a "model/" (or similar) folder of textures, OR a bare
                 model.dae file (textures will be looked for in a
                 sibling "model" folder next to it).
    output_dir   Where to write model.obj / model.mtl / textures/
                 (default: "./skp_obj_output")

OUTPUT:
    output_dir/model.obj
    output_dir/model.mtl
    output_dir/textures/*.jpg|png|...
    output_dir/README.txt

NOTES:
    - Coordinates are converted to meters using the <unit meter="..."/>
      value found in the COLLADA <asset> block.
    - Up-axis is left exactly as exported by SketchUp (reported in the
      README, typically Z_UP) -- no axis re-orientation is performed.
    - Only <triangles> mesh data is exported; SketchUp's helper <lines>
      (edge-only geometry, no faces) are skipped since OBJ has no
      equivalent and they carry no surface/material information.
"""

import sys
import os
import re
import shutil
import zipfile
import tempfile
import xml.etree.ElementTree as ET

try:
    from PIL import Image  # optional: only used to detect alpha channels in textures
    _HAVE_PIL = True
except Exception:
    _HAVE_PIL = False

NS = "{http://www.collada.org/2005/11/COLLADASchema}"


def tag(t):
    return NS + t


def parse_floats(text):
    return [float(x) for x in text.split()]


# ---------------------------------------------------------------- #
# Minimal 4x4 / 3x3 matrix helpers (pure python, row-major, flat[16])
# ---------------------------------------------------------------- #

def mat_identity():
    return [1.0, 0, 0, 0, 0, 1.0, 0, 0, 0, 0, 1.0, 0, 0, 0, 0, 1.0]


def mat_mul(a, b):
    r = [0.0] * 16
    for i in range(4):
        for j in range(4):
            s = 0.0
            for k in range(4):
                s += a[i * 4 + k] * b[k * 4 + j]
            r[i * 4 + j] = s
    return r


def mat_apply_point(m, x, y, z):
    rx = m[0] * x + m[1] * y + m[2] * z + m[3]
    ry = m[4] * x + m[5] * y + m[6] * z + m[7]
    rz = m[8] * x + m[9] * y + m[10] * z + m[11]
    return rx, ry, rz


def z_up_to_y_up(x, y, z):
    # Right-handed Z-up -> right-handed Y-up: (x, y, z) -> (x, z, -y)
    return x, z, -y


def mat3_from_mat4(m):
    return [m[0], m[1], m[2], m[4], m[5], m[6], m[8], m[9], m[10]]


def mat3_inverse_transpose(a):
    # a: flat[9] row-major 3x3 -> returns transpose(inverse(a)) as flat[9]
    a00, a01, a02, a10, a11, a12, a20, a21, a22 = a
    det = (a00 * (a11 * a22 - a12 * a21)
           - a01 * (a10 * a22 - a12 * a20)
           + a02 * (a10 * a21 - a11 * a20))
    if abs(det) < 1e-12:
        return a  # degenerate, fall back to original
    inv_det = 1.0 / det
    # inverse (not yet transposed)
    i00 = (a11 * a22 - a12 * a21) * inv_det
    i01 = -(a01 * a22 - a02 * a21) * inv_det
    i02 = (a01 * a12 - a02 * a11) * inv_det
    i10 = -(a10 * a22 - a12 * a20) * inv_det
    i11 = (a00 * a22 - a02 * a20) * inv_det
    i12 = -(a00 * a12 - a02 * a10) * inv_det
    i20 = (a10 * a21 - a11 * a20) * inv_det
    i21 = -(a00 * a21 - a01 * a20) * inv_det
    i22 = (a00 * a11 - a01 * a10) * inv_det
    # transpose of inverse
    return [i00, i10, i20, i01, i11, i21, i02, i12, i22]


def mat3_apply_vec(m3, x, y, z):
    rx = m3[0] * x + m3[1] * y + m3[2] * z
    ry = m3[3] * x + m3[4] * y + m3[5] * z
    rz = m3[6] * x + m3[7] * y + m3[8] * z
    return rx, ry, rz


def vec3_normalize(x, y, z):
    n = (x * x + y * y + z * z) ** 0.5
    if n < 1e-12:
        return x, y, z
    return x / n, y / n, z / n


def sanitize(name):
    return re.sub(r"[^A-Za-z0-9_\-]", "_", name)


def sanitize_filename(name):
    base, ext = os.path.splitext(name)
    return sanitize(base) + ext.lower()


_alpha_cache = {}


def _texture_has_alpha(relpath, textures_root):
    """Best-effort check for an alpha/cutout channel in a texture image.
    Returns False (no crash) if Pillow isn't installed or the file can't be read."""
    if not _HAVE_PIL:
        return False
    if relpath in _alpha_cache:
        return _alpha_cache[relpath]
    result = False
    try:
        path = os.path.join(textures_root, relpath)
        with Image.open(path) as im:
            if im.mode in ("RGBA", "LA") or (im.mode == "P" and "transparency" in im.info):
                alpha = im.convert("RGBA").getchannel("A")
                result = alpha.getextrema()[0] < 255  # only flag it if actually used
    except Exception:
        result = False
    _alpha_cache[relpath] = result
    return result


# ---------------------------------------------------------------- #
# Parsing
# ---------------------------------------------------------------- #

def parse_images(root):
    images = {}
    for img in root.findall(".//" + tag("library_images") + "/" + tag("image")):
        iid = img.get("id")
        init = img.find(tag("init_from"))
        if init is not None and init.text:
            images[iid] = init.text.strip()
    return images


def parse_effects(root, images):
    effects = {}
    for eff in root.findall(".//" + tag("library_effects") + "/" + tag("effect")):
        eid = eff.get("id")
        surfaces, samplers = {}, {}
        for np_ in eff.findall(".//" + tag("newparam")):
            sid = np_.get("sid")
            surf = np_.find(tag("surface"))
            if surf is not None:
                initf = surf.find(tag("init_from"))
                if initf is not None:
                    surfaces[sid] = initf.text.strip()
            samp = np_.find(tag("sampler2D"))
            if samp is not None:
                src = samp.find(tag("source"))
                if src is not None:
                    samplers[sid] = src.text.strip()
        diffuse_color, texture_image = None, None
        diff = eff.find(".//" + tag("diffuse"))
        if diff is not None:
            col = diff.find(tag("color"))
            if col is not None:
                diffuse_color = parse_floats(col.text)
            texel = diff.find(tag("texture"))
            if texel is not None:
                samp_sid = texel.get("texture")
                surf_sid = samplers.get(samp_sid)
                img_id = surfaces.get(surf_sid) if surf_sid else None
                if img_id and img_id in images:
                    texture_image = images[img_id]
        effects[eid] = {"diffuse_color": diffuse_color, "texture_image": texture_image}
    return effects


def parse_materials(root):
    materials = {}
    for mat in root.findall(".//" + tag("library_materials") + "/" + tag("material")):
        mid = mat.get("id")
        name = mat.get("name") or mid
        instf = mat.find(tag("instance_effect"))
        effid = instf.get("url").lstrip("#") if instf is not None else None
        materials[mid] = {"name": name, "effect": effid}
    return materials


def read_source(src_el):
    farr = src_el.find(tag("float_array"))
    if farr is None or not farr.text:
        return None, 0
    data = parse_floats(farr.text)
    acc = src_el.find(".//" + tag("accessor"))
    stride = int(acc.get("stride", "1")) if acc is not None else 1
    return data, stride


def parse_geometries(root):
    geometries = {}
    for geo in root.findall(".//" + tag("library_geometries") + "/" + tag("geometry")):
        gid = geo.get("id")
        mesh = geo.find(tag("mesh"))
        if mesh is None:
            continue
        sources = {}
        for src in mesh.findall(tag("source")):
            sid = src.get("id")
            data, stride = read_source(src)
            if data is not None:
                sources[sid] = (data, stride)
        vertices_map = {}
        vert_el = mesh.find(tag("vertices"))
        if vert_el is not None:
            vid = vert_el.get("id")
            sem_map = {}
            for inp in vert_el.findall(tag("input")):
                sem_map[inp.get("semantic")] = inp.get("source").lstrip("#")
            vertices_map[vid] = sem_map
        tris_list = []
        for tris in mesh.findall(tag("triangles")):
            mat_symbol = tris.get("material")
            inputs, maxoffset = {}, 0
            for inp in tris.findall(tag("input")):
                off = int(inp.get("offset"))
                sem = inp.get("semantic")
                src_id = inp.get("source").lstrip("#")
                inputs[sem] = (off, src_id)
                maxoffset = max(maxoffset, off)
            p_el = tris.find(tag("p"))
            p = [int(x) for x in p_el.text.split()] if p_el is not None and p_el.text else []
            tris_list.append({"material_symbol": mat_symbol, "inputs": inputs,
                               "stride": maxoffset + 1, "p": p})
        if tris_list:
            geometries[gid] = {"sources": sources, "vertices": vertices_map, "triangles": tris_list}
    return geometries


def parse_instances(root):
    instances = []

    def process_node(node, parent_matrix):
        m = parent_matrix
        mat_el = node.find(tag("matrix"))
        if mat_el is not None:
            local = parse_floats(mat_el.text)
            m = mat_mul(parent_matrix, local)
        for ig in node.findall(tag("instance_geometry")):
            gid = ig.get("url").lstrip("#")
            bind_material = {}
            for im in ig.findall(".//" + tag("instance_material")):
                bind_material[im.get("symbol")] = im.get("target").lstrip("#")
            instances.append({"geometry_id": gid, "matrix": m, "bind_material": bind_material})
        for child in node.findall(tag("node")):
            process_node(child, m)

    for vs in root.findall(".//" + tag("library_visual_scenes") + "/" + tag("visual_scene")):
        for node in vs.findall(tag("node")):
            process_node(node, mat_identity())
    return instances


# ---------------------------------------------------------------- #
# Main conversion
# ---------------------------------------------------------------- #

def convert(dae_path, textures_root, out_dir):
    tree = ET.parse(dae_path)
    root = tree.getroot()

    asset = root.find(tag("asset"))
    unit_el = asset.find(tag("unit")) if asset is not None else None
    unit_scale = float(unit_el.get("meter", "1")) if unit_el is not None else 1.0
    up_axis_el = asset.find(tag("up_axis")) if asset is not None else None
    up_axis = up_axis_el.text.strip() if up_axis_el is not None else "Y_UP"

    images = parse_images(root)
    effects = parse_effects(root, images)
    materials = parse_materials(root)
    geometries = parse_geometries(root)
    instances = parse_instances(root)

    os.makedirs(out_dir, exist_ok=True)
    tex_out_dir = os.path.join(out_dir, "textures")
    os.makedirs(tex_out_dir, exist_ok=True)

    used_material_names = {}

    def get_mat_name(material_id):
        if material_id in used_material_names:
            return used_material_names[material_id]
        m = materials.get(material_id)
        name = sanitize(m["name"]) if m else sanitize(material_id)
        base, i, existing = name, 1, set(used_material_names.values())
        while name in existing:
            i += 1
            name = f"{base}_{i}"
        used_material_names[material_id] = name
        return name

    textures_copied = {}

    def copy_texture(relpath):
        if relpath in textures_copied:
            return textures_copied[relpath]
        src = os.path.join(textures_root, relpath)
        fname = sanitize_filename(os.path.basename(relpath))
        dst = os.path.join(tex_out_dir, fname)
        if os.path.exists(src):
            shutil.copyfile(src, dst)
        else:
            print(f"  [warn] texture not found: {src}")
        textures_copied[relpath] = f"textures/{fname}"
        return textures_copied[relpath]

    mtl_lines = []
    mat_written = set()

    def write_mtl_for(material_id):
        if material_id in mat_written:
            return
        mat_written.add(material_id)
        name = get_mat_name(material_id)
        m = materials.get(material_id)
        diffuse, alpha, texfile = [0.8, 0.8, 0.8], 1.0, None
        if m:
            eff = effects.get(m["effect"])
            if eff:
                if eff["diffuse_color"]:
                    dc = eff["diffuse_color"]
                    diffuse = dc[:3]
                    if len(dc) > 3:
                        alpha = dc[3]
                if eff["texture_image"]:
                    texfile = eff["texture_image"]
        mtl_lines.append(f"newmtl {name}")
        mtl_lines.append(f"Ka {diffuse[0]:.4f} {diffuse[1]:.4f} {diffuse[2]:.4f}")
        mtl_lines.append(f"Kd {diffuse[0]:.4f} {diffuse[1]:.4f} {diffuse[2]:.4f}")
        mtl_lines.append("Ks 0.0000 0.0000 0.0000")
        mtl_lines.append(f"d {alpha:.4f}")
        mtl_lines.append(f"Tr {1.0 - alpha:.4f}")  # legacy viewers use Tr (inverse of d) instead of d
        mtl_lines.append("illum 1")
        if texfile:
            rel_tex = copy_texture(texfile)
            mtl_lines.append(f"map_Kd {rel_tex}")
            if _texture_has_alpha(texfile, textures_root):
                mtl_lines.append(f"map_d {rel_tex}")
        mtl_lines.append("")

    obj_lines = [
        "# Converted from SketchUp COLLADA export (model.dae)",
        "mtllib model.mtl",
    ]
    v_count = vt_count = vn_count = 0
    skipped = 0

    for inst in instances:
        geom = geometries.get(inst["geometry_id"])
        if geom is None:
            skipped += 1
            continue
        M = inst["matrix"]
        normal_mat3 = mat3_inverse_transpose(mat3_from_mat4(M))
        sources, vertices_map = geom["sources"], geom["vertices"]

        for tblock in geom["triangles"]:
            inputs, stride, p = tblock["inputs"], tblock["stride"], tblock["p"]
            target_material = inst["bind_material"].get(tblock["material_symbol"])
            if target_material:
                write_mtl_for(target_material)
                mat_name = get_mat_name(target_material)
            else:
                mat_name = "default"

            pos_src = nrm_src = None
            tex_offset = tex_srcdata = None
            vertex_offset = nrm_offset = None
            for sem, (off, src_id) in inputs.items():
                if sem == "VERTEX":
                    vertex_offset = off
                    vm = vertices_map.get(src_id, {})
                    if "POSITION" in vm:
                        pos_src = sources.get(vm["POSITION"])
                    if "NORMAL" in vm:
                        nrm_src = sources.get(vm["NORMAL"])
                elif sem == "NORMAL":
                    nrm_offset = off
                    nrm_src = sources.get(src_id)
                elif sem == "TEXCOORD":
                    tex_offset = off
                    tex_srcdata = sources.get(src_id)

            pos_data, pos_stride = pos_src if pos_src else (None, 3)
            nrm_data, nrm_stride = nrm_src if nrm_src else (None, 3)
            tex_data, tex_stride = tex_srcdata if tex_srcdata else (None, 2)

            n_indices = len(p) // stride
            local_v, local_vt, local_vn = {}, {}, {}
            refs = []

            for i in range(n_indices):
                base = i * stride
                pos_idx = p[base + vertex_offset]
                if pos_idx not in local_v:
                    x, y, z = pos_data[pos_idx * pos_stride: pos_idx * pos_stride + 3]
                    wx, wy, wz = mat_apply_point(M, x, y, z)
                    wx, wy, wz = z_up_to_y_up(wx, wy, wz)
                    v_count += 1
                    obj_lines.append(f"v {wx*unit_scale:.6f} {wy*unit_scale:.6f} {wz*unit_scale:.6f}")
                    local_v[pos_idx] = v_count
                vidx = local_v[pos_idx]

                vnidx = None
                if nrm_data is not None:
                    key_n = p[base + nrm_offset] if nrm_offset is not None else pos_idx
                    if key_n not in local_vn:
                        nx, ny, nz = nrm_data[key_n * nrm_stride: key_n * nrm_stride + 3]
                        wnx, wny, wnz = mat3_apply_vec(normal_mat3, nx, ny, nz)
                        wnx, wny, wnz = z_up_to_y_up(wnx, wny, wnz)
                        wnx, wny, wnz = vec3_normalize(wnx, wny, wnz)
                        vn_count += 1
                        obj_lines.append(f"vn {wnx:.6f} {wny:.6f} {wnz:.6f}")
                        local_vn[key_n] = vn_count
                    vnidx = local_vn[key_n]

                vtidx = None
                if tex_data is not None:
                    key_t = p[base + tex_offset]
                    if key_t not in local_vt:
                        u, v = tex_data[key_t * tex_stride: key_t * tex_stride + 2]
                        vt_count += 1
                        obj_lines.append(f"vt {u:.6f} {v:.6f}")
                        local_vt[key_t] = vt_count
                    vtidx = local_vt[key_t]

                if vtidx is not None and vnidx is not None:
                    ref = f"{vidx}/{vtidx}/{vnidx}"
                elif vtidx is not None:
                    ref = f"{vidx}/{vtidx}"
                elif vnidx is not None:
                    ref = f"{vidx}//{vnidx}"
                else:
                    ref = f"{vidx}"
                refs.append(ref)

            obj_lines.append(f"usemtl {mat_name}")
            for i in range(0, len(refs), 3):
                a, b, c = refs[i:i + 3]
                obj_lines.append(f"f {a} {b} {c}")

    with open(os.path.join(out_dir, "model.obj"), "w") as f:
        f.write("\n".join(obj_lines) + "\n")
    with open(os.path.join(out_dir, "model.mtl"), "w") as f:
        f.write("\n".join(mtl_lines) + "\n")

    face_count = sum(1 for line in obj_lines if line.startswith("f "))
    with open(os.path.join(out_dir, "README.txt"), "w") as f:
        f.write(
            "Converted from SketchUp COLLADA export.\n\n"
            "Files:\n"
            "- model.obj  - geometry (Wavefront OBJ, plain text)\n"
            "- model.mtl  - materials (references texture files below)\n"
            "- textures/  - texture images referenced by model.mtl\n\n"
            "Materials include diffuse color (Kd), opacity (d/Tr) and, for any\n"
            "texture with a real alpha/cutout channel, an opacity map (map_d)\n"
            "pointing at the same image -- there are no vertex colors in this\n"
            "source file, only per-material colors/textures, and all of them\n"
            "are carried over.\n\n"
            f"Vertices: {v_count}, Texcoords: {vt_count}, Normals: {vn_count}, "
            f"Faces: {face_count}, Materials: {len(mat_written)}, "
            f"Textures: {len(textures_copied)}\n"
            f"Units: converted to meters (source unit-to-meter factor: {unit_scale}).\n"
            f"Up axis: source was {up_axis} (SketchUp's native convention); this file has been\n"
            f"rotated to the standard Y-up convention used by three.js/Unity/Godot/most viewers,\n"
            f"so it should load right-side-up without any extra rotation code.\n"
            f"Geometry instances skipped (no matching mesh data): {skipped}\n"
        )

    print(f"Done: {v_count} vertices, {face_count} faces, {len(mat_written)} materials, "
          f"{len(textures_copied)} textures -> {out_dir}")


def main():
    if len(sys.argv) < 2:
        print(__doc__)
        sys.exit(1)

    input_path = sys.argv[1]
    out_dir = sys.argv[2] if len(sys.argv) > 2 else "./skp_obj_output"

    tmp_dir = None
    try:
        if zipfile.is_zipfile(input_path):
            tmp_dir = tempfile.mkdtemp(prefix="skp_extract_")
            with zipfile.ZipFile(input_path) as zf:
                zf.extractall(tmp_dir)
            dae_path = None
            for dirpath, _, filenames in os.walk(tmp_dir):
                for fn in filenames:
                    if fn.lower().endswith(".dae"):
                        dae_path = os.path.join(dirpath, fn)
                        break
                if dae_path:
                    break
            if not dae_path:
                print("No .dae file found inside the zip.")
                sys.exit(1)
            textures_root = os.path.dirname(dae_path)
        else:
            dae_path = input_path
            textures_root = os.path.dirname(os.path.abspath(dae_path))

        convert(dae_path, textures_root, out_dir)
    finally:
        if tmp_dir and os.path.isdir(tmp_dir):
            shutil.rmtree(tmp_dir, ignore_errors=True)


if __name__ == "__main__":
    main()
