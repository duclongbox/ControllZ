#include "platform.h"

#import <AppKit/AppKit.h>
#import <CoreGraphics/CoreGraphics.h>
#import <ServiceManagement/ServiceManagement.h>
#import <objc/runtime.h>

// Receives the tray and main-menu actions. AppKit targets are weak, so the
// tray owns this object for as long as the menus exist.
@interface RHMenuTarget : NSObject {
@public
    desktophost::ui::TrayActions actions;
}
- (void)openWindow:(id)sender;
- (void)stopSession:(id)sender;
- (void)quitApp:(id)sender;
@end

@implementation RHMenuTarget
- (void)openWindow:(id)sender {
    if (actions.open) actions.open();
}
- (void)stopSession:(id)sender {
    if (actions.stopSession) actions.stopSession();
}
- (void)quitApp:(id)sender {
    if (actions.quit) actions.quit();
}
@end

namespace desktophost::ui {
namespace {

NSString* toNSString(const std::string& text) {
    NSString* converted = [NSString stringWithUTF8String:text.c_str()];
    return converted != nil ? converted : @"";
}

/// An agent app (LSUIElement) has no menu bar, but key equivalents are still
/// looked up in the main menu — without one, Cmd-C, Cmd-W and Cmd-Q do nothing.
void installMainMenu(RHMenuTarget* target) {
    NSMenu* bar = [[NSMenu alloc] init];

    NSMenuItem* appItem = [[NSMenuItem alloc] init];
    NSMenu* appMenu = [[NSMenu alloc] init];
    NSMenuItem* quit = [appMenu addItemWithTitle:@"Quit Remote Host"
                                          action:@selector(quitApp:)
                                   keyEquivalent:@"q"];
    quit.target = target;
    appItem.submenu = appMenu;
    [bar addItem:appItem];

    NSMenuItem* editItem = [[NSMenuItem alloc] init];
    NSMenu* editMenu = [[NSMenu alloc] initWithTitle:@"Edit"];
    [editMenu addItemWithTitle:@"Copy" action:@selector(copy:) keyEquivalent:@"c"];
    [editMenu addItemWithTitle:@"Select All" action:@selector(selectAll:) keyEquivalent:@"a"];
    editItem.submenu = editMenu;
    [bar addItem:editItem];

    NSMenuItem* windowItem = [[NSMenuItem alloc] init];
    NSMenu* windowMenu = [[NSMenu alloc] initWithTitle:@"Window"];
    [windowMenu addItemWithTitle:@"Close" action:@selector(performClose:) keyEquivalent:@"w"];
    windowItem.submenu = windowMenu;
    [bar addItem:windowItem];

    NSApp.mainMenu = bar;
}

class MacTray final : public Tray {
public:
    explicit MacTray(TrayActions actions) {
        target_ = [[RHMenuTarget alloc] init];
        target_->actions = std::move(actions);

        item_ = [NSStatusBar.systemStatusBar statusItemWithLength:NSVariableStatusItemLength];
        NSImage* icon = [NSImage imageWithSystemSymbolName:@"display"
                                  accessibilityDescription:@"Remote Host"];
        if (icon != nil) {
            [icon setTemplate:YES];  // `template` is a C++ keyword
            item_.button.image = icon;
            item_.button.imagePosition = NSImageLeft;
        } else {
            item_.button.title = @"RH";
        }

        NSMenu* menu = [[NSMenu alloc] init];
        // Enabled state is set by update(), not inferred from the responder chain.
        menu.autoenablesItems = NO;
        status_ = [menu addItemWithTitle:@"Starting…" action:nil keyEquivalent:@""];
        status_.enabled = NO;
        [menu addItem:[NSMenuItem separatorItem]];
        NSMenuItem* open = [menu addItemWithTitle:@"Open Remote Host"
                                           action:@selector(openWindow:)
                                    keyEquivalent:@""];
        open.target = target_;
        stop_ = [menu addItemWithTitle:@"Stop session"
                                action:@selector(stopSession:)
                         keyEquivalent:@""];
        stop_.target = target_;
        stop_.enabled = NO;
        [menu addItem:[NSMenuItem separatorItem]];
        NSMenuItem* quit = [menu addItemWithTitle:@"Quit"
                                           action:@selector(quitApp:)
                                    keyEquivalent:@""];
        quit.target = target_;
        item_.menu = menu;

        installMainMenu(target_);
    }

    ~MacTray() override { [NSStatusBar.systemStatusBar removeStatusItem:item_]; }

    void update(const std::string& status, bool sessionActive) override {
        status_.title = toNSString(status);
        stop_.enabled = sessionActive;
        if (item_.button.image != nil) {
            item_.button.title = sessionActive ? @" Live" : @"";
        } else {
            item_.button.title = sessionActive ? @"RH · Live" : @"RH";
        }
    }

private:
    RHMenuTarget* target_ = nil;
    NSStatusItem* item_ = nil;
    NSMenuItem* status_ = nil;
    NSMenuItem* stop_ = nil;
};

}  // namespace

std::string osName() { return "mac"; }

std::string defaultDisplayName() {
    NSString* name = NSHost.currentHost.localizedName;
    return name.length > 0 ? std::string(name.UTF8String) : std::string("Mac");
}

bool acquireSingleInstance() {
    // LaunchServices already keeps a bundled app to one instance; this covers
    // the binary being run directly from a terminal a second time.
    NSString* bundleId = NSBundle.mainBundle.bundleIdentifier;
    if (bundleId == nil) return true;
    const pid_t self = NSProcessInfo.processInfo.processIdentifier;
    for (NSRunningApplication* other in
         [NSRunningApplication runningApplicationsWithBundleIdentifier:bundleId]) {
        if (other.processIdentifier != self) {
            [other activateWithOptions:NSApplicationActivateAllWindows];
            return false;
        }
    }
    return true;
}

void openInBrowser(const std::string& url) {
    NSURL* target = [NSURL URLWithString:toNSString(url)];
    if (target != nil) {
        [NSWorkspace.sharedWorkspace openURL:target];
    }
}

std::optional<bool> screenRecordingGranted() { return CGPreflightScreenCaptureAccess(); }

void requestScreenRecording() { CGRequestScreenCaptureAccess(); }

void openPrivacySettings(PrivacyPane pane) {
    NSString* anchor = pane == PrivacyPane::screenRecording ? @"Privacy_ScreenCapture"
                                                            : @"Privacy_Accessibility";
    NSURL* url = [NSURL
        URLWithString:[@"x-apple.systempreferences:com.apple.preference.security?"
                          stringByAppendingString:anchor]];
    [NSWorkspace.sharedWorkspace openURL:url];
}

// SMAppService registers the app bundle itself as a login item, so it only
// means something when running from a bundle.
bool startAtLoginSupported() { return NSBundle.mainBundle.bundleIdentifier != nil; }

bool startAtLoginEnabled() {
    return startAtLoginSupported() &&
           SMAppService.mainAppService.status == SMAppServiceStatusEnabled;
}

bool setStartAtLogin(bool on) {
    if (!startAtLoginSupported()) return false;
    NSError* error = nil;
    const BOOL ok = on ? [SMAppService.mainAppService registerAndReturnError:&error]
                       : [SMAppService.mainAppService unregisterAndReturnError:&error];
    if (!ok) {
        NSLog(@"start at login: %@", error.localizedDescription);
    }
    return ok;
}

void prepareWindow(void* handle) {
    NSWindow* window = (__bridge NSWindow*)handle;
    if (window == nil) return;

    window.releasedWhenClosed = NO;
    window.appearance = [NSAppearance appearanceNamed:NSAppearanceNameDarkAqua];
    // --color-bg-base, so there is no white flash before the page paints.
    window.backgroundColor = [NSColor colorWithSRGBRed:0x0b / 255.0
                                                 green:0x0c / 255.0
                                                  blue:0x0e / 255.0
                                                 alpha:1.0];
    [window center];

    // webview ends the app from windowWillClose:. Its delegate has no
    // windowShouldClose:, so adding one that answers NO turns every close —
    // the red button and Cmd-W alike — into "hide", and the app stays in the
    // menu bar.
    id delegate = window.delegate;
    if (delegate != nil) {
        IMP hide = imp_implementationWithBlock(^BOOL(id, NSWindow* sender) {
          [sender orderOut:nil];
          return NO;
        });
        class_addMethod([delegate class], @selector(windowShouldClose:), hide, "c@:@");
        // AppKit caches which optional methods a delegate implements when it
        // is assigned, so assign it again now that there is one more.
        window.delegate = nil;
        window.delegate = delegate;
    }
}

void showWindow(void* handle) {
    NSWindow* window = (__bridge NSWindow*)handle;
    [window makeKeyAndOrderFront:nil];
    [NSApp activateIgnoringOtherApps:YES];
}

void hideWindow(void* handle) {
    NSWindow* window = (__bridge NSWindow*)handle;
    [window orderOut:nil];
}

std::unique_ptr<Tray> makeTray(TrayActions actions) {
    return std::make_unique<MacTray>(std::move(actions));
}

}  // namespace desktophost::ui
