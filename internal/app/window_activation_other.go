//go:build !darwin || !cgo

package app

import "github.com/wailsapp/wails/v3/pkg/application"

func registerTerminalActivationClick(*application.WebviewWindow) {}
