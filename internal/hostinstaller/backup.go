package hostinstaller

import (
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"io"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"strings"
	"time"
)

type backupMetadata struct {
	Format      int       `json:"format"`
	Mode        string    `json:"mode"`
	Created     time.Time `json:"created"`
	Installer   string    `json:"installer"`
	SourceDisk  Disk      `json:"sourceDisk"`
	Fingerprint string    `json:"sourceFingerprint"`
	ImageFile   string    `json:"imageFile,omitempty"`
	ImageSize   int64     `json:"imageSize,omitempty"`
	SHA256      string    `json:"sha256,omitempty"`
	Volumes     []string  `json:"volumes,omitempty"`
}

func newBackupDir(plan *HelperPlan, target Disk) (string, error) {
	mount := filepath.Clean(plan.BackupMount)
	st, err := os.Stat(mount)
	if err != nil {
		return "", hErr("backup_no_writable", "backup volume is not accessible: %v", err)
	}
	if !st.IsDir() {
		return "", hErr("backup_no_writable", "backup mountpoint is not a directory")
	}
	root := filepath.Join(mount, "Windows95LinuxBackup")
	if err := os.MkdirAll(root, 0o700); err != nil {
		return "", hErr("backup_mkdir_failed", "cannot create the backup folder: %v", err)
	}
	token, err := randomHex(4)
	if err != nil {
		return "", err
	}
	name := fmt.Sprintf("%s-%s-%s", time.Now().Format("20060102-150405"), safeFilename(target.ID), token)
	dir := filepath.Join(root, name)
	if err := os.Mkdir(dir, 0o700); err != nil {
		return "", hErr("backup_mkdir_failed", "cannot create the backup folder: %v", err)
	}
	return dir, nil
}

func backupRawDisk(plan *HelperPlan, target Disk, status *statusWriter) (string, error) {
	dir, err := newBackupDir(plan, target)
	if err != nil {
		return "", err
	}
	ok := false
	defer func() {
		if !ok {
			_ = os.RemoveAll(dir)
		}
	}()
	status.update("backup", 0, int64(target.Size), "creating a complete disk image backup")
	src, err := openDiskForRead(target)
	if err != nil {
		return dir, hErr("backup_open_failed", "cannot open the target disk for backup: %v", err)
	}
	defer src.Close()
	imagePath := filepath.Join(dir, "disk.img")
	dst, err := os.OpenFile(imagePath, os.O_WRONLY|os.O_CREATE|os.O_EXCL, 0o600)
	if err != nil {
		return dir, hErr("backup_open_failed", "cannot create the backup image: %v", err)
	}
	h := sha256.New()
	buf := make([]byte, 1<<20)
	var done int64
	last := time.Now()
	total := int64(target.Size)
	for done < total {
		want := int64(len(buf))
		if total-done < want {
			want = total - done
		}
		n, rerr := src.ReadAt(buf[:want], done)
		if n > 0 {
			if _, werr := dst.Write(buf[:n]); werr != nil {
				dst.Close()
				return dir, hErr("backup_write_failed", "cannot write the backup image: %v", werr)
			}
			_, _ = h.Write(buf[:n])
			done += int64(n)
			if time.Since(last) > 150*time.Millisecond {
				status.update("backup", done, total, "creating a complete disk image backup")
				last = time.Now()
			}
		}
		if rerr == io.EOF && done < total {
			dst.Close()
			return dir, hErr("backup_read_failed", "the target disk ended before the full backup was read")
		}
		if rerr != nil && rerr != io.EOF {
			dst.Close()
			return dir, hErr("backup_read_failed", "cannot read the target disk: %v", rerr)
		}
	}
	if err := dst.Sync(); err != nil {
		dst.Close()
		return dir, hErr("backup_sync_failed", "cannot flush the backup image: %v", err)
	}
	if err := dst.Close(); err != nil {
		return dir, hErr("backup_close_failed", "cannot close the backup image: %v", err)
	}
	sum := hex.EncodeToString(h.Sum(nil))
	if err := os.WriteFile(filepath.Join(dir, "disk.img.sha256"), []byte(sum+"  disk.img\n"), 0o600); err != nil {
		return dir, hErr("backup_metadata_failed", "cannot write the backup checksum: %v", err)
	}
	meta := backupMetadata{
		Format:      1,
		Mode:        "raw",
		Created:     time.Now().UTC(),
		Installer:   plan.Version,
		SourceDisk:  target,
		Fingerprint: target.Fingerprint,
		ImageFile:   "disk.img",
		ImageSize:   int64(target.Size),
		SHA256:      sum,
	}
	if err := writeBackupMetadata(dir, meta); err != nil {
		return dir, err
	}
	applyOwnerTree(dir, plan.OwnerUID, plan.OwnerGID)
	status.update("backup", total, total, "complete disk backup created")
	ok = true
	return dir, nil
}

func backupFiles(plan *HelperPlan, target Disk, status *statusWriter) (string, error) {
	dir, err := newBackupDir(plan, target)
	if err != nil {
		return "", err
	}
	ok := false
	defer func() {
		if !ok {
			_ = os.RemoveAll(dir)
		}
	}()
	var sources []Volume
	var total uint64
	for _, v := range target.Volumes {
		if v.MountPoint != "" && !v.ReadOnly {
			sources = append(sources, v)
			total += v.Used
		}
	}
	if len(sources) == 0 {
		return dir, hErr("file_backup_unavailable", "the target disk has no mounted writable volume to copy")
	}
	meta := backupMetadata{
		Format:      1,
		Mode:        "files",
		Created:     time.Now().UTC(),
		Installer:   plan.Version,
		SourceDisk:  target,
		Fingerprint: target.Fingerprint,
	}
	var completed uint64
	for i, v := range sources {
		destName := fmt.Sprintf("volume-%02d", i+1)
		if label := safeFilename(v.Name); label != "" {
			destName += "-" + label
		}
		dest := filepath.Join(dir, destName)
		if err := os.Mkdir(dest, 0o700); err != nil {
			return dir, hErr("file_backup_failed", "cannot create backup folder: %v", err)
		}
		status.update("backup", int64(completed), int64(total), "copying files from "+v.MountPoint)
		if err := copyTree(v.MountPoint, dest); err != nil {
			return dir, hErr("file_backup_failed", "copying %s failed: %v", v.MountPoint, err)
		}
		completed += v.Used
		meta.Volumes = append(meta.Volumes, destName)
		status.update("backup", int64(completed), int64(total), "copied files from "+v.MountPoint)
	}
	if err := writeBackupMetadata(dir, meta); err != nil {
		return dir, err
	}
	applyOwnerTree(dir, plan.OwnerUID, plan.OwnerGID)
	ok = true
	return dir, nil
}

func writeBackupMetadata(dir string, meta backupMetadata) error {
	data, err := json.MarshalIndent(meta, "", "  ")
	if err != nil {
		return hErr("backup_metadata_failed", "%v", err)
	}
	if err := os.WriteFile(filepath.Join(dir, "backup.json"), append(data, '\n'), 0o600); err != nil {
		return hErr("backup_metadata_failed", "cannot write backup metadata: %v", err)
	}
	return nil
}

func copyTree(src, dst string) error {
	switch runtime.GOOS {
	case "darwin":
		cmd := exec.Command("/usr/bin/ditto", src, dst)
		out, err := cmd.CombinedOutput()
		if err != nil {
			return fmt.Errorf("%v: %s", err, lastText(out))
		}
		return nil
	case "linux":
		src = filepath.Clean(src)
		cmd := exec.Command("/bin/cp", "-a", "--", src+string(filepath.Separator)+".", dst+string(filepath.Separator))
		out, err := cmd.CombinedOutput()
		if err != nil {
			return fmt.Errorf("%v: %s", err, lastText(out))
		}
		return nil
	case "windows":
		root := os.Getenv("SystemRoot")
		exe := filepath.Join(root, "System32", "robocopy.exe")
		cmd := exec.Command(exe, src, dst, "/E", "/COPY:DAT", "/DCOPY:DAT", "/R:1", "/W:1", "/XJ", "/NFL", "/NDL", "/NJH", "/NJS")
		out, err := cmd.CombinedOutput()
		if err != nil {
			if exitErr, ok := err.(*exec.ExitError); ok && exitErr.ExitCode() < 8 {
				return nil
			}
			return fmt.Errorf("%v: %s", err, lastText(out))
		}
		return nil
	default:
		return fmt.Errorf("file backup is not supported on %s", runtime.GOOS)
	}
}

func lastText(b []byte) string {
	s := strings.TrimSpace(string(b))
	if len(s) > 600 {
		s = s[len(s)-600:]
	}
	return s
}

func safeFilename(s string) string {
	s = strings.TrimSpace(s)
	var b strings.Builder
	for _, r := range s {
		switch {
		case r >= 'a' && r <= 'z', r >= 'A' && r <= 'Z', r >= '0' && r <= '9', r == '-', r == '_':
			b.WriteRune(r)
		case r == ' ' || r == '.':
			b.WriteByte('_')
		}
		if b.Len() >= 32 {
			break
		}
	}
	return strings.Trim(b.String(), "._-")
}

func applyOwnerTree(root string, uid, gid int) {
	if runtime.GOOS == "windows" {
		return
	}
	_ = filepath.WalkDir(root, func(path string, d os.DirEntry, err error) error {
		if err != nil {
			return nil
		}
		if d.Type()&os.ModeSymlink != 0 {
			_ = os.Lchown(path, uid, gid)
			return nil
		}
		_ = os.Chown(path, uid, gid)
		return nil
	})
}
