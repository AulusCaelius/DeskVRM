#import <AppKit/AppKit.h>
#import <WebKit/WebKit.h>

NS_ASSUME_NONNULL_BEGIN

@protocol StageWindowDelegate <NSObject>
- (void)stageDidRequestContextMenuAtPoint:(NSPoint)screenPoint;
- (void)stageDidChangeReadyState;
- (void)stageDidReceiveDroppedModelFiles:(NSArray<NSURL *> *)fileURLs;
@end

@interface StageWindowController : NSObject <WKScriptMessageHandler, WKNavigationDelegate>

@property (nonatomic, weak, nullable) id<StageWindowDelegate> delegate;
@property (nonatomic, assign, readonly) BOOL isVisible;

- (void)show;
- (void)hide;
- (void)toggleVisibility;
- (void)applyWindowLevelAndSpaces;
- (void)updateMouseIgnoreState;

- (void)switchCharacter:(NSString *)charCode outfit:(NSString *)outfitId;
- (void)reloadCatalogAndSwitchToChar:(nullable NSString *)charCode outfit:(nullable NSString *)outfitId;
- (void)previewMotionBundle:(NSString *)bundle kind:(NSString *)kind urlPath:(NSString *)urlPath mood:(NSString *)mood targetChar:(nullable NSString *)targetChar;
- (void)stopPreviewMotion;
- (void)triggerInteract;
- (void)resetViewAndSize;

@end

NS_ASSUME_NONNULL_END
