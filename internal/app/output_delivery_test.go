package app

import (
	"testing"
	"testing/synctest"
	"time"
)

func TestOutputDeliveryWaitsForMatchingAcknowledgement(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		events := make(chan SessionData, 1)
		delivery := newOutputDelivery(time.Second, func(event SessionData) { events <- event })
		done := make(chan bool, 1)
		for index, data := range []string{"first", "second"} {
			sequence := index + 1
			go func() { done <- delivery.deliver(7, data) }()
			if event := <-events; event != (SessionData{ID: 7, Sequence: sequence, Data: data}) {
				t.Fatalf("unexpected output event: %+v", event)
			}
			if err := delivery.acknowledge(sequence + 1); err == nil {
				t.Fatal("wrong sequence acknowledged")
			}
			synctest.Wait()
			if len(done) != 0 {
				t.Fatal("delivery returned before acknowledgement")
			}
			if err := delivery.acknowledge(sequence); err != nil {
				t.Fatal(err)
			}
			if !<-done {
				t.Fatal("acknowledged delivery stopped")
			}
		}
	})
}

func TestOutputDeliveryStopsWaiting(t *testing.T) {
	for _, reason := range []string{"stop", "timeout"} {
		t.Run(reason, func(t *testing.T) {
			synctest.Test(t, func(t *testing.T) {
				emitted := make(chan struct{})
				delivery := newOutputDelivery(time.Second, func(SessionData) { close(emitted) })
				done := make(chan bool, 1)
				go func() { done <- delivery.deliver(1, "data") }()
				<-emitted
				synctest.Wait()
				if len(done) != 0 {
					t.Fatal("delivery ended prematurely")
				}
				if reason == "stop" {
					delivery.Stop()
					delivery.Stop()
				} else {
					time.Sleep(time.Second)
				}
				synctest.Wait()
				if len(done) == 0 || <-done {
					t.Fatal("delivery did not unblock with failure")
				}
				if delivery.acknowledge(1) == nil || delivery.deliver(1, "late") {
					t.Fatal("stopped delivery accepted more output")
				}
			})
		})
	}
}
