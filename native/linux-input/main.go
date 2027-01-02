//go:build linux
// +build linux

// CRAFTCODE LINK Linux input helper (MVP-2).
//
// This helper replaces the Windows link-play.exe input path (SendInput /
// HIDMaestro virtual pad) with Linux uinput devices. It speaks the same
// line-oriented JSON protocol on stdin/stdout as the Windows helper:
//
//	stdin line 1: target object {"window":...,"process":...,"thread":...,"started":...}
//	              (validated as an object; HWND values have no meaning on Linux)
//	stdin line 2: setup {"mode":"pointer|actions|both|pad|xbox|release|seats|overlay","slot":1..8,...}
//	stdin next:   JSON arrays: [mask,x,y] state, [1024] Escape, [4096,dir,x,y] wheel,
//	              [2048,char] text character, [buttons,lx,ly,rx,ry,lt,rt] gamepad state
//	stdout:       ready | ready xbox 0..3, text-ready, held <mask> [<applied>], neutral,
//	              or a terminal reason (invalid, privilege, device, unsupported, xbox-unavailable)
//
// Modes:
//
//	pointer  keyboard not created; mask 0..3 (left/right mouse buttons), absolute pointer.
//	actions  mouse not created; mask bits 4..512 are Arrow/Home/End/Space/Enter keys.
//	both     keyboard + mouse.
//	pad/xbox virtual gamepad (7-integer Xbox-style frames, slots 1..4). Each helper
//	         process creates its own uinput pad named "CRAFTCODE LINK Gamepad #<slot>"
//	         so up to four guests are distinguishable in games and diagnostics.
//	         virtualXbox:true or mode "xbox" answers "ready xbox <slot-1>" for source
//	         compatibility with the Windows helper (there is no XInput slot on Linux;
//	         the uinput pad of this process receives every frame). Other pad setups
//	         answer plain "ready".
//	release  no-op acknowledgement "neutral" (Windows crash-recovery pass). Linux
//	         uinput devices disappear with the helper process, so a new process cannot
//	         inherit stuck keys from a dead one; this still answers the protocol.
//	seats    "turn" when /dev/uinput is writable, otherwise a terminal reason.
//	overlay  "unsupported" (the Windows overlay is not part of the Linux MVP-2 scope).
//
// Text input:
//
//	ASCII 32..126, Backspace (8) and Enter (13) are emitted as real key taps using the
//	US layout (Shift is pressed when the character needs it). Cyrillic (0x410..0x44f,
//	0x401, 0x451) is mapped to the physical ЙЦУКЕН positions with Shift for uppercase:
//	that types Cyrillic only while the active XKB layout is Russian (otherwise the same
//	physical keys type their Latin letters). uinput cannot inject Unicode text directly.
//	The helper announces "text-ready" after "ready" when text:true is granted.
//
// Pointer:
//
//	The mouse is an absolute pointer (EV_ABS ABS_X/ABS_Y 0..65535, INPUT_PROP_DIRECT)
//	with BTN_LEFT/BTN_RIGHT and REL_WHEEL. Absolute coordinates are written unchanged;
//	Linux has no HWND-relative frame mapping, so the compositor maps them to the whole
//	desktop. Relative motion and per-window focus enforcement are Windows-only features
//	of the old helper and are not reproduced here.
//
// Cleanup:
//
//	stdin EOF (or an input error after ready) releases every held key/button, prints
//	"neutral" (or "unreleased" if a write failed), destroys the uinput devices with
//	UI_DEV_DESTROY and exits. A killed helper also loses its uinput devices when the
//	kernel closes the file descriptors.
//
// Build (standard library only, no CGO, x86-64 baseline without AVX2):
//
//	CGO_ENABLED=0 GOOS=linux GOARCH=amd64 GOAMD64=v1 \
//	  go build -trimpath -ldflags='-s -w' -o ../../bin/linux/link-input .
//
// or run native/linux-input/build.sh. Diagnostics: --check prints ready/permission/missing
// (exit 0 only for ready); --version prints the helper version.
package main

import (
	"bufio"
	"bytes"
	"encoding/binary"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"os"
	"runtime"
	"strconv"
	"syscall"
	"time"
)

const helperVersion = "1.1.0"

// Linux uinput ioctl requests (asm-generic, amd64) and input-event-codes.h values.
const (
	uinputPath = "/dev/uinput"

	uiDevCreate  = 0x5501
	uiDevDestroy = 0x5502
	uiSetEvBit   = 0x40045564
	uiSetKeyBit  = 0x40045565
	uiSetRelBit  = 0x40045566
	uiSetAbsBit  = 0x40045567
	uiSetPropBit = 0x4004556e

	evSyn = 0x00
	evKey = 0x01
	evRel = 0x02
	evAbs = 0x03

	synReport = 0x00

	relWheel = 0x08

	absX     = 0x00
	absY     = 0x01
	absZ     = 0x02
	absRX    = 0x03
	absRY    = 0x04
	absRZ    = 0x05
	absHat0X = 0x10
	absHat0Y = 0x11

	btnLeft  = 0x110
	btnRight = 0x111

	btnSouth  = 0x130
	btnEast   = 0x131
	btnNorth  = 0x133
	btnWest   = 0x134
	btnTL     = 0x136
	btnTR     = 0x137
	btnSelect = 0x13a
	btnStart  = 0x13b
	btnThumbL = 0x13d
	btnThumbR = 0x13e

	inputPropDirect = 0x01

	busUSB   = 0x03
	vendorID = 0x1209
)

// Key codes (input-event-codes.h). Only physical keys used by the protocol are named.
const (
	keyEsc        = 1
	key1          = 2
	key2          = 3
	key3          = 4
	key4          = 5
	key5          = 6
	key6          = 7
	key7          = 8
	key8          = 9
	key9          = 10
	key0          = 11
	keyMinus      = 12
	keyEqual      = 13
	keyBackspace  = 14
	keyTab        = 15
	keyQ          = 16
	keyW          = 17
	keyE          = 18
	keyR          = 19
	keyT          = 20
	keyY          = 21
	keyU          = 22
	keyI          = 23
	keyO          = 24
	keyP          = 25
	keyLeftBrace  = 26
	keyRightBrace = 27
	keyEnter      = 28
	keyLeftCtrl   = 29
	keyA          = 30
	keyS          = 31
	keyD          = 32
	keyF          = 33
	keyG          = 34
	keyH          = 35
	keyJ          = 36
	keyK          = 37
	keyL          = 38
	keySemicolon  = 39
	keyApostrophe = 40
	keyGrave      = 41
	keyLeftShift  = 42
	keyBackslash  = 43
	keyZ          = 44
	keyX          = 45
	keyC          = 46
	keyV          = 47
	keyB          = 48
	keyN          = 49
	keyM          = 50
	keyComma      = 51
	keyDot        = 52
	keySlash      = 53
	keyRightShift = 54
	keyKpAsterisk = 55
	keyLeftAlt    = 56
	keySpace      = 57
	keyCapsLock   = 58
	keyHome       = 102
	keyUp         = 103
	keyLeft       = 105
	keyRight      = 106
	keyEnd        = 107
	keyDown       = 108
)

// Discrete command markers shared with the Windows helper protocol.
const (
	tapEscape     = 1024
	typeCharacter = 2048
	wheelStep     = 4096
)

const (
	editKeys = 64 | 128 // Space and Enter; textual input uses the discrete lane instead.
)

var actionKeys = [...]struct {
	bit  int
	code uint16
}{
	{4, keyLeft},
	{8, keyUp},
	{16, keyRight},
	{32, keyDown},
	{64, keySpace},
	{128, keyEnter},
	{256, keyHome},
	{512, keyEnd},
}

type padButton struct {
	bit  uint
	code uint16
}

// Standard Gamepad API button order from the renderer's xboxState().
var padButtons = [...]padButton{
	{0, btnSouth},  // A
	{1, btnEast},   // B
	{2, btnNorth},  // X
	{3, btnWest},   // Y
	{4, btnTL},     // LB
	{5, btnTR},     // RB
	{8, btnSelect}, // Back
	{9, btnStart},  // Start
	{10, btnThumbL},
	{11, btnThumbR},
}

// event is one struct input_event on linux/amd64 (24 bytes: timeval + type/code/value).
type event struct {
	typ   uint16
	code  uint16
	value int32
}

const eventSize = 24

func encodeEvents(events []event) []byte {
	b := make([]byte, 0, len(events)*eventSize)
	var raw [eventSize]byte
	for _, e := range events {
		for i := range raw {
			raw[i] = 0
		}
		binary.LittleEndian.PutUint16(raw[16:18], e.typ)
		binary.LittleEndian.PutUint16(raw[18:20], e.code)
		binary.LittleEndian.PutUint32(raw[20:24], uint32(e.value))
		b = append(b, raw[:]...)
	}
	return b
}

// uinputUserDev mirrors struct uinput_user_dev (1116 bytes on 64-bit Linux).
type inputID struct {
	Bustype uint16
	Vendor  uint16
	Product uint16
	Version uint16
}

type uinputUserDev struct {
	Name         [80]byte
	ID           inputID
	FFEffectsMax int32
	AbsMax       [64]int32
	AbsMin       [64]int32
	AbsFuzz      [64]int32
	AbsFlat      [64]int32
}

const userDevSize = 80 + 8 + 4 + 64*4*4

func encodeUserDev(d *uinputUserDev) []byte {
	b := make([]byte, 0, userDevSize)
	b = append(b, d.Name[:]...)
	var tmp [4]byte
	for _, v := range [...]uint16{d.ID.Bustype, d.ID.Vendor, d.ID.Product, d.ID.Version} {
		binary.LittleEndian.PutUint16(tmp[:2], v)
		b = append(b, tmp[:2]...)
	}
	binary.LittleEndian.PutUint32(tmp[:], uint32(d.FFEffectsMax))
	b = append(b, tmp[:]...)
	for _, arr := range [...]*[64]int32{&d.AbsMax, &d.AbsMin, &d.AbsFuzz, &d.AbsFlat} {
		for _, v := range arr {
			binary.LittleEndian.PutUint32(tmp[:], uint32(v))
			b = append(b, tmp[:]...)
		}
	}
	return b
}

func (s *deviceSpec) userDev() uinputUserDev {
	var d uinputUserDev
	copy(d.Name[:], s.name)
	d.ID = inputID{Bustype: busUSB, Vendor: vendorID, Product: s.product, Version: 1}
	d.AbsMin = s.absMin
	d.AbsMax = s.absMax
	return d
}

type deviceSpec struct {
	name     string
	product  uint16
	evBits   []uint16
	keyBits  []uint16
	relBits  []uint16
	absBits  []uint16
	propBits []uint16
	absMin   [64]int32
	absMax   [64]int32
}

func keyboardSpec() *deviceSpec {
	s := &deviceSpec{name: "CRAFTCODE LINK Keyboard", product: 0x0001, evBits: []uint16{evKey}}
	for k := uint16(1); k <= 127; k++ {
		s.keyBits = append(s.keyBits, k)
	}
	return s
}

// Absolute pointer. INPUT_PROP_DIRECT marks the axes as direct screen coordinates;
// the kernel and libinput may classify it as a tablet/touchscreen-like device rather
// than a relative mouse, which is a documented MVP-2 limitation of raw uinput.
func mouseSpec() *deviceSpec {
	s := &deviceSpec{
		name:     "CRAFTCODE LINK Mouse",
		product:  0x0002,
		evBits:   []uint16{evKey, evAbs, evRel},
		keyBits:  []uint16{btnLeft, btnRight},
		relBits:  []uint16{relWheel},
		absBits:  []uint16{absX, absY},
		propBits: []uint16{inputPropDirect},
	}
	s.absMin[absX], s.absMax[absX] = 0, 65535
	s.absMin[absY], s.absMax[absY] = 0, 65535
	return s
}

// gamepadSpec builds the uinput gamepad for one seat (slot 1..4). The device name
// carries the slot number so multiple LINK gamepads stay distinguishable in SDL,
// Steam and system diagnostics; the USB product ID stays shared (0x0003).
func gamepadSpec(slot int) *deviceSpec {
	s := &deviceSpec{
		name:    "CRAFTCODE LINK Gamepad #" + strconv.Itoa(slot),
		product: 0x0003,
		evBits:  []uint16{evKey, evAbs},
		keyBits: []uint16{btnSouth, btnEast, btnNorth, btnWest, btnTL, btnTR, btnSelect, btnStart, btnThumbL, btnThumbR},
		absBits: []uint16{absX, absY, absRX, absRY, absZ, absRZ, absHat0X, absHat0Y},
	}
	for _, ax := range []uint16{absX, absY, absRX, absRY} {
		s.absMin[ax], s.absMax[ax] = -32767, 32767
	}
	for _, ax := range []uint16{absZ, absRZ} {
		s.absMin[ax], s.absMax[ax] = 0, 255
	}
	for _, ax := range []uint16{absHat0X, absHat0Y} {
		s.absMin[ax], s.absMax[ax] = -1, 1
	}
	return s
}

func ioctl(fd int, req uintptr, arg uintptr) error {
	_, _, errno := syscall.Syscall(syscall.SYS_IOCTL, uintptr(fd), req, arg)
	if errno != 0 {
		return errno
	}
	return nil
}

func writeAll(fd int, b []byte) error {
	for len(b) > 0 {
		n, err := syscall.Write(fd, b)
		if err == syscall.EINTR {
			continue
		}
		if err != nil {
			return err
		}
		if n <= 0 {
			return syscall.EIO
		}
		b = b[n:]
	}
	return nil
}

type uinputDevice struct {
	fd      int
	created bool
	name    string
}

func (d *uinputDevice) write(events []event) error {
	if d == nil || d.fd < 0 {
		return syscall.ENODEV
	}
	return writeAll(d.fd, encodeEvents(events))
}

func (d *uinputDevice) destroy() {
	if d == nil || d.fd < 0 {
		return
	}
	if d.created {
		_ = ioctl(d.fd, uiDevDestroy, 0)
		d.created = false
	}
	_ = syscall.Close(d.fd)
	d.fd = -1
}

func openUinput() (int, error) {
	return syscall.Open(uinputPath, syscall.O_WRONLY|syscall.O_CLOEXEC, 0)
}

func configureUinput(fd int, spec *deviceSpec) error {
	for _, bit := range spec.evBits {
		if err := ioctl(fd, uiSetEvBit, uintptr(bit)); err != nil {
			return err
		}
	}
	for _, bit := range spec.keyBits {
		if err := ioctl(fd, uiSetKeyBit, uintptr(bit)); err != nil {
			return err
		}
	}
	for _, bit := range spec.relBits {
		if err := ioctl(fd, uiSetRelBit, uintptr(bit)); err != nil {
			return err
		}
	}
	for _, bit := range spec.absBits {
		if err := ioctl(fd, uiSetAbsBit, uintptr(bit)); err != nil {
			return err
		}
	}
	for _, bit := range spec.propBits {
		// Best effort: older kernels may not implement UI_SET_PROPBIT.
		_ = ioctl(fd, uiSetPropBit, uintptr(bit))
	}
	dev := spec.userDev()
	if err := writeAll(fd, encodeUserDev(&dev)); err != nil {
		return err
	}
	return ioctl(fd, uiDevCreate, 0)
}

// checkUinput reports whether /dev/uinput can be opened for writing.
func checkUinput() string {
	fd, err := syscall.Open(uinputPath, syscall.O_WRONLY|syscall.O_NONBLOCK|syscall.O_CLOEXEC, 0)
	if err == nil {
		_ = syscall.Close(fd)
		return "ready"
	}
	if errors.Is(err, syscall.EACCES) || errors.Is(err, syscall.EPERM) {
		return "permission"
	}
	return "missing"
}

type setup struct {
	Mode        string
	Slot        int
	Held        int
	Confirm     bool
	Text        bool
	AddressBar  bool
	WindowFrame bool
	VirtualXbox bool
}

func isNull(raw json.RawMessage) bool {
	return bytes.Equal(bytes.TrimSpace(raw), []byte("null"))
}

func getString(raw json.RawMessage, out *string) bool {
	return !isNull(raw) && json.Unmarshal(raw, out) == nil
}

func getInt(raw json.RawMessage, out *int) bool {
	return !isNull(raw) && json.Unmarshal(raw, out) == nil
}

func getBool(raw json.RawMessage, out *bool) bool {
	return !isNull(raw) && json.Unmarshal(raw, out) == nil
}

// decodeObject parses a flat JSON object, rejecting duplicate keys and trailing data.
func decodeObject(raw []byte) (map[string]json.RawMessage, bool) {
	raw = bytes.TrimSpace(raw)
	if len(raw) == 0 || raw[0] != '{' {
		return nil, false
	}
	dec := json.NewDecoder(bytes.NewReader(raw))
	tok, err := dec.Token()
	if err != nil || tok != json.Delim('{') {
		return nil, false
	}
	fields := make(map[string]json.RawMessage)
	for dec.More() {
		keyTok, err := dec.Token()
		if err != nil {
			return nil, false
		}
		key, ok := keyTok.(string)
		if !ok {
			return nil, false
		}
		if _, duplicate := fields[key]; duplicate {
			return nil, false
		}
		var val json.RawMessage
		if err := dec.Decode(&val); err != nil {
			return nil, false
		}
		fields[key] = val
	}
	if tok, err := dec.Token(); err != nil || tok != json.Delim('}') {
		return nil, false
	}
	if _, err := dec.Token(); err != io.EOF {
		return nil, false
	}
	return fields, true
}

// parseTarget accepts the Windows-shaped owner object without interpreting HWND values.
func parseTarget(raw []byte) bool {
	fields, ok := decodeObject(raw)
	if !ok {
		return false
	}
	for _, key := range [...]string{"window", "process", "thread", "started"} {
		value, present := fields[key]
		if !present || isNull(value) {
			return false
		}
	}
	return true
}

func parseSetup(raw []byte) (setup, bool) {
	var s setup
	fields, ok := decodeObject(raw)
	if !ok {
		return s, false
	}
	allowed := map[string]bool{
		"mode": true, "slot": true, "held": true, "confirm": true,
		"text": true, "windowFrame": true, "addressBar": true, "virtualXbox": true,
	}
	for key := range fields {
		if !allowed[key] {
			return s, false
		}
	}
	modeRaw, ok := fields["mode"]
	if !ok || !getString(modeRaw, &s.Mode) {
		return s, false
	}
	slotRaw, ok := fields["slot"]
	if !ok || !getInt(slotRaw, &s.Slot) || s.Slot < 1 || s.Slot > 8 {
		return s, false
	}
	if v, ok := fields["held"]; ok && !getInt(v, &s.Held) {
		return s, false
	}
	if v, ok := fields["confirm"]; ok && !getBool(v, &s.Confirm) {
		return s, false
	}
	if v, ok := fields["text"]; ok && !getBool(v, &s.Text) {
		return s, false
	}
	if v, ok := fields["windowFrame"]; ok && !getBool(v, &s.WindowFrame) {
		return s, false
	}
	if v, ok := fields["addressBar"]; ok && !getBool(v, &s.AddressBar) {
		return s, false
	}
	if v, ok := fields["virtualXbox"]; ok && !getBool(v, &s.VirtualXbox) {
		return s, false
	}
	switch s.Mode {
	case "pointer", "actions", "both":
		if s.Held != 0 || s.VirtualXbox {
			return setup{}, false
		}
		if s.WindowFrame && s.Mode != "pointer" && s.Mode != "both" {
			return setup{}, false
		}
		// Text is only granted on the "both" lane with an explicit confirmation.
		if s.Text && (s.Mode != "both" || !s.Confirm) {
			return setup{}, false
		}
		if s.AddressBar && !s.Text {
			return setup{}, false
		}
		return s, true
	case "pad", "xbox":
		if s.Slot > 4 || s.Held != 0 || s.WindowFrame || s.Text || s.AddressBar {
			return setup{}, false
		}
		return s, true
	case "release":
		if s.Held < 1 || s.Held > 1023 || s.WindowFrame || s.Text || s.AddressBar || s.VirtualXbox {
			return setup{}, false
		}
		return s, true
	case "seats", "overlay":
		if s.Held != 0 || s.WindowFrame || s.Text || s.AddressBar || s.VirtualXbox {
			return setup{}, false
		}
		return s, true
	default:
		return setup{}, false
	}
}

func parseFrame(raw []byte) ([]int, bool) {
	raw = bytes.TrimSpace(raw)
	if len(raw) == 0 || raw[0] != '[' || len(raw) > 160 {
		return nil, false
	}
	if bytes.Contains(raw, []byte("null")) {
		return nil, false
	}
	var frame []int
	if err := json.Unmarshal(raw, &frame); err != nil || len(frame) == 0 {
		return nil, false
	}
	return frame, true
}

// Linux letter key codes follow physical QWERTY positions, not alphabet order.
var letterKeys = [...]uint16{
	keyA, keyB, keyC, keyD, keyE, keyF, keyG, keyH, keyI, keyJ, keyK, keyL, keyM,
	keyN, keyO, keyP, keyQ, keyR, keyS, keyT, keyU, keyV, keyW, keyX, keyY, keyZ,
}

// charKey maps a protocol character to a physical key and whether Shift is needed.
// ASCII follows the US layout, Cyrillic follows the standard ЙЦУКЕН positions.
func charKey(c int) (uint16, bool, bool) {
	switch {
	case c == 8:
		return keyBackspace, false, true
	case c == 13:
		return keyEnter, false, true
	case c == 32:
		return keySpace, false, true
	case c >= 'a' && c <= 'z':
		return letterKeys[c-'a'], false, true
	case c >= 'A' && c <= 'Z':
		return letterKeys[c-'A'], true, true
	case c >= '1' && c <= '9':
		return uint16(key1 + c - '1'), false, true
	case c == '0':
		return key0, false, true
	}
	type symbol struct {
		code   int
		key    uint16
		needed bool
	}
	symbols := [...]symbol{
		{'!', key1, true}, {'@', key2, true}, {'#', key3, true}, {'$', key4, true},
		{'%', key5, true}, {'^', key6, true}, {'&', key7, true}, {'*', key8, true},
		{'(', key9, true}, {')', key0, true},
		{'-', keyMinus, false}, {'_', keyMinus, true},
		{'=', keyEqual, false}, {'+', keyEqual, true},
		{'[', keyLeftBrace, false}, {'{', keyLeftBrace, true},
		{']', keyRightBrace, false}, {'}', keyRightBrace, true},
		{'\\', keyBackslash, false}, {'|', keyBackslash, true},
		{';', keySemicolon, false}, {':', keySemicolon, true},
		{'\'', keyApostrophe, false}, {'"', keyApostrophe, true},
		{'`', keyGrave, false}, {'~', keyGrave, true},
		{',', keyComma, false}, {'<', keyComma, true},
		{'.', keyDot, false}, {'>', keyDot, true},
		{'/', keySlash, false}, {'?', keySlash, true},
	}
	for _, sym := range symbols {
		if c == sym.code {
			return sym.key, sym.needed, true
		}
	}
	// Cyrillic alphabet order (а..я) -> physical ЙЦУКЕН key position.
	cyrillic := [...]uint16{
		keyF, keyComma, keyD, keyU, keyL, keyT, keySemicolon, keyP, // а б в г д е ж з
		keyB, keyQ, keyR, keyK, keyV, keyY, keyJ, keyG, // и й к л м н о п
		keyH, keyC, keyN, keyE, keyA, keyLeftBrace, keyW, keyX, // р с т у ф х ц ч
		keyI, keyO, keyRightBrace, keyS, keyM, keyApostrophe, keyDot, keyZ, // ш щ ъ ы ь э ю я
	}
	switch {
	case c >= 0x430 && c <= 0x44f:
		return cyrillic[c-0x430], false, true
	case c >= 0x410 && c <= 0x42f:
		return cyrillic[c-0x410], true, true
	case c == 0x451: // ё
		return keyGrave, false, true
	case c == 0x401: // Ё
		return keyGrave, true, true
	}
	return 0, false, false
}

type session struct {
	setup     setup
	kbd       *uinputDevice
	mouse     *uinputDevice
	pad       *uinputDevice
	writeLine func(string) bool

	outputFailed bool
	lastAck      int

	kbdHeld map[uint16]bool
	btnHeld uint16
	absX    int32
	absY    int32

	padInit bool
	padMask uint16
	padLX   int32
	padLY   int32
	padRX   int32
	padRY   int32
	padLT   int32
	padRT   int32
	padHatX int32
	padHatY int32
}

func (s *session) emit(line string) bool {
	if s.writeLine == nil || !s.writeLine(line) {
		s.outputFailed = true
		return false
	}
	return true
}

func (s *session) apply(frame []int) bool {
	if s.pad != nil {
		return s.applyPad(frame)
	}
	switch len(frame) {
	case 3:
		mask, x, y := frame[0], frame[1], frame[2]
		if mask < 0 || mask > 1023 || x < 0 || x > 65535 || y < 0 || y > 65535 {
			return false
		}
		switch s.setup.Mode {
		case "actions":
			if mask&3 != 0 || x != 0 || y != 0 {
				return false
			}
		case "pointer":
			if mask > 3 {
				return false
			}
		case "both":
		default:
			return false
		}
		return s.applyState(mask, x, y)
	case 1:
		if frame[0] != tapEscape || (s.setup.Mode != "actions" && s.setup.Mode != "both") {
			return false
		}
		return s.tap(keyEsc, false)
	case 4:
		if frame[0] != wheelStep || (s.setup.Mode != "pointer" && s.setup.Mode != "both") {
			return false
		}
		dir, x, y := frame[1], frame[2], frame[3]
		if (dir != 1 && dir != -1) || x < 0 || x > 65535 || y < 0 || y > 65535 {
			return false
		}
		return s.wheel(dir, x, y)
	case 2:
		if frame[0] != typeCharacter || s.setup.Mode != "both" || !s.setup.Text {
			return false
		}
		key, shift, ok := charKey(frame[1])
		if !ok || s.kbd == nil {
			return false
		}
		return s.tap(key, shift)
	default:
		return false
	}
}

func (s *session) applyState(mask, x, y int) bool {
	applied := mask
	if s.setup.Text {
		// While typing, Space/Enter belong to the discrete text lane only.
		applied &^= editKeys
	}
	var kbdEvents, mouseEvents []event
	if s.mouse != nil {
		left := applied&1 != 0
		right := applied&2 != 0
		if left != (s.btnHeld&1 != 0) {
			value := int32(0)
			if left {
				value = 1
				s.btnHeld |= 1
			} else {
				s.btnHeld &^= 1
			}
			mouseEvents = append(mouseEvents, event{evKey, btnLeft, value})
		}
		if right != (s.btnHeld&2 != 0) {
			value := int32(0)
			if right {
				value = 1
				s.btnHeld |= 2
			} else {
				s.btnHeld &^= 2
			}
			mouseEvents = append(mouseEvents, event{evKey, btnRight, value})
		}
		if s.setup.Mode == "pointer" || s.setup.Mode == "both" {
			if int32(x) != s.absX {
				s.absX = int32(x)
				mouseEvents = append(mouseEvents, event{evAbs, absX, s.absX})
			}
			if int32(y) != s.absY {
				s.absY = int32(y)
				mouseEvents = append(mouseEvents, event{evAbs, absY, s.absY})
			}
		}
	}
	if s.kbd != nil {
		for _, action := range actionKeys {
			want := applied&action.bit != 0
			have := s.kbdHeld[action.code]
			if want == have {
				continue
			}
			value := int32(0)
			if want {
				value = 1
				s.kbdHeld[action.code] = true
			} else {
				delete(s.kbdHeld, action.code)
			}
			kbdEvents = append(kbdEvents, event{evKey, action.code, value})
		}
	}
	if len(kbdEvents) > 0 {
		kbdEvents = append(kbdEvents, event{evSyn, synReport, 0})
		if err := s.kbd.write(kbdEvents); err != nil {
			return false
		}
	}
	if len(mouseEvents) > 0 {
		mouseEvents = append(mouseEvents, event{evSyn, synReport, 0})
		if err := s.mouse.write(mouseEvents); err != nil {
			return false
		}
	}
	if mask != s.lastAck {
		s.lastAck = mask
		line := "held " + strconv.Itoa(mask)
		if s.setup.WindowFrame {
			line += " " + strconv.Itoa(applied)
		}
		if !s.emit(line) {
			return false
		}
	}
	return true
}

func (s *session) wheel(dir, x, y int) bool {
	if s.mouse == nil {
		return false
	}
	var events []event
	if int32(x) != s.absX {
		s.absX = int32(x)
		events = append(events, event{evAbs, absX, s.absX})
	}
	if int32(y) != s.absY {
		s.absY = int32(y)
		events = append(events, event{evAbs, absY, s.absY})
	}
	events = append(events,
		event{evRel, relWheel, int32(dir)},
		event{evSyn, synReport, 0})
	return s.mouse.write(events) == nil
}

// tap emits one press report followed by one release report.
func (s *session) tap(key uint16, shift bool) bool {
	if s.kbd == nil {
		return false
	}
	down := make([]event, 0, 4)
	if shift {
		down = append(down, event{evKey, keyLeftShift, 1})
	}
	down = append(down, event{evKey, key, 1}, event{evSyn, synReport, 0})
	if err := s.kbd.write(down); err != nil {
		return false
	}
	up := make([]event, 0, 4)
	up = append(up, event{evKey, key, 0})
	if shift {
		up = append(up, event{evKey, keyLeftShift, 0})
	}
	up = append(up, event{evSyn, synReport, 0})
	return s.kbd.write(up) == nil
}

// padHat maps Gamepad API D-pad bits to Linux ABS_HAT0X/ABS_HAT0Y (-1, 0 or 1).
// Opposite directions cancel to centered.
func padHat(mask int) (int, int) {
	hatX, hatY := 0, 0
	left, right := mask&(1<<14) != 0, mask&(1<<15) != 0
	if left != right {
		if left {
			hatX = -1
		} else {
			hatX = 1
		}
	}
	up, down := mask&(1<<12) != 0, mask&(1<<13) != 0
	if up != down {
		if up {
			hatY = -1
		} else {
			hatY = 1
		}
	}
	return hatX, hatY
}

func (s *session) applyPad(frame []int) bool {
	if len(frame) != 7 {
		return false
	}
	mask := frame[0]
	if mask < 0 || mask > 65535 || frame[5] < 0 || frame[5] > 255 || frame[6] < 0 || frame[6] > 255 {
		return false
	}
	for _, axis := range frame[1:5] {
		if axis < -32767 || axis > 32767 {
			return false
		}
	}
	hatX, hatY := padHat(mask)
	var events []event
	for _, button := range padButtons {
		was := s.padInit && s.padMask&(1<<button.bit) != 0
		now := mask&(1<<button.bit) != 0
		if was == now {
			continue
		}
		value := int32(0)
		if now {
			value = 1
		}
		events = append(events, event{evKey, button.code, value})
	}
	lx, ly, rx, ry := int32(frame[1]), int32(frame[2]), int32(frame[3]), int32(frame[4])
	lt, rt := int32(frame[5]), int32(frame[6])
	hx, hy := int32(hatX), int32(hatY)
	addAxis := func(code uint16, value int32, previous *int32) {
		if !s.padInit || *previous != value {
			*previous = value
			events = append(events, event{evAbs, code, value})
		}
	}
	addAxis(absX, lx, &s.padLX)
	addAxis(absY, ly, &s.padLY)
	addAxis(absRX, rx, &s.padRX)
	addAxis(absRY, ry, &s.padRY)
	addAxis(absZ, lt, &s.padLT)
	addAxis(absRZ, rt, &s.padRT)
	addAxis(absHat0X, hx, &s.padHatX)
	addAxis(absHat0Y, hy, &s.padHatY)
	s.padInit = true
	s.padMask = uint16(mask)
	if len(events) == 0 {
		return true
	}
	events = append(events, event{evSyn, synReport, 0})
	return s.pad.write(events) == nil
}

// releaseAll lifts every held key/button/axis and returns the protocol status line.
func (s *session) releaseAll() string {
	ok := true
	if s.kbd != nil {
		var events []event
		for code := range s.kbdHeld {
			events = append(events, event{evKey, code, 0})
		}
		if len(events) > 0 {
			events = append(events, event{evSyn, synReport, 0})
			if err := s.kbd.write(events); err != nil {
				ok = false
			}
			s.kbdHeld = make(map[uint16]bool)
		}
	}
	if s.mouse != nil {
		var events []event
		if s.btnHeld&1 != 0 {
			events = append(events, event{evKey, btnLeft, 0})
		}
		if s.btnHeld&2 != 0 {
			events = append(events, event{evKey, btnRight, 0})
		}
		if len(events) > 0 {
			events = append(events, event{evSyn, synReport, 0})
			if err := s.mouse.write(events); err != nil {
				ok = false
			}
			s.btnHeld = 0
		}
	}
	if s.pad != nil && s.padInit {
		var events []event
		for _, button := range padButtons {
			if s.padMask&(1<<button.bit) != 0 {
				events = append(events, event{evKey, button.code, 0})
			}
		}
		events = append(events,
			event{evAbs, absX, 0}, event{evAbs, absY, 0},
			event{evAbs, absRX, 0}, event{evAbs, absRY, 0},
			event{evAbs, absZ, 0}, event{evAbs, absRZ, 0},
			event{evAbs, absHat0X, 0}, event{evAbs, absHat0Y, 0},
			event{evSyn, synReport, 0})
		if err := s.pad.write(events); err != nil {
			ok = false
		}
		s.padMask = 0
		s.padInit = false
	}
	if ok {
		return "neutral"
	}
	return "unreleased"
}

func (s *session) destroy() {
	for _, dev := range []*uinputDevice{s.pad, s.mouse, s.kbd} {
		dev.destroy()
	}
}

func (s *session) finish(kind string) int {
	status := s.releaseAll()
	emitted := s.writeLine != nil && s.writeLine(status)
	if kind == "input" && status == "neutral" {
		s.destroy()
		if !emitted || s.writeLine == nil || !s.writeLine("input") {
			return 1
		}
		return 0
	}
	s.destroy()
	if !emitted || status != "neutral" {
		return 1
	}
	return 0
}

var errLineTooLong = errors.New("line too long")

// readLine reads one newline-terminated line up to max bytes (newline included).
// Sized-line overflows are drained so the stream stays aligned for later reads.
func readLine(r *bufio.Reader, max int) ([]byte, error) {
	raw, err := r.ReadSlice('\n')
	if err == bufio.ErrBufferFull {
		for err == bufio.ErrBufferFull {
			_, err = r.ReadSlice('\n')
		}
		return nil, errLineTooLong
	}
	if err != nil && err != io.EOF {
		return nil, err
	}
	if len(raw) == 0 && err == io.EOF {
		return nil, io.EOF
	}
	if len(raw) > max {
		return nil, errLineTooLong
	}
	return bytes.TrimRight(raw, "\r\n"), nil
}

// readyLine is the first protocol line after device creation. Pad/xbox setups that
// request an XInput-style seat answer "ready xbox <slot-1>" (0..3); others "ready".
func readyLine(cfg setup) string {
	if (cfg.Mode == "pad" || cfg.Mode == "xbox") && (cfg.VirtualXbox || cfg.Mode == "xbox") {
		return "ready xbox " + strconv.Itoa(cfg.Slot-1)
	}
	return "ready"
}

func run() int {
	out := bufio.NewWriter(os.Stdout)
	writeLine := func(line string) bool {
		if _, err := out.WriteString(line + "\n"); err != nil {
			return false
		}
		return out.Flush() == nil
	}
	in := bufio.NewReaderSize(os.Stdin, 8192)

	targetRaw, err := readLine(in, 2048)
	if err != nil {
		if err == io.EOF {
			writeLine("closed")
			return 0
		}
		writeLine("invalid")
		return 0
	}
	if !parseTarget(targetRaw) {
		writeLine("invalid")
		return 0
	}
	requestRaw, err := readLine(in, 512)
	if err != nil {
		if err == io.EOF {
			writeLine("closed")
			return 0
		}
		writeLine("invalid")
		return 0
	}
	cfg, ok := parseSetup(requestRaw)
	if !ok {
		writeLine("invalid")
		return 0
	}

	switch cfg.Mode {
	case "release":
		// No device is created, so a fresh Linux helper has nothing held to release.
		writeLine("neutral")
		return 0
	case "overlay":
		// The Windows overlay watcher is intentionally not provided on Linux.
		writeLine("unsupported")
		return 0
	case "seats":
		switch checkUinput() {
		case "ready":
			writeLine("turn")
			return 0
		case "permission":
			writeLine("privilege")
			return 1
		default:
			writeLine("device")
			return 1
		}
	}

	s := &session{
		setup:     cfg,
		writeLine: writeLine,
		kbdHeld:   make(map[uint16]bool),
		absX:      -1,
		absY:      -1,
	}
	created := make([]*uinputDevice, 0, 2)
	cleanup := func() {
		for i := len(created) - 1; i >= 0; i-- {
			created[i].destroy()
		}
	}
	openDevice := func(spec *deviceSpec, pad bool) (*uinputDevice, string) {
		fd, err := openUinput()
		if err != nil {
			if errors.Is(err, syscall.EACCES) || errors.Is(err, syscall.EPERM) {
				return nil, "privilege"
			}
			return nil, "device"
		}
		if err := configureUinput(fd, spec); err != nil {
			_ = syscall.Close(fd)
			if pad {
				return nil, "xbox-unavailable"
			}
			return nil, "device"
		}
		dev := &uinputDevice{fd: fd, created: true, name: spec.name}
		created = append(created, dev)
		return dev, ""
	}

	switch cfg.Mode {
	case "pointer", "both":
		mouse, reason := openDevice(mouseSpec(), false)
		if reason != "" {
			cleanup()
			writeLine(reason)
			return 1
		}
		s.mouse = mouse
	}
	switch cfg.Mode {
	case "actions", "both":
		kbd, reason := openDevice(keyboardSpec(), false)
		if reason != "" {
			cleanup()
			writeLine(reason)
			return 1
		}
		s.kbd = kbd
	}
	if cfg.Mode == "pad" || cfg.Mode == "xbox" {
		pad, reason := openDevice(gamepadSpec(cfg.Slot), true)
		if reason != "" {
			cleanup()
			writeLine(reason)
			return 1
		}
		s.pad = pad
	}

	// Give udev/compositors time to notice the freshly created devices.
	time.Sleep(200 * time.Millisecond)

	if !writeLine(readyLine(cfg)) {
		cleanup()
		return 1
	}
	if cfg.Text && cfg.Mode == "both" {
		if !writeLine("text-ready") {
			cleanup()
			return 1
		}
	}

	for {
		raw, err := readLine(in, 160)
		if err != nil {
			if err == io.EOF {
				return s.finish("eof")
			}
			if errors.Is(err, errLineTooLong) {
				return s.finish("input")
			}
			return s.finish("eof")
		}
		frame, valid := parseFrame(raw)
		if !valid || !s.apply(frame) {
			if s.outputFailed {
				return s.finish("write")
			}
			return s.finish("input")
		}
	}
}

func main() {
	if len(os.Args) > 1 {
		if len(os.Args) == 2 {
			switch os.Args[1] {
			case "--check":
				status := checkUinput()
				fmt.Println(status)
				if status == "ready" {
					os.Exit(0)
				}
				os.Exit(1)
			case "--version":
				fmt.Printf("craftcode-link-input %s %s/%s\n", helperVersion, runtime.GOOS, runtime.GOARCH)
				os.Exit(0)
			}
		}
		fmt.Println("invalid")
		os.Exit(1)
	}
	os.Exit(run())
}
