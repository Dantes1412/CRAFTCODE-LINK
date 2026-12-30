//go:build linux

// A read-only Linux netlink notification subscriber. It needs no privileges,
// opens no data sockets, reads no route table rows and executes no commands.
// Its stdout carries only a versioned ready marker and bounded "C" hints.
package main

import (
	"encoding/binary"
	"io"
	"os"
	"os/signal"
	"syscall"
	"time"
)

// Emit at most one constant-size hint per interval, even during a route storm.
// The parent combines hints with its normal interface polling.
const hintInterval = 150 * time.Millisecond

// linux/rtnetlink.h multicast groups (not exported by package syscall).
const (
	rtmgrpLink      = 0x1
	rtmgrpIPv4Route = 0x40
	rtmgrpIPv6Route = 0x400
)

func subscribe() (int, error) {
	fd, err := syscall.Socket(syscall.AF_NETLINK, syscall.SOCK_RAW|syscall.SOCK_CLOEXEC, syscall.NETLINK_ROUTE)
	if err != nil {
		return -1, err
	}
	groups := uint32(rtmgrpIPv4Route | rtmgrpIPv6Route | rtmgrpLink)
	if err := syscall.Bind(fd, &syscall.SockaddrNetlink{Family: syscall.AF_NETLINK, Groups: groups}); err != nil {
		syscall.Close(fd)
		return -1, err
	}
	return fd, nil
}

// netlinkChange reports whether a received netlink datagram contains a route,
// interface or address notification. Message contents are never inspected or
// exported; malformed frames only produce the same anonymous change hint.
func netlinkChange(packet []byte) bool {
	for len(packet) >= syscall.SizeofNlMsghdr {
		length := int(binary.LittleEndian.Uint32(packet[0:4]))
		kind := binary.LittleEndian.Uint16(packet[4:6])
		if length < syscall.SizeofNlMsghdr || length > len(packet) {
			return true
		}
		switch kind {
		case syscall.RTM_NEWROUTE, syscall.RTM_DELROUTE, syscall.RTM_NEWLINK, syscall.RTM_DELLINK, syscall.RTM_NEWADDR, syscall.RTM_DELADDR:
			return true
		}
		step := (length + 3) &^ 3
		if step > len(packet) {
			break
		}
		packet = packet[step:]
	}
	return false
}

func run() error {
	fd, err := subscribe()
	if err != nil {
		return err
	}
	defer syscall.Close(fd)
	hints := newRouteHints()
	parentGone := make(chan struct{})
	go func() {
		// Parent EOF is the only control operation. Unexpected input also
		// stops the helper instead of providing a route/command API.
		var byte [1]byte
		os.Stdin.Read(byte[:])
		close(parentGone)
	}()
	signals := make(chan os.Signal, 1)
	signal.Notify(signals, syscall.SIGTERM, syscall.SIGINT)
	defer signal.Stop(signals)
	failed := make(chan error, 1)
	go func() {
		buf := make([]byte, 1<<16)
		for {
			n, _, err := syscall.Recvfrom(fd, buf, 0)
			if err != nil {
				if err == syscall.EINTR {
					continue
				}
				select {
				case failed <- err:
				default:
				}
				return
			}
			if n > 0 && netlinkChange(buf[:n]) {
				hints.notify()
			}
		}
	}()
	if _, err := io.WriteString(os.Stdout, "CCROUTE1\n"); err != nil {
		return err
	}
	ticker := time.NewTicker(hintInterval)
	defer ticker.Stop()
	for {
		select {
		case <-parentGone:
			return nil
		case <-signals:
			return nil
		case err := <-failed:
			return err
		case <-ticker.C:
			if err := hints.flush(os.Stdout); err != nil {
				return err
			}
		}
	}
}

func main() {
	if len(os.Args) != 1 {
		os.Exit(2)
	}
	if err := run(); err != nil {
		// No raw kernel errors, routes, paths, or addresses on stderr.
		os.Exit(1)
	}
}
