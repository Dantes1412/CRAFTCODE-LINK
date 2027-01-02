package main

import "encoding/binary"

// XUSB_REQUEST_NOTIFICATION: ULONG Size, ULONG SerialNo, UCHAR LargeMotor,
// UCHAR SmallMotor, UCHAR LedNumber (ViGEmClient BusShared.h; 12 bytes with
// natural alignment). Shared by the Windows bus reader and Linux tests.
const xboxNotificationSize = 12

// xboxNotificationMotors returns [large, small] for the helper's rumble line.
func xboxNotificationMotors(buf []byte) ([2]byte, bool) {
	if len(buf) < xboxNotificationSize || binary.LittleEndian.Uint32(buf) != xboxNotificationSize {
		return [2]byte{}, false
	}
	return [2]byte{buf[8], buf[9]}, true
}
