package main

import (
	"testing"
	"time"
)

func TestRumbleLineFormat(t *testing.T) {
	for _, tc := range []struct {
		pair [2]byte
		want string
	}{
		{[2]byte{0, 0}, "rumble 0 0"},
		{[2]byte{255, 255}, "rumble 65535 65535"},
		{[2]byte{1, 128}, "rumble 257 32896"},
	} {
		if got := formatRumble(tc.pair); got != tc.want {
			t.Fatalf("formatRumble(%v) = %q, want %q", tc.pair, got, tc.want)
		}
	}
}

func TestRumbleGateDedupesThrottlesAndStopsImmediately(t *testing.T) {
	var g rumbleGate
	t0 := time.Unix(100, 0)
	step := func(d time.Duration) time.Time { return t0.Add(d) }
	if line, ok := g.push([2]byte{}, t0); ok {
		t.Fatal("initial zero must be suppressed", line)
	}
	var (
		line string
		ok   bool
	)
	if line, ok = g.push([2]byte{128, 64}, step(0)); !ok || line != "rumble 32896 16448" {
		t.Fatal("first nonzero was not sent", line, ok)
	}
	if line, ok = g.push([2]byte{128, 64}, step(10*time.Millisecond)); ok {
		t.Fatal("duplicate state was sent", line)
	}
	if line, ok = g.push([2]byte{255, 0}, step(10*time.Millisecond)); ok {
		t.Fatal("throttled update was sent immediately", line)
	}
	if line, ok = g.flush(step(20 * time.Millisecond)); ok {
		t.Fatal("flushed before the interval", line)
	}
	if line, ok = g.flush(step(34 * time.Millisecond)); !ok || line != "rumble 65535 0" {
		t.Fatal("pending update was not flushed", line, ok)
	}
	if line, ok = g.push([2]byte{0, 0}, step(35*time.Millisecond)); !ok || line != "rumble 0 0" {
		t.Fatal("stop did not bypass throttling", line, ok)
	}
	if line, ok = g.push([2]byte{0, 0}, step(36*time.Millisecond)); ok {
		t.Fatal("duplicate stop was sent", line)
	}
	// Returning to the already-sent state cancels a queued change.
	if _, ok = g.push([2]byte{7, 8}, step(100*time.Millisecond)); !ok {
		t.Fatal("nonzero after idle was not sent")
	}
	if _, ok = g.push([2]byte{9, 10}, step(105*time.Millisecond)); ok {
		t.Fatal("change inside the interval was sent early")
	}
	if line, ok = g.push([2]byte{7, 8}, step(110*time.Millisecond)); ok {
		t.Fatal("return to the sent state was sent", line)
	}
	if line, ok = g.flush(step(150 * time.Millisecond)); ok {
		t.Fatal("cancelled pending value was flushed", line)
	}
}
