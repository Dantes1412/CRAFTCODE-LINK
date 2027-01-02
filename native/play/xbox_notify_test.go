package main

import (
	"encoding/binary"
	"testing"
)

func TestXboxNotificationMotors(t *testing.T) {
	buf := make([]byte, xboxNotificationSize)
	binary.LittleEndian.PutUint32(buf[0:], xboxNotificationSize)
	binary.LittleEndian.PutUint32(buf[4:], 7)
	buf[8], buf[9], buf[10] = 0xab, 0xcd, 2
	if got, ok := xboxNotificationMotors(buf); !ok || got != [2]byte{0xab, 0xcd} {
		t.Fatalf("valid notification: got %v %v", got, ok)
	}
	for _, bad := range [][]byte{
		nil,
		buf[:xboxNotificationSize-1],
		append([]byte{0}, buf[1:]...),
		append([]byte{0, 0, 0, 0}, buf[4:]...),
	} {
		if _, ok := xboxNotificationMotors(bad); ok {
			t.Fatalf("accepted malformed notification %v", bad)
		}
	}
}
