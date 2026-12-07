#import "AssetSchemeHandler.h"
#import "StageState.h"
#import "UserLibraryManager.h"

NSString *const kDeskVRMScheme = @"deskvrm";

@interface AssetSchemeHandler ()
@property (nonatomic, strong) dispatch_queue_t ioQueue;
@property (nonatomic, strong) NSLock *taskLock;
@property (nonatomic, strong) NSMutableSet<NSValue *> *activeTasks;
@end

@implementation AssetSchemeHandler

- (instancetype)init {
    self = [super init];
    if (self) {
        _ioQueue = dispatch_queue_create("com.deskvrm.app.asset-io", DISPATCH_QUEUE_CONCURRENT);
        _taskLock = [[NSLock alloc] init];
        _activeTasks = [NSMutableSet set];
    }
    return self;
}

- (void)webView:(WKWebView *)webView startURLSchemeTask:(id<WKURLSchemeTask>)urlSchemeTask {
    NSValue *key = [NSValue valueWithNonretainedObject:urlSchemeTask];
    [self.taskLock lock];
    [self.activeTasks addObject:key];
    [self.taskLock unlock];

    NSURL *url = urlSchemeTask.request.URL;
    if (!url) {
        [self finishTask:urlSchemeTask key:key url:[NSURL URLWithString:@"deskvrm://app/"] status:400 mime:@"text/plain" data:[@"Bad URL" dataUsingEncoding:NSUTF8StringEncoding]];
        return;
    }

    __weak typeof(self) weakSelf = self;
    dispatch_async(self.ioQueue, ^{
        [weakSelf handleRequestForURL:url task:urlSchemeTask key:key];
    });
}

- (void)webView:(WKWebView *)webView stopURLSchemeTask:(id<WKURLSchemeTask>)urlSchemeTask {
    NSValue *key = [NSValue valueWithNonretainedObject:urlSchemeTask];
    [self.taskLock lock];
    [self.activeTasks removeObject:key];
    [self.taskLock unlock];
}

- (BOOL)isTaskActive:(NSValue *)key {
    [self.taskLock lock];
    BOOL active = [self.activeTasks containsObject:key];
    [self.taskLock unlock];
    return active;
}

- (BOOL)consumeTask:(NSValue *)key {
    [self.taskLock lock];
    BOOL existed = [self.activeTasks containsObject:key];
    if (existed) {
        [self.activeTasks removeObject:key];
    }
    [self.taskLock unlock];
    return existed;
}

- (void)handleRequestForURL:(NSURL *)url task:(id<WKURLSchemeTask>)task key:(NSValue *)key {
    if (![self isTaskActive:key]) return;

    NSString *path = url.path ?: @"";
    if ([path hasPrefix:@"/"]) {
        path = [path substringFromIndex:1];
    }
    NSString *decoded = [path stringByRemovingPercentEncoding] ?: path;

    if ([decoded containsString:@".."]) {
        [self finishTask:task key:key url:url status:403 mime:@"text/plain" data:[@"Forbidden" dataUsingEncoding:NSUTF8StringEncoding]];
        return;
    }

    AssetCatalogManager *mgr = [AssetCatalogManager sharedManager];

    if ([decoded isEqualToString:@"api/locale.json"]) {
        NSString *lang = [StageStateStore resolvedLanguageCode];
        NSData *data = [NSJSONSerialization dataWithJSONObject:@{@"lang": lang} options:0 error:nil]
            ?: [@"{\"lang\":\"en\"}" dataUsingEncoding:NSUTF8StringEncoding];
        [self finishTask:task key:key url:url status:200 mime:@"application/json; charset=utf-8" data:data];
        return;
    }

    if ([decoded isEqualToString:@"api/catalog.json"]) {
        NSData *data = [mgr catalogJSONData];
        if (data) {
            [self finishTask:task key:key url:url status:200 mime:@"application/json; charset=utf-8" data:data];
        } else {
            [self finishTask:task key:key url:url status:500 mime:@"application/json" data:[@"{\"error\":\"catalog unavailable\"}" dataUsingEncoding:NSUTF8StringEncoding]];
        }
        return;
    }

    NSURL *fileURL = nil;
    if ([decoded hasPrefix:@"user/"]) {
        NSString *rel = [decoded substringFromIndex:[@"user/" length]];
        NSURL *libRoot = [[UserLibraryManager sharedManager].libraryRootURL URLByStandardizingPath];
        NSURL *candidate = [[libRoot URLByAppendingPathComponent:rel] URLByStandardizingPath];
        NSString *rootPath = libRoot.path ?: @"";
        NSString *candPath = candidate.path ?: @"";
        NSString *rootPrefix = [rootPath hasSuffix:@"/"] ? rootPath : [rootPath stringByAppendingString:@"/"];
        if (![candPath hasPrefix:rootPrefix]) {
            [self finishTask:task key:key url:url status:403 mime:@"text/plain" data:[@"Forbidden" dataUsingEncoding:NSUTF8StringEncoding]];
            return;
        }
        fileURL = candidate;
    } else if ([decoded hasPrefix:@"assets/"]) {
        fileURL = [mgr.resourcesRootURL URLByAppendingPathComponent:decoded];
    } else {
        NSURL *webRoot = [mgr.resourcesRootURL URLByAppendingPathComponent:@"web" isDirectory:YES];
        NSString *rel = decoded.length > 0 ? decoded : @"stage.html";
        fileURL = [webRoot URLByAppendingPathComponent:rel];
    }

    NSData *data = [NSData dataWithContentsOfURL:fileURL];
    if (!data) {
        NSString *msg = [NSString stringWithFormat:@"Not Found: %@", decoded];
        [self finishTask:task key:key url:url status:404 mime:@"text/plain; charset=utf-8" data:[msg dataUsingEncoding:NSUTF8StringEncoding]];
        return;
    }

    NSString *mime = [AssetSchemeHandler mimeTypeForExtension:fileURL.pathExtension];
    [self finishTask:task key:key url:url status:200 mime:mime data:data];
}

- (void)finishTask:(id<WKURLSchemeTask>)task
               key:(NSValue *)key
               url:(NSURL *)url
            status:(NSInteger)statusCode
              mime:(NSString *)mimeType
              data:(NSData *)data {
    __weak typeof(self) weakSelf = self;
    dispatch_async(dispatch_get_main_queue(), ^{
        __strong typeof(weakSelf) strongSelf = weakSelf;
        if (!strongSelf || ![strongSelf consumeTask:key]) return;

        NSDictionary *headers = @{
            @"Content-Type": mimeType,
            @"Content-Length": [NSString stringWithFormat:@"%lu", (unsigned long)data.length],
            @"Access-Control-Allow-Origin": @"*",
            @"Cache-Control": @"no-cache"
        };
        NSHTTPURLResponse *resp = [[NSHTTPURLResponse alloc] initWithURL:url
                                                              statusCode:statusCode
                                                             HTTPVersion:@"HTTP/1.1"
                                                            headerFields:headers];
        [task didReceiveResponse:resp];
        [task didReceiveData:data];
        [task didFinish];
    });
}

+ (NSString *)mimeTypeForExtension:(NSString *)ext {
    NSString *lower = [ext lowercaseString];
    if ([lower isEqualToString:@"html"] || [lower isEqualToString:@"htm"]) return @"text/html; charset=utf-8";
    if ([lower isEqualToString:@"js"] || [lower isEqualToString:@"mjs"]) return @"application/javascript; charset=utf-8";
    if ([lower isEqualToString:@"css"]) return @"text/css; charset=utf-8";
    if ([lower isEqualToString:@"json"]) return @"application/json; charset=utf-8";
    if ([lower isEqualToString:@"glb"] || [lower isEqualToString:@"vrm"]) return @"model/gltf-binary";
    if ([lower isEqualToString:@"gltf"]) return @"model/gltf+json";
    if ([lower isEqualToString:@"png"]) return @"image/png";
    if ([lower isEqualToString:@"svg"]) return @"image/svg+xml";
    if ([lower isEqualToString:@"webp"]) return @"image/webp";
    return @"application/octet-stream";
}

@end
