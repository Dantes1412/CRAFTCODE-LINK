//go:build linux

// Linux companion for LINK's temporary game LAN. It speaks the same
// authenticated loopback TCP protocol as main_windows.go and owns one
// non-persistent TUN interface with the room address and its connected /24
// route. No external commands are executed and the default route is untouched.
package main

import (
	"bufio"
	"bytes"
	"context"
	"crypto/hmac"
	"crypto/rand"
	"crypto/sha256"
	"encoding/binary"
	"encoding/hex"
	"errors"
	"fmt"
	"io"
	"net"
	"os"
	"strconv"
	"strings"
	"syscall"
	"time"
	"unsafe"
)

const (
	tunDevice    = "/dev/net/tun"
	tunInterface = "craftlink0"

	tunSetIFF  = 0x400454ca // _IOW('T', 202, int)
	iffTun     = 0x0001
	iffNoPI    = 0x1000
	iffTunExcl = 0x8000
	iffUp      = 0x1

	siocGIfFlags   = 0x8913
	siocsIfFlags   = 0x8914
	siocsIfAddr    = 0x8916
	siocsIfNetmask = 0x891c
	siocsIfMTU     = 0x8922

	// Abstract AF_UNIX name: a second helper cannot attach while the first
	// owns the game adapter. The kernel releases it when the fd is closed.
	gameLock = "@craftlink-game-lan-0c45ad15-12f8-48bb-a9ab-0df169c455fc"
)

// Linux struct ifreq is 40 bytes on amd64: 16-byte name, then a union that
// starts at offset 16 for addresses/MTU and at offset 24 for pointers.
type ifreqFlags struct {
	Name  [16]byte
	Flags uint16
	_     [22]byte
}

type ifreqAddr struct {
	Name [16]byte
	Addr syscall.RawSockaddrInet4
	_    [8]byte
}

type ifreqMTU struct {
	Name [16]byte
	MTU  int32
	_    [20]byte
}

type config struct {
	ip     net.IP
	port   uint16
	token  []byte
	repair bool
}

func ioctl(fd, request uintptr, arg unsafe.Pointer) error {
	_, _, errno := syscall.Syscall(syscall.SYS_IOCTL, fd, request, uintptr(arg))
	if errno != 0 {
		return errno
	}
	return nil
}

// Same packet envelope policy as the Windows helper: IPv4 TCP/UDP only,
// source inside the room prefix, destination inside the room or broadcast.
func validPacket(b, ip []byte, fromOS bool) bool {
	if len(b) < 28 || len(b) > 1500 || b[0] != 0x45 || int(binary.BigEndian.Uint16(b[2:])) != len(b) || binary.BigEndian.Uint16(b[6:])&0xbfff != 0 {
		return false
	}
	switch b[9] {
	case 17:
		if int(binary.BigEndian.Uint16(b[24:])) != len(b)-20 {
			return false
		}
	case 6:
		if len(b) < 40 || b[32]>>4 < 5 || 20+4*int(b[32]>>4) > len(b) || b[19] == 255 {
			return false
		}
	default:
		return false
	}
	src, dst := b[12:16], b[16:20]
	all := bytes.Equal(dst, []byte{255, 255, 255, 255})
	if !bytes.Equal(src[:3], ip[:3]) || src[3] < 1 || src[3] > 17 || (!all && (!bytes.Equal(dst[:3], ip[:3]) || (dst[3] > 17 && dst[3] != 255) || dst[3] == 0)) {
		return false
	}
	if fromOS {
		return bytes.Equal(src, ip)
	}
	return !bytes.Equal(src, ip) && (all || dst[3] == 255 || bytes.Equal(dst, ip))
}

func parseArgs(args []string) (config, error) {
	var c config
	// The HMAC token is passed on stdin (never argv, which is world-readable
	// through /proc/<pid>/cmdline). Usage: link-game <ip> <port> [repair].
	if len(args) == 4 && args[3] == "repair" {
		c.repair = true
	} else if len(args) != 3 {
		return c, errors.New("args")
	}
	ip := net.ParseIP(args[1]).To4()
	port, e := strconv.ParseUint(args[2], 10, 16)
	if ip == nil || ip[0] != 10 || ip[1] < 80 || ip[1] > 223 || ip[2] < 1 || ip[2] > 253 || ip[3] < 1 || ip[3] > 17 || e != nil || port < 1024 {
		return c, errors.New("args")
	}
	c.ip, c.port = ip, uint16(port)
	return c, nil
}

func readToken(r io.Reader) ([]byte, error) {
	line, err := bufio.NewReader(io.LimitReader(r, 256)).ReadString('\n')
	if err != nil && err != io.EOF {
		return nil, errors.New("args")
	}
	token, e := hex.DecodeString(strings.TrimSpace(line))
	if e != nil || len(token) != 32 {
		return nil, errors.New("args")
	}
	return token, nil
}

func setupError(conn net.Conn, code string) error {
	conn.SetWriteDeadline(time.Now().Add(time.Second))
	_ = writeFrame(conn, []byte(code))
	return errors.New(code)
}

// authenticate performs the same mutual nonce proof as main_windows.go.
func authenticate(conn net.Conn, token []byte) error {
	conn.SetDeadline(time.Now().Add(5 * time.Second))
	nonce := make([]byte, 32)
	if _, e := rand.Read(nonce); e != nil {
		return e
	}
	mac := hmac.New(sha256.New, token)
	mac.Write(append([]byte("helper"), nonce...))
	if _, e := conn.Write(append(nonce, mac.Sum(nil)...)); e != nil {
		return e
	}
	proof := make([]byte, 32)
	if _, e := io.ReadFull(conn, proof); e != nil {
		return e
	}
	mac.Reset()
	mac.Write(append([]byte("app"), nonce...))
	if !hmac.Equal(proof, mac.Sum(nil)) {
		return errors.New("authentication")
	}
	conn.SetDeadline(time.Time{})
	return nil
}

func acquireLock(lifetime context.Context) (int, error) {
	for attempt := 0; ; attempt++ {
		if err := lifetime.Err(); err != nil {
			return -1, err
		}
		fd, err := syscall.Socket(syscall.AF_UNIX, syscall.SOCK_STREAM|syscall.SOCK_CLOEXEC, 0)
		if err != nil {
			return -1, err
		}
		if err := syscall.Bind(fd, &syscall.SockaddrUnix{Name: gameLock}); err == nil {
			return fd, nil
		} else if err != syscall.EADDRINUSE {
			syscall.Close(fd)
			return -1, err
		}
		syscall.Close(fd)
		// A previous helper may still be tearing its TUN interface down.
		if attempt >= 12 {
			return -1, errors.New("busy")
		}
		if err := pauseProbe(lifetime); err != nil {
			return -1, err
		}
	}
}

func ioctlCode(err error, fallback string) string {
	if err == syscall.EPERM || err == syscall.EACCES {
		return "permission"
	}
	return fallback
}

func openTun(ip []byte) (*os.File, error) {
	fd, err := syscall.Open(tunDevice, syscall.O_RDWR|syscall.O_CLOEXEC|syscall.O_NONBLOCK, 0)
	if err != nil {
		switch err {
		case syscall.EPERM, syscall.EACCES:
			return nil, errors.New("permission")
		case syscall.ENOENT, syscall.ENODEV, syscall.ENXIO:
			return nil, errors.New("driver-file")
		default:
			return nil, errors.New("tun")
		}
	}
	ok := false
	defer func() {
		if !ok {
			syscall.Close(fd)
		}
	}()
	// Non-persistent TUN, no packet-info prefix. TUN_EXCL refuses to attach to
	// an interface we did not just create.
	var attach ifreqFlags
	copy(attach.Name[:], tunInterface)
	attach.Flags = iffTun | iffNoPI | iffTunExcl
	if err := ioctl(uintptr(fd), tunSetIFF, unsafe.Pointer(&attach)); err != nil {
		return nil, errors.New(ioctlCode(err, "tun"))
	}
	ctl, err := syscall.Socket(syscall.AF_INET, syscall.SOCK_DGRAM|syscall.SOCK_CLOEXEC, 0)
	if err != nil {
		return nil, errors.New("address")
	}
	defer syscall.Close(ctl)
	setAddress := func(request uintptr, address [4]byte) error {
		var req ifreqAddr
		copy(req.Name[:], tunInterface)
		req.Addr.Family = syscall.AF_INET
		req.Addr.Addr = address
		if err := ioctl(uintptr(ctl), request, unsafe.Pointer(&req)); err != nil {
			return errors.New(ioctlCode(err, "address"))
		}
		return nil
	}
	if err := setAddress(siocsIfAddr, [4]byte{ip[0], ip[1], ip[2], ip[3]}); err != nil {
		return nil, err
	}
	if err := setAddress(siocsIfNetmask, [4]byte{255, 255, 255, 0}); err != nil {
		return nil, err
	}
	var mtu ifreqMTU
	copy(mtu.Name[:], tunInterface)
	mtu.MTU = 1500
	if err := ioctl(uintptr(ctl), siocsIfMTU, unsafe.Pointer(&mtu)); err != nil {
		return nil, errors.New(ioctlCode(err, "mtu"))
	}
	var flags ifreqFlags
	copy(flags.Name[:], tunInterface)
	if err := ioctl(uintptr(ctl), siocGIfFlags, unsafe.Pointer(&flags)); err != nil {
		return nil, errors.New(ioctlCode(err, "address"))
	}
	flags.Flags |= iffUp
	if err := ioctl(uintptr(ctl), siocsIfFlags, unsafe.Pointer(&flags)); err != nil {
		return nil, errors.New(ioctlCode(err, "address"))
	}
	// fd is O_NONBLOCK, so os.NewFile registers it with the runtime poller
	// and read deadlines work without a dedicated polling syscall.
	f := os.NewFile(uintptr(fd), tunDevice)
	if f == nil {
		return nil, errors.New("tun")
	}
	ok = true
	return f, nil
}

// pumpToConn forwards OS-originated packets from the TUN device to the parent.
func pumpToConn(tun *os.File, conn net.Conn, ip []byte, done <-chan struct{}) {
	buf := make([]byte, 1500)
	for {
		select {
		case <-done:
			return
		default:
		}
		_ = tun.SetReadDeadline(time.Now().Add(200 * time.Millisecond))
		n, err := tun.Read(buf)
		if err != nil {
			if errors.Is(err, os.ErrDeadlineExceeded) {
				continue
			}
			return
		}
		if n <= 0 || !validPacket(buf[:n], ip, true) {
			continue
		}
		conn.SetWriteDeadline(time.Now().Add(3 * time.Second))
		if writeFrame(conn, buf[:n]) != nil {
			return
		}
	}
}

func run() error {
	cfg, err := parseArgs(os.Args)
	if err != nil {
		return err
	}
	token, err := readToken(os.Stdin)
	if err != nil {
		return err
	}
	cfg.token = token
	conn, e := net.DialTimeout("tcp4", fmt.Sprintf("127.0.0.1:%d", cfg.port), 4*time.Second)
	if e != nil {
		return e
	}
	defer conn.Close()
	if e = authenticate(conn, cfg.token); e != nil {
		return e
	}
	lifetime, incoming, stop, waitReader := watchParent(conn)
	defer waitReader()
	lock, err := acquireLock(lifetime)
	if err != nil {
		if err.Error() == "busy" {
			return setupError(conn, "busy")
		}
		return err
	}
	defer syscall.Close(lock)
	// The room prefix must not already be routed locally. Only the connected
	// /24 route of the new TUN device is added; the kernel default route stays.
	addresses, err := net.InterfaceAddrs()
	if err != nil {
		return err
	}
	gameNet := net.IPNet{IP: cfg.ip.Mask(net.CIDRMask(24, 32)), Mask: net.CIDRMask(24, 32)}
	for _, addr := range addresses {
		if n, ok := addr.(*net.IPNet); ok && n.IP.To4() != nil && (n.Contains(cfg.ip) || gameNet.Contains(n.IP)) {
			return setupError(conn, "overlap")
		}
	}
	if lifetime.Err() != nil {
		return lifetime.Err()
	}
	tun, err := openTun(cfg.ip)
	if err != nil {
		switch err.Error() {
		case "permission", "tun", "address", "mtu", "driver-file":
			return setupError(conn, err.Error())
		}
		return err
	}
	defer tun.Close()
	if lifetime.Err() != nil {
		return lifetime.Err()
	}
	if err = writeFrame(conn, nil); err != nil {
		return err
	}
	done := make(chan struct{})
	exited := make(chan struct{})
	defer func() {
		close(done)
		<-exited
	}()
	go func() {
		defer close(exited)
		defer stop()
		pumpToConn(tun, conn, cfg.ip, done)
	}()
	for {
		select {
		case <-lifetime.Done():
			return nil
		case b := <-incoming:
			if lifetime.Err() != nil {
				return nil
			}
			if !validPacket(b, cfg.ip, false) {
				continue
			}
			if _, err := tun.Write(b); err != nil {
				return err
			}
		}
	}
}

func main() {
	if run() != nil {
		os.Exit(1)
	}
}
