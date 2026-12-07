#import <AppKit/AppKit.h>
#import <WebKit/WebKit.h>

NS_ASSUME_NONNULL_BEGIN

@protocol LibraryWindowDelegate <NSObject>
- (void)libraryDidSelectCharacter:(NSString *)charCode outfit:(NSString *)outfitId;
- (void)libraryDidRequestImportFiles:(NSArray<NSURL *> *)fileURLs;
- (void)libraryDidRequestImportMotionFiles:(NSArray<NSURL *> *)fileURLs kind:(NSString *)kind;
- (void)libraryDidRequestPreviewMotion:(NSDictionary *)motionPayload;
- (void)libraryDidUpdateLibraryAndMaybeSwitchToChar:(nullable NSString *)charCode outfit:(nullable NSString *)outfitId;
@end

@interface LibraryWindowController : NSObject <NSWindowDelegate, WKScriptMessageHandler>

@property (nonatomic, weak, nullable) id<LibraryWindowDelegate> delegate;

- (void)showAndFocus;
- (void)syncSelectionToWeb;
- (void)reloadCatalogSelectingChar:(nullable NSString *)charCode outfit:(nullable NSString *)outfitId;

@end

NS_ASSUME_NONNULL_END
