package main

import (
	"fmt"
	"time"
)

// VIIPER sends two 8-bit motor values per feedback report. The helper
// protocol carries them as 16-bit values for parity with XInput.
const rumbleInterval = 34 * time.Millisecond

func formatRumble(pair [2]byte) string {
	return fmt.Sprintf("rumble %d %d", uint16(pair[0])*257, uint16(pair[1])*257)
}

// rumbleGate coalesces feedback to at most ~30 Hz, forwards only changes and
// always passes a stop (zero) immediately. The caller supplies the clock.
type rumbleGate struct {
	sent    [2]byte
	hasSent bool
	at      time.Time
	pending [2]byte
	hasPend bool
}

func (g *rumbleGate) push(pair [2]byte, now time.Time) (string, bool) {
	if pair == ([2]byte{}) {
		g.hasPend = false
		if !g.hasSent || g.sent == ([2]byte{}) {
			return "", false
		}
		return g.emit(pair, now), true
	}
	if g.hasPend && g.pending == pair {
		return "", false
	}
	if g.hasSent && g.sent == pair {
		g.hasPend = false
		return "", false
	}
	if !g.hasSent || now.Sub(g.at) >= rumbleInterval {
		g.hasPend = false
		return g.emit(pair, now), true
	}
	g.pending = pair
	g.hasPend = true
	return "", false
}

func (g *rumbleGate) flush(now time.Time) (string, bool) {
	if !g.hasPend || now.Sub(g.at) < rumbleInterval {
		return "", false
	}
	pair := g.pending
	g.hasPend = false
	return g.emit(pair, now), true
}

func (g *rumbleGate) emit(pair [2]byte, now time.Time) string {
	g.sent = pair
	g.hasSent = true
	g.at = now
	return formatRumble(pair)
}
