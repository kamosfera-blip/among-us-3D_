# ============================================
# AMONG US - TASK PANEL (N-panel v 3D pohledu)
# Soubor: among_us_tasky.py
# POUZITI: spust az po among_us.py (Text Editor -> Run Script)
# Otevri panel: v 3D pohledu zmackni N -> zalozka "Among Us"
#   1) vyber task k oprave  2) na co vymenit  3) T = oprava (presun + jmeno)
# ============================================
import bpy

UKOLY = [
    ["Fix Wires", "Cafeteria"], ["Download Data", "Cafeteria"],
    ["Empty Garbage", "O2"], ["Clear Asteroids", "Weapons"],
    ["Inspect Sample", "MedBay"], ["Submit Scan", "MedBay"],
    ["Prime Shields", "Shields"], ["Unlock Manifolds", "Reactor"],
    ["Start Reactor", "Reactor"], ["Calibrate Distributor", "Electrical"],
    ["Divert Power", "Electrical"], ["Fix Lights", "Electrical"],
    ["Chart Course", "Navigation"], ["Stabilize Steering", "Navigation"],
    ["Clean O2 Filter", "O2"], ["Swipe Card", "Admin"],
    ["Align Engine Output", "Upper Engine"], ["Fuel Engines", "Lower Engine"],
]
ORIG = [u[1] for u in UKOLY]
MISTNOSTI = {
    "Cafeteria": (0, 10), "Weapons": (12, 10), "MedBay": (-11, 9),
    "Upper Engine": (-18, 10), "Security": (-11, 1), "Reactor": (-19.5, -6.5),
    "Lower Engine": (-9.5, -11), "Electrical": (-0.5, -11), "Storage": (8.5, -9.5),
    "Admin": (0, -0.5), "Comms": (16.5, -10), "Shields": (16, -2.5),
    "Navigation": (17.5, 4.5), "O2": (11, 1),
}
MARKERY = {}
_zprava = "Vyber task a cil. Stiskni T pro opravu (presun + jmeno)."


def ui_mat(name, color):
    m = bpy.data.materials.get(name)
    if m is None:
        m = bpy.data.materials.new(name=name)
        m.diffuse_color = color
    return m


def build_markers():
    for o in list(bpy.data.objects):
        if o.name.startswith("UKOL_"):
            try:
                bpy.data.objects.remove(o, do_unlink=True)
            except Exception:
                pass
    MARKERY.clear()
    red = ui_mat("AU_Red", (0.9, 0.08, 0.08, 1))
    green = ui_mat("AU_Green", (0.15, 0.9, 0.25, 1))
    console = ui_mat("AU_Console", (0.14, 0.32, 0.38, 1))
    screen = ui_mat("AU_Screen", (0.05, 0.6, 0.8, 1))
    counts = {}
    for i, u in enumerate(UKOLY):
        room = u[1]
        n = counts.get(room, 0)
        counts[room] = n + 1
        rx, ry = MISTNOSTI.get(room, (0, 0))
        loc = (rx + (n % 3 - 1) * 1.2, ry + (n // 3) * 0.95, 0.075)
        e = bpy.data.objects.new("UKOL_%02d" % i, None)
        bpy.context.collection.objects.link(e)
        e.location = loc
        e["idx"] = i
        e["room"] = room
        e["orig_loc"] = loc
        bpy.ops.mesh.primitive_cube_add(location=(0, 0, 0.4))
        box = bpy.context.object
        box.name = "UKOL_box_%02d" % i
        box.scale = (0.45, 0.34, 0.5)
        box.parent = e
        box.data.materials.append(console)
        bpy.ops.mesh.primitive_cube_add(location=(0, -0.18, 0.48))
        scr = bpy.context.object
        scr.name = "UKOL_screen_%02d" % i
        scr.scale = (0.32, 0.02, 0.26)
        scr.parent = e
        scr.data.materials.append(screen)
        bpy.ops.object.text_add(location=(0, 0.5, 1.05))
        txt = bpy.context.object
        txt.name = "UKOL_name_%02d" % i
        txt.data.body = u[0]
        try:
            txt.data.align = 'CENTER'
        except Exception:
            pass
        txt.scale = (0.23, 0.23, 0.23)
        txt.parent = e
        txt.data.materials.append(green)
        bpy.ops.mesh.primitive_uv_sphere_add(radius=0.09, location=(0, 0, 0.88))
        led = bpy.context.object
        led.name = "UKOL_led_%02d" % i
        led.parent = e
        led.data.materials.append(red)
        e["led"] = led.name
        MARKERY[str(i)] = e


def set_led(idx, mat):
    e = MARKERY.get(str(idx))
    if not e:
        return
    led = bpy.data.objects.get(e.get("led", ""))
    if led and led.data.materials:
        led.data.materials[0] = mat


def task_items(self, context):
    return [(str(i), "%s  [%s]" % (u[0], u[1]), "") for i, u in enumerate(UKOLY)]


class AUSettings(bpy.types.PropertyGroup):
    task: bpy.props.EnumProperty(items=task_items, name="Task")
    cil: bpy.props.EnumProperty(items=task_items, name="Cil")


def draw_au_content(layout):
    layout = layout.box()
    row = layout.row(align=True)
    row.label(text="CREWMATE", icon='MATERIAL')
    row.label(text="|")
    row.label(text="IMPOSTOR", icon='USER')
    row.label(text="|")
    row.label(text="TASKY", icon='VIEWLIST')
    layout.separator()
    cfg = bpy.context.scene.au_settings
    layout.label(text="1) Ktery task chces OPRAVIT:")
    layout.prop(cfg, "task", text="")
    layout.label(text="2) Na co to mam vymenit:")
    layout.prop(cfg, "cil", text="")
    layout.separator()
    layout.operator("au.opravit", text="T  -  Opravit (presun + jmeno)", icon='CHECKMARK')
    layout.operator("au.reset", text="Reset tasku", icon='FILE_REFRESH')
    layout.separator()
    layout.label(text=_zprava, icon='INFO')


class AU_PT_tasky(bpy.types.Panel):
    bl_label = "AMONG US - TASKY"
    bl_idname = "AU_PT_tasky"
    bl_space_type = 'VIEW_3D'
    bl_region_type = 'UI'
    bl_category = "Among Us"

    def draw(self, context):
        draw_au_content(self.layout)


class AU_OT_opravit(bpy.types.Operator):
    bl_idname = "au.opravit"
    bl_label = "Opravit task (T)"
    bl_description = "Vymeni tasky - presune je jinam i se jmenem (klavesa T)"

    def execute(self, context):
        global _zprava
        cfg = context.scene.au_settings
        a, b = cfg.task, cfg.cil
        if a == b:
            _zprava = "CHYBA: vyber dva RŮZNÉ tasky."
            self.report({'WARNING'}, _zprava)
            return {'CANCELLED'}
        ia, ib = int(a), int(b)
        ea, eb = MARKERY.get(a), MARKERY.get(b)
        if not ea or not eb:
            _zprava = "CHYBA: spusť znovu among_us_tasky.py"
            return {'CANCELLED'}
        la, lb = ea.location.copy(), eb.location.copy()
        ea.location, eb.location = lb, la
        UKOLY[ia][1], UKOLY[ib][1] = UKOLY[ib][1], UKOLY[ia][1]
        ea["room"], eb["room"] = UKOLY[ia][1], UKOLY[ib][1]
        set_led(ia, bpy.data.materials.get("AU_Green"))
        set_led(ib, bpy.data.materials.get("AU_Green"))
        _zprava = "OPRAVENO: '%s' <-> '%s' - presunuto jinam i se jmeny." % (UKOLY[ia][0], UKOLY[ib][0])
        self.report({'INFO'}, _zprava)
        return {'FINISHED'}


class AU_OT_reset(bpy.types.Operator):
    bl_idname = "au.reset"
    bl_label = "Reset tasku"

    def execute(self, context):
        global _zprava
        for i, u in enumerate(UKOLY):
            u[1] = ORIG[i]
            e = MARKERY.get(str(i))
            if e:
                e.location = e["orig_loc"]
                e["room"] = ORIG[i]
            set_led(i, bpy.data.materials.get("AU_Red"))
        _zprava = "RESET: vsechny tasky na puvodnim miste."
        self.report({'INFO'}, _zprava)
        return {'FINISHED'}


def draw_au_menu(self, context):
    draw_au_content(self.layout)


_classes = [AUSettings, AU_PT_tasky, AU_OT_opravit, AU_OT_reset]
_reg = {"done": False}


def register():
    if _reg["done"]:
        return
    try:
        for c in _classes:
            try:
                bpy.utils.register_class(c)
            except ValueError:
                pass
        bpy.types.Scene.au_settings = bpy.props.PointerProperty(type=AUSettings)
        try:
            bpy.types.TEXT_MT_editor_menus.append(draw_au_menu)
        except Exception:
            pass
        _reg["done"] = True
    except Exception as e:
        print("AU register: %s" % e)


def unregister():
    if not _reg["done"]:
        return
    try:
        try:
            bpy.types.TEXT_MT_editor_menus.remove(draw_au_menu)
        except Exception:
            pass
        for c in reversed(_classes):
            try:
                bpy.utils.unregister_class(c)
            except ValueError:
                pass
        try:
            del bpy.types.Scene.au_settings
        except Exception:
            pass
        _reg["done"] = False
    except Exception as e:
        print("AU unregister: %s" % e)


unregister()
register()
build_markers()

try:
    wm = bpy.context.window_manager
    for kc_name in ("Blender", "Blender User"):
        kc = wm.keyconfigs.get(kc_name)
        if not kc:
            continue
        for kname, stype in (("3D View", 'VIEW_3D'), ("Text", 'TEXT_EDITOR')):
            km = kc.keymaps.get(kname)
            if km is None:
                km = kc.keymaps.new(name=kname, space_type=stype)
            for kmi in list(km.keymap_items):
                if kmi.idname == "au.opravit":
                    km.keymap_items.remove(kmi)
            km.keymap_items.new("au.opravit", 'T', 'PRESS')
except Exception as e:
    print("AU key: %s" % e)

print("AMONG US TASKY: 3D pohled -> N -> zalozka 'Among Us'. T = oprava.")