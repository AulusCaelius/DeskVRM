#import <AppKit/AppKit.h>
#import <WebKit/WebKit.h>

NS_ASSUME_NONNULL_BEGIN

@protocol LibraryWindowDelegate <NSObject>
- (void)libraryDidSelectCharacter:(NSString *)charCode outfit:(NSString *)outfitId;
- (void)libraryDidRequestImportFiles:(NSArray<NSURL *> *)fileURLs motionKind:(NSString *)motionKind targetChar:(NSString *)targetChar;
- (void)libraryDidRequestImportMotionFiles:(NSArray<NSURL *> *)fileURLs kind:(NSString *)kind targetChar:(NSString *)targetChar;
- (void)libraryDidRequestPreviewMotion:(NSDictionary *)motionPayload;
- (void)libraryDidRequestStopPreviewMotion;
- (void)libraryDidUpdateLibraryAndMaybeSwitchToChar:(nullable NSString *)charCode outfit:(nullable NSString *)outfitId;
@end

@interface LibraryWindowController : NSObject <NSWindowDelegate, WKScriptMessageHandler>

@property (nonatomic, weak, nullable) id<LibraryWindowDelegate> delegate;

- (void)showAndFocus;
- (void)syncSelectionToWeb;
- (void)reloadCatalogSelectingChar:(nullable NSString *)charCode outfit:(nullable NSString *)outfitId;

@end

NS_ASSUME_NONNULL_END
