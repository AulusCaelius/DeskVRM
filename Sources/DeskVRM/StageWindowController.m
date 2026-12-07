#import "StageWindowController.h"
#import "AssetSchemeHandler.h"
#import "StageState.h"
#import "UserLibraryManager.h"

@interface StagePanel : NSPanel
@end

@implementation StagePanel
- (BOOL)canBecomeKeyWindow { return YES; }
- (BOOL)canBecomeMainWindow { return NO; }
@end

@interface StageWebView : WKWebView
@property (nonatomic, copy, nullable) void (^onRightClick)(NSEvent *event);
@property (nonatomic, copy, nullable) void (^onDroppedFiles)(NSArray<NSURL *> *urls);
@end

@implementation StageWebView

+ (NSArray<NSURL *> *)extractSupportedURLsFromDraggingInfo:(id<NSDraggingInfo>)sender {
    NSPasteboard *pb = [sender draggingPasteboard];
    NSArray<NSURL *> *urls = [pb readObjectsForClasses:@[[NSURL class]]
                                               options:@{ NSPasteboardURLReadingFileURLsOnlyKey: @YES }];
    NSSet *allowed = [NSSet setWithObjects:@"vrm", @"glb", @"vrmpack", @"vrma", nil];
    NSMutableArray<NSURL *> *matched = [NSMutableArray array];
    for (NSURL *u in urls) {
        if ([allowed containsObject:[[u pathExtension] lowercaseString]]) {
            [matched addObject:u];
        }
    }
    return matched;
}

- (NSDragOperation)draggingEntered:(id<NSDraggingInfo>)sender {
    if ([StageWebView extractSupportedURLsFromDraggingInfo:sender].count > 0) {
        return NSDragOperationCopy;
    }
    return [super draggingEntered:sender];
}

- (NSDragOperation)draggingUpdated:(id<NSDraggingInfo>)sender {
    if ([StageWebView extractSupportedURLsFromDraggingInfo:sender].count > 0) {
        return NSDragOperationCopy;
    }
    return [super draggingUpdated:sender];
}

- (BOOL)performDragOperation:(id<NSDraggingInfo>)sender {
    NSArray<NSURL *> *matched = [StageWebView extractSupportedURLsFromDraggingInfo:sender];
    if (matched.count > 0) {
        if (self.onDroppedFiles) {
            self.onDroppedFiles(matched);
        }
        return YES;
    }
    return [super performDragOperation:sender];
}

- (BOOL)isOpaque { return NO; }

- (BOOL)acceptsFirstMouse:(NSEvent *)event {
    return YES;
}

- (void)rightMouseDown:(NSEvent *)event {
    if (self.onRightClick) {
        self.onRightClick(event);
    }
}

- (NSMenu *)menuForEvent:(NSEvent *)event {
    return nil;
}

@end

@interface StageWindowController ()
@property (nonatomic, strong) StagePanel *panel;
@property (nonatomic, strong) StageWebView *webView;
@property (nonatomic, strong) AssetSchemeHandler *schemeHandler;

@property (nonatomic, strong, nullable) id globalMoveMonitor;
@property (nonatomic, strong, nullable) id localMoveMonitor;
@property (nonatomic, strong, nullable) NSTimer *pointerPollTimer;
@property (nonatomic, assign) NSPoint lastSampledMouseScreen;
@property (nonatomic, strong, nullable) id dragMoveMonitor;
@property (nonatomic, strong, nullable) id dragUpMonitor;
@property (nonatomic, strong, nullable) id globalDragUpMonitor;

@property (nonatomic, assign) BOOL isDraggingWindow;
@property (nonatomic, assign) BOOL isRotatingModel;
@property (nonatomic, assign) NSPoint dragStartMouseScreen;
@property (nonatomic, assign) NSPoint dragStartWindowOrigin;
@property (nonatomic, assign) NSPoint lastDragMouseScreen;
@property (nonatomic, assign) NSTimeInterval lastDragImpulseTime;

@property (nonatomic, assign) NSTimeInterval lastHitTestTime;
@property (nonatomic, assign) BOOL lastPointerInside;
@property (nonatomic, assign) BOOL isModelHit;
@property (nonatomic, assign) BOOL isWebReady;

@property (nonatomic, copy, nullable) NSString *pendingCharCode;
@property (nonatomic, copy, nullable) NSString *pendingOutfitId;
@property (nonatomic, strong, nullable) dispatch_block_t saveFrameBlock;
@end

@implementation StageWindowController

static const CGFloat kMinStageWidth = 220.0;
static const CGFloat kMaxStageWidth = 760.0;
static const CGFloat kDefaultStageWidth = 380.0;
static const CGFloat kDefaultStageHeight = 520.0;
static const CGFloat kAspectRatio = 380.0 / 520.0;

- (instancetype)init {
    self = [super init];
    if (self) {
        NSRect initialFrame = [StageWindowController resolveInitialFrame];
        _panel = [[StagePanel alloc] initWithContentRect:initialFrame
                                               styleMask:(NSWindowStyleMaskBorderless | NSWindowStyleMaskNonactivatingPanel)
                                                 backing:NSBackingStoreBuffered
                                                   defer:NO];

        _schemeHandler = [[AssetSchemeHandler alloc] init];
        WKWebViewConfiguration *cfg = [[WKWebViewConfiguration alloc] init];
        [cfg setURLSchemeHandler:_schemeHandler forURLScheme:kDeskVRMScheme];
        [cfg.userContentController addScriptMessageHandler:self name:@"stageBridge"];

        NSString *langScriptSrc = [NSString stringWithFormat:@"window.__DESKVRM_LANG = '%@';", [StageStateStore resolvedLanguageCode]];
        WKUserScript *langScript = [[WKUserScript alloc] initWithSource:langScriptSrc
                                                          injectionTime:WKUserScriptInjectionTimeAtDocumentStart
                                                       forMainFrameOnly:YES];
        [cfg.userContentController addUserScript:langScript];

        _webView = [[StageWebView alloc] initWithFrame:NSMakeRect(0, 0, initialFrame.size.width, initialFrame.size.height)
                                         configuration:cfg];

        [self configurePanel];
        [self configureWebView];
        [self setupMouseMonitors];

        NSURL *url = [NSURL URLWithString:@"deskvrm://app/stage.html"];
        [_webView loadRequest:[NSURLRequest requestWithURL:url]];
    }
    return self;
}

- (void)dealloc {
    [self removeMonitors];
    [_webView.configuration.userContentController removeScriptMessageHandlerForName:@"stageBridge"];
}

+ (NSRect)resolveInitialFrame {
    NSScreen *screen = [NSScreen mainScreen] ?: [[NSScreen screens] firstObject];
    NSRect visible = screen ? screen.visibleFrame : NSMakeRect(0, 0, 1440, 900);

    StageStateStore *store = [StageStateStore sharedStore];
    if (store.hasSavedWindowFrame) {
        NSRect saved = store.savedWindowFrame;
        NSRect probe = NSInsetRect(saved, 40, 40);
        for (NSScreen *s in [NSScreen screens]) {
            if (NSIntersectsRect(s.visibleFrame, probe)) {
                return saved;
            }
        }
    }

    CGFloat x = NSMaxX(visible) - kDefaultStageWidth - 36.0;
    CGFloat y = NSMinY(visible) + 24.0;
    return NSMakeRect(x, y, kDefaultStageWidth, kDefaultStageHeight);
}

- (void)configurePanel {
    self.panel.opaque = NO;
    self.panel.backgroundColor = [NSColor clearColor];
    self.panel.hasShadow = NO;
    self.panel.movable = NO;
    self.panel.movableByWindowBackground = NO;
    self.panel.hidesOnDeactivate = NO;
    self.panel.ignoresMouseEvents = [StageStateStore sharedStore].clickThroughLocked;
    [self applyWindowLevelAndSpaces];
}

- (void)configureWebView {
    self.webView.navigationDelegate = self;
    self.webView.autoresizingMask = (NSViewWidthSizable | NSViewHeightSizable);
    [self.webView setValue:@NO forKey:@"drawsBackground"];
    self.webView.allowsMagnification = NO;

    __weak typeof(self) weakSelf = self;
    self.webView.onRightClick = ^(NSEvent *event) {
        __strong typeof(weakSelf) strongSelf = weakSelf;
        if (!strongSelf) return;
        if (![StageStateStore sharedStore].clickThroughLocked) {
            [strongSelf.delegate stageDidRequestContextMenuAtPoint:[NSEvent mouseLocation]];
        }
    };
    [self.webView registerForDraggedTypes:@[NSPasteboardTypeFileURL]];
    self.webView.onDroppedFiles = ^(NSArray<NSURL *> *urls) {
        __strong typeof(weakSelf) strongSelf = weakSelf;
        if (!strongSelf) return;
        [strongSelf.delegate stageDidReceiveDroppedModelFiles:urls];
    };
    self.panel.contentView = self.webView;
}

- (void)applyWindowLevelAndSpaces {
    BOOL onTop = [StageStateStore sharedStore].alwaysOnTop;
    self.panel.level = onTop ? NSFloatingWindowLevel : NSNormalWindowLevel;
    if (onTop) {
        self.panel.collectionBehavior = (NSWindowCollectionBehaviorCanJoinAllSpaces |
                                         NSWindowCollectionBehaviorFullScreenAuxiliary |
                                         NSWindowCollectionBehaviorStationary);
    } else {
        self.panel.collectionBehavior = (NSWindowCollectionBehaviorManaged |
                                         NSWindowCollectionBehaviorStationary);
    }
    [self updateMouseIgnoreState];
}

- (void)updateMouseIgnoreState {
    if ([StageStateStore sharedStore].clickThroughLocked) {
        self.panel.ignoresMouseEvents = YES;
        return;
    }
    if (self.isDraggingWindow || self.isRotatingModel) {
        self.panel.ignoresMouseEvents = NO;
        return;
    }
    self.panel.ignoresMouseEvents = !self.isModelHit;
}

- (BOOL)isVisible {
    return self.panel.isVisible;
}

- (void)show {
    [self.panel orderFrontRegardless];
}

- (void)hide {
    [self.panel orderOut:nil];
}

- (void)toggleVisibility {
    if (self.panel.isVisible) {
        [self hide];
    } else {
        [self show];
    }
}

#pragma mark - Commands to WebView

- (void)callJSFunction:(NSString *)fn withJSON:(NSDictionary *)payload {
    NSData *data = [NSJSONSerialization dataWithJSONObject:payload options:0 error:nil];
    if (!data) return;
    NSString *json = [[NSString alloc] initWithData:data encoding:NSUTF8StringEncoding];
    NSString *js = [NSString stringWithFormat:@"%@ && %@(%@);", fn, fn, json];
    [self.webView evaluateJavaScript:js completionHandler:nil];
}

- (void)switchCharacter:(NSString *)charCode outfit:(NSString *)outfitId {
    StageStateStore *store = [StageStateStore sharedStore];
    store.charCode = charCode;
    store.outfitId = outfitId;

    if (!self.isWebReady) {
        self.pendingCharCode = charCode;
        self.pendingOutfitId = outfitId;
        return;
    }
    [self callJSFunction:@"window.__stageSwitchCharacter" withJSON:@{
        @"charCode": charCode,
        @"outfitId": outfitId
    }];
}

- (void)reloadCatalogAndSwitchToChar:(nullable NSString *)charCode outfit:(nullable NSString *)outfitId {
    StageStateStore *store = [StageStateStore sharedStore];
    if (charCode.length > 0) {
        store.charCode = charCode;
        store.outfitId = outfitId ?: @"";
    }
    if (!self.isWebReady) {
        if (charCode.length > 0) {
            self.pendingCharCode = charCode;
            self.pendingOutfitId = outfitId ?: @"";
        }
        return;
    }
    [self callJSFunction:@"window.__stageReloadCatalog" withJSON:@{
        @"charCode": charCode ?: store.charCode,
        @"outfitId": outfitId ?: store.outfitId
    }];
}

- (void)previewMotionBundle:(NSString *)bundle kind:(NSString *)kind urlPath:(NSString *)urlPath mood:(NSString *)mood targetChar:(nullable NSString *)targetChar {
    if (!self.isWebReady) return;
    [self callJSFunction:@"window.__stagePreviewMotion" withJSON:@{
        @"bundle": bundle ?: @"",
        @"kind": kind ?: @"motion",
        @"urlPath": urlPath ?: @"",
        @"mood": mood ?: @"friendly",
        @"targetChar": targetChar ?: @"cmmn"
    }];
}

- (void)stopPreviewMotion {
    if (!self.isWebReady) return;
    [self.webView evaluateJavaScript:@"window.__stageStopPreviewMotion && window.__stageStopPreviewMotion();" completionHandler:nil];
}

- (void)triggerInteract {
    if (!self.isWebReady) return;
    [self.webView evaluateJavaScript:@"window.__stageInteract && window.__stageInteract();" completionHandler:nil];
}

- (void)resetViewAndSize {
    [StageStateStore sharedStore].modelYaw = 0.0;
    NSScreen *screen = self.panel.screen ?: [NSScreen mainScreen] ?: [[NSScreen screens] firstObject];
    NSRect visible = screen ? screen.visibleFrame : NSMakeRect(0, 0, 1440, 900);
    CGFloat w = kDefaultStageWidth;
    CGFloat h = kDefaultStageHeight;
    CGFloat newX = MAX(NSMinX(visible), MIN(NSMidX(self.panel.frame) - w * 0.5, NSMaxX(visible) - w));
    CGFloat newY = MAX(NSMinY(visible), MIN(NSMinY(self.panel.frame), NSMaxY(visible) - h));
    [self.panel setFrame:NSMakeRect(round(newX), round(newY), w, h) display:YES animate:YES];
    [self scheduleSaveFrame];
    if (self.isWebReady) {
        [self.webView evaluateJavaScript:@"window.__stageResetRotation && window.__stageResetRotation();" completionHandler:nil];
    }
}

#pragma mark - Mouse Tracking & Native Drag

- (void)setupMouseMonitors {
    __weak typeof(self) weakSelf = self;
    self.globalMoveMonitor = [NSEvent addGlobalMonitorForEventsMatchingMask:(NSEventMaskMouseMoved | NSEventMaskLeftMouseDragged)
                                                                    handler:^(NSEvent *event) {
        [weakSelf handlePointerMoved];
    }];
    self.localMoveMonitor = [NSEvent addLocalMonitorForEventsMatchingMask:NSEventMaskMouseMoved
                                                                  handler:^NSEvent * _Nullable(NSEvent *event) {
        [weakSelf handlePointerMovedForce:NO];
        return event;
    }];
    self.pointerPollTimer = [NSTimer scheduledTimerWithTimeInterval:0.06
                                                            repeats:YES
                                                              block:^(NSTimer * _Nonnull timer) {
        [weakSelf handlePointerMovedForce:NO];
    }];
    [[NSRunLoop mainRunLoop] addTimer:self.pointerPollTimer forMode:NSRunLoopCommonModes];
}

- (void)removeMonitors {
    if (self.pointerPollTimer) { [self.pointerPollTimer invalidate]; self.pointerPollTimer = nil; }
    if (self.globalMoveMonitor) { [NSEvent removeMonitor:self.globalMoveMonitor]; self.globalMoveMonitor = nil; }
    if (self.localMoveMonitor) { [NSEvent removeMonitor:self.localMoveMonitor]; self.localMoveMonitor = nil; }
    [self endNativeWindowDrag];
}

- (void)handlePointerMoved {
    [self handlePointerMovedForce:NO];
}

- (void)handlePointerMovedForce:(BOOL)force {
    if (!self.panel.isVisible) return;
    if ([StageStateStore sharedStore].clickThroughLocked) {
        if (!self.panel.ignoresMouseEvents) self.panel.ignoresMouseEvents = YES;
        return;
    }
    if (self.isDraggingWindow || self.isRotatingModel) return;

    NSPoint mouse = [NSEvent mouseLocation];
    NSRect frame = self.panel.frame;
    BOOL inside = NSPointInRect(mouse, frame);

    if (!inside) {
        if (self.lastPointerInside || self.isModelHit) {
            self.lastPointerInside = NO;
            self.isModelHit = NO;
            self.panel.ignoresMouseEvents = YES;
            if (self.isWebReady) {
                [self.webView evaluateJavaScript:@"window.__stagePointerLeave && window.__stagePointerLeave();" completionHandler:nil];
            }
        }
        return;
    }

    BOOL moved = (fabs(mouse.x - self.lastSampledMouseScreen.x) >= 0.8 ||
                  fabs(mouse.y - self.lastSampledMouseScreen.y) >= 0.8);
    if (!force && self.lastPointerInside && !moved) {
        return;
    }

    self.lastPointerInside = YES;
    NSTimeInterval now = [NSProcessInfo processInfo].systemUptime;
    if (!force && (now - self.lastHitTestTime < 0.032)) return;
    self.lastHitTestTime = now;
    self.lastSampledMouseScreen = mouse;

    if (!self.isWebReady) return;
    CGFloat localX = mouse.x - frame.origin.x;
    CGFloat localY = frame.size.height - (mouse.y - frame.origin.y);
    NSString *js = [NSString stringWithFormat:@"window.__stageUpdatePointer && window.__stageUpdatePointer(%.2f, %.2f);", localX, localY];
    [self.webView evaluateJavaScript:js completionHandler:nil];
}

- (void)beginNativeWindowDrag {
    if (self.isDraggingWindow) return;
    self.isDraggingWindow = YES;
    self.panel.ignoresMouseEvents = NO;
    self.dragStartMouseScreen = [NSEvent mouseLocation];
    self.dragStartWindowOrigin = self.panel.frame.origin;
    self.lastDragMouseScreen = self.dragStartMouseScreen;
    self.lastDragImpulseTime = [NSProcessInfo processInfo].systemUptime;

    __weak typeof(self) weakSelf = self;
    self.dragMoveMonitor = [NSEvent addLocalMonitorForEventsMatchingMask:NSEventMaskLeftMouseDragged
                                                                 handler:^NSEvent * _Nullable(NSEvent *event) {
        [weakSelf updateNativeWindowDrag];
        return event;
    }];
    self.dragUpMonitor = [NSEvent addLocalMonitorForEventsMatchingMask:NSEventMaskLeftMouseUp
                                                               handler:^NSEvent * _Nullable(NSEvent *event) {
        [weakSelf endNativeWindowDrag];
        return event;
    }];
    self.globalDragUpMonitor = [NSEvent addGlobalMonitorForEventsMatchingMask:NSEventMaskLeftMouseUp
                                                                      handler:^(NSEvent *event) {
        [weakSelf endNativeWindowDrag];
    }];
}

- (void)updateNativeWindowDrag {
    if (!self.isDraggingWindow) return;
    NSPoint cur = [NSEvent mouseLocation];
    CGFloat dx = cur.x - self.dragStartMouseScreen.x;
    CGFloat dy = cur.y - self.dragStartMouseScreen.y;
    [self.panel setFrameOrigin:NSMakePoint(self.dragStartWindowOrigin.x + dx, self.dragStartWindowOrigin.y + dy)];

    NSTimeInterval now = [NSProcessInfo processInfo].systemUptime;
    NSTimeInterval dt = now - self.lastDragImpulseTime;
    if (self.isWebReady && dt >= 0.015) {
        CGFloat stepX = cur.x - self.lastDragMouseScreen.x;
        CGFloat stepY = cur.y - self.lastDragMouseScreen.y;
        self.lastDragMouseScreen = cur;
        self.lastDragImpulseTime = now;
        if (fabs(stepX) > 0.3 || fabs(stepY) > 0.3) {
            CGFloat refH = MAX(self.panel.frame.size.height, 220.0);
            double scale = 1.95 / (refH * MAX(dt, 0.016));
            double vx = MAX(-6.0, MIN(6.0, (double)stepX * scale));
            double vy = MAX(-5.0, MIN(5.0, (double)stepY * scale));
            NSString *js = [NSString stringWithFormat:@"window.__stageWindowImpulse && window.__stageWindowImpulse(%.3f, %.3f);", vx, vy];
            [self.webView evaluateJavaScript:js completionHandler:nil];
        }
    }
}

- (void)endNativeWindowDrag {
    if (self.isDraggingWindow) {
        self.isDraggingWindow = NO;
        [self scheduleSaveFrame];
        [self updateMouseIgnoreState];
    }
    if (self.dragMoveMonitor) { [NSEvent removeMonitor:self.dragMoveMonitor]; self.dragMoveMonitor = nil; }
    if (self.dragUpMonitor) { [NSEvent removeMonitor:self.dragUpMonitor]; self.dragUpMonitor = nil; }
    if (self.globalDragUpMonitor) { [NSEvent removeMonitor:self.globalDragUpMonitor]; self.globalDragUpMonitor = nil; }
}

- (void)handleZoomDeltaY:(CGFloat)deltaY {
    NSRect oldFrame = self.panel.frame;
    double clamped = MAX(-60.0, MIN(60.0, (double)deltaY));
    CGFloat factor = (CGFloat)exp(-clamped * 0.0022);
    CGFloat newW = MAX(kMinStageWidth, MIN(kMaxStageWidth, oldFrame.size.width * factor));
    CGFloat newH = round(newW / kAspectRatio);
    CGFloat newX = NSMidX(oldFrame) - newW * 0.5;
    CGFloat newY = oldFrame.origin.y;
    [self.panel setFrame:NSMakeRect(round(newX), round(newY), round(newW), newH) display:YES];
    [self scheduleSaveFrame];
}

- (void)scheduleSaveFrame {
    if (self.saveFrameBlock) {
        dispatch_block_cancel(self.saveFrameBlock);
    }
    __weak typeof(self) weakSelf = self;
    dispatch_block_t blk = dispatch_block_create(0, ^{
        __strong typeof(weakSelf) strongSelf = weakSelf;
        if (!strongSelf) return;
        [StageStateStore sharedStore].savedWindowFrame = strongSelf.panel.frame;
    });
    self.saveFrameBlock = blk;
    dispatch_after(dispatch_time(DISPATCH_TIME_NOW, (int64_t)(0.35 * NSEC_PER_SEC)), dispatch_get_main_queue(), blk);
}

#pragma mark - WKScriptMessageHandler

- (void)userContentController:(WKUserContentController *)userContentController
      didReceiveScriptMessage:(WKScriptMessage *)message {
    if (![message.name isEqualToString:@"stageBridge"]) return;
    if (![message.body isKindOfClass:[NSDictionary class]]) return;

    NSDictionary *body = (NSDictionary *)message.body;
    NSString *type = body[@"type"];
    if (![type isKindOfClass:[NSString class]]) return;

    if ([type isEqualToString:@"ready"]) {
        self.isWebReady = YES;
        StageStateStore *store = [StageStateStore sharedStore];
        NSString *targetChar = self.pendingCharCode ?: store.charCode;
        NSString *targetOutfit = self.pendingOutfitId ?: store.outfitId;
        self.pendingCharCode = nil;
        self.pendingOutfitId = nil;
        [self callJSFunction:@"window.__stageBootstrap" withJSON:@{
            @"charCode": targetChar,
            @"outfitId": targetOutfit,
            @"modelYaw": @(store.modelYaw)
        }];
        [self.delegate stageDidChangeReadyState];
    } else if ([type isEqualToString:@"hitState"]) {
        self.isModelHit = [body[@"hit"] boolValue];
        [self updateMouseIgnoreState];
    } else if ([type isEqualToString:@"beginDrag"]) {
        [self beginNativeWindowDrag];
    } else if ([type isEqualToString:@"endDrag"]) {
        [self endNativeWindowDrag];
    } else if ([type isEqualToString:@"rotateState"]) {
        if (body[@"active"]) {
            self.isRotatingModel = [body[@"active"] boolValue];
            [self updateMouseIgnoreState];
        }
        if ([body[@"yaw"] isKindOfClass:[NSNumber class]]) {
            [StageStateStore sharedStore].modelYaw = [body[@"yaw"] doubleValue];
        }
    } else if ([type isEqualToString:@"zoom"]) {
        if ([body[@"deltaY"] isKindOfClass:[NSNumber class]]) {
            [self handleZoomDeltaY:[body[@"deltaY"] doubleValue]];
        }
    } else if ([type isEqualToString:@"contextMenu"]) {
        if (![StageStateStore sharedStore].clickThroughLocked) {
            [self.delegate stageDidRequestContextMenuAtPoint:[NSEvent mouseLocation]];
        }
    } else if ([type isEqualToString:@"activeModelChanged"]) {
        if ([body[@"charCode"] isKindOfClass:[NSString class]]) {
            [StageStateStore sharedStore].charCode = body[@"charCode"];
        }
        if ([body[@"outfitId"] isKindOfClass:[NSString class]]) {
            [StageStateStore sharedStore].outfitId = body[@"outfitId"];
        }
        [self.delegate stageDidChangeReadyState];
    } else if ([type isEqualToString:@"thumbnailCaptured"]) {
        NSString *charCode = body[@"charCode"];
        NSString *dataUrl = body[@"dataUrl"];
        if ([charCode isKindOfClass:[NSString class]] && [dataUrl isKindOfClass:[NSString class]]) {
            if ([[UserLibraryManager sharedManager] saveThumbnailDataURL:dataUrl forChar:charCode]) {
                [[AssetCatalogManager sharedManager] reloadCatalog];
                [[NSNotificationCenter defaultCenter] postNotificationName:@"DeskVRMCatalogDidChangeNotification" object:nil];
            }
        }
    } else if ([type isEqualToString:@"log"]) {
        NSLog(@"[DeskVRM JS] %@", body[@"message"]);
    }
}

#pragma mark - WKNavigationDelegate

- (void)webView:(WKWebView *)webView didFailNavigation:(WKNavigation *)navigation withError:(NSError *)error {
    NSLog(@"[DeskVRM] WebView navigation failed: %@", error.localizedDescription);
}

- (void)webView:(WKWebView *)webView didFailProvisionalNavigation:(WKNavigation *)navigation withError:(NSError *)error {
    NSLog(@"[DeskVRM] WebView provisional navigation failed: %@", error.localizedDescription);
}

@end
