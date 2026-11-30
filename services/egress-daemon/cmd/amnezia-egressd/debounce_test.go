package main

import (
	"testing"
	"time"
)

func waitForTick(t *testing.T, d *debouncer, burst int) {
	t.Helper()
	select {
	case <-d.C:
		d.Fired()
	case <-time.After(2 * time.Second):
		t.Fatalf("burst %d never fired", burst)
	}
}

func TestDebouncerFiresOnceForEverySeparateBurst(t *testing.T) {
	d := newDebouncer(10 * time.Millisecond)
	defer d.Stop()

	for burst := 1; burst <= 3; burst++ {
		d.Trigger()
		d.Trigger()
		d.Trigger()
		waitForTick(t, d, burst)

		if d.C != nil {
			t.Fatalf("burst %d left the debouncer armed", burst)
		}
	}
}
