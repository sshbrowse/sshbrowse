package app

/*
#cgo LDFLAGS: -framework AppKit -framework WebKit
void registerActivationClickMonitor(void *window);
*/
import "C"

import "github.com/wailsapp/wails/v3/pkg/application"

func registerTerminalActivationClick(window *application.WebviewWindow) {
	application.InvokeSync(func() {
		C.registerActivationClickMonitor(window.NativeWindow())
	})
}
