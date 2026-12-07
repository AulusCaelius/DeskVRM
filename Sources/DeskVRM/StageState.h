#import <AppKit/AppKit.h>

NS_ASSUME_NONNULL_BEGIN

@interface StageStateStore : NSObject

+ (instancetype)sharedStore;
+ (NSString *)resolvedLanguageCode;

@property (nonatomic, copy) NSString *charCode;
@property (nonatomic, copy) NSString *outfitId;
@property (nonatomic, assign) double modelYaw;
@property (nonatomic, assign) BOOL alwaysOnTop;
@property (nonatomic, assign) BOOL clickThroughLocked;
@property (nonatomic, assign, readonly) BOOL hasSavedWindowFrame;
@property (nonatomic, assign) NSRect savedWindowFrame;

@end

@interface AssetCatalogManager : NSObject

+ (instancetype)sharedManager;

@property (nonatomic, strong, readonly) NSURL *resourcesRootURL;

- (nullable NSData *)catalogJSONData;
- (nullable NSDictionary *)catalogDictionary;
- (void)reloadCatalog;
- (NSString *)characterDisplaySummaryForChar:(NSString *)charCode outfit:(NSString *)outfitId;
- (BOOL)containsCharacter:(NSString *)charCode outfit:(NSString *)outfitId;

@end

NS_ASSUME_NONNULL_END
