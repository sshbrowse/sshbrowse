package app

import (
	"path/filepath"
	"sync"
	"testing"

	"github.com/wailsapp/wails/v3/pkg/application"
)

func TestFitWindowFrame(t *testing.T) {
	for _, test := range []struct {
		name              string
		frame, area, want application.Rect
	}{
		{"first launch on small display", application.Rect{}, application.Rect{X: 0, Y: 25, Width: 800, Height: 568}, application.Rect{X: 60, Y: 68, Width: 680, Height: 482}},
		{"saved compact frame", application.Rect{X: 610, Y: 348, Width: 692, Height: 512}, application.Rect{Width: 1920, Height: 1050}, application.Rect{X: 610, Y: 348, Width: 692, Height: 512}},
		{"disconnected display", application.Rect{X: -1600, Y: 80, Width: 1000, Height: 700}, application.Rect{X: 0, Y: 25, Width: 1440, Height: 875}, application.Rect{X: 0, Y: 80, Width: 1000, Height: 700}},
		{"smaller display", application.Rect{X: 500, Y: 400, Width: 1400, Height: 1000}, application.Rect{X: 0, Y: 25, Width: 900, Height: 650}, application.Rect{X: 0, Y: 25, Width: 900, Height: 650}},
		{"negative display origin", application.Rect{X: -1300, Y: -850, Width: 900, Height: 600}, application.Rect{X: -1440, Y: -900, Width: 1440, Height: 875}, application.Rect{X: -1300, Y: -850, Width: 900, Height: 600}},
	} {
		t.Run(test.name, func(t *testing.T) {
			if got := fitWindowFrame(test.frame, test.area); got != test.want {
				t.Fatalf("got %+v, want %+v", got, test.want)
			}
		})
	}
}

func TestFitWindowSizeIgnoresSavedPosition(t *testing.T) {
	saved := application.Rect{X: -1600, Y: 80, Width: 1000, Height: 700}
	area := application.Rect{X: 0, Y: 25, Width: 1440, Height: 875}

	if got, want := fitWindowSize(saved, area), (application.Rect{Width: 1000, Height: 700}); got != want {
		t.Fatalf("got %+v, want %+v", got, want)
	}
}

func TestWriteWindowFrameConcurrentWriters(t *testing.T) {
	directory := filepath.Join(t.TempDir(), "profile with spaces")
	path := filepath.Join(directory, "window.json")
	const writerCount = 32
	frame := func(index int) application.Rect {
		return application.Rect{X: index, Y: index * 2, Width: 800 + index, Height: 600 + index}
	}
	if err := writeWindowFrame(path, frame(-1)); err != nil {
		t.Fatal(err)
	}
	start := make(chan struct{})
	var writers sync.WaitGroup
	for index := range writerCount {
		writers.Go(func() {
			<-start
			if err := writeWindowFrame(path, frame(index)); err != nil {
				t.Error(err)
			}
		})
	}
	close(start)
	writers.Wait()
	got := readWindowFrame(path)
	if got.X < 0 || got.X >= writerCount || got != frame(got.X) {
		t.Fatalf("incomplete saved frame: %+v", got)
	}
	temporaryFiles, err := filepath.Glob(filepath.Join(directory, ".window.json.tmp-*"))
	if err != nil {
		t.Fatal(err)
	}
	if len(temporaryFiles) != 0 {
		t.Fatalf("temporary window files remain: %v", temporaryFiles)
	}
}
