//go:build linux

package main

import (
	"encoding/binary"
	"net"
	"strings"
	"testing"
)

func TestLinuxGameTCPPacketStaysInsideAssignedSubnet(t *testing.T) {
	ip := net.IPv4(10, 91, 24, 2).To4()
	b := make([]byte, 1500)
	b[0], b[8], b[9], b[32], b[33] = 0x45, 64, 6, 0x80, 2
	binary.BigEndian.PutUint16(b[2:], uint16(len(b)))
	copy(b[12:], ip)
	copy(b[16:], net.IPv4(10, 91, 24, 1).To4())
	binary.BigEndian.PutUint16(b[20:], 49111)
	binary.BigEndian.PutUint16(b[22:], 25565)
	if !validPacket(b, ip, true) || validPacket(b, ip, false) {
		t.Fatal("expected only local transmission")
	}
	if !validPacket(b, b[16:20], false) {
		t.Fatal("addressed remote seat could not receive a full-length TCP segment")
	}
	for _, test := range []struct {
		offset int
		value  byte
	}{{32, 0x40}, {6, 0x20}, {9, 1}, {19, 255}, {16, 127}} {
		bad := append([]byte(nil), b...)
		bad[test.offset] = test.value
		if validPacket(bad, ip, true) {
			t.Errorf("invalid packet accepted at offset %d", test.offset)
		}
	}
}

func TestLinuxGameUDPPacket(t *testing.T) {
	ip := net.IPv4(10, 222, 133, 2).To4()
	b := make([]byte, 20+8+4)
	b[0], b[8], b[9] = 0x45, 64, 17
	binary.BigEndian.PutUint16(b[2:], uint16(len(b)))
	copy(b[12:], net.IPv4(10, 222, 133, 1).To4())
	copy(b[16:], ip)
	binary.BigEndian.PutUint16(b[20:], 44444)
	binary.BigEndian.PutUint16(b[22:], 55555)
	binary.BigEndian.PutUint16(b[24:], uint16(len(b)-20))
	if !validPacket(b, ip, false) || validPacket(b, ip, true) {
		t.Fatal("expected only incoming UDP packet")
	}
	bad := append([]byte(nil), b...)
	binary.BigEndian.PutUint16(bad[24:], uint16(len(bad)-20+1))
	if validPacket(bad, ip, false) {
		t.Fatal("bad UDP length accepted")
	}
}

func TestParseLinuxArgs(t *testing.T) {
	token := strings.Repeat("ab", 32)
	cfg, err := parseArgs([]string{"link-game", "10.222.133.2", "40000", token})
	if err != nil || cfg.ip.String() != "10.222.133.2" || cfg.port != 40000 || len(cfg.token) != 32 || cfg.repair {
		t.Fatalf("unexpected config: %+v err=%v", cfg, err)
	}
	cfg, err = parseArgs([]string{"link-game", "10.222.133.2", "40000", token, "repair"})
	if err != nil || !cfg.repair {
		t.Fatalf("repair argument not accepted: %+v err=%v", cfg, err)
	}
	for _, args := range [][]string{
		{"link-game"},
		{"link-game", "192.168.0.2", "40000", token},
		{"link-game", "10.222.133.2", "80", token},
		{"link-game", "10.222.133.2", "40000", "abcd"},
		{"link-game", "10.222.133.2", "40000", token, "other"},
		{"link-game", "10.222.133.2", "40000", token, "repair", "extra"},
	} {
		if _, err := parseArgs(args); err == nil {
			t.Errorf("invalid arguments accepted: %v", args)
		}
	}
}
