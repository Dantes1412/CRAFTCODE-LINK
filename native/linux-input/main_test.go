//go:build linux
// +build linux

package main

import (
	"encoding/binary"
	"testing"
	"unsafe"
)

func TestUserDevLayout(t *testing.T) {
	if got := unsafe.Sizeof(uinputUserDev{}); got != 1116 {
		t.Fatalf("uinputUserDev size = %d, want 1116", got)
	}
	spec := mouseSpec()
	dev := spec.userDev()
	raw := encodeUserDev(&dev)
	if len(raw) != 1116 {
		t.Fatalf("encoded user dev = %d bytes, want 1116", len(raw))
	}
	if string(raw[:len(spec.name)]) != spec.name {
		t.Fatalf("name prefix = %q", raw[:len(spec.name)])
	}
	// input_id follows the 80-byte name: bustype, vendor, product, version.
	if got := binary.LittleEndian.Uint16(raw[80:82]); got != busUSB {
		t.Fatalf("bustype = %#x", got)
	}
	if got := binary.LittleEndian.Uint16(raw[84:86]); got != spec.product {
		t.Fatalf("product = %#x", got)
	}
	// absmax[0] (ABS_X) starts at 80+8+4 = 92.
	if got := int32(binary.LittleEndian.Uint32(raw[92:96])); got != 65535 {
		t.Fatalf("mouse absmax[ABS_X] = %d", got)
	}
	// absmin[16] (ABS_HAT0X) starts after absmax at 92+256+16*4.
	pad := gamepadSpec(1).userDev()
	padRaw := encodeUserDev(&pad)
	off := 92 + 256 + absHat0X*4
	if got := int32(binary.LittleEndian.Uint32(padRaw[off : off+4])); got != -1 {
		t.Fatalf("pad absmin[ABS_HAT0X] = %d", got)
	}
	// absmax[16] (ABS_HAT0X) in pad is 1.
	if got := int32(binary.LittleEndian.Uint32(padRaw[92+absHat0X*4 : 92+absHat0X*4+4])); got != 1 {
		t.Fatalf("pad absmax[ABS_HAT0X] = %d", got)
	}
}

func TestEventEncoding(t *testing.T) {
	raw := encodeEvents([]event{{evKey, btnLeft, 1}, {evSyn, synReport, 0}})
	if len(raw) != 2*24 {
		t.Fatalf("encoded events = %d bytes, want 48", len(raw))
	}
	if got := binary.LittleEndian.Uint16(raw[16:18]); got != evKey {
		t.Fatalf("type = %d", got)
	}
	if got := binary.LittleEndian.Uint16(raw[18:20]); got != btnLeft {
		t.Fatalf("code = %d", got)
	}
	if got := int32(binary.LittleEndian.Uint32(raw[20:24])); got != 1 {
		t.Fatalf("value = %d", got)
	}
	// Second event: timestamp must be zeroed, type SYN, code 0, value 0.
	for i := 0; i < 16; i++ {
		if raw[24+i] != 0 {
			t.Fatalf("timestamp byte %d not zero", i)
		}
	}
	if got := binary.LittleEndian.Uint16(raw[24+16 : 24+18]); got != evSyn {
		t.Fatalf("second type = %d", got)
	}
}

func TestParseTarget(t *testing.T) {
	valid := []string{
		`{"window":1,"process":2,"thread":3,"started":"1"}`,
		`{"window":"linux","process":"p","thread":"t","started":"s"}`,
		`{"window":1,"process":2,"thread":3,"started":4,"extra":true}`,
	}
	for _, raw := range valid {
		if !parseTarget([]byte(raw)) {
			t.Errorf("parseTarget(%s) = false", raw)
		}
	}
	invalid := []string{
		`[]`, `null`, `{}`, `{"window":1,"process":2,"thread":3}`,
		`{"window":1,"process":null,"thread":3,"started":"1"}`,
		`{"window":1,"process":2,"thread":3,"started":"1"} x`,
		`{"window":1,"window":1,"process":2,"thread":3,"started":"1"}`,
		`not json`,
	}
	for _, raw := range invalid {
		if parseTarget([]byte(raw)) {
			t.Errorf("parseTarget(%s) = true", raw)
		}
	}
}

func TestParseSetup(t *testing.T) {
	ok := []string{
		`{"mode":"pointer","slot":1}`,
		`{"mode":"actions","slot":8}`,
		`{"mode":"both","slot":2}`,
		`{"mode":"both","slot":2,"windowFrame":true}`,
		`{"mode":"both","slot":2,"text":true,"confirm":true}`,
		`{"mode":"both","slot":2,"text":true,"confirm":true,"windowFrame":true,"addressBar":true}`,
		`{"mode":"pad","slot":1,"virtualXbox":true,"confirm":true}`,
		`{"mode":"pad","slot":1,"virtualXbox":true}`,
		`{"mode":"pad","slot":2,"virtualXbox":true}`,
		`{"mode":"pad","slot":3,"virtualXbox":true}`,
		`{"mode":"pad","slot":4,"virtualXbox":true}`,
		`{"mode":"pad","slot":4}`,
		`{"mode":"xbox","slot":1}`,
		`{"mode":"xbox","slot":2}`,
		`{"mode":"xbox","slot":3}`,
		`{"mode":"xbox","slot":4}`,
		`{"mode":"release","slot":1,"held":1023}`,
		`{"mode":"seats","slot":1}`,
		`{"mode":"overlay","slot":1}`,
	}
	for _, raw := range ok {
		if _, valid := parseSetup([]byte(raw)); !valid {
			t.Errorf("parseSetup(%s) = false", raw)
		}
	}
	bad := []string{
		`[]`, `null`, `not json`,
		`{"mode":"pointer"}`,
		`{"mode":"pointer","slot":0}`,
		`{"mode":"pointer","slot":9}`,
		`{"mode":"pointer","slot":1.5}`,
		`{"mode":"pointer","slot":1,"mode":"pointer"}`,
		`{"mode":"pointer","slot":1,"unknown":true}`,
		`{"mode":"pointer","slot":1,"held":1}`,
		`{"mode":"pointer","slot":1,"text":true,"confirm":true}`,
		`{"mode":"actions","slot":1,"windowFrame":true}`,
		`{"mode":"both","slot":1,"text":true}`,
		`{"mode":"both","slot":1,"addressBar":true}`,
		`{"mode":"both","slot":1,"confirm":null}`,
		`{"mode":"pad","slot":5,"virtualXbox":true}`,
		`{"mode":"pad","slot":0}`,
		`{"mode":"pad","slot":5}`,
		`{"mode":"xbox","slot":0}`,
		`{"mode":"xbox","slot":5}`,
		`{"mode":"pad","slot":1,"virtualXbox":true,"text":true,"confirm":true}`,
		`{"mode":"release","slot":1,"held":0}`,
		`{"mode":"release","slot":1}`,
		`{"mode":"release","slot":1,"held":1024}`,
		`{"mode":"nope","slot":1}`,
	}
	for _, raw := range bad {
		if _, valid := parseSetup([]byte(raw)); valid {
			t.Errorf("parseSetup(%s) = true", raw)
		}
	}
}

func TestGamepadSpecUniqueNames(t *testing.T) {
	seen := make(map[string]int)
	for slot := 1; slot <= 4; slot++ {
		spec := gamepadSpec(slot)
		want := "CRAFTCODE LINK Gamepad #" + string(rune('0'+slot))
		if spec.name != want {
			t.Errorf("gamepadSpec(%d).name = %q, want %q", slot, spec.name, want)
		}
		if len(spec.name) >= 80 {
			t.Errorf("gamepadSpec(%d).name too long for uinput: %d bytes", slot, len(spec.name))
		}
		if spec.product != 0x0003 {
			t.Errorf("gamepadSpec(%d).product = %#x, want 0x0003", slot, spec.product)
		}
		if prev, dup := seen[spec.name]; dup {
			t.Errorf("gamepadSpec(%d).name duplicates slot %d: %q", slot, prev, spec.name)
		}
		seen[spec.name] = slot
		dev := spec.userDev()
		raw := encodeUserDev(&dev)
		if got := string(raw[:len(spec.name)]); got != spec.name {
			t.Errorf("slot %d encoded name = %q, want %q", slot, got, spec.name)
		}
	}
	if len(seen) != 4 {
		t.Fatalf("unique gamepad names = %d, want 4", len(seen))
	}
	// Shared feature set: EV_KEY+EV_ABS, all 8 pad buttons and 8 axes.
	spec := gamepadSpec(2)
	if len(spec.evBits) != 2 || len(spec.keyBits) != len(padButtons) || len(spec.absBits) != 8 {
		t.Errorf("gamepadSpec(2) feature counts: ev=%d key=%d abs=%d", len(spec.evBits), len(spec.keyBits), len(spec.absBits))
	}
	if len(padButtons) != 10 {
		t.Errorf("len(padButtons) = %d, want 10", len(padButtons))
	}
}

func TestReadyLine(t *testing.T) {
	cases := []struct {
		raw  string
		want string
	}{
		{`{"mode":"pad","slot":1,"virtualXbox":true}`, "ready xbox 0"},
		{`{"mode":"pad","slot":2,"virtualXbox":true}`, "ready xbox 1"},
		{`{"mode":"pad","slot":3,"virtualXbox":true}`, "ready xbox 2"},
		{`{"mode":"pad","slot":4,"virtualXbox":true}`, "ready xbox 3"},
		{`{"mode":"xbox","slot":1}`, "ready xbox 0"},
		{`{"mode":"xbox","slot":4}`, "ready xbox 3"},
		{`{"mode":"pad","slot":2}`, "ready"},
		{`{"mode":"pad","slot":4,"virtualXbox":false}`, "ready"},
		{`{"mode":"pointer","slot":1}`, "ready"},
		{`{"mode":"both","slot":2}`, "ready"},
	}
	for _, tc := range cases {
		cfg, ok := parseSetup([]byte(tc.raw))
		if !ok {
			t.Errorf("parseSetup(%s) = false", tc.raw)
			continue
		}
		if got := readyLine(cfg); got != tc.want {
			t.Errorf("readyLine(%s) = %q, want %q", tc.raw, got, tc.want)
		}
	}
	if _, ok := parseSetup([]byte(`{"mode":"xbox","slot":5}`)); ok {
		t.Errorf(`parseSetup({"mode":"xbox","slot":5}) = true, want false`)
	}
}

func TestParseFrame(t *testing.T) {
	good := []string{`[0,0,0]`, `[1023,65535,65535]`, `[1024]`, `[4096,-1,0,65535]`, `[2048,65]`, `[0,-32767,32767,0,0,255,0]`}
	for _, raw := range good {
		if _, ok := parseFrame([]byte(raw)); !ok {
			t.Errorf("parseFrame(%s) = false", raw)
		}
	}
	bad := []string{``, `null`, `{}`, `[]`, `[1.5]`, `["1"]`, `[null]`, `[1] [2]`, `[1`, `[` + string(make([]byte, 200)) + `]`}
	for _, raw := range bad {
		if _, ok := parseFrame([]byte(raw)); ok {
			t.Errorf("parseFrame(%s) = true", raw)
		}
	}
}

func TestCharKeyASCII(t *testing.T) {
	cases := []struct {
		c     int
		key   uint16
		shift bool
	}{
		{8, keyBackspace, false},
		{13, keyEnter, false},
		{32, keySpace, false},
		{'a', keyA, false},
		{'z', keyZ, false},
		{'A', keyA, true},
		{'Z', keyZ, true},
		{'0', key0, false},
		{'1', key1, false},
		{'9', key9, false},
		{'!', key1, true},
		{')', key0, true},
		{'-', keyMinus, false},
		{'_', keyMinus, true},
		{'=', keyEqual, false},
		{'+', keyEqual, true},
		{'[', keyLeftBrace, false},
		{'{', keyLeftBrace, true},
		{']', keyRightBrace, false},
		{'}', keyRightBrace, true},
		{'\\', keyBackslash, false},
		{'|', keyBackslash, true},
		{';', keySemicolon, false},
		{':', keySemicolon, true},
		{'\'', keyApostrophe, false},
		{'"', keyApostrophe, true},
		{'`', keyGrave, false},
		{'~', keyGrave, true},
		{',', keyComma, false},
		{'<', keyComma, true},
		{'.', keyDot, false},
		{'>', keyDot, true},
		{'/', keySlash, false},
		{'?', keySlash, true},
	}
	for _, tc := range cases {
		key, shift, ok := charKey(tc.c)
		if !ok || key != tc.key || shift != tc.shift {
			t.Errorf("charKey(%q) = (%d,%v,%v), want (%d,%v,true)", tc.c, key, shift, ok, tc.key, tc.shift)
		}
	}
	for _, c := range []int{0, 7, 9, 10, 14, 31, 127, 0x100, 0x44e + 100} {
		if _, _, ok := charKey(c); ok {
			t.Errorf("charKey(%d) unexpectedly supported", c)
		}
	}
}

func TestCharKeyCyrillic(t *testing.T) {
	cases := []struct {
		c     int
		key   uint16
		shift bool
	}{
		{'а', keyF, false}, {'б', keyComma, false}, {'в', keyD, false}, {'г', keyU, false},
		{'д', keyL, false}, {'е', keyT, false}, {'ж', keySemicolon, false}, {'з', keyP, false},
		{'и', keyB, false}, {'й', keyQ, false}, {'к', keyR, false}, {'л', keyK, false},
		{'м', keyV, false}, {'н', keyY, false}, {'о', keyJ, false}, {'п', keyG, false},
		{'р', keyH, false}, {'с', keyC, false}, {'т', keyN, false}, {'у', keyE, false},
		{'ф', keyA, false}, {'х', keyLeftBrace, false}, {'ц', keyW, false}, {'ч', keyX, false},
		{'ш', keyI, false}, {'щ', keyO, false}, {'ъ', keyRightBrace, false}, {'ы', keyS, false},
		{'ь', keyM, false}, {'э', keyApostrophe, false}, {'ю', keyDot, false}, {'я', keyZ, false},
		{'А', keyF, true}, {'Я', keyZ, true}, {'Й', keyQ, true},
		{'ё', keyGrave, false}, {'Ё', keyGrave, true},
	}
	for _, tc := range cases {
		key, shift, ok := charKey(tc.c)
		if !ok || key != tc.key || shift != tc.shift {
			t.Errorf("charKey(%q/%U) = (%d,%v,%v), want (%d,%v,true)", tc.c, tc.c, key, shift, ok, tc.key, tc.shift)
		}
	}
}

func TestPadHatAndButtons(t *testing.T) {
	cases := []struct {
		mask int
		x, y int
	}{
		{0, 0, 0},
		{1 << 12, 0, -1},
		{1 << 13, 0, 1},
		{1<<12 | 1<<13, 0, 0},
		{1 << 14, -1, 0},
		{1 << 15, 1, 0},
		{1<<14 | 1<<15, 0, 0},
		{1<<15 | 1<<13, 1, 1},
	}
	for _, tc := range cases {
		x, y := padHat(tc.mask)
		if x != tc.x || y != tc.y {
			t.Errorf("padHat(%#x) = (%d,%d), want (%d,%d)", tc.mask, x, y, tc.x, tc.y)
		}
	}
	want := map[uint]uint16{0: btnSouth, 1: btnEast, 2: btnNorth, 3: btnWest, 4: btnTL, 5: btnTR, 8: btnSelect, 9: btnStart, 10: btnThumbL, 11: btnThumbR}
	if len(padButtons) != len(want) {
		t.Fatalf("padButtons len = %d, want %d", len(padButtons), len(want))
	}
	for _, b := range padButtons {
		if want[b.bit] != b.code {
			t.Errorf("padButtons bit %d = %#x, want %#x", b.bit, b.code, want[b.bit])
		}
	}
}
