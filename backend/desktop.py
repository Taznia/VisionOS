"""Resolve a deliberate pinch against the active Windows application."""

from __future__ import annotations

import ctypes
import ntpath
import sys
from ctypes import wintypes
from dataclasses import dataclass


@dataclass(frozen=True)
class DesktopTarget:
    window: int
    title: str
    profile: str
    action: str
    keys: tuple[int, ...]


PROFILES = (
    ({"chrome.exe", "msedge.exe", "firefox.exe", "brave.exe"}, "Browser", "Page down", (0x22,)),
    ({"acrord32.exe", "acrobat.exe", "sumatrapdf.exe", "foxitpdfreader.exe"}, "PDF reader", "Page down", (0x22,)),
    ({"microsoft.photos.exe", "photos.exe", "irfanview.exe", "i_view64.exe", "i_view32.exe"}, "Image viewer", "Next image", (0x27,)),
)


class MouseInput(ctypes.Structure):
    _fields_ = [("dx", wintypes.LONG), ("dy", wintypes.LONG), ("data", wintypes.DWORD),
                ("flags", wintypes.DWORD), ("time", wintypes.DWORD), ("extra", ctypes.c_size_t)]


class KeyboardInput(ctypes.Structure):
    _fields_ = [("key", wintypes.WORD), ("scan", wintypes.WORD), ("flags", wintypes.DWORD),
                ("time", wintypes.DWORD), ("extra", ctypes.c_size_t)]


class InputValue(ctypes.Union):
    _fields_ = [("mouse", MouseInput), ("keyboard", KeyboardInput)]


class Input(ctypes.Structure):
    _fields_ = [("kind", wintypes.DWORD), ("value", InputValue)]


class WindowsDesktop:
    def __init__(self) -> None:
        self.supported = sys.platform == "win32"
        if not self.supported:
            return
        self.user = ctypes.WinDLL("user32")
        self.kernel = ctypes.WinDLL("kernel32")
        self.user.GetForegroundWindow.restype = wintypes.HWND
        self.user.GetWindowTextW.argtypes = [wintypes.HWND, wintypes.LPWSTR, ctypes.c_int]
        self.user.GetWindowThreadProcessId.argtypes = [wintypes.HWND, ctypes.POINTER(wintypes.DWORD)]
        self.user.GetAsyncKeyState.argtypes = [ctypes.c_int]
        self.user.GetAsyncKeyState.restype = ctypes.c_short
        self.user.SendInput.argtypes = [wintypes.UINT, ctypes.POINTER(Input), ctypes.c_int]
        self.user.SendInput.restype = wintypes.UINT
        self.kernel.OpenProcess.argtypes = [wintypes.DWORD, wintypes.BOOL, wintypes.DWORD]
        self.kernel.OpenProcess.restype = wintypes.HANDLE
        self.kernel.QueryFullProcessImageNameW.argtypes = [
            wintypes.HANDLE, wintypes.DWORD, wintypes.LPWSTR, ctypes.POINTER(wintypes.DWORD)
        ]
        self.kernel.CloseHandle.argtypes = [wintypes.HANDLE]
        self._window = None
        self._exe = ""

    def escape_pressed(self) -> bool:
        return self.supported and bool(self.user.GetAsyncKeyState(0x1B) & 0x8000)

    def target(self) -> DesktopTarget | None:
        if not self.supported:
            return None
        window = self.user.GetForegroundWindow()
        if not window:
            self._window = None
            return None
        title = ctypes.create_unicode_buffer(512)
        self.user.GetWindowTextW(window, title, len(title))
        if not title.value or "visionos \u2014 spatial gesture workspace" in title.value.casefold():
            return None
        if window != self._window:
            self._exe = self._process_name(window)
            self._window = window if self._exe else None
        for executables, profile, action, keys in PROFILES:
            if self._exe in executables:
                return DesktopTarget(window, title.value, profile, action, keys)
        return None

    def _process_name(self, window: int) -> str:
        pid = wintypes.DWORD()
        self.user.GetWindowThreadProcessId(window, ctypes.byref(pid))
        handle = self.kernel.OpenProcess(0x1000, False, pid)
        if not handle:
            return ""
        try:
            path = ctypes.create_unicode_buffer(1024)
            size = wintypes.DWORD(len(path))
            if self.kernel.QueryFullProcessImageNameW(handle, 0, path, ctypes.byref(size)):
                return ntpath.basename(path.value).lower()
            return ""
        finally:
            self.kernel.CloseHandle(handle)

    def send(self, target: DesktopTarget) -> bool:
        if self.target() != target:
            return False
        if any(self.user.GetAsyncKeyState(key) & 0x8000 for key in (0x10, 0x11, 0x12, 0x5B, 0x5C)):
            return False
        def key_input(key: int, released: bool) -> Input:
            flags = (0 if key == 0x12 else 1) | (2 if released else 0)
            return Input(1, InputValue(keyboard=KeyboardInput(key, 0, flags, 0, 0)))

        releases = [key_input(key, True) for key in reversed(target.keys)]
        sequence = [key_input(key, False) for key in target.keys] + releases
        events = (Input * len(sequence))(*sequence)
        sent = self.user.SendInput(len(events), events, ctypes.sizeof(Input))
        if 0 < sent < len(events):
            cleanup = (Input * len(releases))(*releases)
            self.user.SendInput(len(cleanup), cleanup, ctypes.sizeof(Input))
        return sent == len(events)
