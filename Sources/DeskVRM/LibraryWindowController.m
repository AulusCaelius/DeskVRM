#import "LibraryWindowController.h"
#import "AssetSchemeHandler.h"
#import "StageState.h"
#import "UserLibraryManager.h"
#import <UniformTypeIdentifiers/UniformTypeIdentifiers.h>

@interface LibraryDropWebView : WKWebView
@property (nonatomic, copy, nullable) void (^onDroppedFiles)(NSArray<NSURL *> *urls);
@end

@implementation LibraryDropWebView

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
    if ([LibraryDropWebView extractSupportedURLsFromDraggingInfo:sender].count > 0) {
        return NSDragOperationCopy;
    }
    return [super draggingEntered:sender];
}

- (NSDragOperation)draggingUpdated:(id<NSDraggingInfo>)sender {
    if ([LibraryDropWebView extractSupportedURLsFromDraggingInfo:sender].count > 0) {
        return NSDragOperationCopy;
    }
    return [super draggingUpdated:sender];
}

- (BOOL)performDragOperation:(id<NSDraggingInfo>)sender {
    NSArray<NSURL *> *matched = [LibraryDropWebView extractSupportedURLsFromDraggingInfo:sender];
    if (matched.count > 0) {
        if (self.onDroppedFiles) {
            self.onDroppedFiles(matched);
        }
        return YES;
    }
    return [super performDragOperation:sender];
}

@end

@interface LibraryWindowController ()
@property (nonatomic, strong) NSWindow *window;
@property (nonatomic, strong) LibraryDropWebView *webView;
@property (nonatomic, strong) AssetSchemeHandler *schemeHandler;
@property (nonatomic, assign) BOOL isWebReady;
@property (nonatomic, copy) NSString *dropMotionTargetChar;
@property (nonatomic, copy) NSString *dropMotionKind;
@end

@implementation LibraryWindowController

- (instancetype)init {
    self = [super init];
    if (self) {
        NSRect rect = NSMakeRect(0, 0, 640, 540);
        _window = [[NSWindow alloc] initWithContentRect:rect
                                              styleMask:(NSWindowStyleMaskTitled |
                                                         NSWindowStyleMaskClosable |
                                                         NSWindowStyleMaskResizable |
                                                         NSWindowStyleMaskFullSizeContentView)
                                                backing:NSBackingStoreBuffered
                                                  defer:NO];

        _schemeHandler = [[AssetSchemeHandler alloc] init];
        _dropMotionTargetChar = @"cmmn";
        _dropMotionKind = @"motion";
        WKWebViewConfiguration *cfg = [[WKWebViewConfiguration alloc] init];
        [cfg setURLSchemeHandler:_schemeHandler forURLScheme:kDeskVRMScheme];
        [cfg.userContentController addScriptMessageHandler:self name:@"libraryBridge"];

        NSString *langScriptSrc = [NSString stringWithFormat:@"window.__DESKVRM_LANG = '%@';", [StageStateStore resolvedLanguageCode]];
        WKUserScript *langScript = [[WKUserScript alloc] initWithSource:langScriptSrc
                                                          injectionTime:WKUserScriptInjectionTimeAtDocumentStart
                                                       forMainFrameOnly:YES];
        [cfg.userContentController addUserScript:langScript];

        _webView = [[LibraryDropWebView alloc] initWithFrame:rect configuration:cfg];
        [self configureWindow];

        [[NSNotificationCenter defaultCenter] addObserver:self
                                                 selector:@selector(handleCatalogDidChange:)
                                                     name:@"DeskVRMCatalogDidChangeNotification"
                                                   object:nil];

        NSURL *url = [NSURL URLWithString:@"deskvrm://app/library.html"];
        [_webView loadRequest:[NSURLRequest requestWithURL:url]];
    }
    return self;
}

- (void)dealloc {
    [[NSNotificationCenter defaultCenter] removeObserver:self];
    [_webView.configuration.userContentController removeScriptMessageHandlerForName:@"libraryBridge"];
}

- (void)handleCatalogDidChange:(NSNotification *)note {
    [self reloadCatalogSelectingChar:nil outfit:nil];
}

- (void)configureWindow {
    self.window.title = NSLocalizedString(@"window.wardrobeTitle", nil);
    self.window.titleVisibility = NSWindowTitleHidden;
    self.window.titlebarAppearsTransparent = YES;
    self.window.movableByWindowBackground = YES;
    self.window.minSize = NSMakeSize(500, 400);
    self.window.delegate = self;
    self.window.releasedWhenClosed = NO;
    [self.window center];

    NSVisualEffectView *effectView = [[NSVisualEffectView alloc] initWithFrame:self.window.contentView.bounds];
    effectView.autoresizingMask = (NSViewWidthSizable | NSViewHeightSizable);
    effectView.material = NSVisualEffectMaterialHUDWindow;
    effectView.blendingMode = NSVisualEffectBlendingModeBehindWindow;
    effectView.state = NSVisualEffectStateActive;

    self.webView.frame = effectView.bounds;
    self.webView.autoresizingMask = (NSViewWidthSizable | NSViewHeightSizable);
    [self.webView setValue:@NO forKey:@"drawsBackground"];
    [self.webView registerForDraggedTypes:@[NSPasteboardTypeFileURL]];

    __weak typeof(self) weakSelf = self;
    self.webView.onDroppedFiles = ^(NSArray<NSURL *> *urls) {
        __strong typeof(weakSelf) strongSelf = weakSelf;
        if (!strongSelf) return;
        [strongSelf.delegate libraryDidRequestImportFiles:urls
                                               motionKind:(strongSelf.dropMotionKind ?: @"motion")
                                               targetChar:(strongSelf.dropMotionTargetChar ?: @"cmmn")];
    };

    [effectView addSubview:self.webView];
    self.window.contentView = effectView;
    [self layoutTrafficLights];
}

- (void)layoutTrafficLights {
    NSButton *closeBtn = [self.window standardWindowButton:NSWindowCloseButton];
    if (!closeBtn || !closeBtn.superview) return;
    NSView *titlebarView = closeBtn.superview;
    CGFloat titlebarH = NSHeight(titlebarView.bounds);
    CGFloat targetCenterFromTop = 20.0;
    NSWindowButton buttons[3] = { NSWindowCloseButton, NSWindowMiniaturizeButton, NSWindowZoomButton };
    for (int i = 0; i < 3; i++) {
        NSButton *btn = [self.window standardWindowButton:buttons[i]];
        if (!btn) continue;
        NSRect f = btn.frame;
        if (titlebarView.isFlipped) {
            f.origin.y = round(targetCenterFromTop - NSHeight(f) * 0.5);
        } else {
            f.origin.y = round((titlebarH - targetCenterFromTop) - NSHeight(f) * 0.5);
        }
        [btn setFrameOrigin:f.origin];
    }
}

- (void)showAndFocus {
    [self syncSelectionToWeb];
    [NSApp activateIgnoringOtherApps:YES];
    [self.window makeKeyAndOrderFront:nil];
    [self layoutTrafficLights];
    dispatch_async(dispatch_get_main_queue(), ^{
        [self layoutTrafficLights];
    });
}

- (void)syncSelectionToWeb {
    if (!self.isWebReady) return;
    StageStateStore *store = [StageStateStore sharedStore];
    NSDictionary *payload = @{
        @"charCode": store.charCode,
        @"outfitId": store.outfitId
    };
    NSData *data = [NSJSONSerialization dataWithJSONObject:payload options:0 error:nil];
    if (!data) return;
    NSString *json = [[NSString alloc] initWithData:data encoding:NSUTF8StringEncoding];
    NSString *js = [NSString stringWithFormat:@"window.__librarySyncSelection && window.__librarySyncSelection(%@);", json];
    [self.webView evaluateJavaScript:js completionHandler:nil];
}

- (void)reloadCatalogSelectingChar:(nullable NSString *)charCode outfit:(nullable NSString *)outfitId {
    if (!self.isWebReady) return;
    StageStateStore *store = [StageStateStore sharedStore];
    NSDictionary *payload = @{
        @"charCode": charCode ?: store.charCode,
        @"outfitId": outfitId ?: store.outfitId
    };
    NSData *data = [NSJSONSerialization dataWithJSONObject:payload options:0 error:nil];
    if (!data) return;
    NSString *json = [[NSString alloc] initWithData:data encoding:NSUTF8StringEncoding];
    NSString *js = [NSString stringWithFormat:@"window.__libraryReloadCatalog && window.__libraryReloadCatalog(%@);", json];
    [self.webView evaluateJavaScript:js completionHandler:nil];
}

- (void)openImportPanel {
    NSOpenPanel *panel = [NSOpenPanel openPanel];
    panel.canChooseFiles = YES;
    panel.canChooseDirectories = NO;
    panel.allowsMultipleSelection = YES;
    NSMutableArray<UTType *> *types = [NSMutableArray array];
    for (NSString *ext in @[@"vrm", @"glb", @"vrmpack"]) {
        UTType *ut = [UTType typeWithFilenameExtension:ext];
        if (ut) [types addObject:ut];
    }
    if (types.count > 0) {
        panel.allowedContentTypes = types;
    }

    __weak typeof(self) weakSelf = self;
    [panel beginSheetModalForWindow:self.window completionHandler:^(NSModalResponse result) {
        if (result == NSModalResponseOK && panel.URLs.count > 0) {
            [weakSelf.delegate libraryDidRequestImportFiles:panel.URLs
                                                 motionKind:(weakSelf.dropMotionKind ?: @"motion")
                                                 targetChar:(weakSelf.dropMotionTargetChar ?: @"cmmn")];
        }
    }];
}

- (void)openImportMotionPanelWithKind:(NSString *)kind targetChar:(NSString *)targetChar {
    NSOpenPanel *panel = [NSOpenPanel openPanel];
    panel.canChooseFiles = YES;
    panel.canChooseDirectories = NO;
    panel.allowsMultipleSelection = YES;
    NSMutableArray<UTType *> *types = [NSMutableArray array];
    for (NSString *ext in @[@"vrma", @"glb"]) {
        UTType *ut = [UTType typeWithFilenameExtension:ext];
        if (ut) [types addObject:ut];
    }
    if (types.count > 0) {
        panel.allowedContentTypes = types;
    }

    NSString *normTarget = (targetChar.length > 0) ? targetChar : @"cmmn";
    __weak typeof(self) weakSelf = self;
    [panel beginSheetModalForWindow:self.window completionHandler:^(NSModalResponse result) {
        if (result == NSModalResponseOK && panel.URLs.count > 0) {
            [weakSelf.delegate libraryDidRequestImportMotionFiles:panel.URLs kind:kind targetChar:normTarget];
        }
    }];
}

- (void)confirmWithMessage:(NSString *)title info:(NSString *)info confirmTitle:(NSString *)confirmTitle onConfirm:(void (^)(void))onConfirm {
    NSAlert *alert = [[NSAlert alloc] init];
    alert.alertStyle = NSAlertStyleWarning;
    alert.messageText = title;
    alert.informativeText = info;
    [alert addButtonWithTitle:confirmTitle];
    [alert addButtonWithTitle:NSLocalizedString(@"alert.cancel", nil)];
    [alert beginSheetModalForWindow:self.window completionHandler:^(NSModalResponse returnCode) {
        if (returnCode == NSAlertFirstButtonReturn && onConfirm) {
            onConfirm();
        }
    }];
}

- (void)syncStageAfterLibraryMutationForDeletedChar:(nullable NSString *)deletedChar deletedOutfit:(nullable NSString *)deletedOutfit {
    [[AssetCatalogManager sharedManager] reloadCatalog];
    StageStateStore *store = [StageStateStore sharedStore];
    BOOL needSwitch = NO;
    if (deletedChar.length > 0 && [store.charCode isEqualToString:deletedChar]) {
        if (deletedOutfit.length == 0 || [store.outfitId isEqualToString:deletedOutfit]) {
            needSwitch = YES;
        }
    }
    if (![[AssetCatalogManager sharedManager] containsCharacter:store.charCode outfit:store.outfitId]) {
        needSwitch = YES;
    }

    NSString *nextChar = nil;
    NSString *nextOutfit = nil;
    if (needSwitch) {
        NSDictionary *cat = [[AssetCatalogManager sharedManager] catalogDictionary];
        NSDictionary *firstChar = [cat[@"characters"] firstObject];
        nextChar = cat[@"default_char"] ?: firstChar[@"code"] ?: @"";
        nextOutfit = cat[@"default_outfit"] ?: firstChar[@"default_outfit_id"] ?: @"";
        store.charCode = nextChar;
        store.outfitId = nextOutfit;
    }
    [self reloadCatalogSelectingChar:nextChar outfit:nextOutfit];
    // 即使无需切换角色，也通知舞台刷新动作/待机池
    [self.delegate libraryDidUpdateLibraryAndMaybeSwitchToChar:(needSwitch ? nextChar : @"__RELOAD_ONLY__") outfit:nextOutfit];
}

- (BOOL)windowShouldClose:(NSWindow *)sender {
    NSDictionary *cat = [[AssetCatalogManager sharedManager] catalogDictionary];
    NSArray *chars = [cat[@"characters"] isKindOfClass:[NSArray class]] ? cat[@"characters"] : @[];
    if (chars.count == 0) {
        [NSApp terminate:nil];
        return YES;
    }
    [self.delegate libraryDidRequestStopPreviewMotion];
    [self.webView evaluateJavaScript:@"window.__libraryClearPreviewState && window.__libraryClearPreviewState();" completionHandler:nil];
    [self.window orderOut:nil];
    return NO;
}

- (void)windowDidResize:(NSNotification *)notification {
    [self layoutTrafficLights];
}

- (void)windowDidEndLiveResize:(NSNotification *)notification {
    [self layoutTrafficLights];
}

- (void)windowDidBecomeKey:(NSNotification *)notification {
    [self layoutTrafficLights];
}

- (void)windowDidResignKey:(NSNotification *)notification {
    [self layoutTrafficLights];
}

- (void)windowDidExitFullScreen:(NSNotification *)notification {
    [self layoutTrafficLights];
}

#pragma mark - WKScriptMessageHandler

- (void)userContentController:(WKUserContentController *)userContentController
      didReceiveScriptMessage:(WKScriptMessage *)message {
    if (![message.name isEqualToString:@"libraryBridge"]) return;
    if (![message.body isKindOfClass:[NSDictionary class]]) return;

    NSDictionary *body = (NSDictionary *)message.body;
    NSString *type = body[@"type"];
    if (![type isKindOfClass:[NSString class]]) return;

    if ([type isEqualToString:@"ready"]) {
        self.isWebReady = YES;
        [self syncSelectionToWeb];
    } else if ([type isEqualToString:@"beginWindowDrag"]) {
        NSEvent *ev = [NSApp currentEvent];
        if (ev) {
            [self.window performWindowDragWithEvent:ev];
        }
    } else if ([type isEqualToString:@"select"]) {
        NSString *charCode = body[@"charCode"];
        NSString *outfitId = body[@"outfitId"];
        if ([charCode isKindOfClass:[NSString class]] && [outfitId isKindOfClass:[NSString class]]) {
            [self.delegate libraryDidSelectCharacter:charCode outfit:outfitId];
        }
    } else if ([type isEqualToString:@"setDropContext"]) {
        NSString *tc = [body[@"targetChar"] isKindOfClass:[NSString class]] ? body[@"targetChar"] : @"cmmn";
        NSString *mk = [body[@"motionKind"] isKindOfClass:[NSString class]] ? body[@"motionKind"] : @"motion";
        self.dropMotionTargetChar = tc.length > 0 ? tc : @"cmmn";
        self.dropMotionKind = [mk isEqualToString:@"idle"] ? @"idle" : @"motion";
    } else if ([type isEqualToString:@"importDialog"]) {
        [self openImportPanel];
    } else if ([type isEqualToString:@"importMotionDialog"]) {
        NSString *kind = [body[@"kind"] isKindOfClass:[NSString class]] ? body[@"kind"] : @"motion";
        NSString *targetChar = [body[@"targetChar"] isKindOfClass:[NSString class]] ? body[@"targetChar"] : @"cmmn";
        [self openImportMotionPanelWithKind:kind targetChar:targetChar];
    } else if ([type isEqualToString:@"previewMotion"]) {
        [self.delegate libraryDidRequestPreviewMotion:body];
    } else if ([type isEqualToString:@"stopPreviewMotion"]) {
        [self.delegate libraryDidRequestStopPreviewMotion];
    } else if ([type isEqualToString:@"renameChar"]) {
        NSString *charCode = body[@"charCode"];
        NSString *name = body[@"name"];
        if ([charCode isKindOfClass:[NSString class]] && [name isKindOfClass:[NSString class]]) {
            if ([[UserLibraryManager sharedManager] renameCharacter:charCode toName:name]) {
                [[AssetCatalogManager sharedManager] reloadCatalog];
                [self reloadCatalogSelectingChar:charCode outfit:nil];
                [self.delegate libraryDidUpdateLibraryAndMaybeSwitchToChar:nil outfit:nil];
            }
        }
    } else if ([type isEqualToString:@"deleteChar"]) {
        NSString *charCode = body[@"charCode"];
        NSString *displayName = [body[@"displayName"] isKindOfClass:[NSString class]] ? body[@"displayName"] : charCode;
        if (![charCode isKindOfClass:[NSString class]]) return;

        __weak typeof(self) weakSelf = self;
        [self confirmWithMessage:NSLocalizedString(@"alert.deleteTitle", nil)
                            info:[NSString stringWithFormat:NSLocalizedString(@"alert.deleteMessage", nil), displayName]
                    confirmTitle:NSLocalizedString(@"alert.deleteConfirm", nil)
                       onConfirm:^{
            __strong typeof(weakSelf) strongSelf = weakSelf;
            if (!strongSelf) return;
            if ([[UserLibraryManager sharedManager] removeOrHideCharacter:charCode]) {
                [strongSelf syncStageAfterLibraryMutationForDeletedChar:charCode deletedOutfit:nil];
            }
        }];
    } else if ([type isEqualToString:@"deleteOutfit"]) {
        NSString *charCode = body[@"charCode"];
        NSString *outfitId = body[@"outfitId"];
        NSString *displayName = [body[@"displayName"] isKindOfClass:[NSString class]] ? body[@"displayName"] : outfitId;
        if (![charCode isKindOfClass:[NSString class]] || ![outfitId isKindOfClass:[NSString class]]) return;

        __weak typeof(self) weakSelf = self;
        [self confirmWithMessage:NSLocalizedString(@"alert.deleteOutfitTitle", nil)
                            info:[NSString stringWithFormat:NSLocalizedString(@"alert.deleteOutfitMessage", nil), displayName]
                    confirmTitle:NSLocalizedString(@"alert.deleteConfirm", nil)
                       onConfirm:^{
            __strong typeof(weakSelf) strongSelf = weakSelf;
            if (!strongSelf) return;
            if ([[UserLibraryManager sharedManager] removeOrHideOutfit:outfitId forCharacter:charCode]) {
                [strongSelf syncStageAfterLibraryMutationForDeletedChar:charCode deletedOutfit:outfitId];
            }
        }];
    } else if ([type isEqualToString:@"deleteMotions"]) {
        NSArray *bundles = body[@"bundles"];
        NSString *kind = [body[@"kind"] isKindOfClass:[NSString class]] ? body[@"kind"] : @"motion";
        NSString *displayLabel = [body[@"displayLabel"] isKindOfClass:[NSString class]] ? body[@"displayLabel"] : @"";
        if (![bundles isKindOfClass:[NSArray class]] || bundles.count == 0) return;

        NSString *info = bundles.count == 1
            ? [NSString stringWithFormat:NSLocalizedString(@"alert.deleteMotionSingleMessage", nil), displayLabel]
            : [NSString stringWithFormat:NSLocalizedString(@"alert.deleteMotionBatchMessage", nil), (unsigned long)bundles.count];

        __weak typeof(self) weakSelf = self;
        [self confirmWithMessage:NSLocalizedString(@"alert.deleteMotionTitle", nil)
                            info:info
                    confirmTitle:NSLocalizedString(@"alert.deleteConfirm", nil)
                       onConfirm:^{
            __strong typeof(weakSelf) strongSelf = weakSelf;
            if (!strongSelf) return;
            if ([[UserLibraryManager sharedManager] removeOrHideMotions:bundles kind:kind]) {
                [strongSelf syncStageAfterLibraryMutationForDeletedChar:nil deletedOutfit:nil];
            }
        }];
    } else if ([type isEqualToString:@"restoreHidden"]) {
        __weak typeof(self) weakSelf = self;
        [self confirmWithMessage:NSLocalizedString(@"alert.restoreTitle", nil)
                            info:NSLocalizedString(@"alert.restoreMessage", nil)
                    confirmTitle:NSLocalizedString(@"alert.restoreConfirm", nil)
                       onConfirm:^{
            __strong typeof(weakSelf) strongSelf = weakSelf;
            if (!strongSelf) return;
            if ([[UserLibraryManager sharedManager] restoreHiddenBuiltIns]) {
                [strongSelf syncStageAfterLibraryMutationForDeletedChar:nil deletedOutfit:nil];
            }
        }];
    }
}

@end
