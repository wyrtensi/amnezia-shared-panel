package store

import (
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"path/filepath"

	"amnezia-egressd/internal/types"
)

const maxStateFileBytes = 4 * 1024 * 1024

// Store manages atomic persistence of DesiredState on the host filesystem.
type Store struct {
	path string
	// memoryPending holds pending flushes when no path is configured.
	memoryPending []string
}

// New creates a Store backed by path (e.g. /etc/amnezia-egress/state.json).
func New(path string) *Store {
	return &Store{path: path}
}

// Path returns the configured state file path.
func (s *Store) Path() string {
	return s.path
}

// Load reads and validates DesiredState from disk, returning DefaultDesiredState when absent.
func (s *Store) Load() (types.DesiredState, error) {
	if s.path == "" {
		return types.DefaultDesiredState(), nil
	}
	info, err := os.Lstat(s.path)
	if err != nil {
		if errors.Is(err, os.ErrNotExist) {
			return types.DefaultDesiredState(), nil
		}
		return types.DesiredState{}, fmt.Errorf("stat state file: %w", err)
	}
	if info.Mode()&os.ModeSymlink != 0 {
		return types.DesiredState{}, fmt.Errorf("state file must not be a symlink: %s", s.path)
	}
	if !info.Mode().IsRegular() {
		return types.DesiredState{}, fmt.Errorf("state path must be a regular file: %s", s.path)
	}
	if info.Size() > maxStateFileBytes {
		return types.DesiredState{}, fmt.Errorf("state file exceeds %d bytes", maxStateFileBytes)
	}

	raw, err := os.ReadFile(s.path)
	if err != nil {
		return types.DesiredState{}, fmt.Errorf("read state file: %w", err)
	}
	var state types.DesiredState
	if err := json.Unmarshal(raw, &state); err != nil {
		return types.DesiredState{}, fmt.Errorf("parse state JSON: %w", err)
	}
	if err := types.NormalizeAndValidateDesiredState(&state); err != nil {
		return types.DesiredState{}, fmt.Errorf("validate state JSON: %w", err)
	}
	return state, nil
}

// Save atomically persists DesiredState with 0600 file permissions (0700 parent dir).
func (s *Store) Save(state types.DesiredState) error {
	if s.path == "" {
		return nil
	}
	if err := types.NormalizeAndValidateDesiredState(&state); err != nil {
		return err
	}
	encoded, err := json.MarshalIndent(state, "", "  ")
	if err != nil {
		return fmt.Errorf("marshal state JSON: %w", err)
	}
	encoded = append(encoded, '\n')

	return writeFileAtomic(s.path, encoded)
}

// writeFileAtomic replaces path with a 0600 file inside a 0700 directory.
func writeFileAtomic(path string, encoded []byte) error {
	dir := filepath.Dir(path)
	if err := os.MkdirAll(dir, 0o700); err != nil {
		return fmt.Errorf("create state dir: %w", err)
	}
	if info, err := os.Lstat(path); err == nil && info.Mode()&os.ModeSymlink != 0 {
		return fmt.Errorf("refusing to write through symlink state file: %s", path)
	}

	tmp, err := os.CreateTemp(dir, ".state-*.json.tmp")
	if err != nil {
		return fmt.Errorf("create temp state file: %w", err)
	}
	tmpName := tmp.Name()
	cleanup := true
	defer func() {
		if cleanup {
			_ = os.Remove(tmpName)
		}
	}()

	if err := tmp.Chmod(0o600); err != nil {
		_ = tmp.Close()
		return fmt.Errorf("chmod temp state file: %w", err)
	}
	if _, err := tmp.Write(encoded); err != nil {
		_ = tmp.Close()
		return fmt.Errorf("write temp state file: %w", err)
	}
	if err := tmp.Sync(); err != nil {
		_ = tmp.Close()
		return fmt.Errorf("sync temp state file: %w", err)
	}
	if err := tmp.Close(); err != nil {
		return fmt.Errorf("close temp state file: %w", err)
	}
	if err := os.Rename(tmpName, path); err != nil {
		return fmt.Errorf("rename state file: %w", err)
	}
	cleanup = false
	return nil
}

func (s *Store) pendingFlushPath() string {
	return s.path + ".pending-flush"
}

// LoadPendingFlush returns the conntrack sources still waiting to be flushed.
// They live beside the state file, so the DesiredState format is unchanged.
func (s *Store) LoadPendingFlush() ([]string, error) {
	if s.path == "" {
		return append([]string(nil), s.memoryPending...), nil
	}
	path := s.pendingFlushPath()
	info, err := os.Lstat(path)
	if err != nil {
		if errors.Is(err, os.ErrNotExist) {
			return nil, nil
		}
		return nil, fmt.Errorf("stat pending flush file: %w", err)
	}
	if !info.Mode().IsRegular() || info.Size() > maxStateFileBytes {
		return nil, fmt.Errorf("pending flush file is not a regular file of a valid size: %s", path)
	}
	raw, err := os.ReadFile(path)
	if err != nil {
		return nil, fmt.Errorf("read pending flush file: %w", err)
	}
	var pending []string
	if err := json.Unmarshal(raw, &pending); err != nil {
		return nil, fmt.Errorf("parse pending flush file: %w", err)
	}
	return pending, nil
}

// SavePendingFlush atomically replaces the pending sources; none removes the file.
func (s *Store) SavePendingFlush(pending []string) error {
	if s.path == "" {
		s.memoryPending = append([]string(nil), pending...)
		return nil
	}
	path := s.pendingFlushPath()
	if len(pending) == 0 {
		if err := os.Remove(path); err != nil && !errors.Is(err, os.ErrNotExist) {
			return fmt.Errorf("remove pending flush file: %w", err)
		}
		return nil
	}
	encoded, err := json.Marshal(pending)
	if err != nil {
		return fmt.Errorf("marshal pending flush: %w", err)
	}
	return writeFileAtomic(path, append(encoded, '\n'))
}
