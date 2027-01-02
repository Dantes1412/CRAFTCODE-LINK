//go:build amd64

// Force-off/on for the reviewed virtual gamepad drivers: the dedicated
// usbip-win2 controller (when automatic mode owns it) and the ViGEmBus root
// device. No caller supplies a path, device or instance identifier.
package padpower

import (
	"crypto/sha256"
	"encoding/hex"
	"io"
	"os"
	"path/filepath"
	"strings"
	"time"

	"golang.org/x/sys/windows"
	"golang.org/x/sys/windows/registry"
)

// Reviewed ViGEmBus v1.22.0 (driver 1.21.442.0). Only this exact image and
// its root device may be switched.
const vigemDigest = "b6d6fa5ca8334368fc366a3e78552efb74eef657061371b2de407aa158b0a11c"

var (
	systemClass = windows.GUID{Data1: 0x4d36e97d, Data2: 0xe325, Data3: 0x11ce, Data4: [8]byte{0xbf, 0xc1, 0x08, 0x00, 0x2b, 0xe1, 0x03, 0x18}}
	// The ViGEmBus root device is enumerated under ROOT\SYSTEM with a
	// machine-assigned number, so its identity is proven by the service,
	// hardware ID and pinned driver image rather than by position.
	vigemHWID = `Nefarius\ViGEmBus\Gen1`
)

const forcedRegistryKey = `SOFTWARE\CRAFTCODE LINK Playtest`

func vigemInstance(id string) bool {
	const prefix = `ROOT\SYSTEM\`
	if len(id) != len(prefix)+4 || !strings.HasPrefix(strings.ToUpper(id), prefix) {
		return false
	}
	return strings.Trim(id[len(prefix):], "0123456789") == ""
}

// vigemImage verifies the loaded driver image through the service registry
// path and the SHA-256 of the file itself. A replaced file fails closed.
func vigemImage(system string) bool {
	k, err := registry.OpenKey(registry.LOCAL_MACHINE, `SYSTEM\CurrentControlSet\Services\ViGEmBus`, registry.QUERY_VALUE)
	if err != nil {
		return false
	}
	defer k.Close()
	typ, kind, err := k.GetIntegerValue("Type")
	if err != nil || typ != 1 || kind != registry.DWORD {
		return false
	}
	raw, _, err := k.GetStringValue("ImagePath")
	if err != nil {
		return false
	}
	path := filepath.Join(system, "drivers", "ViGEmBus.sys")
	rel := `system32\drivers\vigembus.sys`
	allowed := []string{rel, `\SystemRoot\` + rel, `%SystemRoot%\` + rel, path, `\??\` + path}
	valid := false
	for _, candidate := range allowed {
		if strings.EqualFold(raw, candidate) {
			valid = true
			break
		}
	}
	if !valid {
		return false
	}
	name, err := windows.UTF16PtrFromString(path)
	if err != nil {
		return false
	}
	handle, err := windows.CreateFile(name, windows.GENERIC_READ, windows.FILE_SHARE_READ, nil, windows.OPEN_EXISTING,
		windows.FILE_FLAG_OPEN_REPARSE_POINT, 0)
	if err != nil {
		return false
	}
	file := os.NewFile(uintptr(handle), path)
	defer file.Close()
	var info windows.ByHandleFileInformation
	if windows.GetFileInformationByHandle(handle, &info) != nil ||
		info.FileAttributes&(windows.FILE_ATTRIBUTE_DIRECTORY|windows.FILE_ATTRIBUTE_REPARSE_POINT) != 0 ||
		info.FileSizeHigh != 0 || info.FileSizeLow == 0 || info.FileSizeLow > 4<<20 {
		return false
	}
	h := sha256.New()
	n, err := io.Copy(h, io.LimitReader(file, 4<<20+1))
	return err == nil && n == int64(info.FileSizeLow) && hex.EncodeToString(h.Sum(nil)) == vigemDigest
}

func vigemPower(flags, problem uint32) string {
	// DN_NEED_RESTART only marks a pending reconfiguration. The operational
	// state is still given by DN_STARTED and the problem code.
	if flags&(unstable&^windows.DN_NEED_RESTART) != 0 {
		return "blocked"
	}
	if flags&windows.DN_STARTED != 0 && flags&windows.DN_HAS_PROBLEM == 0 && problem == 0 {
		return "enabled"
	}
	if flags&windows.DN_STARTED == 0 && flags&windows.DN_HAS_PROBLEM != 0 && problem == disabledProblem {
		return "disabled"
	}
	return "blocked"
}

// vigemController returns the single verified ViGEmBus root device.
func vigemController() controller {
	missing := controller{state: "missing"}
	blocked := controller{state: "blocked"}
	system, err := windows.GetSystemDirectory()
	if err != nil {
		return blocked
	}
	if _, err := registry.OpenKey(registry.LOCAL_MACHINE, `SYSTEM\CurrentControlSet\Services\ViGEmBus`, registry.QUERY_VALUE); err != nil {
		return missing
	}
	if !vigemImage(system) {
		return blocked
	}
	// Flags 0 also lists disabled devices, mirroring the usbip controller scan.
	set, err := windows.SetupDiGetClassDevsEx(&systemClass, "ROOT", 0, 0, 0, "")
	if err != nil {
		return blocked
	}
	defer set.Close()
	var c controller
	for i := 0; ; i++ {
		item, e := set.EnumDeviceInfo(i)
		if e != nil {
			break
		}
		svc, se := set.DeviceRegistryProperty(item, windows.SPDRP_SERVICE)
		prop, pe := set.DeviceRegistryProperty(item, windows.SPDRP_HARDWAREID)
		service, _ := svc.(string)
		hardware, _ := prop.([]string)
		match := strings.EqualFold(service, "ViGEmBus")
		for _, id := range hardware {
			match = match || strings.EqualFold(id, vigemHWID)
		}
		if !match {
			continue
		}
		id, ie := set.DeviceInstanceID(item)
		if se != nil || pe != nil || ie != nil || !strings.EqualFold(service, "ViGEmBus") || len(hardware) != 1 ||
			!strings.EqualFold(hardware[0], vigemHWID) || !vigemInstance(id) || !strings.EqualFold(deviceID(item.DevInst), id) ||
			c.id != "" || item.DevInst == 0 {
			return blocked
		}
		c.id, c.node = id, item.DevInst
		var problem uint32
		if windows.CM_Get_DevNode_Status(&c.flags, &problem, c.node, 0) != nil {
			return blocked
		}
		c.state = vigemPower(c.flags, problem)
		if c.state == "blocked" {
			return blocked
		}
	}
	if c.id == "" {
		return missing
	}
	return c
}

func applyVigem(node windows.DEVINST, enabled bool) bool {
	proc, flags := disableNode, uintptr(disablePersist)
	if enabled {
		proc, flags = enableNode, 0
	}
	if proc.Find() != nil || node == 0 {
		return false
	}
	result, _, _ := proc.Call(uintptr(node), flags)
	return result == 0 // CR_SUCCESS only
}

// switchVigem disables or enables the verified ViGEmBus root device and
// confirms the resulting PnP state. A disable that Windows schedules for the
// next restart (accepted CR_SUCCESS + DN_NEED_RESTART) counts as switched:
// the persistent disabled flag is then owned by Windows. Missing driver
// counts as already off.
func switchVigem(off bool) bool {
	c := vigemController()
	if c.state == "missing" {
		return true
	}
	if c.id == "" || c.node == 0 || (c.state != "enabled" && c.state != "disabled") {
		return false
	}
	want := "disabled"
	if !off {
		want = "enabled"
	}
	// An enabled device without a pending restart is already the target.
	// A pending restart flag is retried with the matching PnP operation.
	if want == "enabled" && c.state == "enabled" && c.flags&windows.DN_NEED_RESTART == 0 {
		return true
	}
	if want == "disabled" && c.state == "disabled" {
		return true
	}
	if off && c.flags&windows.DN_DISABLEABLE == 0 {
		return false
	}
	if !applyVigem(c.node, !off) {
		return false
	}
	for i := 0; i < 21; i++ {
		if i != 0 {
			time.Sleep(100 * time.Millisecond)
		}
		next := vigemController()
		if next.id != c.id {
			continue
		}
		if next.state == want && (want != "enabled" || next.flags&windows.DN_NEED_RESTART == 0) {
			return true
		}
		// Windows accepted the persistent disable but finalizes it at the
		// next restart; the device keeps running until then.
		if off && next.state == "enabled" && next.flags&windows.DN_NEED_RESTART != 0 {
			return true
		}
	}
	return false
}

// forcedMarker remembers an explicit local force-off across restarts so LINK
// never offers XInput while its drivers are meant to be switched off.
func forcedMarker() bool {
	k, err := registry.OpenKey(registry.LOCAL_MACHINE, forcedRegistryKey, registry.QUERY_VALUE)
	if err != nil {
		return false
	}
	defer k.Close()
	v, _, err := k.GetIntegerValue("XInputForced")
	return err == nil && v == 1
}

func setForcedMarker(on bool) bool {
	if on {
		k, _, err := registry.CreateKey(registry.LOCAL_MACHINE, forcedRegistryKey, registry.SET_VALUE|registry.QUERY_VALUE)
		if err != nil {
			return false
		}
		defer k.Close()
		return k.SetDWordValue("XInputForced", 1) == nil
	}
	k, err := registry.OpenKey(registry.LOCAL_MACHINE, forcedRegistryKey, registry.SET_VALUE)
	if err != nil {
		return true // nothing was marked
	}
	defer k.Close()
	if err := k.DeleteValue("XInputForced"); err != nil && err != registry.ErrNotExist {
		return false
	}
	return true
}

// forceDisableDevice switches the verified usbip controller off even while
// pads are attached. The USB/IP host controller driver accepts query-remove
// and disconnects all ports. Only an explicit confirmed result is success.
func forceDisableDevice(id string) bool {
	if !validInstance(id) || !windows.GetCurrentProcessToken().IsElevated() {
		return false
	}
	c := readController()
	if c.id != id || c.state != "enabled" || c.flags&windows.DN_DISABLEABLE == 0 {
		return false
	}
	if !applyPower(c, false) {
		return false
	}
	for i := 0; i < 21; i++ {
		if i != 0 {
			time.Sleep(100 * time.Millisecond)
		}
		next := readController()
		if next.id == id && next.state == "disabled" {
			return true
		}
		if next.id != "" && next.id != id {
			return false
		}
	}
	return false
}

// Disabled reports the verified usbip controller state for probes.
func Disabled() bool {
	id, state := Inspect()
	return id != "" && state == "disabled"
}

func forcedUsbip(off bool) bool {
	id, state := Inspect()
	if state == "missing" {
		return true
	}
	if id == "" || state == "blocked" {
		return false
	}
	owner, instance, _, power, ok := Registration()
	if ok {
		if owner != LocalSID() || instance != id {
			return false
		}
		if !off {
			if power != "forced" {
				return state == "enabled"
			}
			if state == "disabled" && !SetEnabled(id, true) {
				return false
			}
			now, st := Inspect()
			if now != id || st != "enabled" || !Idle(id) {
				SetPower("busy")
				return false
			}
			return SetPower("active")
		}
		switch power {
		case "forced":
		case "active", "busy", "sleeping":
			if !SetPower("forced") {
				return false
			}
		default:
			return false // waking, stopping or an active lease
		}
		if state == "disabled" {
			return true
		}
		if state != "enabled" {
			return false
		}
		if !forceDisableDevice(id) {
			if power != "forced" {
				SetPower(power)
			}
			return false
		}
		return true
	}
	// Compatible mode: the shared controller has no service registration.
	if off {
		if state == "disabled" {
			return true
		}
		return state == "enabled" && forceDisableDevice(id)
	}
	if state == "disabled" && !SetEnabled(id, true) {
		return false
	}
	now, st := Inspect()
	return now == id && st == "enabled"
}

// ForceOff switches the reviewed virtual gamepad drivers off: the usbip-win2
// controller, the ViGEmBus root device and a persistent LINK marker that
// blocks XInput offers until ForceOn. Elevated only. True means the usbip
// controller is confirmed off, the marker is stored and ViGEmBus is either
// disabled or scheduled for disable by Windows at the next restart.
func ForceOff() bool {
	if !windows.GetCurrentProcessToken().IsElevated() {
		return false
	}
	powerLock.Lock()
	defer powerLock.Unlock()
	vigem := switchVigem(true)
	usbip := forcedUsbip(true)
	if !usbip {
		return false
	}
	if !setForcedMarker(true) {
		return false
	}
	return vigem
}

// ForceOn removes the marker and returns both drivers to service. The usbip
// controller of the automatic service returns to its idle "active" state so
// the next grant can lease it as usual.
func ForceOn() bool {
	if !windows.GetCurrentProcessToken().IsElevated() {
		return false
	}
	powerLock.Lock()
	defer powerLock.Unlock()
	usbip := forcedUsbip(false)
	vigem := switchVigem(false)
	if usbip && setForcedMarker(false) && vigem {
		return true
	}
	// A driver pending a Windows restart still works until that restart:
	// release the LINK marker once the controller itself is serviceable.
	if usbip && !vigem {
		setForcedMarker(false)
	}
	return false
}

// DriverState summarizes the reviewed XInput driver devices for the UI.
func DriverState() string {
	if forcedMarker() {
		return "forced"
	}
	usbip, state := Inspect()
	vigem := vigemController()
	if _, _, _, power, ok := Registration(); ok && power == "forced" && state == "disabled" &&
		(vigem.state == "disabled" || vigem.state == "missing") {
		return "forced"
	}
	// A verified ViGEmBus device is the preferred XInput backend (several
	// pads at once), so its state is the XInput driver state while present.
	if vigemInstance(vigem.id) {
		switch vigem.state {
		case "enabled":
			return "enabled"
		case "disabled":
			return "disabled"
		default:
			return "blocked"
		}
	}
	usbipOK := validInstance(usbip) && (state == "enabled" || state == "disabled")
	switch {
	case usbipOK && state == "enabled":
		return "enabled"
	case usbipOK:
		return "disabled"
	case state == "blocked" || vigem.state == "blocked":
		return "blocked"
	default:
		return "absent"
	}
}
