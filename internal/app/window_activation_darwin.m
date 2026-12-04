//go:build darwin && cgo

#import <AppKit/AppKit.h>
#import <WebKit/WebKit.h>

void registerActivationClickMonitor(void *nativeWindow) {
    NSWindow *window = (__bridge NSWindow *)nativeWindow;
    WKWebView *webView = nil;
    for (NSView *view in window.contentView.subviews) {
        if ([view isKindOfClass:[WKWebView class]]) {
            webView = (WKWebView *)view;
            break;
        }
    }
    if (webView == nil) {
        return;
    }

    // AppKit can consume the first click. Send the focus request to WebKit before
    // AppKit dispatches later keyboard events, without replaying the click.
    id monitor = [NSEvent addLocalMonitorForEventsMatchingMask:NSEventMaskLeftMouseDown
        handler:^NSEvent *(NSEvent *event) {
            if (event.window != window || window.isKeyWindow || (event.modifierFlags & (NSEventModifierFlagShift |
                NSEventModifierFlagControl | NSEventModifierFlagOption | NSEventModifierFlagCommand))) {
                return event;
            }

            NSRect bounds = webView.bounds;
            NSPoint point = [webView convertPoint:event.locationInWindow fromView:nil];
            if (!NSPointInRect(point, bounds)) {
                return event;
            }
            // Fractions of the view map to CSS pixels even when WebKit page zoom is active.
            double x = (point.x - NSMinX(bounds)) / NSWidth(bounds);
            double y = (point.y - NSMinY(bounds)) / NSHeight(bounds);
            if (!webView.isFlipped) {
                y = 1 - y;
            }
            NSString *script = [NSString stringWithFormat:
                @"window.dispatchEvent(new CustomEvent('sshbrowse:activation-click',{detail:{x:%f,y:%f}}))", x, y];
            [webView evaluateJavaScript:script completionHandler:^(id result, NSError *error) {
                if (error != nil) {
                    NSLog(@"SSHBrowse could not focus a terminal on window activation: %@", error.localizedDescription);
                }
            }];
            return event;
        }];

    NSNotificationCenter *notifications = NSNotificationCenter.defaultCenter;
    __block id closeObserver = nil;
    closeObserver = [notifications addObserverForName:NSWindowWillCloseNotification object:window queue:nil
        usingBlock:^(NSNotification *notification) {
            [NSEvent removeMonitor:monitor];
            [notifications removeObserver:closeObserver];
        }];
}
