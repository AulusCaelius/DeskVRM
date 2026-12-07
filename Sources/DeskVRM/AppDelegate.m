#import "AppDelegate.h"
#import "StageState.h"
#import "StageWindowController.h"
#import "LibraryWindowController.h"
#import "UserLibraryManager.h"

@interface AppDelegate () <StageWindowDelegate, LibraryWindowDelegate>
@property (nonatomic, strong) NSStatusItem *statusItem;
@property (nonatomic, strong) StageWindowController *stageController;
@property (nonatomic, strong) LibraryWindowController *libraryController;
@end

@implementation AppDelegate

- (void)applicationDidFinishLaunching:(NSNotification *)notification {
    [AssetCatalogManager sharedManager];

    self.stageController = [[StageWindowController alloc] init];
    self.stageController.delegate = self;

    self.libraryController = [[LibraryWindowController alloc] init];
    self.libraryController.delegate = self;

    [self setupStatusItem];
    [self.stageController show];

    NSDictionary *cat = [[AssetCatalogManager sharedManager] catalogDictionary];
    NSArray *chars = [cat[@"characters"] isKindOfClass:[NSArray class]] ? cat[@"characters"] : @[];
    if (chars.count == 0) {
        [self.libraryController showAndFocus];
    }
}

- (BOOL)applicationShouldTerminateAfterLastWindowClosed:(NSApplication *)sender {
    return NO;
}

- (BOOL)applicationShouldHandleReopen:(NSApplication *)sender hasVisibleWindows:(BOOL)flag {
    [self.libraryController showAndFocus];
    return YES;
}

#pragma mark - Status Bar & Menus

- (void)setupStatusItem {
    self.statusItem = [[NSStatusBar systemStatusBar] statusItemWithLength:NSSquareStatusItemLength];
    NSStatusBarButton *btn = self.statusItem.button;
    if (btn) {
        NSString *appName = NSLocalizedString(@"app.name", nil);
        NSImage *img = [NSImage imageWithSystemSymbolName:@"cube.transparent" accessibilityDescription:appName];
        if (img) {
            img.template = YES;
            btn.image = img;
        } else {
            btn.title = @"◆";
        }
        btn.toolTip = NSLocalizedString(@"app.tooltip", nil);
    }
    [self rebuildStatusBarMenu];
}

- (void)rebuildStatusBarMenu {
    self.statusItem.menu = [self buildMenu];
}

- (NSMenu *)buildMenu {
    NSMenu *menu = [[NSMenu alloc] init];
    StageStateStore *store = [StageStateStore sharedStore];

    NSString *summary = [[AssetCatalogManager sharedManager] characterDisplaySummaryForChar:store.charCode outfit:store.outfitId];
    NSMenuItem *header = [[NSMenuItem alloc] initWithTitle:summary action:nil keyEquivalent:@""];
    header.enabled = NO;
    [menu addItem:header];
    [menu addItem:[NSMenuItem separatorItem]];

    NSMenuItem *wardrobeItem = [[NSMenuItem alloc] initWithTitle:NSLocalizedString(@"menu.wardrobe", nil)
                                                          action:@selector(actionOpenWardrobe)
                                                   keyEquivalent:@"w"];
    wardrobeItem.target = self;
    [menu addItem:wardrobeItem];

    NSMenuItem *interactItem = [[NSMenuItem alloc] initWithTitle:NSLocalizedString(@"menu.interact", nil)
                                                          action:@selector(actionInteract)
                                                   keyEquivalent:@""];
    interactItem.target = self;
    [menu addItem:interactItem];

    [menu addItem:[NSMenuItem separatorItem]];

    NSMenuItem *onTopItem = [[NSMenuItem alloc] initWithTitle:NSLocalizedString(@"menu.alwaysOnTop", nil)
                                                       action:@selector(actionToggleAlwaysOnTop)
                                                keyEquivalent:@""];
    onTopItem.target = self;
    onTopItem.state = store.alwaysOnTop ? NSControlStateValueOn : NSControlStateValueOff;
    [menu addItem:onTopItem];

    NSMenuItem *lockItem = [[NSMenuItem alloc] initWithTitle:NSLocalizedString(@"menu.clickThroughLock", nil)
                                                      action:@selector(actionToggleClickThroughLock)
                                               keyEquivalent:@""];
    lockItem.target = self;
    lockItem.state = store.clickThroughLocked ? NSControlStateValueOn : NSControlStateValueOff;
    [menu addItem:lockItem];

    NSMenuItem *resetItem = [[NSMenuItem alloc] initWithTitle:NSLocalizedString(@"menu.resetView", nil)
                                                       action:@selector(actionResetView)
                                                keyEquivalent:@""];
    resetItem.target = self;
    [menu addItem:resetItem];

    NSString *visTitle = self.stageController.isVisible
        ? NSLocalizedString(@"menu.hideStage", nil)
        : NSLocalizedString(@"menu.showStage", nil);
    NSMenuItem *visItem = [[NSMenuItem alloc] initWithTitle:visTitle
                                                     action:@selector(actionToggleVisibility)
                                              keyEquivalent:@""];
    visItem.target = self;
    [menu addItem:visItem];

    [menu addItem:[NSMenuItem separatorItem]];

    NSMenuItem *quitItem = [[NSMenuItem alloc] initWithTitle:NSLocalizedString(@"menu.quit", nil)
                                                      action:@selector(actionQuit)
                                               keyEquivalent:@"q"];
    quitItem.target = self;
    [menu addItem:quitItem];

    return menu;
}

#pragma mark - Actions

- (void)actionOpenWardrobe {
    [self.libraryController showAndFocus];
}

- (void)actionInteract {
    if (!self.stageController.isVisible) {
        [self.stageController show];
    }
    [self.stageController triggerInteract];
}

- (void)actionToggleAlwaysOnTop {
    StageStateStore *store = [StageStateStore sharedStore];
    store.alwaysOnTop = !store.alwaysOnTop;
    [self.stageController applyWindowLevelAndSpaces];
    [self rebuildStatusBarMenu];
}

- (void)actionToggleClickThroughLock {
    StageStateStore *store = [StageStateStore sharedStore];
    store.clickThroughLocked = !store.clickThroughLocked;
    [self.stageController updateMouseIgnoreState];
    [self rebuildStatusBarMenu];
}

- (void)actionResetView {
    [self.stageController resetViewAndSize];
}

- (void)actionToggleVisibility {
    [self.stageController toggleVisibility];
    [self rebuildStatusBarMenu];
}

- (void)actionQuit {
    [NSApp terminate:nil];
}

#pragma mark - StageWindowDelegate

- (void)stageDidRequestContextMenuAtPoint:(NSPoint)screenPoint {
    NSMenu *menu = [self buildMenu];
    [menu popUpMenuPositioningItem:nil atLocation:screenPoint inView:nil];
}

- (void)stageDidChangeReadyState {
    [self rebuildStatusBarMenu];
}

- (void)stageDidReceiveDroppedModelFiles:(NSArray<NSURL *> *)fileURLs {
    NSString *activeChar = [StageStateStore sharedStore].charCode;
    [self importModelURLs:fileURLs
               motionKind:@"motion"
         motionTargetChar:(activeChar.length > 0 ? activeChar : @"cmmn")];
}

- (void)importModelURLs:(NSArray<NSURL *> *)fileURLs motionKind:(NSString *)motionKind motionTargetChar:(NSString *)motionTargetChar {
    if (fileURLs.count == 0) return;
    NSMutableArray<NSURL *> *modelURLs = [NSMutableArray array];
    NSMutableArray<NSURL *> *motionURLs = [NSMutableArray array];
    for (NSURL *url in fileURLs) {
        if ([[[url pathExtension] lowercaseString] isEqualToString:@"vrma"]) {
            [motionURLs addObject:url];
        } else {
            [modelURLs addObject:url];
        }
    }

    if (motionURLs.count > 0 && modelURLs.count == 0) {
        [self libraryDidRequestImportMotionFiles:motionURLs kind:motionKind targetChar:motionTargetChar];
        return;
    }

    NSDictionary *lastImported = nil;
    NSError *lastErr = nil;
    for (NSURL *url in modelURLs) {
        NSError *err = nil;
        NSDictionary *res = [[UserLibraryManager sharedManager] importFileAtURL:url error:&err];
        if (res) {
            lastImported = res;
        } else if (err) {
            lastErr = err;
        }
    }
    if (motionURLs.count > 0) {
        NSString *attachedTarget = lastImported[@"charCode"] ?: motionTargetChar ?: @"cmmn";
        for (NSURL *url in motionURLs) {
            [[UserLibraryManager sharedManager] importMotionFileAtURL:url kind:motionKind targetChar:attachedTarget error:nil];
        }
    }
    if (!lastImported) {
        if (lastErr) {
            NSAlert *alert = [[NSAlert alloc] init];
            alert.alertStyle = NSAlertStyleWarning;
            alert.messageText = NSLocalizedString(@"alert.importFailedTitle", nil);
            alert.informativeText = lastErr.localizedDescription ?: @"Unsupported format";
            [alert runModal];
        }
        return;
    }

    [[AssetCatalogManager sharedManager] reloadCatalog];
    NSString *charCode = lastImported[@"charCode"];
    NSString *outfitId = lastImported[@"outfitId"];

    if (!self.stageController.isVisible) {
        [self.stageController show];
    }
    [self.stageController reloadCatalogAndSwitchToChar:charCode outfit:outfitId];
    [self.libraryController reloadCatalogSelectingChar:charCode outfit:outfitId];
    [self rebuildStatusBarMenu];
}

#pragma mark - LibraryWindowDelegate

- (void)libraryDidSelectCharacter:(NSString *)charCode outfit:(NSString *)outfitId {
    if (!self.stageController.isVisible) {
        [self.stageController show];
    }
    [self.stageController switchCharacter:charCode outfit:outfitId];
    [self rebuildStatusBarMenu];
}

- (void)libraryDidRequestImportFiles:(NSArray<NSURL *> *)fileURLs motionKind:(NSString *)motionKind targetChar:(NSString *)targetChar {
    [self importModelURLs:fileURLs motionKind:motionKind motionTargetChar:targetChar];
}

- (void)libraryDidRequestImportMotionFiles:(NSArray<NSURL *> *)fileURLs kind:(NSString *)kind targetChar:(NSString *)targetChar {
    if (fileURLs.count == 0) return;
    NSDictionary *lastMotion = nil;
    for (NSURL *url in fileURLs) {
        NSDictionary *res = [[UserLibraryManager sharedManager] importMotionFileAtURL:url kind:kind targetChar:targetChar error:nil];
        if (res) lastMotion = res;
    }
    if (!lastMotion) return;
    [[AssetCatalogManager sharedManager] reloadCatalog];
    [self.stageController reloadCatalogAndSwitchToChar:nil outfit:nil];
    [self.libraryController reloadCatalogSelectingChar:nil outfit:nil];
}

- (void)libraryDidRequestPreviewMotion:(NSDictionary *)motionPayload {
    if (!self.stageController.isVisible) {
        [self.stageController show];
    }
    [self.stageController previewMotionBundle:motionPayload[@"bundle"]
                                         kind:motionPayload[@"kind"]
                                      urlPath:motionPayload[@"urlPath"]
                                         mood:motionPayload[@"mood"]
                                   targetChar:motionPayload[@"targetChar"]];
}

- (void)libraryDidRequestStopPreviewMotion {
    [self.stageController stopPreviewMotion];
}

- (void)libraryDidUpdateLibraryAndMaybeSwitchToChar:(nullable NSString *)charCode outfit:(nullable NSString *)outfitId {
    if ([charCode isEqualToString:@"__RELOAD_ONLY__"]) {
        [self.stageController reloadCatalogAndSwitchToChar:nil outfit:nil];
    } else if (charCode != nil) {
        [self.stageController reloadCatalogAndSwitchToChar:charCode outfit:outfitId];
    }
    [self rebuildStatusBarMenu];
}

@end
