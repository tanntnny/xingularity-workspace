#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")"
output="${1:?output appex required}"
renderer="${2:?renderer directory required}"
arch="${3:?architecture required}"
identity="${4:--}"
rm -rf "$output"
mkdir -p "$output/Contents/MacOS" "$output/Contents/Resources/preview"
cp Info.plist "$output/Contents/Info.plist"
cp -R "$renderer"/. "$output/Contents/Resources/preview/"
case "$arch" in
  arm64) targets=(arm64) ;;
  x64) targets=(x86_64) ;;
  universal) targets=(arm64 x86_64) ;;
  *) echo "Unsupported Quick Look architecture: $arch" >&2; exit 1 ;;
esac
binaries=()
for target in "${targets[@]}"; do
  binary="$output/Contents/MacOS/QuickLookNative-$target"
  xcrun swiftc -sdk "$(xcrun --show-sdk-path)" -target "$target-apple-macos12.0" -application-extension -Xlinker -e -Xlinker _NSExtensionMain -module-name QuickLookNative Sources/*.swift -o "$binary"
  binaries+=("$binary")
done
if ((${#binaries[@]} == 1)); then
  mv "${binaries[0]}" "$output/Contents/MacOS/QuickLookNative"
else
  xcrun lipo -create "${binaries[@]}" -output "$output/Contents/MacOS/QuickLookNative"
  rm "${binaries[@]}"
fi
codesign --force --sign "$identity" --entitlements QuickLookNative.entitlements "$output"
codesign --verify --strict "$output"
