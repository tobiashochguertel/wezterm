/* Wezterm CSD input-path test, runs inside gnome-shell-test-tool.
 *
 * Spawns WEZTERM_GUI_BIN (env) against the nested compositor, waits for
 * the window, then injects input through Clutter virtual devices —
 * events reach wezterm as real wl_pointer / wl_touch protocol events,
 * exactly like physical input, without touching the user's session.
 *
 * Tests:
 *   1. pointer border resize — sweep offsets inside the right edge,
 *      drag inward; a resize shows up as a frame-rect width change
 *   2. touch border resize — virtual touchscreen on the same border
 *
 * `run()` is the test body, `finish()` fails the run on any failure.
 *
 * Invoked via tests/gnome-e2e/run.sh. Requires gnome-shell-test-tool
 * (GNOME Shell >= 45ish); injects Clutter virtual devices so events
 * reach the client as genuine wl_pointer / wl_touch protocol traffic.
 */

import Clutter from 'gi://Clutter';
import GLib from 'gi://GLib';
import Gio from 'gi://Gio';
import Meta from 'gi://Meta';

import * as Scripting from 'resource:///org/gnome/shell/ui/scripting.js';

const BTN_LEFT = Clutter.BUTTON_PRIMARY; // mutter translates to evdev for wl_pointer.button
const CURSOR_SHAPE_E_RESIZE = 18;
const results = [];

function report(name, ok, detail = '') {
    results.push([name, ok]);
    console.log(
        `[wztest] ${ok ? 'PASS' : 'FAIL'}: ${name}${detail ? ` — ${detail}` : ''}`);
}

async function check(name, fn) {
    try {
        const detail = await fn();
        report(name, true, detail ?? '');
    } catch (e) {
        report(name, false, `${e.message}\n${e.stack ?? ''}`);
    }
}

function assert(cond, msg) {
    if (!cond)
        throw new Error(msg);
}

async function waitFor(pred, timeoutMs, what) {
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
        const v = pred();
        if (v)
            return v;
        await Scripting.sleep(150);
    }
    throw new Error(`timed out waiting for ${what}`);
}

const now = () => GLib.get_monotonic_time();

function findWeztermWindow() {
    return global.get_window_actors()
        .map(a => a.meta_window)
        .find(w => (w.get_wm_class() ?? '').toLowerCase().includes('wezterm'));
}

async function dragPointer(vptr, x0, y0, dx, dy) {
    vptr.notify_absolute_motion(now(), x0, y0);
    await Scripting.sleep(40);
    vptr.notify_button(now(), BTN_LEFT, Clutter.ButtonState.PRESSED);
    const N = 8;
    for (let i = 1; i <= N; i++) {
        await Scripting.sleep(16);
        vptr.notify_absolute_motion(
            now(), Math.round(x0 + (dx * i) / N), Math.round(y0 + (dy * i) / N));
    }
    vptr.notify_button(now(), BTN_LEFT, Clutter.ButtonState.RELEASED);
    await Scripting.sleep(250);
}

async function dragTouch(vtch, x0, y0, dx, dy) {
    vtch.notify_touch_down(now(), 0, x0, y0);
    const N = 8;
    for (let i = 1; i <= N; i++) {
        await Scripting.sleep(16);
        vtch.notify_touch_motion(now(), 0,
            Math.round(x0 + (dx * i) / N), Math.round(y0 + (dy * i) / N));
    }
    vtch.notify_touch_up(now(), 0);
    await Scripting.sleep(250);
}

export async function run() {
    const bin = GLib.getenv('WEZTERM_GUI_BIN');
    assert(bin, 'WEZTERM_GUI_BIN not set');
    console.log(`[wztest] binary: ${bin}`);

    const seat = Clutter.get_default_backend().get_default_seat();
    const vptr = seat.create_virtual_device(Clutter.InputDeviceType.POINTER_DEVICE);
    const vtch = seat.create_virtual_device(Clutter.InputDeviceType.TOUCHSCREEN_DEVICE);
    report('virtual pointer device', !!vptr, '');
    report('virtual touchscreen device', !!vtch, '');

    const logPath = '/tmp/wztest-wayland-debug.log';
    const launcher = new Gio.SubprocessLauncher({flags: Gio.SubprocessFlags.NONE});
    launcher.setenv('WAYLAND_DEBUG', '1', true);
    launcher.set_stderr_file_path(logPath);
    launcher.set_stdout_file_path('/tmp/wztest-stdout.log');
    launcher.spawnv([bin, 'start']);

    const win = await waitFor(findWeztermWindow, 30000, 'wezterm window');
    await waitFor(() => win.get_frame_rect().width > 50, 5000, 'mapped rect');
    await Scripting.sleep(600); // let CSD frame settle

    if (win.maximized_horizontally || win.maximized_vertically) {
        win.unmaximize(Meta.MaximizeFlags.BOTH);
        await waitFor(
            () => !win.maximized_horizontally && !win.maximized_vertically,
            3000, 'unmaximize');
        await Scripting.sleep(300);
    }

    let r = win.get_frame_rect();
    console.log(`[wztest] window rect ${r.x},${r.y} ${r.width}x${r.height}`);

    // --- pointer resize sweep: press at successive offsets inside the
    //     right edge (mid-height), drag inward 40px, watch width shrink.
    let borderOff = null;
    await check('pointer: right-edge resize somewhere in -8..16px band', async () => {
        const midY = r.y + Math.floor(r.height / 2);
        const notes = [];
        // Sweep a band from 8px outside the reported edge to 16px inside —
        // the CSD border may sit at/beyond the frame rect boundary.
        for (let off = -8; off <= 16 && borderOff === null; off++) {
            const x0 = r.x + r.width - off;
            await dragPointer(vptr, x0, midY, -40, 0);
            const r2 = win.get_frame_rect();
            notes.push(`off${off}:${r.width}→${r2.width}`);
            if (r2.width !== r.width) {
                borderOff = off;
                r = r2;
            }
        }
        assert(borderOff !== null,
            `no offset resized (${notes.join(' ')})`);
        return `border hit at ${borderOff}px inside edge`;
    });

    await check('pointer: right-edge hover requests resize cursor', async () => {
        const [ok, bytes] = GLib.file_get_contents(logPath);
        assert(ok, `failed to read ${logPath}`);
        const text = new TextDecoder().decode(bytes);
        const shape = new RegExp(
            `wp_cursor_shape_device_v1#\\d+\\.set_shape\\(\\d+, ${CURSOR_SHAPE_E_RESIZE}\\)`
        ).exec(text);
        assert(shape, 'no e_resize cursor shape request seen');
        const resize = /xdg_toplevel#\d+\.resize/.exec(text);
        assert(!resize || shape.index < resize.index,
            'first e_resize cursor shape request was not before the first resize grab');
        return 'e_resize cursor shape requested before resize grab';
    });

    // --- pointer resize outward (grow), if room on the monitor
    if (borderOff !== null) {
        await check('pointer: drag outward grows width', async () => {
            const midY = r.y + Math.floor(r.height / 2);
            const w0 = r.width;
            await dragPointer(vptr, r.x + r.width - borderOff, midY, 60, 0);
            const r2 = win.get_frame_rect();
            r = r2;
            assert(r2.width !== w0, `width unchanged ${w0}→${r2.width}`);
            return `${w0}→${r2.width}`;
        });
    }

    // --- touch resize on the same border offset
    await check('touch: right-edge resize via wl_touch', async () => {
        assert(borderOff !== null,
            'no pointer border found — skipping equivalent touch test');
        assert(vtch, 'no virtual touchscreen');
        const midY = r.y + Math.floor(r.height / 2);
        const x0 = r.x + r.width - borderOff;
        const w0 = r.width;
        await dragTouch(vtch, x0, midY, -40, 0);
        const r2 = win.get_frame_rect();
        r = r2;
        assert(r2.width !== w0, `width unchanged ${w0}→${r2.width}`);
        return `${w0}→${r2.width}`;
    });

    const passed = results.filter(x => x[1]).length;
    const failed = results.filter(x => !x[1]).length;
    console.log(`[wztest] done: ${passed} passed, ${failed} failed`);
}

export function finish() {
    const failed = results.filter(r => !r[1]);
    if (failed.length)
        throw new Error(`wztest failures: ${failed.map(r => r[0]).join('; ')}`);
}
