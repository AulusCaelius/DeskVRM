#import "UserLibraryManager.h"

@interface UserLibraryManager ()
@property (nonatomic, strong, readwrite) NSURL *libraryRootURL;
@property (nonatomic, strong) NSURL *avatarsDirURL;
@property (nonatomic, strong) NSURL *motionsDirURL;
@property (nonatomic, strong) NSURL *indexFileURL;
@property (nonatomic, strong) NSURL *hiddenFileURL;
@property (nonatomic, strong) NSMutableArray<NSMutableDictionary *> *entries;
@property (nonatomic, strong) NSMutableArray<NSMutableDictionary *> *userMotions;
@property (nonatomic, strong) NSMutableSet<NSString *> *hiddenCharacters;
@property (nonatomic, strong) NSMutableSet<NSString *> *hiddenOutfits;
@property (nonatomic, strong) NSMutableSet<NSString *> *hiddenMotions;
@property (nonatomic, strong) NSMutableSet<NSString *> *hiddenIdleLoops;
@property (nonatomic, strong) dispatch_queue_t lockQueue;
@end

@implementation UserLibraryManager

+ (instancetype)sharedManager {
    static UserLibraryManager *inst = nil;
    static dispatch_once_t onceToken;
    dispatch_once(&onceToken, ^{
        inst = [[UserLibraryManager alloc] init];
    });
    return inst;
}

- (instancetype)init {
    self = [super init];
    if (self) {
        _lockQueue = dispatch_queue_create("com.deskvrm.app.user-library", DISPATCH_QUEUE_SERIAL);
        NSFileManager *fm = [NSFileManager defaultManager];
        NSURL *appSupport = [[fm URLsForDirectory:NSApplicationSupportDirectory inDomains:NSUserDomainMask] firstObject];
        _libraryRootURL = [[appSupport URLByAppendingPathComponent:@"DeskVRM/Library" isDirectory:YES] URLByStandardizingPath];
        _avatarsDirURL = [_libraryRootURL URLByAppendingPathComponent:@"avatars" isDirectory:YES];
        _motionsDirURL = [_libraryRootURL URLByAppendingPathComponent:@"motions" isDirectory:YES];
        _indexFileURL = [_libraryRootURL URLByAppendingPathComponent:@"index.json"];
        _hiddenFileURL = [_libraryRootURL URLByAppendingPathComponent:@"hidden.json"];
        _entries = [NSMutableArray array];
        _userMotions = [NSMutableArray array];
        _hiddenCharacters = [NSMutableSet set];
        _hiddenOutfits = [NSMutableSet set];
        _hiddenMotions = [NSMutableSet set];
        _hiddenIdleLoops = [NSMutableSet set];

        [fm createDirectoryAtURL:_avatarsDirURL withIntermediateDirectories:YES attributes:nil error:nil];
        [fm createDirectoryAtURL:_motionsDirURL withIntermediateDirectories:YES attributes:nil error:nil];
        [self loadIndexUnlocked];
        [self loadHiddenUnlocked];
    }
    return self;
}

- (void)loadIndexUnlocked {
    [self.entries removeAllObjects];
    [self.userMotions removeAllObjects];
    NSData *data = [NSData dataWithContentsOfURL:self.indexFileURL];
    if (!data) return;
    id obj = [NSJSONSerialization JSONObjectWithData:data options:0 error:nil];
    if (![obj isKindOfClass:[NSDictionary class]]) return;
    NSArray *arr = obj[@"characters"];
    if ([arr isKindOfClass:[NSArray class]]) {
        for (id item in arr) {
            if ([item isKindOfClass:[NSDictionary class]]) {
                [self.entries addObject:[self deepMutableDict:item]];
            }
        }
    }
    NSArray *mots = obj[@"motions"];
    if ([mots isKindOfClass:[NSArray class]]) {
        for (id item in mots) {
            if ([item isKindOfClass:[NSDictionary class]]) {
                [self.userMotions addObject:[self deepMutableDict:item]];
            }
        }
    }
}

- (void)loadHiddenUnlocked {
    [self.hiddenCharacters removeAllObjects];
    [self.hiddenOutfits removeAllObjects];
    [self.hiddenMotions removeAllObjects];
    [self.hiddenIdleLoops removeAllObjects];
    NSData *data = [NSData dataWithContentsOfURL:self.hiddenFileURL];
    if (!data) return;
    id obj = [NSJSONSerialization JSONObjectWithData:data options:0 error:nil];
    if (![obj isKindOfClass:[NSDictionary class]]) return;
    for (NSString *s in ([obj[@"characters"] isKindOfClass:[NSArray class]] ? obj[@"characters"] : @[])) {
        if ([s isKindOfClass:[NSString class]]) [self.hiddenCharacters addObject:s];
    }
    for (NSString *s in ([obj[@"outfits"] isKindOfClass:[NSArray class]] ? obj[@"outfits"] : @[])) {
        if ([s isKindOfClass:[NSString class]]) [self.hiddenOutfits addObject:s];
    }
    for (NSString *s in ([obj[@"motions"] isKindOfClass:[NSArray class]] ? obj[@"motions"] : @[])) {
        if ([s isKindOfClass:[NSString class]]) [self.hiddenMotions addObject:s];
    }
    for (NSString *s in ([obj[@"idle_loops"] isKindOfClass:[NSArray class]] ? obj[@"idle_loops"] : @[])) {
        if ([s isKindOfClass:[NSString class]]) [self.hiddenIdleLoops addObject:s];
    }
}

- (void)saveHiddenUnlocked {
    NSDictionary *root = @{
        @"characters": [[self.hiddenCharacters allObjects] sortedArrayUsingSelector:@selector(compare:)],
        @"outfits": [[self.hiddenOutfits allObjects] sortedArrayUsingSelector:@selector(compare:)],
        @"motions": [[self.hiddenMotions allObjects] sortedArrayUsingSelector:@selector(compare:)],
        @"idle_loops": [[self.hiddenIdleLoops allObjects] sortedArrayUsingSelector:@selector(compare:)],
    };
    NSData *data = [NSJSONSerialization dataWithJSONObject:root options:NSJSONWritingPrettyPrinted error:nil];
    if (data) {
        [data writeToURL:self.hiddenFileURL atomically:YES];
    }
}

- (NSMutableDictionary *)deepMutableDict:(NSDictionary *)src {
    return [NSJSONSerialization JSONObjectWithData:[NSJSONSerialization dataWithJSONObject:src options:0 error:nil]
                                           options:NSJSONReadingMutableContainers
                                             error:nil] ?: [src mutableCopy];
}

- (void)saveIndexUnlocked {
    NSDictionary *root = @{
        @"schemaVersion": @1,
        @"characters": self.entries,
        @"motions": self.userMotions
    };
    NSData *data = [NSJSONSerialization dataWithJSONObject:root options:NSJSONWritingPrettyPrinted error:nil];
    if (data) {
        [data writeToURL:self.indexFileURL atomically:YES];
    }
}

+ (NSString *)sanitizedFilename:(NSString *)rawName fallback:(NSString *)fallback {
    NSCharacterSet *bad = [NSCharacterSet characterSetWithCharactersInString:@"/\\:?%*|\"<>"];
    NSArray *parts = [[rawName ?: @"" componentsSeparatedByCharactersInSet:bad] filteredArrayUsingPredicate:[NSPredicate predicateWithFormat:@"length > 0"]];
    NSString *joined = [parts componentsJoinedByString:@"_"];
    if (joined.length == 0) return fallback;
    return joined;
}

- (nullable NSDictionary *)parseGlbHeaderJSONFromURL:(NSURL *)fileURL {
    NSFileHandle *fh = [NSFileHandle fileHandleForReadingFromURL:fileURL error:nil];
    if (!fh) return nil;
    NSData *header = [fh readDataOfLength:20];
    if (header.length < 20) {
        [fh closeFile];
        return nil;
    }
    const uint8_t *bytes = (const uint8_t *)header.bytes;
    uint32_t magic = OSReadLittleInt32(bytes, 0);
    uint32_t chunkLen = OSReadLittleInt32(bytes, 12);
    uint32_t chunkType = OSReadLittleInt32(bytes, 16);
    if (magic != 0x46546C67 || chunkType != 0x4E4F534A || chunkLen == 0 || chunkLen > 32 * 1024 * 1024) {
        [fh closeFile];
        return nil;
    }
    NSData *jsonData = [fh readDataOfLength:chunkLen];
    [fh closeFile];
    if (jsonData.length != chunkLen) return nil;
    id parsed = [NSJSONSerialization JSONObjectWithData:jsonData options:0 error:nil];
    return [parsed isKindOfClass:[NSDictionary class]] ? (NSDictionary *)parsed : nil;
}

- (NSDictionary *)extractVRMMetadataFromGLB:(NSURL *)fileURL defaultName:(NSString *)defaultName {
    NSDictionary *gltf = [self parseGlbHeaderJSONFromURL:fileURL];
    if (!gltf) {
        return @{ @"format": @"glb", @"title": defaultName, @"license": @{} };
    }
    NSArray *extUsed = [gltf[@"extensionsUsed"] isKindOfClass:[NSArray class]] ? gltf[@"extensionsUsed"] : @[];
    NSDictionary *exts = [gltf[@"extensions"] isKindOfClass:[NSDictionary class]] ? gltf[@"extensions"] : @{};

    // VRM 1.0 (VRMC_vrm)
    if ([extUsed containsObject:@"VRMC_vrm"] || [exts[@"VRMC_vrm"] isKindOfClass:[NSDictionary class]]) {
        NSDictionary *vrm1 = exts[@"VRMC_vrm"];
        NSDictionary *meta = [vrm1[@"meta"] isKindOfClass:[NSDictionary class]] ? vrm1[@"meta"] : @{};
        NSString *title = [meta[@"name"] isKindOfClass:[NSString class]] && [meta[@"name"] length] > 0 ? meta[@"name"] : defaultName;
        NSArray *authors = [meta[@"authors"] isKindOfClass:[NSArray class]] ? meta[@"authors"] : @[];
        NSString *licName = [meta[@"licenseUrl"] isKindOfClass:[NSString class]] ? meta[@"licenseUrl"] : @"VRM 1.0";
        NSString *licUrl = [meta[@"otherLicenseUrl"] isKindOfClass:[NSString class]] ? meta[@"otherLicenseUrl"] : (licName ?: @"");
        return @{
            @"format": @"vrm",
            @"title": title,
            @"license": @{
                @"authors": authors,
                @"licenseName": licName ?: @"",
                @"licenseUrl": licUrl ?: @""
            }
        };
    }

    // VRM 0.x (VRM)
    if ([extUsed containsObject:@"VRM"] || [exts[@"VRM"] isKindOfClass:[NSDictionary class]]) {
        NSDictionary *vrm0 = exts[@"VRM"];
        NSDictionary *meta = [vrm0[@"meta"] isKindOfClass:[NSDictionary class]] ? vrm0[@"meta"] : @{};
        NSString *title = [meta[@"title"] isKindOfClass:[NSString class]] && [meta[@"title"] length] > 0 ? meta[@"title"] : defaultName;
        NSString *author = [meta[@"author"] isKindOfClass:[NSString class]] ? meta[@"author"] : @"";
        NSArray *authors = author.length > 0 ? @[author] : @[];
        NSString *licName = [meta[@"licenseName"] isKindOfClass:[NSString class]] ? meta[@"licenseName"] : @"VRM 0.x";
        NSString *licUrl = [meta[@"otherLicenseUrl"] isKindOfClass:[NSString class]] ? meta[@"otherLicenseUrl"] : @"";
        return @{
            @"format": @"vrm",
            @"title": title,
            @"license": @{
                @"authors": authors,
                @"licenseName": licName ?: @"",
                @"licenseUrl": licUrl ?: @""
            }
        };
    }

    return @{ @"format": @"glb", @"title": defaultName, @"license": @{} };
}

- (nullable NSDictionary *)importFileAtURL:(NSURL *)fileURL error:(NSError **)error {
    if (!fileURL) return nil;
    NSString *ext = [[fileURL pathExtension] lowercaseString];
    if (![@[@"vrm", @"glb", @"vrmpack"] containsObject:ext]) {
        if (error) {
            *error = [NSError errorWithDomain:@"com.deskvrm.app" code:1001 userInfo:@{NSLocalizedDescriptionKey: @"Unsupported file type"}];
        }
        return nil;
    }

    __block NSDictionary *result = nil;
    __block NSError *blockErr = nil;

    dispatch_sync(self.lockQueue, ^{
        NSFileManager *fm = [NSFileManager defaultManager];
        BOOL accessed = [fileURL startAccessingSecurityScopedResource];

        NSString *uuid = [[[NSUUID UUID] UUIDString] lowercaseString];
        NSString *shortId = [uuid substringToIndex:8];
        NSString *charCode = [NSString stringWithFormat:@"usr_%@", shortId];
        NSURL *destDir = [self.avatarsDirURL URLByAppendingPathComponent:charCode isDirectory:YES];
        [fm createDirectoryAtURL:destDir withIntermediateDirectories:YES attributes:nil error:&blockErr];
        if (blockErr) {
            if (accessed) [fileURL stopAccessingSecurityScopedResource];
            return;
        }

        NSString *rawStem = [[fileURL lastPathComponent] stringByDeletingPathExtension] ?: @"Avatar";
        NSMutableDictionary *entry = nil;

        if ([ext isEqualToString:@"vrmpack"]) {
            NSTask *task = [[NSTask alloc] init];
            task.executableURL = [NSURL fileURLWithPath:@"/usr/bin/unzip"];
            task.arguments = @[@"-qq", @"-o", fileURL.path, @"-d", destDir.path];
            NSPipe *errPipe = [NSPipe pipe];
            task.standardError = errPipe;
            [task launchAndReturnError:&blockErr];
            if (!blockErr) {
                [task waitUntilExit];
            }
            if (blockErr || task.terminationStatus != 0) {
                [fm removeItemAtURL:destDir error:nil];
                if (!blockErr) {
                    blockErr = [NSError errorWithDomain:@"com.deskvrm.app" code:1002 userInfo:@{NSLocalizedDescriptionKey: @"Failed to extract .vrmpack archive"}];
                }
                if (accessed) [fileURL stopAccessingSecurityScopedResource];
                return;
            }

            // 防 Zip-Slip 校验：拒绝包含 .. 的异常或软链越界文件
            NSDirectoryEnumerator *en = [fm enumeratorAtURL:destDir includingPropertiesForKeys:@[NSURLIsSymbolicLinkKey] options:0 errorHandler:nil];
            for (NSURL *itemURL in en) {
                NSNumber *isSym = nil;
                [itemURL getResourceValue:&isSym forKey:NSURLIsSymbolicLinkKey error:nil];
                if (isSym.boolValue || ![itemURL.URLByResolvingSymlinksInPath.path hasPrefix:destDir.URLByResolvingSymlinksInPath.path]) {
                    [fm removeItemAtURL:destDir error:nil];
                    blockErr = [NSError errorWithDomain:@"com.deskvrm.app" code:1003 userInfo:@{NSLocalizedDescriptionKey: @"Unsafe archive path detected"}];
                    if (accessed) [fileURL stopAccessingSecurityScopedResource];
                    return;
                }
            }

            NSURL *manifestURL = [destDir URLByAppendingPathComponent:@"manifest.json"];
            NSData *mData = [NSData dataWithContentsOfURL:manifestURL];
            NSDictionary *manifest = mData ? [NSJSONSerialization JSONObjectWithData:mData options:0 error:nil] : nil;
            if (![manifest isKindOfClass:[NSDictionary class]]) {
                [fm removeItemAtURL:destDir error:nil];
                blockErr = [NSError errorWithDomain:@"com.deskvrm.app" code:1004 userInfo:@{NSLocalizedDescriptionKey: @"Invalid .vrmpack manifest.json"}];
                if (accessed) [fileURL stopAccessingSecurityScopedResource];
                return;
            }

            NSDictionary *names = [manifest[@"names"] isKindOfClass:[NSDictionary class]] ? manifest[@"names"] : @{};
            NSString *dispName = names[@"zh-Hans"] ?: names[@"en"] ?: names[@"ja"] ?: rawStem;
            NSArray *rawOutfits = [manifest[@"outfits"] isKindOfClass:[NSArray class]] ? manifest[@"outfits"] : @[];
            NSMutableArray *outfits = [NSMutableArray array];
            NSString *exprRel = [manifest[@"expressions"] isKindOfClass:[NSString class]] ? manifest[@"expressions"] : @"expressions.json";
            BOOL hasExpr = [fm fileExistsAtPath:[destDir URLByAppendingPathComponent:exprRel].path];

            for (NSDictionary *o in rawOutfits) {
                if (![o isKindOfClass:[NSDictionary class]]) continue;
                NSString *oid = [o[@"id"] isKindOfClass:[NSString class]] ? o[@"id"] : @"default";
                NSString *relFile = [o[@"file"] isKindOfClass:[NSString class]] ? o[@"file"] : nil;
                if (!relFile || [relFile containsString:@".."]) continue;
                if (![fm fileExistsAtPath:[destDir URLByAppendingPathComponent:relFile].path]) continue;

                NSString *oFmt = [o[@"format"] isKindOfClass:[NSString class]] ? o[@"format"] : @"";
                NSString *physRel = [o[@"physics"] isKindOfClass:[NSString class]] ? o[@"physics"] : nil;
                NSMutableDictionary *outfitDict = [@{
                    @"id": oid,
                    @"category": [o[@"category"] isKindOfClass:[NSString class]] ? o[@"category"] : @"casl",
                    @"ui_group": [o[@"category"] isKindOfClass:[NSString class]] ? o[@"category"] : @"casl",
                    @"names": [o[@"names"] isKindOfClass:[NSDictionary class]] ? o[@"names"] : @{ @"zh-Hans": oid, @"en": oid, @"ja": oid, @"zh-Hant": oid },
                    @"format": oFmt,
                    @"url_path": [NSString stringWithFormat:@"user/avatars/%@/%@", charCode, relFile]
                } mutableCopy];
                if (physRel && ![physRel containsString:@".."] && [fm fileExistsAtPath:[destDir URLByAppendingPathComponent:physRel].path]) {
                    outfitDict[@"physics_url"] = [NSString stringWithFormat:@"user/avatars/%@/%@", charCode, physRel];
                }
                if (hasExpr) {
                    outfitDict[@"expressions_url"] = [NSString stringWithFormat:@"user/avatars/%@/%@", charCode, exprRel];
                }
                [outfits addObject:outfitDict];
            }

            if (outfits.count == 0) {
                [fm removeItemAtURL:destDir error:nil];
                blockErr = [NSError errorWithDomain:@"com.deskvrm.app" code:1005 userInfo:@{NSLocalizedDescriptionKey: @"No valid outfits inside .vrmpack"}];
                if (accessed) [fileURL stopAccessingSecurityScopedResource];
                return;
            }

            BOOL hasThumb = [fm fileExistsAtPath:[destDir URLByAppendingPathComponent:@"preview.png"].path];
            entry = [@{
                @"code": charCode,
                @"role_group": @"custom",
                @"is_user_imported": @YES,
                @"format": @"pack",
                @"needs_thumbnail": @(!hasThumb),
                @"thumbnail_url": hasThumb ? [NSString stringWithFormat:@"user/avatars/%@/preview.png", charCode] : @"",
                @"name_zh": names[@"zh-Hans"] ?: dispName,
                @"name_ja": names[@"ja"] ?: dispName,
                @"name_en": names[@"en"] ?: dispName,
                @"license": [manifest[@"license"] isKindOfClass:[NSDictionary class]] ? manifest[@"license"] : @{},
                @"default_outfit_id": outfits[0][@"id"],
                @"outfits": outfits
            } mutableCopy];
        } else {
            NSString *safeBase = [UserLibraryManager sanitizedFilename:rawStem fallback:@"avatar"];
            NSString *fileName = [NSString stringWithFormat:@"%@.%@", safeBase, ext];
            NSURL *destFile = [destDir URLByAppendingPathComponent:fileName];
            [fm copyItemAtURL:fileURL toURL:destFile error:&blockErr];
            if (blockErr) {
                [fm removeItemAtURL:destDir error:nil];
                if (accessed) [fileURL stopAccessingSecurityScopedResource];
                return;
            }

            NSDictionary *metaInfo = [self extractVRMMetadataFromGLB:destFile defaultName:rawStem];
            NSString *fmt = metaInfo[@"format"] ?: ext;
            NSString *title = metaInfo[@"title"] ?: rawStem;
            NSDictionary *license = metaInfo[@"license"] ?: @{};

            entry = [@{
                @"code": charCode,
                @"role_group": @"custom",
                @"is_user_imported": @YES,
                @"format": fmt,
                @"needs_thumbnail": @YES,
                @"thumbnail_url": @"",
                @"name_zh": title,
                @"name_ja": title,
                @"name_en": title,
                @"license": license,
                @"default_outfit_id": @"default",
                @"outfits": @[
                    @{
                        @"id": @"default",
                        @"category": @"casl",
                        @"ui_group": @"casl",
                        @"format": fmt,
                        @"names": @{
                            @"zh-Hans": title,
                            @"zh-Hant": title,
                            @"ja": title,
                            @"en": title
                        },
                        @"url_path": [NSString stringWithFormat:@"user/avatars/%@/%@", charCode, fileName]
                    }
                ]
            } mutableCopy];
        }

        if (accessed) [fileURL stopAccessingSecurityScopedResource];

        [self.entries insertObject:entry atIndex:0];
        [self saveIndexUnlocked];
        result = @{
            @"charCode": entry[@"code"],
            @"outfitId": entry[@"default_outfit_id"],
            @"displayName": entry[@"name_zh"] ?: rawStem
        };
    });

    if (error && blockErr) *error = blockErr;
    return result;
}

- (BOOL)renameCharacter:(NSString *)charCode toName:(NSString *)newName {
    NSString *trimmed = [newName stringByTrimmingCharactersInSet:[NSCharacterSet whitespaceAndNewlineCharacterSet]];
    if (trimmed.length == 0 || charCode.length == 0) return NO;

    __block BOOL updated = NO;
    dispatch_sync(self.lockQueue, ^{
        for (NSMutableDictionary *entry in self.entries) {
            if ([entry[@"code"] isEqualToString:charCode]) {
                entry[@"name_zh"] = trimmed;
                entry[@"name_ja"] = trimmed;
                entry[@"name_en"] = trimmed;
                NSArray *outfits = entry[@"outfits"];
                if (outfits.count == 1 && [outfits[0] isKindOfClass:[NSMutableDictionary class]]) {
                    outfits[0][@"names"] = [@{
                        @"zh-Hans": trimmed,
                        @"zh-Hant": trimmed,
                        @"ja": trimmed,
                        @"en": trimmed
                    } mutableCopy];
                }
                [self saveIndexUnlocked];
                updated = YES;
                break;
            }
        }
    });
    return updated;
}

- (nullable NSDictionary *)importMotionFileAtURL:(NSURL *)fileURL kind:(NSString *)kind targetChar:(nullable NSString *)targetChar error:(NSError **)error {
    if (!fileURL) return nil;
    NSString *ext = [[fileURL pathExtension] lowercaseString];
    if (![@[@"vrma", @"glb"] containsObject:ext]) {
        if (error) {
            *error = [NSError errorWithDomain:@"com.deskvrm.app" code:1010 userInfo:@{NSLocalizedDescriptionKey: @"Unsupported motion file type"}];
        }
        return nil;
    }

    __block NSDictionary *result = nil;
    __block NSError *blockErr = nil;

    dispatch_sync(self.lockQueue, ^{
        NSFileManager *fm = [NSFileManager defaultManager];
        BOOL accessed = [fileURL startAccessingSecurityScopedResource];

        NSString *rawStem = [[fileURL lastPathComponent] stringByDeletingPathExtension] ?: @"Motion";
        NSString *safeBase = [UserLibraryManager sanitizedFilename:rawStem fallback:@"motion"];
        NSString *fileName = [NSString stringWithFormat:@"%@.%@", safeBase, ext];
        NSString *normKind = [kind isEqualToString:@"idle"] ? @"idle" : @"motion";
        NSString *normTarget = (targetChar.length > 0) ? targetChar : @"cmmn";

        NSMutableDictionary *existingEntry = nil;
        for (NSMutableDictionary *m in self.userMotions) {
            NSString *eTarget = ([m[@"target_char"] isKindOfClass:[NSString class]] && [m[@"target_char"] length] > 0) ? m[@"target_char"] : @"cmmn";
            NSString *eKind = ([m[@"kind"] isKindOfClass:[NSString class]] && [m[@"kind"] length] > 0) ? m[@"kind"] : @"motion";
            if (![eTarget isEqualToString:normTarget] || ![eKind isEqualToString:normKind]) continue;
            NSString *eShort = [m[@"short_name"] isKindOfClass:[NSString class]] ? m[@"short_name"] : @"";
            NSString *eLabel = [m[@"label_zh"] isKindOfClass:[NSString class]] ? m[@"label_zh"] : @"";
            if ([eShort caseInsensitiveCompare:rawStem] == NSOrderedSame ||
                [eLabel caseInsensitiveCompare:rawStem] == NSOrderedSame) {
                existingEntry = m;
                break;
            }
        }

        NSString *bundle = existingEntry[@"bundle"];
        if (![bundle isKindOfClass:[NSString class]] || bundle.length == 0) {
            NSString *uuid = [[[NSUUID UUID] UUIDString] lowercaseString];
            NSString *shortId = [uuid substringToIndex:8];
            bundle = [NSString stringWithFormat:@"usr_mot_%@", shortId];
        }

        NSURL *destDir = [self.motionsDirURL URLByAppendingPathComponent:bundle isDirectory:YES];
        if (existingEntry) {
            [fm removeItemAtURL:destDir error:nil];
        }
        [fm createDirectoryAtURL:destDir withIntermediateDirectories:YES attributes:nil error:&blockErr];
        if (blockErr) {
            if (accessed) [fileURL stopAccessingSecurityScopedResource];
            return;
        }

        NSURL *destFile = [destDir URLByAppendingPathComponent:fileName];
        [fm copyItemAtURL:fileURL toURL:destFile error:&blockErr];
        if (accessed) [fileURL stopAccessingSecurityScopedResource];

        if (blockErr) {
            [fm removeItemAtURL:destDir error:nil];
            return;
        }

        NSString *urlPath = [NSString stringWithFormat:@"user/motions/%@/%@", bundle, fileName];
        if (existingEntry) {
            existingEntry[@"short_name"] = rawStem;
            existingEntry[@"label_zh"] = rawStem;
            existingEntry[@"format"] = ext;
            existingEntry[@"url_path"] = urlPath;
            [self saveIndexUnlocked];
            result = [existingEntry copy];
        } else {
            NSMutableDictionary *entry = [@{
                @"bundle": bundle,
                @"category": @"user_motion",
                @"target_char": normTarget,
                @"short_name": rawStem,
                @"verb": @"custom",
                @"mood": @"friendly",
                @"label_zh": rawStem,
                @"duration": @0,
                @"kind": normKind,
                @"format": ext,
                @"is_user_imported": @YES,
                @"url_path": urlPath
            } mutableCopy];

            [self.userMotions insertObject:entry atIndex:0];
            [self saveIndexUnlocked];
            result = [entry copy];
        }
    });

    if (error && blockErr) *error = blockErr;
    return result;
}

- (BOOL)removeOrHideCharacter:(NSString *)charCode {
    if (charCode.length == 0) return NO;
    __block BOOL ok = NO;
    dispatch_sync(self.lockQueue, ^{
        NSUInteger idx = [self.entries indexOfObjectPassingTest:^BOOL(NSMutableDictionary *obj, NSUInteger i, BOOL *stop) {
            return [obj[@"code"] isEqualToString:charCode];
        }];
        if (idx != NSNotFound) {
            [self.entries removeObjectAtIndex:idx];
            NSURL *dirURL = [self.avatarsDirURL URLByAppendingPathComponent:charCode isDirectory:YES];
            [[NSFileManager defaultManager] removeItemAtURL:dirURL error:nil];

            NSMutableIndexSet *motionDropIdx = [NSMutableIndexSet indexSet];
            [self.userMotions enumerateObjectsUsingBlock:^(NSMutableDictionary *m, NSUInteger i, BOOL *stop) {
                if ([m[@"target_char"] isEqualToString:charCode]) {
                    [motionDropIdx addIndex:i];
                    NSString *b = m[@"bundle"];
                    if (b.length > 0) {
                        NSURL *mDir = [self.motionsDirURL URLByAppendingPathComponent:b isDirectory:YES];
                        [[NSFileManager defaultManager] removeItemAtURL:mDir error:nil];
                    }
                }
            }];
            if (motionDropIdx.count > 0) {
                [self.userMotions removeObjectsAtIndexes:motionDropIdx];
            }

            [self saveIndexUnlocked];
            ok = YES;
        } else {
            [self.hiddenCharacters addObject:charCode];
            [self saveHiddenUnlocked];
            ok = YES;
        }
    });
    return ok;
}

- (BOOL)removeOrHideOutfit:(NSString *)outfitId forCharacter:(NSString *)charCode {
    if (outfitId.length == 0 || charCode.length == 0) return NO;
    __block BOOL ok = NO;
    dispatch_sync(self.lockQueue, ^{
        NSUInteger idx = [self.entries indexOfObjectPassingTest:^BOOL(NSMutableDictionary *obj, NSUInteger i, BOOL *stop) {
            return [obj[@"code"] isEqualToString:charCode];
        }];
        if (idx != NSNotFound) {
            NSMutableDictionary *entry = self.entries[idx];
            NSMutableArray *outfits = [entry[@"outfits"] isKindOfClass:[NSMutableArray class]]
                ? entry[@"outfits"]
                : [entry[@"outfits"] mutableCopy];
            if (!outfits) return;
            NSUInteger oIdx = [outfits indexOfObjectPassingTest:^BOOL(NSDictionary *o, NSUInteger i, BOOL *stop) {
                return [o[@"id"] isEqualToString:outfitId];
            }];
            if (oIdx != NSNotFound) {
                [outfits removeObjectAtIndex:oIdx];
                if (outfits.count == 0) {
                    [self.entries removeObjectAtIndex:idx];
                    NSURL *dirURL = [self.avatarsDirURL URLByAppendingPathComponent:charCode isDirectory:YES];
                    [[NSFileManager defaultManager] removeItemAtURL:dirURL error:nil];
                } else {
                    entry[@"outfits"] = outfits;
                    if ([entry[@"default_outfit_id"] isEqualToString:outfitId]) {
                        entry[@"default_outfit_id"] = outfits[0][@"id"];
                    }
                }
                [self saveIndexUnlocked];
                ok = YES;
            }
        } else {
            NSString *key = [NSString stringWithFormat:@"%@::%@", charCode, outfitId];
            [self.hiddenOutfits addObject:key];
            [self saveHiddenUnlocked];
            ok = YES;
        }
    });
    return ok;
}

- (BOOL)removeOrHideMotions:(NSArray<NSString *> *)bundles kind:(NSString *)kind {
    if (bundles.count == 0) return NO;
    __block BOOL changed = NO;
    dispatch_sync(self.lockQueue, ^{
        BOOL indexDirty = NO;
        BOOL hiddenDirty = NO;
        BOOL isIdle = [kind isEqualToString:@"idle"];
        for (NSString *b in bundles) {
            if (![b isKindOfClass:[NSString class]] || b.length == 0) continue;
            NSUInteger idx = [self.userMotions indexOfObjectPassingTest:^BOOL(NSMutableDictionary *obj, NSUInteger i, BOOL *stop) {
                return [obj[@"bundle"] isEqualToString:b];
            }];
            if (idx != NSNotFound) {
                [self.userMotions removeObjectAtIndex:idx];
                NSURL *dirURL = [self.motionsDirURL URLByAppendingPathComponent:b isDirectory:YES];
                [[NSFileManager defaultManager] removeItemAtURL:dirURL error:nil];
                indexDirty = YES;
                changed = YES;
            } else {
                if (isIdle) {
                    [self.hiddenIdleLoops addObject:b];
                } else {
                    [self.hiddenMotions addObject:b];
                }
                hiddenDirty = YES;
                changed = YES;
            }
        }
        if (indexDirty) [self saveIndexUnlocked];
        if (hiddenDirty) [self saveHiddenUnlocked];
    });
    return changed;
}

- (BOOL)restoreHiddenBuiltIns {
    __block BOOL hadHidden = NO;
    dispatch_sync(self.lockQueue, ^{
        hadHidden = (self.hiddenCharacters.count + self.hiddenOutfits.count + self.hiddenMotions.count + self.hiddenIdleLoops.count) > 0;
        [self.hiddenCharacters removeAllObjects];
        [self.hiddenOutfits removeAllObjects];
        [self.hiddenMotions removeAllObjects];
        [self.hiddenIdleLoops removeAllObjects];
        [self saveHiddenUnlocked];
    });
    return hadHidden;
}

- (NSUInteger)hiddenBuiltInCount {
    __block NSUInteger cnt = 0;
    dispatch_sync(self.lockQueue, ^{
        cnt = self.hiddenCharacters.count + self.hiddenOutfits.count + self.hiddenMotions.count + self.hiddenIdleLoops.count;
    });
    return cnt;
}

- (BOOL)saveThumbnailDataURL:(NSString *)dataURL forChar:(NSString *)charCode {
    if (![dataURL hasPrefix:@"data:image/png;base64,"] || charCode.length == 0) return NO;
    NSString *b64 = [dataURL substringFromIndex:[@"data:image/png;base64," length]];
    NSData *pngData = [[NSData alloc] initWithBase64EncodedString:b64 options:NSDataBase64DecodingIgnoreUnknownCharacters];
    if (pngData.length < 32) return NO;

    __block BOOL ok = NO;
    dispatch_sync(self.lockQueue, ^{
        for (NSMutableDictionary *entry in self.entries) {
            if ([entry[@"code"] isEqualToString:charCode]) {
                NSURL *thumbURL = [[self.avatarsDirURL URLByAppendingPathComponent:charCode isDirectory:YES] URLByAppendingPathComponent:@"thumb.png"];
                if ([pngData writeToURL:thumbURL atomically:YES]) {
                    entry[@"thumbnail_url"] = [NSString stringWithFormat:@"user/avatars/%@/thumb.png", charCode];
                    entry[@"needs_thumbnail"] = @NO;
                    [self saveIndexUnlocked];
                    ok = YES;
                }
                break;
            }
        }
    });
    return ok;
}

- (NSArray<NSDictionary *> *)userCharacterEntries {
    __block NSArray *snapshot = @[];
    dispatch_sync(self.lockQueue, ^{
        snapshot = [NSJSONSerialization JSONObjectWithData:[NSJSONSerialization dataWithJSONObject:self.entries options:0 error:nil]
                                                   options:0
                                                     error:nil] ?: @[];
    });
    return snapshot;
}

- (NSDictionary *)mergedCatalogWithBuiltIn:(NSDictionary *)builtInCatalog {
    NSMutableDictionary *merged = builtInCatalog
        ? [self deepMutableDict:builtInCatalog]
        : [@{ @"schema_version": @2, @"characters": @[], @"motions": @[], @"idle_loops": @[] } mutableCopy];

    __block NSArray *userCharsSnap = @[];
    __block NSArray *userMotsSnap = @[];
    __block NSSet *hidChars = nil;
    __block NSSet *hidOutfits = nil;
    __block NSSet *hidMots = nil;
    __block NSSet *hidIdles = nil;
    __block NSUInteger hiddenCount = 0;

    dispatch_sync(self.lockQueue, ^{
        userCharsSnap = [NSJSONSerialization JSONObjectWithData:[NSJSONSerialization dataWithJSONObject:self.entries options:0 error:nil]
                                                       options:0
                                                         error:nil] ?: @[];
        userMotsSnap = [NSJSONSerialization JSONObjectWithData:[NSJSONSerialization dataWithJSONObject:self.userMotions options:0 error:nil]
                                                      options:0
                                                        error:nil] ?: @[];
        hidChars = [self.hiddenCharacters copy];
        hidOutfits = [self.hiddenOutfits copy];
        hidMots = [self.hiddenMotions copy];
        hidIdles = [self.hiddenIdleLoops copy];
        hiddenCount = hidChars.count + hidOutfits.count + hidMots.count + hidIdles.count;
    });

    NSMutableArray *allChars = [NSMutableArray array];
    [allChars addObjectsFromArray:userCharsSnap];

    NSArray *builtInChars = [merged[@"characters"] isKindOfClass:[NSArray class]] ? merged[@"characters"] : @[];
    for (NSDictionary *rawCh in builtInChars) {
        NSString *code = rawCh[@"code"];
        if (!code || [hidChars containsObject:code]) continue;
        NSMutableArray *keptOutfits = [NSMutableArray array];
        for (NSDictionary *o in (rawCh[@"outfits"] ?: @[])) {
            NSString *oid = o[@"id"];
            NSString *key = [NSString stringWithFormat:@"%@::%@", code, oid ?: @""];
            if (![hidOutfits containsObject:key]) {
                [keptOutfits addObject:o];
            }
        }
        if (keptOutfits.count == 0) continue;
        NSMutableDictionary *chCopy = [rawCh mutableCopy];
        chCopy[@"outfits"] = keptOutfits;
        if (![keptOutfits containsObject:chCopy[@"default_outfit_id"]]) {
            BOOL hasDef = NO;
            for (NSDictionary *o in keptOutfits) {
                if ([o[@"id"] isEqualToString:chCopy[@"default_outfit_id"]]) { hasDef = YES; break; }
            }
            if (!hasDef) chCopy[@"default_outfit_id"] = keptOutfits[0][@"id"];
        }
        [allChars addObject:chCopy];
    }
    merged[@"characters"] = allChars;

    // 过滤内置动作与待机循环，并合并用户导入动作
    NSMutableArray *allMotions = [NSMutableArray array];
    NSMutableArray *allIdles = [NSMutableArray array];
    for (NSDictionary *um in userMotsSnap) {
        if ([um[@"kind"] isEqualToString:@"idle"]) {
            [allIdles addObject:um];
        } else {
            [allMotions addObject:um];
        }
    }
    for (NSDictionary *m in ([merged[@"motions"] isKindOfClass:[NSArray class]] ? merged[@"motions"] : @[])) {
        NSString *b = m[@"bundle"];
        if (b && ![hidMots containsObject:b]) {
            [allMotions addObject:m];
        }
    }
    for (NSDictionary *il in ([merged[@"idle_loops"] isKindOfClass:[NSArray class]] ? merged[@"idle_loops"] : @[])) {
        NSString *b = il[@"bundle"];
        if (b && ![hidIdles containsObject:b]) {
            [allIdles addObject:il];
        }
    }
    merged[@"motions"] = allMotions;
    merged[@"idle_loops"] = allIdles;
    merged[@"hidden_builtin_count"] = @(hiddenCount);

    // 校验 default_char / default_outfit
    NSString *defChar = merged[@"default_char"];
    NSDictionary *defCharObj = nil;
    for (NSDictionary *ch in allChars) {
        if ([ch[@"code"] isEqualToString:defChar]) { defCharObj = ch; break; }
    }
    if (!defCharObj && allChars.count > 0) {
        defCharObj = allChars[0];
        merged[@"default_char"] = defCharObj[@"code"];
        merged[@"default_outfit"] = defCharObj[@"default_outfit_id"] ?: @"";
    } else if (!defCharObj) {
        merged[@"default_char"] = @"";
        merged[@"default_outfit"] = @"";
    } else {
        NSString *defOutfit = merged[@"default_outfit"];
        BOOL foundOutfit = NO;
        for (NSDictionary *o in (defCharObj[@"outfits"] ?: @[])) {
            if ([o[@"id"] isEqualToString:defOutfit]) { foundOutfit = YES; break; }
        }
        if (!foundOutfit) {
            merged[@"default_outfit"] = defCharObj[@"default_outfit_id"] ?: @"";
        }
    }

    return merged;
}

@end
