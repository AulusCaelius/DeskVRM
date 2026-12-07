#import <Foundation/Foundation.h>

NS_ASSUME_NONNULL_BEGIN

@interface UserLibraryManager : NSObject

+ (instancetype)sharedManager;

@property (nonatomic, strong, readonly) NSURL *libraryRootURL;

- (nullable NSDictionary *)importFileAtURL:(NSURL *)fileURL error:(NSError *_Nullable *_Nullable)error;
- (nullable NSDictionary *)importMotionFileAtURL:(NSURL *)fileURL kind:(NSString *)kind targetChar:(nullable NSString *)targetChar error:(NSError *_Nullable *_Nullable)error;

- (BOOL)renameCharacter:(NSString *)charCode toName:(NSString *)newName;
- (BOOL)removeOrHideCharacter:(NSString *)charCode;
- (BOOL)removeOrHideOutfit:(NSString *)outfitId forCharacter:(NSString *)charCode;
- (BOOL)removeOrHideMotions:(NSArray<NSString *> *)bundles kind:(NSString *)kind;
- (BOOL)restoreHiddenBuiltIns;
- (NSUInteger)hiddenBuiltInCount;

- (BOOL)saveThumbnailDataURL:(NSString *)dataURL forChar:(NSString *)charCode;

- (NSArray<NSDictionary *> *)userCharacterEntries;
- (NSDictionary *)mergedCatalogWithBuiltIn:(nullable NSDictionary *)builtInCatalog;

@end

NS_ASSUME_NONNULL_END
