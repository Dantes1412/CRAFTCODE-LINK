//go:build linux

// Linux system-audio companion. It streams the PipeWire/PulseAudio default
// monitor as raw stereo PCM16 48 kHz on stdout. Scoped per-window capture is
// Windows-only and fails cleanly here.
package main

import (
	"errors"
	"fmt"
	"io"
	"os"
	"os/exec"
	"os/signal"
	"syscall"
)

const signature = "CCPCM01\n"

func parecArgs() []string {
	return []string{
		"--format=s16le",
		"--rate=48000",
		"--channels=2",
		"--device=@DEFAULT_MONITOR@",
		"--latency-msec=20",
		"--client-name=craftlink-link",
	}
}

func run() error {
	cmd := exec.Command("parec", parecArgs()...)
	cmd.Stdout = os.Stdout
	// Never forward device names or server errors into diagnostics.
	cmd.Stderr = io.Discard
	cmd.Stdin = nil
	if _, err := io.WriteString(os.Stdout, signature); err != nil {
		return err
	}
	if err := cmd.Start(); err != nil {
		return err
	}
	done := make(chan error, 1)
	go func() { done <- cmd.Wait() }()
	parentGone := make(chan struct{})
	go func() {
		// Parent death closes stdin even if the audio stream is silent.
		var b [1]byte
		_, _ = os.Stdin.Read(b[:])
		close(parentGone)
	}()
	signals := make(chan os.Signal, 1)
	signal.Notify(signals, syscall.SIGTERM, syscall.SIGINT)
	defer signal.Stop(signals)
	stop := func() error {
		if err := cmd.Process.Kill(); err != nil && !errors.Is(err, os.ErrProcessDone) {
			// The process may have exited between select and Kill.
		}
		<-done
		return nil
	}
	select {
	case err := <-done:
		if err != nil {
			return err
		}
		return nil
	case <-parentGone:
		return stop()
	case <-signals:
		return stop()
	}
}

func main() {
	if len(os.Args) == 2 {
		if os.Args[1] == "--window-audio" {
			fmt.Fprintln(os.Stderr, "window audio capture is not supported on Linux")
			os.Exit(1)
		}
		os.Exit(2)
	}
	if len(os.Args) != 1 {
		os.Exit(2)
	}
	if err := run(); err != nil {
		os.Exit(1)
	}
}
