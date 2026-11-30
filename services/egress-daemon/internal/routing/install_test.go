package routing

import (
	"errors"
	"testing"
)

func TestInstallRoutesKeepsGoingAfterAFailure(t *testing.T) {
	var tried []int
	installed, failed := installRoutes(
		[]RouteSpec{{TableID: 200}, {TableID: 201}, {TableID: 202}},
		func(s RouteSpec) error {
			tried = append(tried, s.TableID)
			if s.TableID == 201 {
				return errors.New("invalid argument")
			}
			return nil
		},
	)
	if len(tried) != 3 {
		t.Fatalf("stopped early: tried %v", tried)
	}
	if len(installed) != 2 || installed[0].TableID != 200 || installed[1].TableID != 202 {
		t.Fatalf("unexpected installed specs: %+v", installed)
	}
	if len(failed) != 1 || failed.Error() != "table 201: invalid argument" {
		t.Fatalf("unexpected failures: %v", failed)
	}
}
