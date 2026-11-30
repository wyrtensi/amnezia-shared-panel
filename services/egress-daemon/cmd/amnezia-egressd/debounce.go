package main

import "time"

// debouncer coalesces bursts of events into one tick on C, delay after the
// last event. It is owned by a single goroutine: call Trigger for each event
// and Fired after receiving from C.
type debouncer struct {
	delay time.Duration
	timer *time.Timer
	C     <-chan time.Time
}

func newDebouncer(delay time.Duration) *debouncer {
	return &debouncer{delay: delay}
}

// Trigger starts or restarts the quiet period.
func (d *debouncer) Trigger() {
	if d.timer == nil {
		d.timer = time.NewTimer(d.delay)
	} else {
		if !d.timer.Stop() {
			select {
			case <-d.timer.C:
			default:
			}
		}
		d.timer.Reset(d.delay)
	}
	// Fired cleared C after the previous burst, so every Trigger must re-arm it.
	d.C = d.timer.C
}

// Fired disarms C until the next Trigger.
func (d *debouncer) Fired() {
	d.C = nil
}

// Stop releases the timer.
func (d *debouncer) Stop() {
	if d.timer != nil {
		d.timer.Stop()
	}
}
