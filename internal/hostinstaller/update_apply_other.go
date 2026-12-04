//go:build !darwin && !linux && !windows

package hostinstaller

import "fmt"

func stageInstallerUpdate(string) error {
	return fmt.Errorf("installer updates are not supported on this platform")
}
