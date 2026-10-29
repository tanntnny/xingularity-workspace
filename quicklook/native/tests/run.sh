#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")/.."
build=$(mktemp -d "$PWD/.test-build.XXXXXX")
trap 'rm -rf "$build"' EXIT
xcrun swiftc Sources/MarkdownReader.swift tests/main.swift -o "$build/reader-tests"
"$build/reader-tests" "$build/fixtures"
plutil -lint Info.plist QuickLookNative.entitlements
