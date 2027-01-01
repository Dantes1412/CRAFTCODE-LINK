//go:build windows

package main

import "unsafe"

// Real system mouse input for the verified foreground game window.
//
// Many games (including HoMM3 HotA / HD mod) read the hardware cursor position
// or raw mouse input instead of the coordinates carried by posted window
// messages, so a posted WM_RBUTTONDOWN lands at whatever position the host's
// physical cursor occupies. When realMouse is enabled the turn moves the real
// cursor and injects real button/wheel events with SendInput. Every move or
// press is preceded by a fresh surface.active() check in turn.emit; releases
// are always attempted so a held button can never stick.
var (
	sendInput        = user32.NewProc("SendInput")
	getSystemMetrics = user32.NewProc("GetSystemMetrics")
)

const (
	inputMouse     = 0
	mouseMove      = 0x0001
	mouseLeftDown  = 0x0002
	mouseLeftUp    = 0x0004
	mouseRightDown = 0x0008
	mouseRightUp   = 0x0010
	mouseWheelFlag = 0x0800
	mouseAbsolute  = 0x8000
	mouseVirtual   = 0x4000

	smXVirtualScreen = 76
	smYVirtualScreen = 77
	smCVirtualScreen = 78
	smCVirtualScreenY = 79
)

// MOUSEINPUT is 32 bytes on x64 (4*int32 + 8-byte ULONG_PTR); INPUT adds the
// 4-byte type plus 4 bytes of alignment padding: 40 bytes in total.
type mouseInput struct {
	dx, dy    int32
	mouseData uint32
	flags     uint32
	time      uint32
	extra     uintptr
}

type inputRecord struct {
	kind uint32
	_    uint32
	data [32]byte
}

func sendMouse(flags uint32, dx, dy int32, data uint32) bool {
	var in inputRecord
	in.kind = inputMouse
	mi := (*mouseInput)(unsafe.Pointer(&in.data[0]))
	mi.dx, mi.dy = dx, dy
	mi.mouseData = data
	mi.flags = flags
	n, _, _ := sendInput.Call(1, uintptr(unsafe.Pointer(&in)), unsafe.Sizeof(in))
	return n == 1
}

func sendMouseInput(flags, data uint32) bool { return sendMouse(flags, 0, 0, data) }

// moveRealCursor converts a client point of the validated recipient window to
// physical screen coordinates in the target's own DPI context and moves the
// real cursor with an absolute SendInput event (so games reading raw input or
// the hardware cursor both see the movement).
func moveRealCursor(to recipient, point uintptr) bool {
	screen, ok := clientScreen(to.window, point, false)
	if !ok {
		return false
	}
	x := int32(int16(screen & 0xffff))
	y := int32(int16((screen >> 16) & 0xffff))
	vx, _, _ := getSystemMetrics.Call(smXVirtualScreen)
	vy, _, _ := getSystemMetrics.Call(smYVirtualScreen)
	vw, _, _ := getSystemMetrics.Call(smCVirtualScreen)
	vh, _, _ := getSystemMetrics.Call(smCVirtualScreenY)
	w, h := int64(int32(vw)), int64(int32(vh))
	if w < 2 || h < 2 {
		return false
	}
	norm := func(value, origin, extent int64) (int32, bool) {
		n := (value - origin) * 65535 / (extent - 1)
		if n < 0 {
			n = 0
		}
		if n > 65535 {
			n = 65535
		}
		return int32(n), true
	}
	nx, okx := norm(int64(x), int64(int32(vx)), w)
	ny, oky := norm(int64(y), int64(int32(vy)), h)
	if !okx || !oky {
		return false
	}
	return sendMouse(mouseMove|mouseAbsolute|mouseVirtual, nx, ny, 0)
}

// realMouseEvent handles the WM_MOUSE* subset as real input. It reports
// handled=false for events that must still be posted (keyboard, typing).
func realMouseEvent(to recipient, code, a, b uintptr) (handled, ok bool) {
	switch code {
	case 0x200: // movement
		return true, moveRealCursor(to, b)
	case 0x201: // WM_LBUTTONDOWN
		return true, sendMouseInput(mouseLeftDown, 0)
	case 0x202: // WM_LBUTTONUP
		return true, sendMouseInput(mouseLeftUp, 0)
	case 0x204: // WM_RBUTTONDOWN
		return true, sendMouseInput(mouseRightDown, 0)
	case 0x205: // WM_RBUTTONUP
		return true, sendMouseInput(mouseRightUp, 0)
	case 0x20a: // WM_MOUSEWHEEL: high word of wParam is a signed delta
		delta := int32(int16(a >> 16))
		return true, sendMouseInput(mouseWheelFlag, uint32(delta))
	}
	return false, false
}
