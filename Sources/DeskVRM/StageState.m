#import "StageState.h"
#import "UserLibraryManager.h"

static NSString *const kKeyCharCode = @"stage.charCode";
static NSString *const kKeyOutfitId = @"stage.outfitId";
static NSString *const kKeyWindowX = @"stage.windowX";
static NSString *const kKeyWindowY = @"stage.windowY";
static NSString *const kKeyWindowW = @"stage.windowWidth";
static NSString *const kKeyWindowH = @"stage.windowHeight";
static NSString *const kKeyModelYaw = @"stage.modelYaw";
static NSString *const kKeyAlwaysOnTop = @"stage.alwaysOnTop";
static NSString *const kKeyClickThroughLocked = @"stage.clickThroughLocked";
static NSString *const kKeyMigratedLegacy = @"stage.migratedFromHoshiStage";

@implementation StageStateStore

+ (instancetype)sharedStore {
    static StageStateStore *inst = nil;
    static dispatch_once_t onceToken;
    dispatch_once(&onceToken, ^{
        inst = [[StageStateStore alloc] init];
    });
    return inst;
}

+ (NSString *)resolvedLanguageCode {
    NSString *pref = [[NSBundle mainBundle] preferredLocalizations].firstObject;
    if (!pref) {
        pref = [NSLocale preferredLanguages].firstObject ?: @"en";
    }
    NSString *lower = [pref lowercaseString];
    if ([lower hasPrefix:@"zh-hant"] || [lower hasPrefix:@"zh-tw"] || [lower hasPrefix:@"zh-hk"] || [lower hasPrefix:@"zh-mo"]) {
        return @"zh-Hant";
    }
    if ([lower hasPrefix:@"zh"]) {
        return @"zh-Hans";
    }
    if ([lower hasPrefix:@"ja"]) {
        return @"ja";
    }
    return @"en";
}

- (instancetype)init {
    self = [super init];
    if (self) {
        [self migrateLegacyDefaultsIfNeeded];
    }
    return self;
}

- (void)migrateLegacyDefaultsIfNeeded {
    NSUserDefaults *d = [self defaults];
    if ([d boolForKey:kKeyMigratedLegacy]) return;

    // 首次升级自旧版 HoshiStage 偏好域时自动迁移配置
    NSUserDefaults *legacy = [[NSUserDefaults alloc] initWithSuiteName:@"com.hoshistage.app"];
    if (legacy) {
        NSArray<NSString *> *keys = @[
            kKeyCharCode, kKeyOutfitId, kKeyWindowX, kKeyWindowY,
            kKeyWindowW, kKeyWindowH, kKeyModelYaw, kKeyAlwaysOnTop, kKeyClickThroughLocked
        ];
        for (NSString *key in keys) {
            if ([d objectForKey:key] == nil) {
                id val = [legacy objectForKey:key];
                if (val != nil) {
                    [d setObject:val forKey:key];
                }
            }
        }
    }
    [d setBool:YES forKey:kKeyMigratedLegacy];
}

- (NSUserDefaults *)defaults {
    return [NSUserDefaults standardUserDefaults];
}

- (NSString *)charCode {
    return [[self defaults] stringForKey:kKeyCharCode] ?: @"";
}

- (void)setCharCode:(NSString *)charCode {
    [[self defaults] setObject:charCode forKey:kKeyCharCode];
}

- (NSString *)outfitId {
    return [[self defaults] stringForKey:kKeyOutfitId] ?: @"";
}

- (void)setOutfitId:(NSString *)outfitId {
    [[self defaults] setObject:outfitId forKey:kKeyOutfitId];
}

- (double)modelYaw {
    if ([[self defaults] objectForKey:kKeyModelYaw] == nil) return 0.0;
    return [[self defaults] doubleForKey:kKeyModelYaw];
}

- (void)setModelYaw:(double)modelYaw {
    [[self defaults] setDouble:modelYaw forKey:kKeyModelYaw];
}

- (BOOL)alwaysOnTop {
    if ([[self defaults] objectForKey:kKeyAlwaysOnTop] == nil) return YES;
    return [[self defaults] boolForKey:kKeyAlwaysOnTop];
}

- (void)setAlwaysOnTop:(BOOL)alwaysOnTop {
    [[self defaults] setBool:alwaysOnTop forKey:kKeyAlwaysOnTop];
}

- (BOOL)clickThroughLocked {
    return [[self defaults] boolForKey:kKeyClickThroughLocked];
}

- (void)setClickThroughLocked:(BOOL)clickThroughLocked {
    [[self defaults] setBool:clickThroughLocked forKey:kKeyClickThroughLocked];
}

- (BOOL)hasSavedWindowFrame {
    NSUserDefaults *d = [self defaults];
    return [d objectForKey:kKeyWindowX] != nil &&
           [d objectForKey:kKeyWindowY] != nil &&
           [d objectForKey:kKeyWindowW] != nil &&
           [d objectForKey:kKeyWindowH] != nil;
}

- (NSRect)savedWindowFrame {
    NSUserDefaults *d = [self defaults];
    CGFloat x = [d doubleForKey:kKeyWindowX];
    CGFloat y = [d doubleForKey:kKeyWindowY];
    CGFloat w = MAX(220.0, MIN(760.0, [d doubleForKey:kKeyWindowW]));
    CGFloat h = MAX(300.0, MIN(1040.0, [d doubleForKey:kKeyWindowH]));
    return NSMakeRect(x, y, w, h);
}

- (void)setSavedWindowFrame:(NSRect)rect {
    NSUserDefaults *d = [self defaults];
    [d setDouble:rect.origin.x forKey:kKeyWindowX];
    [d setDouble:rect.origin.y forKey:kKeyWindowY];
    [d setDouble:rect.size.width forKey:kKeyWindowW];
    [d setDouble:rect.size.height forKey:kKeyWindowH];
}

@end

#pragma mark - AssetCatalogManager

@interface AssetCatalogManager ()
@property (nonatomic, strong, nullable) NSDictionary *builtInCatalog;
@property (nonatomic, strong, nullable) NSDictionary *cachedCatalog;
@property (nonatomic, strong, nullable) NSData *cachedCatalogData;
@end

@implementation AssetCatalogManager

+ (instancetype)sharedManager {
    static AssetCatalogManager *inst = nil;
    static dispatch_once_t onceToken;
    dispatch_once(&onceToken, ^{
        inst = [[AssetCatalogManager alloc] init];
    });
    return inst;
}

- (instancetype)init {
    self = [super init];
    if (self) {
        NSFileManager *fm = [NSFileManager defaultManager];
        NSURL *bundleRes = [[NSBundle mainBundle] resourceURL];
        if (bundleRes && [fm fileExistsAtPath:[bundleRes URLByAppendingPathComponent:@"web/stage.html"].path]) {
            _resourcesRootURL = bundleRes;
        } else {
            _resourcesRootURL = [NSURL fileURLWithPath:fm.currentDirectoryPath isDirectory:YES];
        }
        [self loadCatalog];
    }
    return self;
}

- (void)loadCatalog {
    NSURL *catalogURL = [self.resourcesRootURL URLByAppendingPathComponent:@"assets/stage_catalog.json"];
    NSData *rawData = [NSData dataWithContentsOfURL:catalogURL];
    if (rawData) {
        id parsed = [NSJSONSerialization JSONObjectWithData:rawData options:0 error:nil];
        if ([parsed isKindOfClass:[NSDictionary class]]) {
            self.builtInCatalog = (NSDictionary *)parsed;
        }
    }
    [self reloadCatalog];
}

- (void)reloadCatalog {
    NSDictionary *merged = [[UserLibraryManager sharedManager] mergedCatalogWithBuiltIn:self.builtInCatalog];
    self.cachedCatalog = merged;
    self.cachedCatalogData = [NSJSONSerialization dataWithJSONObject:merged options:0 error:nil];
}

- (BOOL)containsCharacter:(NSString *)charCode outfit:(NSString *)outfitId {
    NSArray *chars = self.cachedCatalog[@"characters"];
    if (![chars isKindOfClass:[NSArray class]]) return NO;
    for (NSDictionary *ch in chars) {
        if ([ch[@"code"] isEqualToString:charCode]) {
            if (outfitId.length == 0) return YES;
            for (NSDictionary *o in (ch[@"outfits"] ?: @[])) {
                if ([o[@"id"] isEqualToString:outfitId]) return YES;
            }
            return ([(NSArray *)ch[@"outfits"] count] > 0);
        }
    }
    return NO;
}

- (nullable NSData *)catalogJSONData {
    return self.cachedCatalogData;
}

- (nullable NSDictionary *)catalogDictionary {
    return self.cachedCatalog;
}

- (NSString *)characterDisplaySummaryForChar:(NSString *)charCode outfit:(NSString *)outfitId {
    if (charCode.length == 0) {
        return NSLocalizedString(@"app.name", nil);
    }
    NSDictionary *cat = [self catalogDictionary];
    NSArray *chars = cat[@"characters"];
    NSString *lang = [StageStateStore resolvedLanguageCode];
    NSString *charName = charCode;
    NSString *outfitName = nil;

    for (NSDictionary *ch in chars) {
        if ([ch[@"code"] isEqualToString:charCode]) {
            if ([lang isEqualToString:@"ja"]) {
                charName = ch[@"name_ja"] ?: ch[@"name_zh"] ?: charCode;
            } else if ([lang isEqualToString:@"en"]) {
                charName = ch[@"name_en"] ?: ch[@"name_zh"] ?: charCode;
            } else {
                charName = ch[@"name_zh"] ?: ch[@"name_ja"] ?: charCode;
            }
            NSArray *outfits = ch[@"outfits"];
            if ([outfits isKindOfClass:[NSArray class]]) {
                for (NSDictionary *o in outfits) {
                    if ([o[@"id"] isEqualToString:outfitId]) {
                        NSDictionary *names = o[@"names"];
                        if ([names isKindOfClass:[NSDictionary class]]) {
                            outfitName = names[lang] ?: names[@"zh-Hans"] ?: names[@"ja"] ?: names[@"en"];
                        }
                        break;
                    }
                }
            }
            break;
        }
    }
    return [NSString stringWithFormat:@"%@ · %@", charName, outfitName ?: outfitId];
}

@end
