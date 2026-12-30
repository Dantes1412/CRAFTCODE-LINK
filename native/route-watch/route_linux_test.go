//go:build linux

package main

import (
	"encoding/binary"
	"syscall"
	"testing"
)

func netlinkMessage(kind uint16) []byte {
	b := make([]byte, syscall.SizeofNlMsghdr)
	binary.LittleEndian.PutUint32(b[0:], uint32(len(b)))
	binary.LittleEndian.PutUint16(b[4:], kind)
	return b
}

func TestNetlinkChangeRecognizesOnlyNotifications(t *testing.T) {
	for _, kind := range []uint16{
		syscall.RTM_NEWROUTE, syscall.RTM_DELROUTE,
		syscall.RTM_NEWLINK, syscall.RTM_DELLINK,
		syscall.RTM_NEWADDR, syscall.RTM_DELADDR,
	} {
		if !netlinkChange(netlinkMessage(kind)) {
			t.Errorf("notification %d ignored", kind)
		}
	}
	if netlinkChange(nil) || netlinkChange(netlinkMessage(syscall.NLMSG_NOOP)) || netlinkChange(netlinkMessage(syscall.NLMSG_ERROR)) {
		t.Fatal("non-notification message reported as change")
	}
	// Several messages can share one netlink datagram, with 4-byte alignment.
	combined := append(netlinkMessage(syscall.NLMSG_NOOP), netlinkMessage(syscall.RTM_NEWROUTE)...)
	if !netlinkChange(combined) {
		t.Fatal("change in second message ignored")
	}
	if !netlinkChange([]byte{1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16}) {
		t.Fatal("malformed kernel frame did not produce a safe change hint")
	}
}
