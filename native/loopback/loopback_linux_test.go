//go:build linux

package main

import (
	"slices"
	"testing"
)

func TestParecArguments(t *testing.T) {
	want := []string{
		"--format=s16le",
		"--rate=48000",
		"--channels=2",
		"--device=@DEFAULT_MONITOR@",
		"--latency-msec=20",
		"--client-name=craftlink-link",
	}
	if got := parecArgs(); !slices.Equal(got, want) {
		t.Fatalf("unexpected parec arguments: %v", got)
	}
	if signature != "CCPCM01\n" {
		t.Fatalf("unexpected signature: %q", signature)
	}
}
