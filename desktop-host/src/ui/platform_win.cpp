#include "platform.h"

#include <windows.h>

#include <commctrl.h>
#include <shellapi.h>

#include <string>

namespace desktophost::ui {
namespace {

constexpr wchar_t kRunKey[] = L"Software\\Microsoft\\Windows\\CurrentVersion\\Run";
constexpr wchar_t kRunValue[] = L"RemoteHost";
constexpr wchar_t kMutexName[] = L"Local\\RemoteHost.App.SingleInstance";
constexpr wchar_t kWindowTitle[] = L"Remote Host";
constexpr wchar_t kTrayClass[] = L"RemoteHostTray";
constexpr UINT kTrayMessage = WM_APP + 1;

enum MenuId : UINT { kMenuOpen = 1, kMenuStop, kMenuQuit };

std::wstring widen(const std::string& text) {
    if (text.empty()) return {};
    const int length =
        MultiByteToWideChar(CP_UTF8, 0, text.data(), static_cast<int>(text.size()), nullptr, 0);
    std::wstring wide(static_cast<size_t>(length), L'\0');
    MultiByteToWideChar(CP_UTF8, 0, text.data(), static_cast<int>(text.size()), wide.data(),
                        length);
    return wide;
}

std::string narrow(const std::wstring& text) {
    if (text.empty()) return {};
    const int length = WideCharToMultiByte(CP_UTF8, 0, text.data(), static_cast<int>(text.size()),
                                           nullptr, 0, nullptr, nullptr);
    std::string utf8(static_cast<size_t>(length), '\0');
    WideCharToMultiByte(CP_UTF8, 0, text.data(), static_cast<int>(text.size()), utf8.data(),
                        length, nullptr, nullptr);
    return utf8;
}

LRESULT CALLBACK hideOnClose(HWND hwnd, UINT message, WPARAM wp, LPARAM lp, UINT_PTR, DWORD_PTR) {
    // webview destroys the window (and ends the app) on WM_CLOSE. Hiding
    // instead keeps the host running in the notification area.
    if (message == WM_CLOSE) {
        ShowWindow(hwnd, SW_HIDE);
        return 0;
    }
    return DefSubclassProc(hwnd, message, wp, lp);
}

class WinTray final : public Tray {
public:
    explicit WinTray(TrayActions actions) : actions_(std::move(actions)) {
        WNDCLASSEXW cls{};
        cls.cbSize = sizeof cls;
        cls.lpfnWndProc = &WinTray::wndProc;
        cls.hInstance = GetModuleHandleW(nullptr);
        cls.lpszClassName = kTrayClass;
        RegisterClassExW(&cls);

        // Message-only: it exists to receive the icon's callbacks.
        hwnd_ = CreateWindowExW(0, kTrayClass, L"", 0, 0, 0, 0, 0, HWND_MESSAGE, nullptr,
                                cls.hInstance, this);
        taskbarCreated_ = RegisterWindowMessageW(L"TaskbarCreated");
        addIcon();
    }

    ~WinTray() override {
        NOTIFYICONDATAW data = iconData();
        Shell_NotifyIconW(NIM_DELETE, &data);
        if (hwnd_ != nullptr) DestroyWindow(hwnd_);
    }

    void update(const std::string& status, bool sessionActive) override {
        status_ = widen(status);
        sessionActive_ = sessionActive;
        NOTIFYICONDATAW data = iconData();
        Shell_NotifyIconW(NIM_MODIFY, &data);
    }

private:
    NOTIFYICONDATAW iconData() const {
        NOTIFYICONDATAW data{};
        data.cbSize = sizeof data;
        data.hWnd = hwnd_;
        data.uID = 1;
        data.uFlags = NIF_MESSAGE | NIF_ICON | NIF_TIP;
        data.uCallbackMessage = kTrayMessage;
        // A live session swaps the icon as well as the tooltip.
        data.hIcon = LoadIconW(nullptr, sessionActive_ ? IDI_WARNING : IDI_APPLICATION);
        const std::wstring tip = status_.empty() ? L"Remote Host" : L"Remote Host — " + status_;
        wcsncpy_s(data.szTip, tip.c_str(), _TRUNCATE);
        return data;
    }

    void addIcon() {
        NOTIFYICONDATAW data = iconData();
        Shell_NotifyIconW(NIM_ADD, &data);
    }

    void showMenu() {
        HMENU menu = CreatePopupMenu();
        const std::wstring status = status_.empty() ? L"Starting…" : status_;
        AppendMenuW(menu, MF_STRING | MF_GRAYED, 0, status.c_str());
        AppendMenuW(menu, MF_SEPARATOR, 0, nullptr);
        AppendMenuW(menu, MF_STRING, kMenuOpen, L"Open Remote Host");
        AppendMenuW(menu, MF_STRING | (sessionActive_ ? 0u : MF_GRAYED), kMenuStop,
                    L"Stop session");
        AppendMenuW(menu, MF_SEPARATOR, 0, nullptr);
        AppendMenuW(menu, MF_STRING, kMenuQuit, L"Quit");

        POINT cursor{};
        GetCursorPos(&cursor);
        // Required, or the menu does not dismiss when the user clicks away.
        SetForegroundWindow(hwnd_);
        const UINT chosen = static_cast<UINT>(TrackPopupMenu(
            menu, TPM_RETURNCMD | TPM_NONOTIFY | TPM_RIGHTBUTTON, cursor.x, cursor.y, 0, hwnd_,
            nullptr));
        DestroyMenu(menu);

        if (chosen == kMenuOpen && actions_.open) actions_.open();
        if (chosen == kMenuStop && actions_.stopSession) actions_.stopSession();
        if (chosen == kMenuQuit && actions_.quit) actions_.quit();
    }

    static LRESULT CALLBACK wndProc(HWND hwnd, UINT message, WPARAM wp, LPARAM lp) {
        if (message == WM_NCCREATE) {
            auto* create = reinterpret_cast<CREATESTRUCTW*>(lp);
            SetWindowLongPtrW(hwnd, GWLP_USERDATA,
                              reinterpret_cast<LONG_PTR>(create->lpCreateParams));
            return DefWindowProcW(hwnd, message, wp, lp);
        }
        auto* self = reinterpret_cast<WinTray*>(GetWindowLongPtrW(hwnd, GWLP_USERDATA));
        if (self != nullptr) {
            if (message == kTrayMessage) {
                const UINT event = LOWORD(lp);
                if (event == WM_LBUTTONUP || event == WM_LBUTTONDBLCLK) {
                    if (self->actions_.open) self->actions_.open();
                } else if (event == WM_RBUTTONUP || event == WM_CONTEXTMENU) {
                    self->showMenu();
                }
                return 0;
            }
            // Explorer restarted: every icon is gone and has to be re-added.
            if (message == self->taskbarCreated_ && self->taskbarCreated_ != 0) {
                self->addIcon();
                return 0;
            }
        }
        return DefWindowProcW(hwnd, message, wp, lp);
    }

    TrayActions actions_;
    HWND hwnd_ = nullptr;
    UINT taskbarCreated_ = 0;
    std::wstring status_;
    bool sessionActive_ = false;
};

}  // namespace

std::string osName() { return "windows"; }

std::string defaultDisplayName() {
    wchar_t name[MAX_COMPUTERNAME_LENGTH + 1];
    DWORD size = MAX_COMPUTERNAME_LENGTH + 1;
    if (GetComputerNameW(name, &size) && size > 0) {
        return narrow(std::wstring(name, size));
    }
    return "Windows PC";
}

bool acquireSingleInstance() {
    // Deliberately never released: it has to outlive every window.
    CreateMutexW(nullptr, TRUE, kMutexName);
    if (GetLastError() != ERROR_ALREADY_EXISTS) return true;
    if (HWND existing = FindWindowW(nullptr, kWindowTitle)) {
        ShowWindow(existing, SW_SHOW);
        SetForegroundWindow(existing);
    }
    return false;
}

void openInBrowser(const std::string& url) {
    ShellExecuteW(nullptr, L"open", widen(url).c_str(), nullptr, nullptr, SW_SHOWNORMAL);
}

// Windows Graphics Capture and SendInput need no per-app grant.
std::optional<bool> screenRecordingGranted() { return std::nullopt; }
void requestScreenRecording() {}
void openPrivacySettings(PrivacyPane) {}

bool startAtLoginSupported() { return true; }

bool startAtLoginEnabled() {
    DWORD size = 0;
    return RegGetValueW(HKEY_CURRENT_USER, kRunKey, kRunValue, RRF_RT_REG_SZ, nullptr, nullptr,
                        &size) == ERROR_SUCCESS;
}

bool setStartAtLogin(bool on) {
    HKEY key = nullptr;
    if (RegOpenKeyExW(HKEY_CURRENT_USER, kRunKey, 0, KEY_SET_VALUE, &key) != ERROR_SUCCESS) {
        return false;
    }
    LSTATUS result = ERROR_SUCCESS;
    if (on) {
        wchar_t path[MAX_PATH];
        const DWORD length = GetModuleFileNameW(nullptr, path, MAX_PATH);
        if (length == 0 || length == MAX_PATH) {
            RegCloseKey(key);
            return false;
        }
        // --hidden: at login the host belongs in the notification area, not
        // in front of whatever the user is starting their day with.
        const std::wstring command = L"\"" + std::wstring(path, length) + L"\" --hidden";
        result = RegSetValueExW(key, kRunValue, 0, REG_SZ,
                                reinterpret_cast<const BYTE*>(command.c_str()),
                                static_cast<DWORD>((command.size() + 1) * sizeof(wchar_t)));
    } else {
        result = RegDeleteValueW(key, kRunValue);
        if (result == ERROR_FILE_NOT_FOUND) result = ERROR_SUCCESS;
    }
    RegCloseKey(key);
    return result == ERROR_SUCCESS;
}

void prepareWindow(void* handle) {
    HWND hwnd = static_cast<HWND>(handle);
    if (hwnd == nullptr) return;
    SetWindowSubclass(hwnd, hideOnClose, 1, 0);
}

void showWindow(void* handle) {
    HWND hwnd = static_cast<HWND>(handle);
    ShowWindow(hwnd, IsIconic(hwnd) ? SW_RESTORE : SW_SHOW);
    SetForegroundWindow(hwnd);
}

void hideWindow(void* handle) { ShowWindow(static_cast<HWND>(handle), SW_HIDE); }

std::unique_ptr<Tray> makeTray(TrayActions actions) {
    return std::make_unique<WinTray>(std::move(actions));
}

}  // namespace desktophost::ui
