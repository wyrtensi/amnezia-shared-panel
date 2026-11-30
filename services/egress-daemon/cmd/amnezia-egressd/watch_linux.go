//go:build linux

package main

import (
	"context"
	"log"
	"time"

	"github.com/vishvananda/netlink"
)

func watchHostNetworkChanges(ctx context.Context, onChange func()) {
	periodic := time.NewTicker(5 * time.Minute)
	defer periodic.Stop()

	for ctx.Err() == nil {
		watchOnce(ctx, periodic.C, onChange)
		if ctx.Err() != nil {
			return
		}
		log.Printf("netlink watcher stream closed; reconnecting in 2s")
		select {
		case <-ctx.Done():
			return
		case <-time.After(2 * time.Second):
		}
	}
}

func watchOnce(ctx context.Context, periodicC <-chan time.Time, onChange func()) {
	addrCh := make(chan netlink.AddrUpdate, 32)
	linkCh := make(chan netlink.LinkUpdate, 32)
	routeCh := make(chan netlink.RouteUpdate, 32)
	doneCh := make(chan struct{})
	defer close(doneCh)

	if err := netlink.AddrSubscribe(addrCh, doneCh); err != nil {
		log.Printf("netlink AddrSubscribe failed: %v", err)
		addrCh = nil
	}
	if err := netlink.LinkSubscribe(linkCh, doneCh); err != nil {
		log.Printf("netlink LinkSubscribe failed: %v", err)
		linkCh = nil
	}
	if err := netlink.RouteSubscribe(routeCh, doneCh); err != nil {
		log.Printf("netlink RouteSubscribe failed: %v", err)
		routeCh = nil
	}

	debounce := newDebouncer(1 * time.Second)
	defer debounce.Stop()

	for {
		if addrCh == nil && linkCh == nil && routeCh == nil {
			return
		}
		select {
		case <-ctx.Done():
			return
		case _, ok := <-addrCh:
			if !ok {
				return
			}
			debounce.Trigger()
		case _, ok := <-linkCh:
			if !ok {
				return
			}
			debounce.Trigger()
		case _, ok := <-routeCh:
			if !ok {
				return
			}
			debounce.Trigger()
		case <-periodicC:
			onChange()
		case <-debounce.C:
			debounce.Fired()
			onChange()
		}
	}
}
