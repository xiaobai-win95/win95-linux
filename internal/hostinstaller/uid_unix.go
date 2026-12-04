//go:build !windows

package hostinstaller

import "os"

func currentUID() int { return os.Getuid() }
func currentGID() int { return os.Getgid() }
