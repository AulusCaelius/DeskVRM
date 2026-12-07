#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
PROJECT_DIR="$(cd "$SCRIPT_DIR/.." && pwd)"

APP_NAME="DeskVRM"
DIST_DIR="$PROJECT_DIR/dist"
APP_BUNDLE="$DIST_DIR/${APP_NAME}.app"
CONTENTS_DIR="$APP_BUNDLE/Contents"
MACOS_DIR="$CONTENTS_DIR/MacOS"
RES_DIR="$CONTENTS_DIR/Resources"
BUILD_TMP="/tmp/deskvrm_build"

echo "==> 1/5 编译原生 macOS 可执行文件 (clang Objective-C + AppKit + WebKit)..."
mkdir -p "$BUILD_TMP"
ARCH="$(uname -m)"
if [ "$ARCH" = "arm64" ]; then
  TARGET="arm64-apple-macosx13.0"
else
  TARGET="x86_64-apple-macosx13.0"
fi

clang -O2 -fobjc-arc -Wall -Wextra -Wno-unused-parameter \
  -target "$TARGET" \
  -framework AppKit \
  -framework WebKit \
  -framework QuartzCore \
  -framework UniformTypeIdentifiers \
  "$PROJECT_DIR"/Sources/DeskVRM/*.m \
  -o "$BUILD_TMP/$APP_NAME"

echo "==> 2/5 组装 ${APP_NAME}.app 结构、Info.plist 与四语本地化包..."
rm -rf "$APP_BUNDLE"
mkdir -p "$MACOS_DIR" "$RES_DIR/web" "$RES_DIR/assets/rigged_glb" "$RES_DIR/assets/motions_glb" "$RES_DIR/assets/physics"
cp "$BUILD_TMP/$APP_NAME" "$MACOS_DIR/$APP_NAME"
chmod +x "$MACOS_DIR/$APP_NAME"

cat > "$CONTENTS_DIR/Info.plist" <<'PLIST'
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>CFBundleName</key>
  <string>DeskVRM</string>
  <key>CFBundleDisplayName</key>
  <string>DeskVRM</string>
  <key>LSHasLocalizedDisplayName</key>
  <true/>
  <key>CFBundleDevelopmentRegion</key>
  <string>en</string>
  <key>CFBundleLocalizations</key>
  <array>
    <string>en</string>
    <string>zh-Hans</string>
    <string>zh-Hant</string>
    <string>ja</string>
  </array>
  <key>CFBundleIdentifier</key>
  <string>com.deskvrm.app</string>
  <key>CFBundleVersion</key>
  <string>1</string>
  <key>CFBundleShortVersionString</key>
  <string>1.0.0</string>
  <key>CFBundlePackageType</key>
  <string>APPL</string>
  <key>CFBundleExecutable</key>
  <string>DeskVRM</string>
  <key>CFBundleIconFile</key>
  <string>AppIcon</string>
  <key>LSMinimumSystemVersion</key>
  <string>13.0</string>
  <key>LSUIElement</key>
  <true/>
  <key>NSHighResolutionCapable</key>
  <true/>
  <key>NSPrincipalClass</key>
  <string>NSApplication</string>
</dict>
</plist>
PLIST

cp -R "$PROJECT_DIR/Resources/"*.lproj "$RES_DIR/"
for f in "$RES_DIR"/*.lproj/*.strings; do
  plutil -lint "$f" >/dev/null
done

echo "==> 3/5 生成应用图标 (AppIcon.icns)..."
ICONSET_DIR="$BUILD_TMP/AppIcon.iconset"
rm -rf "$ICONSET_DIR"
mkdir -p "$ICONSET_DIR"

cat > "$BUILD_TMP/gen_icon.m" <<'OBJCICON'
#import <AppKit/AppKit.h>
#import <math.h>

int main(int argc, const char *argv[]) {
    @autoreleasepool {
        if (argc < 2) return 1;
        NSString *outDir = [NSString stringWithUTF8String:argv[1]];
        const int pxList[] = {16, 32, 32, 64, 128, 256, 256, 512, 512, 1024};
        NSArray<NSString *> *names = @[
            @"icon_16x16.png", @"icon_16x16@2x.png",
            @"icon_32x32.png", @"icon_32x32@2x.png",
            @"icon_128x128.png", @"icon_128x128@2x.png",
            @"icon_256x256.png", @"icon_256x256@2x.png",
            @"icon_512x512.png", @"icon_512x512@2x.png"
        ];
        for (NSUInteger idx = 0; idx < names.count; idx++) {
            NSInteger px = pxList[idx];
            NSBitmapImageRep *rep = [[NSBitmapImageRep alloc]
                initWithBitmapDataPlanes:NULL
                              pixelsWide:px
                              pixelsHigh:px
                           bitsPerSample:8
                         samplesPerPixel:4
                                hasAlpha:YES
                                isPlanar:NO
                          colorSpaceName:NSCalibratedRGBColorSpace
                             bytesPerRow:0
                            bitsPerPixel:0];
            rep.size = NSMakeSize(px, px);

            [NSGraphicsContext saveGraphicsState];
            [NSGraphicsContext setCurrentContext:[NSGraphicsContext graphicsContextWithBitmapImageRep:rep]];

            CGFloat fpx = (CGFloat)px;
            NSRect bgRect = NSInsetRect(NSMakeRect(0, 0, fpx, fpx), fpx * 0.08, fpx * 0.08);
            CGFloat corner = fpx * 0.22;
            NSBezierPath *path = [NSBezierPath bezierPathWithRoundedRect:bgRect xRadius:corner yRadius:corner];

            NSGradient *grad = [[NSGradient alloc] initWithColors:@[
                [NSColor colorWithCalibratedRed:0.13 green:0.18 blue:0.32 alpha:1.0],
                [NSColor colorWithCalibratedRed:0.08 green:0.46 blue:0.78 alpha:1.0]
            ]];
            [grad drawInBezierPath:path angle:-45.0];

            // 简洁等轴测 3D 立方体图标（专业 3D / VRM 工具质感）
            CGFloat cx = fpx * 0.5, cy = fpx * 0.5;
            CGFloat r = fpx * 0.27;
            CGFloat dx = r * 0.8660254;
            CGFloat dy = r * 0.5;
            NSPoint pTop = NSMakePoint(cx, cy + r);
            NSPoint pTR  = NSMakePoint(cx + dx, cy + dy);
            NSPoint pBR  = NSMakePoint(cx + dx, cy - dy);
            NSPoint pBot = NSMakePoint(cx, cy - r);
            NSPoint pBL  = NSMakePoint(cx - dx, cy - dy);
            NSPoint pTL  = NSMakePoint(cx - dx, cy + dy);
            NSPoint pMid = NSMakePoint(cx, cy);

            NSBezierPath *topFace = [NSBezierPath bezierPath];
            [topFace moveToPoint:pTop]; [topFace lineToPoint:pTR]; [topFace lineToPoint:pMid]; [topFace lineToPoint:pTL];
            [topFace closePath];
            [[NSColor colorWithCalibratedRed:0.65 green:0.93 blue:1.0 alpha:0.92] setFill];
            [topFace fill];

            NSBezierPath *leftFace = [NSBezierPath bezierPath];
            [leftFace moveToPoint:pTL]; [leftFace lineToPoint:pMid]; [leftFace lineToPoint:pBot]; [leftFace lineToPoint:pBL];
            [leftFace closePath];
            [[NSColor colorWithCalibratedRed:0.38 green:0.76 blue:0.98 alpha:0.86] setFill];
            [leftFace fill];

            NSBezierPath *rightFace = [NSBezierPath bezierPath];
            [rightFace moveToPoint:pMid]; [rightFace lineToPoint:pTR]; [rightFace lineToPoint:pBR]; [rightFace lineToPoint:pBot];
            [rightFace closePath];
            [[NSColor colorWithCalibratedRed:0.20 green:0.55 blue:0.92 alpha:0.88] setFill];
            [rightFace fill];

            NSBezierPath *wire = [NSBezierPath bezierPath];
            [wire moveToPoint:pTop]; [wire lineToPoint:pTR]; [wire lineToPoint:pBR];
            [wire lineToPoint:pBot]; [wire lineToPoint:pBL]; [wire lineToPoint:pTL]; [wire closePath];
            [wire moveToPoint:pTL]; [wire lineToPoint:pMid]; [wire lineToPoint:pTR];
            [wire moveToPoint:pMid]; [wire lineToPoint:pBot];
            wire.lineWidth = MAX(1.2, fpx * 0.028);
            wire.lineJoinStyle = NSLineJoinStyleRound;
            wire.lineCapStyle = NSLineCapStyleRound;
            [[NSColor colorWithWhite:1.0 alpha:0.95] setStroke];
            [wire stroke];

            [NSGraphicsContext restoreGraphicsState];

            NSData *png = [rep representationUsingType:NSBitmapImageFileTypePNG properties:@{}];
            NSString *dest = [outDir stringByAppendingPathComponent:names[idx]];
            [png writeToFile:dest atomically:YES];
        }
    }
    return 0;
}
OBJCICON

clang -O2 -fobjc-arc -framework AppKit "$BUILD_TMP/gen_icon.m" -o "$BUILD_TMP/gen_icon"
"$BUILD_TMP/gen_icon" "$ICONSET_DIR"
iconutil -c icns "$ICONSET_DIR" -o "$RES_DIR/AppIcon.icns"

echo "==> 4/5 复制前端与空白默认资产索引..."
cp -R "$PROJECT_DIR/Web/." "$RES_DIR/web/"
cat > "$RES_DIR/assets/stage_catalog.json" <<'CATJSON'
{
  "schema_version": 2,
  "default_char": "",
  "default_outfit": "",
  "characters": [],
  "character_styles": {},
  "outfit_groups": [
    {"id": "all", "label": "All"},
    {"id": "schl", "label": "Uniform"},
    {"id": "casl", "label": "Casual"},
    {"id": "trng", "label": "Training"},
    {"id": "cstm_exclusive", "label": "Signature Stage"},
    {"id": "cstm_unit", "label": "Unit Stage"},
    {"id": "cstm_common", "label": "Stage"},
    {"id": "spcs", "label": "Special"},
    {"id": "othr", "label": "Other"}
  ],
  "idle_loops": [],
  "motions": []
}
CATJSON
echo "[OK] 已生成零内置资产的纯净 stage_catalog.json"

echo "==> 5/5 清理扩展属性并执行本地 ad-hoc 签名..."
STAGE_BUNDLE="$BUILD_TMP/${APP_NAME}.app"
rm -rf "$STAGE_BUNDLE"
ditto --norsrc "$APP_BUNDLE" "$STAGE_BUNDLE"
xattr -cr "$STAGE_BUNDLE"
codesign --force --deep --sign - "$STAGE_BUNDLE"
codesign --verify --deep --strict "$STAGE_BUNDLE"
rm -rf "$APP_BUNDLE"
ditto --norsrc "$STAGE_BUNDLE" "$APP_BUNDLE"
rm -rf "$STAGE_BUNDLE"

echo ""
echo "构建完成！产物：$APP_BUNDLE"
du -sh "$APP_BUNDLE"
