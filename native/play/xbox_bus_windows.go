//go:build amd64

package main

// Independent Go binding for the fixed, public Xbox 360 subset of ViGEmBus.
// ABI reference: https://github.com/nefarius/ViGEmClient/blob/master/include/ViGEm/km/BusShared.h
// Owner and close semantics: https://github.com/nefarius/ViGEmBus/blob/master/sys/Driver.cpp
// No arbitrary command numbers, device paths or buffers are accepted over IPC.
import (
	"encoding/binary"
	"math/bits"
	"runtime"
	"syscall"
	"time"
	"unsafe"
)

// FILE_DEVICE_BUS_EXTENDER, METHOD_BUFFERED, write access.
const (
	busWrite     = 0x2a<<16 | 2<<14
	ioctlPlug    = busWrite | 0x801<<2
	ioctlUnplug  = busWrite | 0x802<<2
	ioctlVersion = busWrite | 0x803<<2
	ioctlReady   = busWrite | 0x804<<2
	ioctlSubmit  = busWrite | 0xa02<<2
)

var (
	xboxKernel     = syscall.NewLazyDLL("kernel32.dll")
	xboxNewEvent   = xboxKernel.NewProc("CreateEventW")
	xboxResetEvent = xboxKernel.NewProc("ResetEvent")
	xboxGetResult  = xboxKernel.NewProc("GetOverlappedResult")
)

type winXboxBus struct {
	handle, event syscall.Handle
	caps          *syscall.LazyProc
	serial        uint32
	before        uint8
	index         uint32
	verified      bool
}

func (b *winXboxBus) close() bool {
	if b.handle == 0 {
		return false
	}
	ok := syscall.CloseHandle(b.handle) == nil
	b.handle = 0
	b.serial = 0
	b.verified = false
	if b.event != 0 {
		ok = syscall.CloseHandle(b.event) == nil && ok
		b.event = 0
	}
	return ok
}

// Query capabilities, not input state, to avoid reading other players' keys.
// The free mask observed before plugging is the baseline for locating the
// new controller position after the bus reports it ready.
func (b *winXboxBus) free() (uint8, bool) {
	mask, ok := freeXboxPositions(b.caps)
	if ok && b.serial == 0 {
		b.before = mask
	}
	return mask, ok
}

// presentAt confirms through XInput itself that the position is connected.
func (b *winXboxBus) presentAt(idx uint32) bool {
	if idx >= 4 {
		return false
	}
	var caps [8]uint32 // XINPUT_CAPABILITIES, with space for alignment
	code, _, _ := b.caps.Call(uintptr(idx), 0, uintptr(unsafe.Pointer(&caps)))
	return code == 0
}

func freeXboxPositions(getCaps *syscall.LazyProc) (uint8, bool) {
	var mask uint8
	for i := 0; i < 4; i++ {
		var caps [8]uint32 // XINPUT_CAPABILITIES, with space for alignment
		code, _, _ := getCaps.Call(uintptr(i), 0, uintptr(unsafe.Pointer(&caps)))
		switch code {
		case 0:
		case 1167:
			mask |= 1 << i // ERROR_DEVICE_NOT_CONNECTED
		default:
			return 0, false
		}
	}
	return mask, true
}

func (b *winXboxBus) request(command uint32, data []byte, ms uint32) error {
	return b.requestUntil(command, data, ms, nil)
}

func (b *winXboxBus) requestUntil(command uint32, data []byte, ms uint32, active func() bool) error {
	if b.handle == 0 || b.event == 0 || len(data) == 0 {
		return syscall.EINVAL
	}
	if ok, _, _ := xboxResetEvent.Call(uintptr(b.event)); ok == 0 {
		return syscall.EINVAL
	}
	overlapped := &syscall.Overlapped{HEvent: b.event}
	size := uint32(len(data))
	// CancelIoEx only requests cancellation. Keep all buffers pinned until
	// the kernel reports completion, including on the timeout path.
	var pinned runtime.Pinner
	pinned.Pin(overlapped)
	pinned.Pin(&data[0])
	defer pinned.Unpin()
	err := syscall.DeviceIoControl(b.handle, command, &data[0], size, nil, 0, nil, overlapped)
	if err != nil && err != syscall.ERROR_IO_PENDING {
		return err
	}
	timedOut := false
	if err == syscall.ERROR_IO_PENDING {
		// PnP can take seconds on first use. While waiting, watch the
		// foreground and the parent pipe at the same cadence as live input.
		until := time.Now().Add(time.Duration(ms) * time.Millisecond)
		if active != nil {
			ms = min(ms, 10)
		}
		for {
			wait, e := syscall.WaitForSingleObject(b.event, ms)
			if e == nil && wait == syscall.WAIT_OBJECT_0 {
				break
			}
			if e != nil || wait != syscall.WAIT_TIMEOUT || active == nil || !active() || time.Now().After(until) {
				timedOut = true
				syscall.CancelIoEx(b.handle, overlapped)
				break
			}
		}
	}
	var received uint32
	ok, _, failure := xboxGetResult.Call(uintptr(b.handle), uintptr(unsafe.Pointer(overlapped)), uintptr(unsafe.Pointer(&received)), 1)
	if timedOut {
		return syscall.ETIMEDOUT
	}
	if ok == 0 {
		return failure
	}
	return nil
}
func busHeader(data []byte, id uint32) {
	binary.LittleEndian.PutUint32(data, uint32(len(data)))
	binary.LittleEndian.PutUint32(data[4:], id)
}
func (b *winXboxBus) version() bool {
	var msg [8]byte
	busHeader(msg[:], 1)
	return b.request(ioctlVersion, msg[:], 250) == nil
}
func (b *winXboxBus) plug(serial uint32, active func() bool) (bool, bool) {
	if serial == 0 || serial > 16 || b.serial != 0 {
		return false, true
	}
	var msg [16]byte // Xbox360Wired=0. Driver chooses its standard VID/PID.
	busHeader(msg[:], serial)
	if err := b.requestUntil(ioctlPlug, msg[:], 500, active); err != nil {
		return false, err != syscall.Errno(87) // Serial occupied: ERROR_INVALID_PARAMETER
	}
	b.serial = serial
	return true, false
}
func (b *winXboxBus) waitReady(serial uint32, active func() bool) bool {
	if serial == 0 || serial != b.serial {
		return false
	}
	var msg [8]byte
	busHeader(msg[:], serial)
	if b.requestUntil(ioctlReady, msg[:], 2200, active) != nil {
		return false
	}
	// ViGEmBus 1.22 does not reliably return IOCTL_XUSB_GET_USER_INDEX data.
	// Locate the new position by the single XInput slot that became occupied
	// since the baseline was taken, then confirm it through XInput itself.
	until := time.Now().Add(1600 * time.Millisecond)
	for active() && time.Now().Before(until) {
		after, ok := freeXboxPositions(b.caps)
		if !ok {
			return false
		}
		if idx, ok := xboxSlotFromMask(b.before, after); ok && b.presentAt(idx) {
			b.index, b.verified = idx, true
			return true
		}
		time.Sleep(20 * time.Millisecond)
	}
	return false
}

// xboxSlotFromMask accepts only one newly occupied position. A wider change
// means another controller appeared at the same time; the caller must retry.
func xboxSlotFromMask(before, after uint8) (uint32, bool) {
	diff := before ^ after
	if before > 15 || after > 15 || after&^before != 0 || bits.OnesCount8(diff) != 1 {
		return 0, false
	}
	return uint32(bits.TrailingZeros8(diff)), true
}

func (b *winXboxBus) userIndex(serial uint32) (uint32, bool) {
	if serial == 0 || serial != b.serial || !b.verified {
		return 0, false
	}
	// Check only our confirmed position on the hot path. Once lost, a
	// controller taking the same position cannot revive the grant.
	b.verified = b.presentAt(b.index)
	return b.index, b.verified
}
func xboxReport(serial uint32, state gamepad) [20]byte {
	var msg [20]byte
	busHeader(msg[:], serial)
	binary.LittleEndian.PutUint16(msg[8:], state.Buttons&0xf3ff)
	msg[10] = state.LT
	msg[11] = state.RT
	for i, v := range [...]int16{state.LX, state.LY, state.RX, state.RY} {
		binary.LittleEndian.PutUint16(msg[12+2*i:], uint16(v))
	}
	return msg
}
func (b *winXboxBus) submit(serial uint32, state gamepad) bool {
	if serial == 0 || serial != b.serial || state.Buttons&0x0c00 != 0 {
		return false
	}
	msg := xboxReport(serial, state)
	return b.request(ioctlSubmit, msg[:], 30) == nil
}
func (b *winXboxBus) unplug(serial uint32) bool {
	if serial == 0 || serial != b.serial {
		return false
	} // zero would mean all targets
	var msg [8]byte
	busHeader(msg[:], serial)
	b.serial = 0
	b.verified = false
	b.index = 0
	return b.request(ioctlUnplug, msg[:], 80) == nil
}
