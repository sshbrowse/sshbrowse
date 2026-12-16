package app

import (
	"errors"
	"testing"
	"testing/synctest"
)

func TestUpdateCoordinatorSerializesStagingAndRestart(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		coordinator := &updateCoordinator{}
		var confirmed func(bool)
		confirm := func(decide func(bool)) { confirmed = decide }
		var calls int
		launch := func() error {
			calls++
			return nil
		}
		assertBusy := func() {
			t.Helper()
			if started, err := coordinator.runUpdate(func() error {
				t.Error("overlapping update started")
				return nil
			}); started || err != nil {
				t.Fatalf("overlapping runUpdate = (%v, %v)", started, err)
			}
			if coordinator.restart(func(func(bool)) { t.Error("unexpected confirmation") }, launch, nil) {
				t.Fatal("overlapping restart accepted")
			}
		}

		started, err := coordinator.runUpdate(func() error {
			assertBusy()
			return nil
		})
		if !started || err != nil {
			t.Fatalf("initial update = (%v, %v)", started, err)
		}
		if !coordinator.restart(confirm, launch, nil) || confirmed == nil {
			t.Fatal("restart did not request confirmation")
		}
		assertBusy()
		confirmed(true)
		confirmed(true)
		synctest.Wait()
		if calls != 1 || !coordinator.restartPending {
			t.Fatalf("after confirmation: launches=%d, pending=%t", calls, coordinator.restartPending)
		}
		assertBusy()
	})
}

func TestUpdateCoordinatorCancellationAndFailureAllowRetry(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		coordinator := &updateCoordinator{}
		if !coordinator.restart(func(decide func(bool)) { decide(false) }, func() error {
			t.Error("cancelled restart launched a helper")
			return nil
		}, nil) {
			t.Fatal("restart attempt was rejected")
		}
		if started, err := coordinator.runUpdate(func() error { return nil }); !started || err != nil {
			t.Fatalf("update after cancellation = (%v, %v)", started, err)
		}

		guard := &QuitGuard{sessions: &Sessions{}}
		failure := errors.New("helper spawn failed")
		var reported error
		if !coordinator.restart(guard.confirmForRestart, func() error { return failure }, func(err error) { reported = err }) {
			t.Fatal("restart after cancellation was rejected")
		}
		synctest.Wait()
		if reported != failure || guard.confirmed.Load() {
			t.Fatalf("failed restart: reported=%v, quit=%t", reported, guard.confirmed.Load())
		}
		if !coordinator.restart(guard.confirmForRestart, func() error { return nil }, nil) {
			t.Fatal("retry after helper failure was rejected")
		}
		synctest.Wait()
		if !coordinator.restartPending {
			t.Fatal("successful retry did not leave a pending restart")
		}
	})
}

func TestQuitGuardAuthorizesOnlyAfterUpdaterHelperStarts(t *testing.T) {
	guard := &QuitGuard{sessions: &Sessions{}}
	confirmed := false
	guard.confirmForRestart(func(decision bool) { confirmed = decision })
	if !confirmed || guard.confirmed.Load() {
		t.Fatal("confirmation should approve restart without authorizing quit early")
	}
	guard.authorizeRestartQuit()
	if !guard.confirmed.Load() {
		t.Fatal("helper startup did not authorize restart quit")
	}
}
