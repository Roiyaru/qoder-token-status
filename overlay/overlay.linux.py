#!/usr/bin/env python3
# Qoder Token 状态栏 - 主界面底部叠加层 (Linux: Python 3 + GTK 3 + X11)
# 说明 / Notes:
#   - 仅使用系统自带依赖：python3、PyGObject (GTK 3)、PangoCairo、libX11/libXext (ctypes)。
#     不执行任何包安装、不联网；唯一的网络通信是 127.0.0.1 回环 /stats。
#   - 依赖策略：仅支持最新稳定版依赖——Python >= 3.10、GTK >= 3.24（PyGObject / PangoCairo）、
#     libX11/libXext (ctypes)。由 server/adapters.mjs 的 linux-gtk3-x11 适配器探测版本后拉起，
#     更新的稳定版本（Python 3.16+、GTK 3.26+）自动按前向兼容处理；GTK 4 / Wayland 等
#     未来运行时通过 registerOverlayAdapter() 注册新适配器接入。
#   - 不修改 Qoder 安装文件：创建一个透明、鼠标穿透、不抢焦点的无边框通知窗口，
#     停靠在 Qoder 主窗口底部中间，实时 3 秒从本地回环端点读取数据；数据 30 秒无变化后
#     停止实时刷新并保留上次快照，仅每 15 秒探活；切换任务/会话后立即拉取一次对应快照。
#   - 仅在 Qoder 为主窗口且主窗口可见时显示，切到其他窗口/最小化时隐藏并暂停轮询。
#   - X11 only：Wayland 不支持全局窗口定位与输入穿透，检测到 Wayland 时自动跳过叠加层
#     (内联卡片与侧栏视图仍可用)。可设置 QODER_TOKEN_STATUS_FORCE_X11=1 在 XWayland 下强制尝试。
#   - 中英文文案跟随 /stats 返回的 language 字段。
#   - 理论适配，未在 Linux 实机验证 (theoretical Linux port, not verified on real hardware)。

import argparse
import ctypes
import ctypes.util
import json
import math
import os
import re
import signal
import sys
import tempfile
import time
import urllib.parse
import urllib.request

BASE_BAR_HEIGHT = 22
BASE_ICON_SIZE = 14
BASE_RING_SIZE = 16
BASE_GAP_ICON = 5
HEARTBEAT_PATH = os.path.join(tempfile.gettempdir(), "qoder-token-status-overlay.hb")


def write_heartbeat():
    try:
        with open(HEARTBEAT_PATH, "w") as fh:
            fh.write(str(time.time()))
    except Exception:
        pass
BASE_GAP_SEG = 22
BASE_FONT_PT = 10
BASE_TIP_FONT_PT = 9
MIN_UI_SCALE = 0.78
MAX_UI_SCALE = 1.5
MAX_LOG_BYTES = 256 * 1024
ACTIVE_WINDOW_MS = 15.0

PALETTES = {
    "light": {
        "fg": "#757575", "icon": "#828282", "track": "#E6E6E6", "fill": "#3D3D3D",
        "warn": "#B26A09", "danger": "#C0392F", "tipBg": "#FFFFFF", "tipBorder": "#D9D9D9", "tipFg": "#333333",
    },
    "dark": {
        "fg": "#B3BAB4", "icon": "#9FA8A1", "track": "#3B423D", "fill": "#D9E0DA",
        "warn": "#E0A04A", "danger": "#F07167", "tipBg": "#171717", "tipBorder": "#343935", "tipFg": "#B3BAB4",
    },
}


def parse_args():
    parser = argparse.ArgumentParser(add_help=False)
    parser.add_argument("--port", type=int, default=47821)
    parser.add_argument("--log", default="")
    parser.add_argument("--parent-pid", type=int, default=0)
    args, _ = parser.parse_known_args()
    return vars(args)


ARGS = parse_args()
LOG_PATH = ARGS["log"]


def log(message):
    if not LOG_PATH:
        return
    try:
        if os.path.exists(LOG_PATH) and os.path.getsize(LOG_PATH) > MAX_LOG_BYTES:
            with open(LOG_PATH, "w", encoding="utf-8"):
                pass
        with open(LOG_PATH, "a", encoding="utf-8") as handle:
            handle.write("[%s] %s\n" % (time.strftime("%Y-%m-%dT%H:%M:%S"), message))
    except Exception:
        pass


def env_number(name, fallback, minimum, maximum):
    try:
        value = float(os.environ.get(name, ""))
        if not math.isfinite(value):
            return fallback
        return min(maximum, max(minimum, value))
    except Exception:
        return fallback


def hex_rgba(value, alpha=1.0):
    clean = str(value or "#000000").lstrip("#")
    return (
        int(clean[0:2], 16) / 255.0,
        int(clean[2:4], 16) / 255.0,
        int(clean[4:6], 16) / 255.0,
        alpha,
    )


def fmt_tokens(number):
    number = max(0.0, float(number or 0))
    if number >= 1e9:
        return "%.1fB" % (number / 1e9)
    if number >= 1e6:
        return "%.1fM" % (number / 1e6)
    if number >= 1e5:
        return "%dK" % round(number / 1e3)
    if number >= 1e3:
        return "%.1fK" % (number / 1e3)
    return str(round(number))


def format_latency_ms(value):
    if value is None or isinstance(value, bool):
        return "—"
    try:
        num = float(value)
    except Exception:
        return "—"
    if not math.isfinite(num) or num < 0:
        return "—"
    if num < 1000:
        return "%dms" % int(math.floor(num + 0.5))
    return "%.1fs" % (num / 1000.0)


def clamp01(value):
    return min(1.0, max(0.0, value))


# ---------- X11 via ctypes (libX11 + libXext, no third-party packages) ----------
class XClassHint(ctypes.Structure):
    _fields_ = [("res_name", ctypes.c_char_p), ("res_class", ctypes.c_char_p)]


class XImage(ctypes.Structure):
    _fields_ = [
        ("width", ctypes.c_int),
        ("height", ctypes.c_int),
        ("xoffset", ctypes.c_int),
        ("format", ctypes.c_int),
        ("data", ctypes.c_void_p),
        ("byte_order", ctypes.c_int),
        ("bitmap_unit", ctypes.c_int),
        ("bitmap_bit_order", ctypes.c_int),
        ("bitmap_pad", ctypes.c_int),
        ("depth", ctypes.c_int),
        ("bytes_per_line", ctypes.c_int),
        ("bits_per_pixel", ctypes.c_int),
        ("red_mask", ctypes.c_ulong),
        ("green_mask", ctypes.c_ulong),
        ("blue_mask", ctypes.c_ulong),
        ("_pad", ctypes.c_byte * 128),
    ]


class XWindowAttributes(ctypes.Structure):
    _fields_ = [
        ("x", ctypes.c_int),
        ("y", ctypes.c_int),
        ("width", ctypes.c_int),
        ("height", ctypes.c_int),
        ("border_width", ctypes.c_int),
        ("depth", ctypes.c_int),
        ("visual", ctypes.c_void_p),
        ("root", ctypes.c_ulong),
        ("clazz", ctypes.c_int),
        ("bit_gravity", ctypes.c_int),
        ("win_gravity", ctypes.c_int),
        ("backing_store", ctypes.c_int),
        ("backing_planes", ctypes.c_ulong),
        ("backing_pixel", ctypes.c_ulong),
        ("save_under", ctypes.c_int),
        ("colormap", ctypes.c_ulong),
        ("map_installed", ctypes.c_int),
        ("map_state", ctypes.c_int),
        ("all_event_masks", ctypes.c_long),
        ("your_event_mask", ctypes.c_long),
        ("do_not_propagate_mask", ctypes.c_long),
        ("override_redirect", ctypes.c_int),
        ("screen", ctypes.c_void_p),
        ("_pad", ctypes.c_byte * 256),
    ]


class X11:
    SHAPE_INPUT = 2
    SHAPE_SET = 0
    IS_VIEWABLE = 2

    def __init__(self):
        self.lib = ctypes.CDLL("libX11.so.6")
        self.ext = ctypes.CDLL("libXext.so.6")
        lib = self.lib
        lib.XOpenDisplay.restype = ctypes.c_void_p
        lib.XOpenDisplay.argtypes = [ctypes.c_char_p]
        lib.XDefaultRootWindow.restype = ctypes.c_ulong
        lib.XDefaultRootWindow.argtypes = [ctypes.c_void_p]
        lib.XInternAtom.restype = ctypes.c_ulong
        lib.XInternAtom.argtypes = [ctypes.c_void_p, ctypes.c_char_p, ctypes.c_int]
        lib.XGetWindowProperty.restype = ctypes.c_int
        lib.XGetWindowProperty.argtypes = [
            ctypes.c_void_p, ctypes.c_ulong, ctypes.c_ulong, ctypes.c_long, ctypes.c_long,
            ctypes.c_int, ctypes.c_ulong, ctypes.POINTER(ctypes.c_ulong), ctypes.POINTER(ctypes.c_int),
            ctypes.POINTER(ctypes.c_ulong), ctypes.POINTER(ctypes.c_ulong), ctypes.POINTER(ctypes.c_void_p),
        ]
        lib.XFree.argtypes = [ctypes.c_void_p]
        lib.XGetClassHint.restype = ctypes.c_int
        lib.XGetClassHint.argtypes = [ctypes.c_void_p, ctypes.c_ulong, ctypes.POINTER(XClassHint)]
        lib.XGetWindowAttributes.restype = ctypes.c_int
        lib.XGetWindowAttributes.argtypes = [ctypes.c_void_p, ctypes.c_ulong, ctypes.POINTER(XWindowAttributes)]
        lib.XTranslateCoordinates.restype = ctypes.c_int
        lib.XTranslateCoordinates.argtypes = [
            ctypes.c_void_p, ctypes.c_ulong, ctypes.c_ulong, ctypes.c_int, ctypes.c_int,
            ctypes.POINTER(ctypes.c_int), ctypes.POINTER(ctypes.c_int), ctypes.POINTER(ctypes.c_ulong),
        ]
        lib.XQueryPointer.restype = ctypes.c_int
        lib.XQueryPointer.argtypes = [
            ctypes.c_void_p, ctypes.c_ulong, ctypes.POINTER(ctypes.c_ulong), ctypes.POINTER(ctypes.c_ulong),
            ctypes.POINTER(ctypes.c_int), ctypes.POINTER(ctypes.c_int), ctypes.POINTER(ctypes.c_int),
            ctypes.POINTER(ctypes.c_int), ctypes.POINTER(ctypes.c_uint),
        ]
        lib.XQueryTree.restype = ctypes.c_int
        lib.XQueryTree.argtypes = [
            ctypes.c_void_p, ctypes.c_ulong, ctypes.POINTER(ctypes.c_ulong), ctypes.POINTER(ctypes.c_ulong),
            ctypes.POINTER(ctypes.POINTER(ctypes.c_ulong)), ctypes.POINTER(ctypes.c_uint),
        ]
        try:
            lib.XGetImage.restype = ctypes.c_void_p
            lib.XGetImage.argtypes = [
                ctypes.c_void_p, ctypes.c_ulong, ctypes.c_int, ctypes.c_int,
                ctypes.c_uint, ctypes.c_uint, ctypes.c_ulong, ctypes.c_int,
            ]
            lib.XGetPixel.restype = ctypes.c_ulong
            lib.XGetPixel.argtypes = [ctypes.c_void_p, ctypes.c_int, ctypes.c_int]
            self.can_capture = True
        except Exception:
            self.can_capture = False
        try:
            lib.XDestroyImage.restype = ctypes.c_int
            lib.XDestroyImage.argtypes = [ctypes.c_void_p]
            self.can_destroy_image = True
        except Exception:
            self.can_destroy_image = False
        self.ext.XShapeCombineRectangles.restype = None
        self.ext.XShapeCombineRectangles.argtypes = [
            ctypes.c_void_p, ctypes.c_ulong, ctypes.c_int, ctypes.c_int, ctypes.c_int,
            ctypes.c_void_p, ctypes.c_int, ctypes.c_int, ctypes.c_int,
        ]
        self.display = lib.XOpenDisplay(None)
        if not self.display:
            raise RuntimeError("XOpenDisplay failed")
        self.root = lib.XDefaultRootWindow(self.display)

    def atom(self, name):
        return self.lib.XInternAtom(self.display, name.encode("ascii"), 0)

    def get_property(self, window, name):
        prop_atom = self.atom(name)
        actual_type = ctypes.c_ulong()
        actual_format = ctypes.c_int()
        nitems = ctypes.c_ulong()
        bytes_after = ctypes.c_ulong()
        data_ptr = ctypes.c_void_p()
        status = self.lib.XGetWindowProperty(
            self.display, window, prop_atom, 0, 2048, 0, 0,
            ctypes.byref(actual_type), ctypes.byref(actual_format), ctypes.byref(nitems),
            ctypes.byref(bytes_after), ctypes.byref(data_ptr),
        )
        if status != 0 or not data_ptr.value:
            return None
        try:
            if actual_format.value == 32:
                arr = ctypes.cast(data_ptr, ctypes.POINTER(ctypes.c_ulong))
                return [int(arr[i]) for i in range(nitems.value)]
            if actual_format.value == 8:
                return ctypes.string_at(data_ptr.value, nitems.value)
            return None
        finally:
            self.lib.XFree(data_ptr)

    def window_class_text(self, window):
        hint = XClassHint()
        if not self.lib.XGetClassHint(self.display, window, ctypes.byref(hint)):
            return ""
        parts = []
        try:
            if hint.res_name:
                parts.append(hint.res_name.decode("utf-8", "ignore"))
            if hint.res_class:
                parts.append(hint.res_class.decode("utf-8", "ignore"))
        finally:
            if hint.res_name:
                self.lib.XFree(hint.res_name)
            if hint.res_class:
                self.lib.XFree(hint.res_class)
        return " ".join(parts)

    def window_title(self, window):
        for prop in ("_NET_WM_NAME", "WM_NAME"):
            value = self.get_property(window, prop)
            if isinstance(value, bytes):
                text = value.decode("utf-8", "replace").strip().strip("\x00")
                if text:
                    return text[:512]
        return None

    def set_click_through(self, xid):
        # Empty input shape: mouse events pass through to the Qoder window below.
        self.ext.XShapeCombineRectangles(
            self.display, xid, self.SHAPE_INPUT, 0, 0, None, 0, self.SHAPE_SET, 0
        )

    def pointer(self):
        root_return = ctypes.c_ulong()
        child_return = ctypes.c_ulong()
        root_x = ctypes.c_int()
        root_y = ctypes.c_int()
        win_x = ctypes.c_int()
        win_y = ctypes.c_int()
        mask = ctypes.c_uint()
        ok = self.lib.XQueryPointer(
            self.display, self.root, ctypes.byref(root_return), ctypes.byref(child_return),
            ctypes.byref(root_x), ctypes.byref(root_y), ctypes.byref(win_x), ctypes.byref(win_y),
            ctypes.byref(mask),
        )
        if not ok:
            return None
        return root_x.value, root_y.value

    def _client_windows(self):
        data = self.get_property(self.root, "_NET_CLIENT_LIST")
        if data:
            return data
        root_return = ctypes.c_ulong()
        parent_return = ctypes.c_ulong()
        children = ctypes.POINTER(ctypes.c_ulong)()
        count = ctypes.c_uint()
        if not self.lib.XQueryTree(
            self.display, self.root, ctypes.byref(root_return), ctypes.byref(parent_return),
            ctypes.byref(children), ctypes.byref(count),
        ):
            return []
        out = []
        try:
            for i in range(count.value):
                out.append(int(children[i]))
        finally:
            if children:
                self.lib.XFree(children)
        return out

    def find_qoder(self):
        try:
            windows = self._client_windows()
            active_data = self.get_property(self.root, "_NET_ACTIVE_WINDOW")
            active = active_data[0] if active_data else 0
            hidden_atom = self.atom("_NET_WM_STATE_HIDDEN")
            best = None
            for window in windows:
                if not window:
                    continue
                if "qoder" not in self.window_class_text(window).lower():
                    continue
                attrs = XWindowAttributes()
                if not self.lib.XGetWindowAttributes(self.display, window, ctypes.byref(attrs)):
                    continue
                if attrs.map_state != self.IS_VIEWABLE:
                    continue
                width = int(attrs.width)
                height = int(attrs.height)
                if width <= 200 or height <= 150:
                    continue
                state = self.get_property(window, "_NET_WM_STATE")
                if state and hidden_atom in state:
                    continue
                tx = ctypes.c_int()
                ty = ctypes.c_int()
                child = ctypes.c_ulong()
                if not self.lib.XTranslateCoordinates(
                    self.display, window, self.root, 0, 0, ctypes.byref(tx), ctypes.byref(ty), ctypes.byref(child)
                ):
                    continue
                area = width * height
                if best is None or area > best["area"]:
                    best = {
                        "x": tx.value, "y": ty.value, "width": width, "height": height,
                        "area": area, "xid": window, "title": self.window_title(window),
                    }
            if best is None:
                return None
            if active == 0 or active == best["xid"]:
                best["active"] = True
            else:
                best["active"] = "qoder" in self.window_class_text(active).lower()
            return best
        except Exception:
            return None

    def capture_luminance(self, x, y, width, height, step, exclude_x0, exclude_x1):
        # X11 root-window pixel sampling for footer calibration (no extra permissions needed).
        if not getattr(self, "can_capture", False):
            return None
        if width < 8 or height < 8:
            return None
        try:
            img_ptr = self.lib.XGetImage(self.display, self.root, int(x), int(y), int(width), int(height), 0xFFFFFFFF, 2)
        except Exception:
            return None
        if not img_ptr:
            return None
        try:
            image = ctypes.cast(img_ptr, ctypes.POINTER(XImage)).contents
            bpp = int(image.bits_per_pixel) // 8
            if bpp not in (3, 4):
                return None
            bpl = int(image.bytes_per_line)
            data_addr = int(image.data)
            red_mask = int(image.red_mask)
            green_mask = int(image.green_mask)
            blue_mask = int(image.blue_mask)
            if not (red_mask and green_mask and blue_mask):
                return None
            r_shift = (red_mask & -red_mask).bit_length() - 1
            g_shift = (green_mask & -green_mask).bit_length() - 1
            b_shift = (blue_mask & -blue_mask).bit_length() - 1
            r_max = red_mask >> r_shift
            g_max = green_mask >> g_shift
            b_max = blue_mask >> b_shift
            endian = "little" if int(image.byte_order) == 0 else "big"
            cols = []
            px = int(x)
            while px < int(x) + int(width):
                if not (exclude_x0 <= px <= exclude_x1):
                    cols.append(px - int(x))
                px += step
            if len(cols) < 8:
                return None
            rows = []
            for row in range(int(height)):
                base = data_addr + row * bpl
                line_vals = []
                for col in cols:
                    raw = int.from_bytes(ctypes.string_at(base + col * bpp, bpp), endian)
                    r = ((raw & red_mask) >> r_shift) * 255 // r_max
                    g = ((raw & green_mask) >> g_shift) * 255 // g_max
                    b = ((raw & blue_mask) >> b_shift) * 255 // b_max
                    line_vals.append((r * 30 + g * 59 + b * 11) // 100)
                rows.append(line_vals)
            return rows, cols
        except Exception:
            return None
        finally:
            try:
                if getattr(self, "can_destroy_image", False):
                    self.lib.XDestroyImage(img_ptr)
                else:
                    self.lib.XFree(img_ptr)
            except Exception:
                pass


def analyze_footer_rows(rows, cols, scale=1.0, mid_x=0, strip_width=0):
    # Mirrors the Windows pixel calibration: locate the nearest content band above
    # the window bottom, derive its center offset and glyph-band height, then find
    # the horizontal gap between the last text cluster left of the window center
    # and the first one right of it (the overlay anchor).
    if not rows or len(rows) < 8:
        return None
    height = len(rows)
    count_cols = len(rows[0])
    if count_cols < 8 or count_cols != len(cols):
        return None
    flat = sorted(value for row in rows for value in row)
    background = flat[len(flat) // 2]
    scores = []
    max_score = 0
    for row in rows:
        count = sum(1 for value in row if abs(value - background) > 26)
        scores.append(count)
        if count > max_score:
            max_score = count
    if max_score < 6:
        return None
    strong = max(3.0, count_cols * 0.025)
    low = max(1.5, count_cols * 0.006)
    min_peak = max(8.0, count_cols * 0.02)
    best_offset = 1e12
    best_center = -1.0
    best_height = 0.0
    best_peak = 0.0
    best_lo = best_hi = 0
    y_hi = height - 1
    while y_hi >= 0:
        if scores[y_hi] < strong:
            y_hi -= 1
            continue
        y_lo = y_hi
        while y_lo - 1 >= 0 and scores[y_lo - 1] >= strong:
            y_lo -= 1
        peak = max(scores[y_lo:y_hi + 1])
        if peak >= min_peak:
            e_lo, e_hi = y_lo, y_hi
            while e_lo - 1 >= 0 and scores[e_lo - 1] >= low:
                e_lo -= 1
            while e_hi + 1 < height and scores[e_hi + 1] >= low:
                e_hi += 1
            band_height = e_hi - e_lo + 1
            if 4 <= band_height <= 70 * scale:
                sum_w = sum(scores[e_lo:e_hi + 1])
                sum_ys = sum(yy * scores[yy] for yy in range(e_lo, e_hi + 1))
                center = (sum_ys / sum_w) if sum_w > 0 else (e_lo + e_hi) / 2.0
                offset = (height - 1) - center
                if offset < best_offset:
                    best_offset = offset
                    best_center = center
                    best_height = band_height
                    best_peak = peak
                    best_lo, best_hi = e_lo, e_hi
        y_hi = y_lo - 1
    if best_center < 0:
        return None
    # 列占用：内容带任一行出现文字像素即视为占用；间距小于 merge_gap 的占用段并入同一簇。
    # 间距阈值介于词内间隔（约 20 DIP）与原生页脚左右簇到叠加条的留白之间。
    merge_gap = int(round(32.0 * scale))
    max_span = int(round(320.0 * scale))
    occ = [any(abs(rows[yy][c] - background) > 26 for yy in range(best_lo, best_hi + 1)) for c in range(count_cols)]
    best_l = -1
    best_r = -1
    i0 = 0
    while i0 < count_cols:
        while i0 < count_cols and not occ[i0]:
            i0 += 1
        if i0 >= count_cols:
            break
        i1 = i0
        while i1 + 1 < count_cols:
            j = i1 + 1
            while j < count_cols and not occ[j]:
                j += 1
            if j >= count_cols or cols[j] - cols[i1] > merge_gap:
                break
            i1 = j
        c_l, c_r = cols[i0], cols[i1]
        if c_r < mid_x:
            if c_r > best_l:
                best_l = c_r
        elif c_l > mid_x:
            if best_r < 0 or c_l < best_r:
                best_r = c_l
        else:
            # 跨过窗口中线的簇：窄的视为左侧簇（长工作区名），宽的是整段居中文字
            if c_r - c_l > max_span:
                return None
            best_l = c_r
        i0 = i1 + 1
    if best_l < 0:
        return None
    return {
        "center_y": best_center,
        "band_height": best_height,
        "peak": best_peak,
        "gap_l": best_l,
        # 右侧无簇时按窗口中线镜像左缘；回退到条带右缘会让叠加条盖住右簇且无法自纠
        "gap_r": best_r if best_r >= 0 else min(strip_width, 2 * mid_x - best_l),
    }


# ---------- GTK 3 + cairo + Pango ----------
def main():
    port = ARGS["port"]
    parent_pid = ARGS["parent_pid"]
    stats_url = "http://127.0.0.1:%d/stats" % port
    refresh_ms = int(env_number("QODER_TOKEN_STATUS_REFRESH_MS", 3000, 1000, 60000))
    idle_stop_ms = int(env_number("QODER_TOKEN_STATUS_IDLE_MS", 30000, 5000, 600000))
    idle_probe_ms = int(env_number("QODER_TOKEN_STATUS_IDLE_PROBE_MS", 15000, 5000, 300000))
    forced_scale = env_number("QODER_TOKEN_STATUS_FONT_SCALE", 0, 0, 2)
    raw_bottom_offset = os.environ.get("QODER_TOKEN_STATUS_BOTTOM_OFFSET")
    has_bottom_offset_env = bool(raw_bottom_offset and raw_bottom_offset.strip())
    bottom_offset = env_number("QODER_TOKEN_STATUS_BOTTOM_OFFSET", 32.5, 16, 64)
    auto_calibration_enabled = os.environ.get("QODER_TOKEN_STATUS_LINUX_CALIBRATION", "1") != "0"

    if sys.version_info < (3, 10):
        log("Python 3.10+ is required (found %d.%d); overlay skipped." % sys.version_info[:2])
        return 0

    session_type = os.environ.get("XDG_SESSION_TYPE", "").lower()
    if session_type == "wayland" and os.environ.get("QODER_TOKEN_STATUS_FORCE_X11") != "1":
        log("Wayland session detected; bottom overlay needs X11. Skipping overlay (inline card and sidebar views still work).")
        return 0
    if not os.environ.get("DISPLAY"):
        log("DISPLAY is not set; bottom overlay skipped.")
        return 0

    try:
        import gi
        try:
            gi.require_foreign("cairo")
        except Exception:
            pass
        gi.require_version("Gtk", "3.0")
        gi.require_version("Gdk", "3.0")
        gi.require_version("Pango", "1.0")
        gi.require_version("PangoCairo", "1.0")
        from gi.repository import Gdk, GLib, Gtk, Pango, PangoCairo
        import cairo
    except Exception as error:
        log("GTK3 / PyGObject / pycairo unavailable (%s); bottom overlay skipped." % error)
        return 0

    gtk_version = (Gtk.get_major_version(), Gtk.get_minor_version())
    if gtk_version[0] != 3 or gtk_version < (3, 24):
        log("GTK 3.24+ is required (found %d.%d); bottom overlay skipped." % gtk_version)
        return 0

    try:
        import fcntl
    except Exception:
        fcntl = None

    # Single-instance lock: blocks until a previous overlay instance releases/exits.
    lock_fd = None
    lock_path = os.path.join(os.environ.get("TMPDIR") or "/tmp", "qoder-token-status-overlay-linux.lock")
    if fcntl is not None:
        try:
            lock_fd = os.open(lock_path, os.O_CREAT | os.O_RDWR, 0o600)
            acquired = False
            for _ in range(120):
                try:
                    fcntl.flock(lock_fd, fcntl.LOCK_EX | fcntl.LOCK_NB)
                    acquired = True
                    break
                except OSError:
                    time.sleep(0.25)
            if not acquired:
                log("another overlay instance is active; exit")
                return 0
            os.ftruncate(lock_fd, 0)
            os.write(lock_fd, str(os.getpid()).encode("ascii"))
        except Exception as error:
            log("lock setup failed: %s" % error)

    try:
        x11 = X11()
    except Exception as error:
        log("X11 unavailable (%s); bottom overlay skipped." % error)
        return 0

    try:
        Gtk.init(None)
    except Exception:
        pass

    def clamp_scale(value):
        try:
            value = float(value)
        except Exception:
            return 1.0
        if not math.isfinite(value) or value <= 0:
            return 1.0
        return min(MAX_UI_SCALE, max(MIN_UI_SCALE, value))

    # 自适应缩放：优先环境变量；否则读取桌面 GTK 字体大小相对 10pt 基线估算；
    # 之后可由 X11 像素校准（页脚字形带高度）进一步校正，并在窗口过窄时等比缩小。
    font_family = "Sans"
    font_size_pt = float(BASE_FONT_PT)
    try:
        gtk_settings = Gtk.Settings.get_default()
        if gtk_settings is not None:
            gtk_font = gtk_settings.get_property("gtk-font-name")
            if gtk_font:
                system_desc = Pango.FontDescription.from_string(str(gtk_font))
                family = system_desc.get_family()
                if family:
                    font_family = family
                size_units = system_desc.get_size()
                if size_units and size_units > 0:
                    font_size_pt = float(size_units) / float(Pango.SCALE)
    except Exception:
        pass
    if not math.isfinite(font_size_pt) or font_size_pt <= 0:
        font_size_pt = float(BASE_FONT_PT)
    base_scale = clamp_scale(forced_scale) if forced_scale > 0 else clamp_scale(font_size_pt / float(BASE_FONT_PT))

    UNSET = object()
    state = {
        "lang": "zh",
        "appearance": "dark",
        "has_stats": False,
        "fail_count": 0,
        "visible": False,
        "tip_shown": False,
        "tip_text": "",
        "hover_seg": 0,
        "segments": [],
        "layout": None,
        "bar_w": 10,
        "bar_h": BASE_BAR_HEIGHT * base_scale,
        "frame": None,
        "qoder": None,
        "qoder_active": False,
        "last_qoder_seen": time.monotonic(),
        "last_fetch": 0.0,
        "last_frame_key": "",
        "displayed_title": True,
        "last_window_title": UNSET,
        "last_session_id": None,
        "last_sig": None,
        "last_change_at_ms": time.time() * 1000.0,
        "last_ui_key": "",
        "idle": False,
        "refresh_ms": refresh_ms,
        "idle_stop_ms": idle_stop_ms,
        "idle_probe_ms": idle_probe_ms,
        "stopped": False,
        "font_family": font_family,
        "fallback_scale": base_scale,
        "base_scale": base_scale,
        "ui_scale": base_scale,
        "row_offset": bottom_offset if has_bottom_offset_env else None,
        "gap_left": None,
        "gap_right": None,
        "footer_ok": True,
        "font_pt": BASE_FONT_PT * base_scale,
        "tip_font_pt": BASE_TIP_FONT_PT * base_scale,
        "tip_radius": 6.0 * base_scale,
        "source_font_pt": font_size_pt,
    }
    stats_source_id = None

    SIGNATURE_FIELDS = (
        "sessionId", "title", "turns", "steps", "tokPerSec", "ttftMs", "ttftAvgMs", "ttftSamples", "totalTokens", "inputTokens", "outputTokens",
        "cachedTokens", "cacheHit", "compactionCount", "contextPercent", "contextTokens", "contextWindow",
        "model", "reasoningEffort", "updatedAt",
    )

    def stats_signature(stats):
        return "|".join("" if stats.get(key) is None else str(stats.get(key)) for key in SIGNATURE_FIELDS)

    def cancel_stats():
        nonlocal stats_source_id
        if stats_source_id is not None:
            try:
                GLib.source_remove(stats_source_id)
            except Exception:
                pass
            stats_source_id = None

    def schedule_stats(delay_ms):
        nonlocal stats_source_id
        if state["stopped"]:
            return
        cancel_stats()

        def fire():
            nonlocal stats_source_id
            stats_source_id = None
            if state["stopped"]:
                return False
            try:
                tick_stats(False)
            except Exception as error:
                log("stats timer error: %s" % error)
            if not state["stopped"]:
                schedule_stats(state["idle_probe_ms"] if state["idle"] else state["refresh_ms"])
            return False

        stats_source_id = GLib.timeout_add(int(max(200, delay_ms)), fire)

    _measure_cr = None
    _measure_surface = None

    def metrics_for(scale):
        s = clamp_scale(scale)
        return {
            "scale": s,
            "bar_height": BASE_BAR_HEIGHT * s,
            "font_pt": BASE_FONT_PT * s,
            "tip_font_pt": BASE_TIP_FONT_PT * s,
            "icon_size": BASE_ICON_SIZE * s,
            "ring_size": BASE_RING_SIZE * s,
            "gap_icon": BASE_GAP_ICON * s,
            "gap_seg": BASE_GAP_SEG * s,
            "pad_x": 2.0 * s,
        }

    def font_description(size_pt):
        return Pango.FontDescription.from_string("%s %s" % (state.get("font_family", "Sans"), size_pt))

    def measure_text(text, size_pt):
        nonlocal _measure_cr, _measure_surface
        if _measure_cr is None:
            _measure_surface = cairo.ImageSurface(cairo.FORMAT_ARGB32, 1, 1)
            _measure_cr = cairo.Context(_measure_surface)
        layout = PangoCairo.create_layout(_measure_cr)
        layout.set_font_description(font_description(size_pt))
        layout.set_text(str(text), -1)
        width, height = layout.get_pixel_size()
        return int(width), int(height)

    def make_layout(cr, text, size_pt):
        layout = PangoCairo.create_layout(cr)
        layout.set_font_description(font_description(size_pt))
        layout.set_text(str(text), -1)
        return layout

    def clear_transparent(cr):
        cr.save()
        cr.set_operator(cairo.OPERATOR_SOURCE)
        cr.set_source_rgba(0, 0, 0, 0)
        cr.paint()
        cr.restore()

    def setup_transparent_window(window, width, height):
        window.set_decorated(False)
        window.set_app_paintable(True)
        window.set_resizable(False)
        window.set_skip_taskbar_hint(True)
        window.set_skip_pager_hint(True)
        window.set_accept_focus(False)
        window.set_focus_on_map(False)
        window.set_keep_above(True)
        try:
            window.set_type_hint(Gdk.WindowTypeHint.NOTIFICATION)
        except Exception:
            pass
        try:
            visual = window.get_screen().get_rgba_visual()
            if visual is not None:
                window.set_visual(visual)
        except Exception:
            pass
        window.set_default_size(width, height)

    def apply_click_through(widget):
        def run():
            try:
                gdk_window = widget.get_window()
                if gdk_window is not None:
                    x11.set_click_through(int(gdk_window.get_xid()))
            except Exception:
                pass
            return False
        GLib.idle_add(run)

    win = Gtk.Window(type=Gtk.WindowType.TOPLEVEL)
    setup_transparent_window(win, 240, int(round(state["bar_h"])))
    tip_win = Gtk.Window(type=Gtk.WindowType.TOPLEVEL)
    setup_transparent_window(tip_win, 40, 25)

    def on_main_map(widget, _event):
        apply_click_through(widget)
        return False

    def on_tip_map(widget, _event):
        apply_click_through(widget)
        return False

    win.connect("map-event", on_main_map)
    tip_win.connect("map-event", on_tip_map)

    def T(zh, en):
        return en if state["lang"] == "en" else zh

    def build_view_data(stats):
        lang = state["lang"]
        turns = max(0, round(float(stats.get("turns") or 0)))
        steps = max(0, round(float(stats.get("steps") or 0)))
        speed_raw = float(stats.get("tokPerSec") or 0)
        speed = str(round(speed_raw)) if speed_raw > 0 else "—"
        ttft = format_latency_ms(stats.get("ttftMs"))
        ttft_avg = format_latency_ms(stats.get("ttftAvgMs"))
        try:
            ttft_samples = int(round(float(stats.get("ttftSamples") or 0)))
        except Exception:
            ttft_samples = 0
        if ttft_samples < 0:
            ttft_samples = 0
        total = fmt_tokens(max(0.0, float(stats.get("totalTokens") or 0)))
        cache = ("%d%%" % round(clamp01(float(stats.get("cacheHit") or 0)) * 100)) if steps > 0 else "—"
        raw_ctx = stats.get("contextPercent")
        ctx_pct = None
        if isinstance(raw_ctx, (int, float)) and math.isfinite(raw_ctx):
            ctx_pct = clamp01(float(raw_ctx))
        ctx = ("%d%%" % round(ctx_pct * 100)) if ctx_pct is not None else "—"
        tip_ctx_detail = ""
        try:
            window = float(stats.get("contextWindow") or 0)
        except Exception:
            window = 0.0
        if window > 0:
            parts = "%s / %s tokens" % (fmt_tokens(float(stats.get("contextTokens") or 0)), fmt_tokens(window))
            tip_ctx_detail = (": approx. " + parts) if lang == "en" else ("：约 " + parts)
        if lang == "en":
            t1 = "%d turns %d steps · %s tok/s · TTFT %s" % (turns, steps, speed, ttft)
            t2 = "%s tok · cache hit %s" % (total, cache)
            if ttft_samples > 0:
                tip1 = "Session turns/steps/speed & TTFT (local estimate); latest %s · avg %s (%d turns)" % (ttft, ttft_avg, ttft_samples)
            else:
                tip1 = "Session turns/steps/speed & TTFT (local estimate); no TTFT samples yet"
        else:
            t1 = "%d 轮 %d 步 · %s tok/s · 首字 %s" % (turns, steps, speed, ttft)
            t2 = "%s tok · 缓存命中 %s" % (total, cache)
            if ttft_samples > 0:
                tip1 = "本会话的轮/步/输出速度与首字延迟（本地估算）；最近 %s · 平均 %s（%d 轮）" % (ttft, ttft_avg, ttft_samples)
            else:
                tip1 = "本会话的轮/步/输出速度与首字延迟（本地估算）；暂无首字记录"
        tips = [
            tip1,
            T("累计消耗 token 与缓存命中率（完成轮次取真实值，进行中为估算）",
              "Total tokens consumed and cache hit rate (real values for completed turns, estimated for the current turn)"),
            T("上下文占用", "Context usage") + tip_ctx_detail,
        ]
        return {"t1": t1, "t2": t2, "t3": ctx, "pct": ctx_pct if ctx_pct is not None else 0.0, "tips": tips}

    def compute_layout(view):
        m = metrics_for(state["ui_scale"])
        bar_height = m["bar_height"]
        font_pt = m["font_pt"]
        icon_size = m["icon_size"]
        ring_size = m["ring_size"]
        gap_icon = m["gap_icon"]
        gap_seg = m["gap_seg"]
        pad_x = m["pad_x"]
        w1, h1 = measure_text(view["t1"], font_pt)
        w2, h2 = measure_text(view["t2"], font_pt)
        w3, h3 = measure_text(view["t3"], font_pt)
        x = pad_x
        y_text1 = round((bar_height - h1) / 2.0)
        y_text2 = round((bar_height - h2) / 2.0)
        y_text3 = round((bar_height - h3) / 2.0)
        y_icon = round((bar_height - icon_size) / 2.0)
        y_ring = round((bar_height - ring_size) / 2.0)
        icon1_x = x
        x += icon_size + gap_icon
        t1_x = x
        x += w1 + 2 * m["scale"]
        seg1 = {"x0": icon1_x, "x1": x, "tip": view["tips"][0]}
        x += gap_seg
        icon2_x = x
        x += icon_size + gap_icon
        t2_x = x
        x += w2 + 2 * m["scale"]
        seg2 = {"x0": icon2_x, "x1": x, "tip": view["tips"][1]}
        x += gap_seg
        ring_x = x
        x += ring_size + gap_icon
        t3_x = x
        x += w3 + 2 * m["scale"]
        seg3 = {"x0": ring_x, "x1": x, "tip": view["tips"][2]}
        x += pad_x
        return {
            "icon1_x": icon1_x, "icon2_x": icon2_x, "ring_x": ring_x,
            "t1_x": t1_x, "t2_x": t2_x, "t3_x": t3_x,
            "y_icon": y_icon, "y_ring": y_ring,
            "y_text1": y_text1, "y_text2": y_text2, "y_text3": y_text3,
            "bar_w": int(math.ceil(x)),
            "bar_h": bar_height,
            "font_pt": font_pt,
            "icon_size": icon_size,
            "ring_size": ring_size,
            "scale": m["scale"],
            "segments": [seg1, seg2, seg3],
        }

    def draw_polyline(cr, points, scale, rgba, line_width):
        if len(points) < 2:
            return
        cr.save()
        cr.set_source_rgba(*rgba)
        cr.set_line_width(line_width)
        cr.set_line_cap(cairo.LINE_CAP_ROUND)
        cr.set_line_join(cairo.LINE_JOIN_ROUND)
        cr.move_to(points[0][0] * scale, points[0][1] * scale)
        for px, py in points[1:]:
            cr.line_to(px * scale, py * scale)
        cr.stroke()
        cr.restore()

    def ellipse_points(cx, cy, rx, ry, start, end, steps):
        pts = []
        for i in range(steps + 1):
            t = start + (end - start) * i / steps
            pts.append((cx + rx * math.cos(t), cy + ry * math.sin(t)))
        return pts

    def draw_gauge(cr, x, y, rgba, size):
        scale = size / 24.0
        cr.save()
        cr.translate(x, y)
        arc = []
        for deg in range(150, 391, 6):
            rad = math.radians(deg)
            arc.append((12 + 10 * math.cos(rad), 14 + 10 * math.sin(rad)))
        draw_polyline(cr, arc, scale, rgba, 1.8 * scale)
        draw_polyline(cr, [(12, 14), (16, 10)], scale, rgba, 1.8 * scale)
        cr.restore()

    def draw_db(cr, x, y, rgba, size):
        scale = size / 24.0
        cr.save()
        cr.translate(x, y)
        width = 1.8 * scale
        draw_polyline(cr, ellipse_points(12, 5, 9, 3, 0, math.pi * 2, 28), scale, rgba, width)
        draw_polyline(cr, [(3, 5), (3, 19)], scale, rgba, width)
        draw_polyline(cr, [(21, 5), (21, 19)], scale, rgba, width)
        draw_polyline(cr, ellipse_points(12, 12, 9, 3, 0, math.pi, 16), scale, rgba, width)
        draw_polyline(cr, ellipse_points(12, 19, 9, 3, 0, math.pi, 16), scale, rgba, width)
        cr.restore()

    def draw_ring(cr, x, y, pct, level, palette, size):
        ratio = float(size) / BASE_RING_SIZE
        cr.save()
        cr.translate(x + size / 2.0, y + size / 2.0)
        radius = 6.5 * ratio
        cr.set_line_width(2 * ratio)
        cr.set_line_cap(cairo.LINE_CAP_ROUND)
        cr.set_source_rgba(*hex_rgba(palette["track"]))
        cr.arc(0, 0, radius, 0, math.pi * 2)
        cr.stroke()
        if pct > 0.004:
            color = palette["danger"] if level == "danger" else palette["warn"] if level == "warn" else palette["fill"]
            total = 1.0 if pct >= 0.999 else pct
            cr.set_source_rgba(*hex_rgba(color))
            cr.arc(0, 0, radius, -math.pi / 2.0, -math.pi / 2.0 + math.pi * 2.0 * total)
            cr.stroke()
        cr.restore()

    def on_main_draw(_widget, cr):
        clear_transparent(cr)
        layout = state["layout"]
        if not layout:
            return False
        palette = PALETTES.get(state["appearance"], PALETTES["dark"])
        view = state.get("view")

        def draw_text(text, x, y):
            layout_obj = make_layout(cr, text, layout["font_pt"])
            cr.set_source_rgba(*hex_rgba(palette["fg"]))
            cr.move_to(x, y)
            PangoCairo.show_layout(cr, layout_obj)

        draw_gauge(cr, layout["icon1_x"], layout["y_icon"], hex_rgba(palette["icon"]), layout["icon_size"])
        draw_text(view["t1"], layout["t1_x"], layout["y_text1"])
        draw_db(cr, layout["icon2_x"], layout["y_icon"], hex_rgba(palette["icon"]), layout["icon_size"])
        draw_text(view["t2"], layout["t2_x"], layout["y_text2"])
        level = state.get("level", "ok")
        draw_ring(cr, layout["ring_x"], layout["y_ring"], view["pct"], level, palette, layout["ring_size"])
        draw_text(view["t3"], layout["t3_x"], layout["y_text3"])
        return False

    def rounded_rect(cr, x, y, width, height, radius):
        cr.new_sub_path()
        cr.arc(x + width - radius, y + radius, radius, -math.pi / 2.0, 0)
        cr.arc(x + width - radius, y + height - radius, radius, 0, math.pi / 2.0)
        cr.arc(x + radius, y + height - radius, radius, math.pi / 2.0, math.pi)
        cr.arc(x + radius, y + radius, radius, math.pi, math.pi * 1.5)
        cr.close_path()

    def on_tip_draw(_widget, cr):
        clear_transparent(cr)
        palette = PALETTES.get(state["appearance"], PALETTES["dark"])
        width = state.get("tip_w", 40)
        height = state.get("tip_h", 25)
        rounded_rect(cr, 0.5, 0.5, width - 1, height - 1, state.get("tip_radius", 6.0))
        cr.set_source_rgba(*hex_rgba(palette["tipBg"]))
        cr.fill_preserve()
        cr.set_source_rgba(*hex_rgba(palette["tipBorder"]))
        cr.set_line_width(1)
        cr.stroke()
        text = state.get("tip_text", "")
        layout_obj = make_layout(cr, text, state.get("tip_font_pt", BASE_TIP_FONT_PT))
        text_w, text_h = layout_obj.get_pixel_size()
        cr.set_source_rgba(*hex_rgba(palette["tipFg"]))
        cr.move_to(max(0, (width - text_w) / 2.0), max(0, (height - text_h) / 2.0))
        PangoCairo.show_layout(cr, layout_obj)
        return False

    win.connect("draw", on_main_draw)
    tip_win.connect("draw", on_tip_draw)

    def hide_tip():
        if state["tip_shown"]:
            try:
                tip_win.hide()
            except Exception:
                pass
            state["tip_shown"] = False
        state["hover_seg"] = 0

    def hide_overlay():
        if state["visible"]:
            try:
                win.hide()
            except Exception:
                pass
            state["visible"] = False
            log("hide overlay")
        hide_tip()

    def show_overlay():
        if not state["visible"]:
            try:
                win.show_all()
            except Exception:
                pass
            state["visible"] = True
            log("show overlay")

    def refresh_layout(view):
        layout = compute_layout(view)
        state["layout"] = layout
        state["segments"] = layout["segments"]
        state["bar_w"] = layout["bar_w"]
        state["bar_h"] = layout["bar_h"]
        state["font_pt"] = layout["font_pt"]
        state["tip_font_pt"] = BASE_TIP_FONT_PT * state["ui_scale"]
        state["tip_radius"] = 6.0 * state["ui_scale"]
        try:
            win.resize(int(layout["bar_w"]), int(round(layout["bar_h"])))
        except Exception:
            pass
        try:
            win.queue_draw()
        except Exception:
            pass

    def apply_stats(data):
        state["has_stats"] = True
        if data.get("language") in ("en", "zh"):
            state["lang"] = data["language"]
        appearance = "light" if data.get("appearance") == "light" else "dark"
        state["appearance"] = appearance
        view = build_view_data(data)
        state["view"] = view
        state["ui_scale"] = state["base_scale"]
        state["level"] = "danger" if view["pct"] >= 0.95 else "warn" if view["pct"] >= 0.8 else "ok"
        hide_tip()
        refresh_layout(view)
        apply_position()

    def effective_row_offset():
        if state["row_offset"] is not None:
            return state["row_offset"]
        return 32.5 * state["ui_scale"]

    def apply_position():
        qoder = state["qoder"]
        if qoder is None:
            hide_overlay()
            return
        if not state["has_stats"] or state["fail_count"] >= 2 or not state["qoder_active"] or not state["footer_ok"]:
            hide_overlay()
            return
        available = qoder["width"] - 16
        view = state.get("view")
        # 窗口宽度自适应：整条放不下时等比缩小（最低 0.78）；窗口变宽后再恢复基准缩放
        if view is not None and available > 0:
            bar_w = state["bar_w"]
            if bar_w > available:
                shrunk = clamp_scale(state["ui_scale"] * (available / float(bar_w)))
                if shrunk < state["ui_scale"] - 0.01:
                    state["ui_scale"] = shrunk
                    log("ui scale shrunk to fit window: %.2f" % state["ui_scale"])
                    hide_tip()
                    refresh_layout(view)
            elif state["ui_scale"] < state["base_scale"] - 0.01:
                projected = bar_w * (state["base_scale"] / state["ui_scale"])
                if projected <= available:
                    state["ui_scale"] = state["base_scale"]
                    log("ui scale restored: %.2f" % state["ui_scale"])
                    hide_tip()
                    refresh_layout(view)
        bar_w = state["bar_w"]
        bar_h = state["bar_h"]
        if bar_w + 16 > qoder["width"]:
            hide_overlay()
            return
        ox = int(round(qoder["x"] + (qoder["width"] - bar_w) / 2.0))
        if state["gap_left"] is not None and state["gap_right"] - state["gap_left"] >= bar_w:
            ox = int(round((state["gap_left"] + state["gap_right"]) / 2.0 - bar_w / 2.0))
        oy = int(round(qoder["y"] + qoder["height"] - effective_row_offset() - bar_h / 2.0))
        frame_key = "%d,%d,%d,%d" % (ox, oy, bar_w, int(round(bar_h)))
        if frame_key != state["last_frame_key"]:
            state["last_frame_key"] = frame_key
            try:
                win.resize(int(bar_w), int(round(bar_h)))
                win.move(ox, oy)
            except Exception:
                pass
        state["frame"] = {"x": ox, "y": oy, "w": bar_w, "h": bar_h}
        show_overlay()

    # 页脚基线/字号自适应校准（X11 像素探测，无需额外权限；连续两次测量一致才应用）
    calib_enabled = auto_calibration_enabled and not has_bottom_offset_env and bool(getattr(x11, "can_capture", False))
    calib_next_at = 0.0
    calib_pending = None
    calib_logs = 0
    calib_failures = 0
    calib_geom_key = ""

    def footer_calibration(qoder, scale):
        bar_w = state["bar_w"]
        strip_bottom = 8.0
        strip_height = 84.0
        y0 = int(qoder["y"] + qoder["height"] - (strip_bottom + strip_height) * scale)
        y1 = int(qoder["y"] + qoder["height"] - strip_bottom * scale)
        mid_x = qoder["x"] + qoder["width"] / 2.0
        # 以窗口中线为中心截取条带；右侧裁掉角落区域（帮助按钮与页脚文字行纵向重叠）
        x0 = int(max(qoder["x"] + 4, mid_x - 520 * scale))
        x1 = int(min(qoder["x"] + qoder["width"] - 4 - 96 * scale, mid_x + 520 * scale))
        width = x1 - x0
        height = y1 - y0
        if width < int(140 * scale) or height < int(24 * scale):
            return None
        frame = state.get("frame")
        # 叠加条隐藏时屏幕上没有需要排除的内容
        exclude_x0 = exclude_x1 = -1
        if state["visible"] and frame:
            exclude_x0 = frame["x"] - int(8 * scale)
            exclude_x1 = frame["x"] + frame["w"] + int(8 * scale)
        captured = x11.capture_luminance(x0, y0, width, height, 4, exclude_x0, exclude_x1)
        if not captured:
            return None
        rows, cols = captured
        result = analyze_footer_rows(rows, cols, scale, int(mid_x - x0), width)
        if not result:
            return None
        center_offset_px = (strip_bottom + strip_height) * scale - result["center_y"]
        center_dip = center_offset_px / scale if scale > 0 else center_offset_px
        height_dip = result["band_height"] / scale
        if center_dip < 20 or center_dip > 46:
            return None
        if height_dip < 9 or height_dip > 19.5:
            return None
        # 空隙须容下整条叠加条并两侧各留 16 DIP；叠加条自身遮出的假空隙（两侧仅 8 DIP）在此被排除
        gap_w = result["gap_r"] - result["gap_l"]
        if gap_w < bar_w + int(32 * scale):
            return None
        quantized = round(height_dip * 2.0) / 2.0
        factor = clamp_scale(quantized / 13.0)
        return {
            "row_center": center_offset_px,
            "font_factor": factor,
            "band": height_dip,
            "peak": result["peak"],
            "gap_left": x0 + result["gap_l"],
            "gap_right": x0 + result["gap_r"],
        }

    def maybe_calibrate():
        nonlocal calib_next_at, calib_pending, calib_logs, calib_failures, calib_enabled, calib_geom_key
        if state["stopped"]:
            return
        if not calib_enabled:
            state["footer_ok"] = True
            return
        if not state["qoder_active"] or state["qoder"] is None or state["tip_shown"]:
            return
        now = time.monotonic()
        if now < calib_next_at:
            return
        qoder = state["qoder"]
        scale = state["ui_scale"]
        geom_key = "%d,%d,%d,%d" % (qoder["x"], qoder["y"], qoder["width"], qoder["height"])
        if geom_key != calib_geom_key:
            calib_geom_key = geom_key
            calib_next_at = 0.0
            calib_pending = None
            state["gap_left"] = None
            state["gap_right"] = None
        calibration = None
        try:
            calibration = footer_calibration(qoder, scale)
        except Exception as error:
            calib_failures += 1
            if calib_logs < 3:
                calib_logs += 1
                log("calib error: %s" % error)
            if calib_failures >= 5:
                calib_enabled = False
                state["footer_ok"] = True
                log("calibration disabled after repeated failures")
        if calibration is None:
            # 非会话页面（页脚行缺失或中部被整段文字占据）或瞬时干扰：隐藏，稍后重测
            state["footer_ok"] = False
            calib_pending = None
            calib_next_at = now + 4.0
            return
        calib_failures = 0
        state["footer_ok"] = True
        # 横向空隙随侧栏开合、窗口宽度与文字宽度变化，直接应用，不参与一致性过滤
        state["gap_left"] = calibration["gap_left"]
        state["gap_right"] = calibration["gap_right"]
        if calib_logs < 3:
            calib_logs += 1
            log(
                "calib detected: rowCenter=%.1fpx band=%.1fpx fontFactor=%.2f peak=%.0f gap=%.0f-%.0f"
                % (
                    calibration["row_center"], calibration["band"], calibration["font_factor"], calibration["peak"],
                    calibration["gap_left"], calibration["gap_right"],
                )
            )
        near = (
            state["row_offset"] is not None
            and abs(calibration["row_center"] - state["row_offset"]) <= 0.5
            and abs(calibration["font_factor"] - state["base_scale"]) <= 0.04
        )
        if near:
            calib_pending = None
            calib_next_at = now + 5.0
            return
        if (
            calib_pending is not None
            and abs(calibration["row_center"] - calib_pending["row_center"]) <= 2.0
            and abs(calibration["font_factor"] - calib_pending["font_factor"]) <= 0.02
        ):
            state["row_offset"] = calibration["row_center"]
            if abs(calibration["font_factor"] - state["base_scale"]) > 0.04:
                state["base_scale"] = calibration["font_factor"]
                state["ui_scale"] = calibration["font_factor"]
                if state.get("view") is not None:
                    hide_tip()
                    refresh_layout(state["view"])
            log("calibrated: rowOffset=%.1fpx fontScale=%.2f" % (state["row_offset"], state["base_scale"]))
            calib_pending = None
            calib_next_at = now + 5.0
        else:
            calib_pending = calibration
            calib_next_at = now + 1.5

    def show_tip(segment):
        text = segment.get("tip", "")
        scale = state["ui_scale"]
        tip_font_pt = state.get("tip_font_pt", BASE_TIP_FONT_PT * scale)
        text_w, _text_h = measure_text(text, tip_font_pt)
        tip_w = int(math.ceil(text_w)) + int(math.ceil(18 * scale))
        tip_h = int(math.ceil(25 * scale))
        state["tip_text"] = text
        state["tip_w"] = tip_w
        state["tip_h"] = tip_h
        state["tip_radius"] = 6.0 * scale
        state["tip_font_pt"] = tip_font_pt
        frame = state.get("frame") or {"x": 0, "y": 0, "w": bar_w_safe(), "h": state.get("bar_h", BASE_BAR_HEIGHT * scale)}
        qoder = state["qoder"] or {}
        center_x = frame["x"] + (segment["x0"] + segment["x1"]) / 2.0
        tx = int(round(center_x - tip_w / 2.0))
        gap = int(round(6 * scale))
        margin = int(round(8 * scale))
        if qoder:
            qx = qoder["x"]
            right = qoder["x"] + qoder["width"]
            if tx < qx + margin:
                tx = qx + margin
            if tx + tip_w > right - margin:
                tx = right - margin - tip_w
        ty = frame["y"] - tip_h - gap
        if qoder and ty < qoder["y"] + int(round(4 * scale)):
            ty = frame["y"] + int(round(frame["h"])) + gap
        try:
            tip_win.resize(tip_w, tip_h)
            tip_win.move(tx, ty)
            if not state["tip_shown"]:
                tip_win.show_all()
                state["tip_shown"] = True
            tip_win.queue_draw()
        except Exception:
            pass
        log("tooltip shown seg=%d" % state["hover_seg"])

    def bar_w_safe():
        return state.get("bar_w", 10)

    opener = urllib.request.build_opener(urllib.request.ProxyHandler({}))

    def fetch_json(url):
        try:
            request = urllib.request.Request(url, headers={"Accept": "application/json"})
            with opener.open(request, timeout=2) as response:
                return json.loads(response.read().decode("utf-8"))
        except Exception:
            return None

    def stop_overlay(reason):
        if state["stopped"]:
            return
        state["stopped"] = True
        log("overlay stop: %s" % reason)
        cancel_stats()
        try:
            os.remove(HEARTBEAT_PATH)
        except Exception:
            pass
        try:
            tip_win.hide()
            win.hide()
        except Exception:
            pass
        try:
            if lock_fd is not None:
                os.close(lock_fd)
        except Exception:
            pass
        try:
            Gtk.main_quit()
        except Exception:
            pass

    def tick_stats(force=False):
        if state["stopped"]:
            return
        if state["qoder"] is None or not state["qoder_active"]:
            return
        now_mono = time.monotonic()
        if not force and now_mono - state["last_fetch"] < 0.8:
            return
        state["last_fetch"] = now_mono
        title = state["qoder"].get("title")
        if title != state["displayed_title"]:
            state["displayed_title"] = title
            log("displayed session title=%s" % (title or "<none>"))
        url = stats_url
        if title:
            url += "?title=" + urllib.parse.quote(title, safe="")
        data = fetch_json(url)
        if not isinstance(data, dict):
            state["fail_count"] += 1
            state["idle"] = False
            if state["fail_count"] in (1, 3):
                log("refresh failed (%d)" % state["fail_count"])
            if state["fail_count"] >= 2:
                hide_overlay()
            if state["fail_count"] >= 3:
                stop_overlay("stats endpoint unreachable")
            return
        state["fail_count"] = 0
        if not data.get("sessionId"):
            state["has_stats"] = False
            state["last_session_id"] = None
            state["last_sig"] = None
            state["last_ui_key"] = ""
            hide_overlay()
            return
        # 刷新策略：数据变化保持 3 秒实时刷新；30 秒无变化停止实时刷新，仅保留 15 秒探活；
        # 切换到新会话时仅展示本次快照，若该会话已静默则直接保持空闲。
        session_id = str(data.get("sessionId") or "")
        sig = stats_signature(data)
        activity_ms = float(data.get("activityAtMs") or 0)
        now_ms = time.time() * 1000.0
        session_changed = session_id != state["last_session_id"]
        if session_changed:
            state["last_session_id"] = session_id
            state["last_sig"] = sig
            state["last_change_at_ms"] = min(now_ms, activity_ms) if activity_ms > 0 else now_ms
            state["idle"] = (now_ms - state["last_change_at_ms"]) >= state["idle_stop_ms"]
            if state["idle"]:
                log("idle: single snapshot for session %s, live refresh paused (probe %dms)" % (session_id, state["idle_probe_ms"]))
        elif sig != state["last_sig"]:
            was_idle = state["idle"]
            state["last_sig"] = sig
            state["last_change_at_ms"] = now_ms
            state["idle"] = False
            if was_idle:
                log("activity resumed: live refresh at %dms" % state["refresh_ms"])
        elif not state["idle"] and (now_ms - state["last_change_at_ms"]) >= state["idle_stop_ms"]:
            state["idle"] = True
            log("idle: no data change for %dms, live refresh paused (probe %dms)" % (state["idle_stop_ms"], state["idle_probe_ms"]))
        ui_key = "%s|%s|%s|%s" % (sig, data.get("language") or "", data.get("appearance") or "", data.get("title") or "")
        if ui_key != state["last_ui_key"] or not state["has_stats"]:
            state["last_ui_key"] = ui_key
            apply_stats(data)

    def tick_track():
        if state["stopped"]:
            return True
        if parent_pid:
            try:
                os.kill(parent_pid, 0)
            except OSError:
                stop_overlay("parent server exited")
                return True
        now_mono = time.monotonic()
        if now_mono >= state.get("next_hb", 0):
            state["next_hb"] = now_mono + 5
            write_heartbeat()
        qoder = x11.find_qoder()
        if qoder is None:
            state["qoder"] = None
            state["qoder_active"] = False
            cancel_stats()
            hide_overlay()
            if time.monotonic() - state["last_qoder_seen"] > ACTIVE_WINDOW_MS:
                stop_overlay("qoder window not found")
            return True
        state["qoder"] = qoder
        state["last_qoder_seen"] = time.monotonic()
        active = bool(qoder.get("active"))
        became_active = active and not state["qoder_active"]
        state["qoder_active"] = active
        if not active:
            cancel_stats()
            hide_overlay()
            state["last_frame_key"] = ""
            return True
        title = qoder.get("title")
        previous_title = state["last_window_title"]
        title_changed = previous_title is not UNSET and previous_title != title
        state["last_window_title"] = title
        if became_active or title_changed:
            # 回到前台或切换到另一个任务/会话：立即拉取一次对应任务组数据
            if title_changed:
                log("task switch: title=%s" % (title or "<none>"))
            state["last_fetch"] = 0.0
            tick_stats(True)
            schedule_stats(state["idle_probe_ms"] if state["idle"] else state["refresh_ms"])
        elif stats_source_id is None:
            schedule_stats(state["idle_probe_ms"] if state["idle"] else state["refresh_ms"])
        maybe_calibrate()
        apply_position()
        return True

    def tick_hover():
        if state["stopped"]:
            return True
        if not state["visible"] or not state["qoder_active"] or state["frame"] is None:
            if state["tip_shown"]:
                hide_tip()
            return True
        pos = x11.pointer()
        if pos is None:
            if state["tip_shown"]:
                hide_tip()
            return True
        frame = state["frame"]
        lx = pos[0] - frame["x"]
        ly = pos[1] - frame["y"]
        if lx < 0 or lx > frame["w"] or ly < 0 or ly > frame["h"]:
            if state["tip_shown"]:
                hide_tip()
            return True
        seg_index = 0
        hit = None
        for index, segment in enumerate(state["segments"]):
            if segment["x0"] - 2 <= lx <= segment["x1"] + 2:
                seg_index = index + 1
                hit = segment
                break
        if not seg_index or hit is None:
            if state["tip_shown"]:
                hide_tip()
            return True
        if seg_index != state["hover_seg"] or not state["tip_shown"]:
            state["hover_seg"] = seg_index
            show_tip(hit)
        return True

    def handle_signal(_signum, _frame):
        GLib.idle_add(lambda: stop_overlay("signal") or False)

    for sig in (signal.SIGTERM, signal.SIGINT):
        try:
            signal.signal(sig, handle_signal)
        except Exception:
            pass

    log(
        "overlay start (Linux GTK3/X11) port=%d pid=%d refreshMs=%d idleStopMs=%d idleProbeMs=%d "
        "python=%d.%d.%d gtk=%d.%d fontScale=%.2f (%s, font=%r %.1fpt) calibration=%s"
        % (
            port, os.getpid(), refresh_ms, idle_stop_ms, idle_probe_ms,
            sys.version_info[0], sys.version_info[1], sys.version_info[2], gtk_version[0], gtk_version[1],
            state["base_scale"], "env" if forced_scale > 0 else "auto", font_family, font_size_pt,
            "fixed-env" if has_bottom_offset_env else ("auto" if calib_enabled else "off"),
        )
    )
    # 启动闸门：等 Qoder 主窗口出现并带标题（UI 已加载）再启动定时器，避免与主程序启动争抢资源
    gate_ready = False
    for _ in range(120):
        probe = x11.find_qoder()
        if probe and probe.get("title"):
            gate_ready = True
            break
        write_heartbeat()
        time.sleep(1)
    if not gate_ready:
        log("startup gate: qoder not ready within 120s; exit")
        return 0
    GLib.timeout_add(500, tick_track)
    GLib.timeout_add(100, tick_hover)
    tick_track()
    try:
        Gtk.main()
    finally:
        if lock_fd is not None:
            try:
                os.close(lock_fd)
            except Exception:
                pass
    return 0


if __name__ == "__main__":
    try:
        sys.exit(main())
    except Exception as exc:
        log("fatal: %s" % exc)
        sys.exit(0)
