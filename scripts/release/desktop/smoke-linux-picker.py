"""Drive the installed application's GTK folder chooser over AT-SPI."""

import subprocess
import sys
import time

import pyatspi


pid, title, folder = sys.argv[1:]
desktop = pyatspi.Registry.getDesktop(0)


def walk(node):
    yield node
    for child in node:
        yield from walk(child)


def dialog():
    for app in desktop:
        if app.get_process_id() == int(pid):
            for window in app:
                if window.name == title:
                    return window
    return None


def is_showing(control):
    return control.getState().contains(pyatspi.STATE_SHOWING)


def control_named(name, roles, enabled=False):
    window = dialog()
    if window is not None:
        for control in walk(window):
            if control.name == name and control.getRole() in roles and is_showing(control):
                if not enabled or control.getState().contains(pyatspi.STATE_SENSITIVE):
                    return control
    return None


def wait_for(check, description):
    deadline = time.monotonic() + 8
    while time.monotonic() < deadline:
        result = check()
        if result is not None:
            return result
        time.sleep(0.1)
    window = dialog()
    if window is not None:
        for control in walk(window):
            if control.name and is_showing(control):
                print(control.getRoleName(), repr(control.name), file=sys.stderr)
    else:
        for app in desktop:
            print("Application", app.get_process_id(), repr(app.name),
                  [(window.getRoleName(), window.name) for window in app], file=sys.stderr)
    raise RuntimeError(description)


def click(control):
    x, y, width, height = control.queryComponent().getExtents(pyatspi.DESKTOP_COORDS)
    if width <= 0 or height <= 0:
        raise RuntimeError(f"No visible bounds for {control.name!r}")
    subprocess.run(
        ["xdotool", "mousemove", "--sync", str(x + width // 2), str(y + height // 2), "click", "1"],
        check=True, timeout=3,
    )


click(wait_for(
    lambda: control_named("Smoke workspaces", {pyatspi.ROLE_LABEL, pyatspi.ROLE_LIST_ITEM}),
    "GTK did not expose the workspace parent bookmark",
))
click(wait_for(
    lambda: control_named(folder, {pyatspi.ROLE_TABLE_CELL, pyatspi.ROLE_TABLE_ROW}),
    "GTK did not expose the Checkout folder in the file list",
))
click(wait_for(
    lambda: control_named("Select", {pyatspi.ROLE_PUSH_BUTTON}, enabled=True),
    "GTK did not enable Select for the Checkout folder",
))
