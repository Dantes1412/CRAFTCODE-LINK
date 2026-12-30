#!/bin/sh
# Build the CRAFTCODE LINK Linux uinput input helper.
# Standard library only, CGO disabled, x86-64 baseline (GOAMD64=v1, no AVX2).
set -eu
cd "$(dirname "$0")"
mkdir -p ../../bin/linux
CGO_ENABLED=0 GOOS=linux GOARCH=amd64 GOAMD64=v1 \
  go build -trimpath -ldflags='-s -w' -o ../../bin/linux/link-input .
